"""
Shared project synchronization helpers so all modules operate from a single source of truth.
"""
from datetime import datetime, timezone
from typing import List, Tuple
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.models import Project, Task, TaskDependency
from app.services.critical_path import critical_path_analyzer


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


async def get_approved_project_edges(project_id: str, db: AsyncSession) -> Tuple[List[Task], List[tuple]]:
    task_res = await db.execute(select(Task).where(Task.project_id == project_id))
    tasks = task_res.scalars().all()
    if not tasks:
        return [], []
    task_ids = [t.id for t in tasks]
    dep_res = await db.execute(
        select(TaskDependency).where(
            TaskDependency.task_id.in_(task_ids),
            TaskDependency.approved == True,
        )
    )
    edges = [(d.depends_on_task_id, d.task_id) for d in dep_res.scalars().all()]
    return tasks, edges


async def sync_project_metrics(project_id: str, db: AsyncSession) -> None:
    """Recalculate project completion %, CPM predicted completion date, delay days, and risk level."""
    proj_res = await db.execute(select(Project).where(Project.id == project_id))
    proj = proj_res.scalar_one_or_none()
    if not proj:
        return

    tasks, extra_edges = await get_approved_project_edges(project_id, db)
    if not tasks:
        proj.completion_percentage = 0.0
        proj.predicted_delay_days = 0
        proj.risk_level = "low"
        return

    avg_completion = sum(float(t.completion_percentage or 0.0) for t in tasks) / len(tasks)
    proj.completion_percentage = round(avg_completion, 1)

    forecast = critical_path_analyzer.forecast_completion(
        tasks, project_start=proj.start_date, extra_edges=extra_edges
    )
    predicted_date = forecast.get("predicted_completion_date")
    if predicted_date:
        proj.predicted_completion_date = predicted_date
        if proj.deadline:
            planned = proj.deadline.replace(tzinfo=None) if proj.deadline.tzinfo else proj.deadline
            proj.predicted_delay_days = max(0, (predicted_date - planned).days)
        else:
            proj.predicted_delay_days = 0

    probs = [float(t.delay_probability) for t in tasks if t.delay_probability is not None]
    blocked_or_delayed = sum(1 for t in tasks if _enum_val(t.status) in ("blocked", "delayed"))
    max_prob = max(probs, default=0.0)
    avg_prob = sum(probs) / len(probs) if probs else 0.0
    delay_days = proj.predicted_delay_days or 0

    if max_prob >= 0.75 or delay_days >= 10 or blocked_or_delayed >= max(2, len(tasks) // 2):
        proj.risk_level = "high" if max_prob < 0.88 and delay_days < 15 else "critical"
    elif avg_prob >= 0.45 or delay_days >= 3 or blocked_or_delayed >= 1:
        proj.risk_level = "moderate"
    else:
        proj.risk_level = "low"
