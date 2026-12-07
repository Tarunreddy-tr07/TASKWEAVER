from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.database.db import get_db
from app.models.models import Task, Project, TaskDependency, User
from app.schemas.schemas import PropagationRequest, PropagationResponse, PropagatedTask
from app.services.auth import get_current_user
from app.services.critical_path import critical_path_analyzer

router = APIRouter(prefix="/propagation", tags=["propagation"])


@router.post("/analyze", response_model=PropagationResponse)
async def analyze_propagation(
    data: PropagationRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task_res = await db.execute(select(Task).where(Task.id == data.task_id))
    root_task = task_res.scalar_one_or_none()
    if not root_task:
        raise HTTPException(404, "Task not found")

    proj_res = await db.execute(select(Project).where(Project.id == root_task.project_id))
    proj = proj_res.scalar_one_or_none()

    all_tasks_res = await db.execute(
        select(Task).where(Task.project_id == root_task.project_id)
    )
    tasks = all_tasks_res.scalars().all()
    task_ids = [t.id for t in tasks]

    dep_res = await db.execute(
        select(TaskDependency).where(
            TaskDependency.task_id.in_(task_ids),
            TaskDependency.approved == True,
        )
    )
    extra_edges = [(d.depends_on_task_id, d.task_id) for d in dep_res.scalars().all()]

    try:
        sim = critical_path_analyzer.simulate_delay(
            tasks=tasks,
            delayed_task_id=data.task_id,
            additional_days=data.delay_days,
            project_start=proj.start_date if proj else None,
            extra_edges=extra_edges,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))

    affected = [
        PropagatedTask(
            task_id=at["task_id"],
            task_name=at["task_name"],
            delay_inherited=at["delay_days"],
            new_start_date=at["new_start_date"],
            new_end_date=at["new_end_date"],
            depth=at["depth"],
            is_critical=at["is_critical"],
        )
        for at in sim["affected_tasks"]
    ]

    return PropagationResponse(
        root_task_id=root_task.id,
        root_task_name=root_task.name,
        affected_tasks=affected,
        total_delay_days=data.delay_days,
        project_impact_days=sim["total_delay"],
        critical_path_affected=sim["critical_path_changed"] or any(a.is_critical for a in affected),
        critical_path_task_ids=sim["simulated_critical_path"],
    )
