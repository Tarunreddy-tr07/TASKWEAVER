from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from collections import defaultdict

from app.database.db import get_db
from app.models.models import Task, Project, User
from app.schemas.schemas import KPIResponse
from app.services.auth import get_current_user

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


@router.get("/kpi", response_model=KPIResponse)
async def get_kpi(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    total_projects = (await db.execute(select(func.count(Project.id)))).scalar() or 0
    active_projects = (await db.execute(
        select(func.count(Project.id)).where(Project.status == "active")
    )).scalar() or 0
    completed_tasks = (await db.execute(
        select(func.count(Task.id)).where(Task.status == "completed")
    )).scalar() or 0
    delayed_tasks = (await db.execute(
        select(func.count(Task.id)).where(Task.status.in_(["delayed", "blocked"]))
    )).scalar() or 0
    high_risk_tasks = (await db.execute(
        select(func.count(Task.id)).where(Task.risk_level.in_(["high", "critical"]))
    )).scalar() or 0

    total_tasks = (await db.execute(select(func.count(Task.id)))).scalar() or 0
    on_time = max(0.0, 100.0 * (1.0 - delayed_tasks / max(1, total_tasks))) if total_tasks > 0 else 100.0

    return KPIResponse(
        total_projects=total_projects,
        active_projects=active_projects,
        completed_tasks=completed_tasks,
        delayed_tasks=delayed_tasks,
        high_risk_tasks=high_risk_tasks,
        on_time_completion_rate=round(on_time, 1),
    )


@router.get("/activity")
async def get_recent_activity(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Task)
        .options(selectinload(Task.assignee))
        .order_by(func.coalesce(Task.updated_at, Task.created_at).desc())
        .limit(10)
    )
    tasks = result.scalars().all()
    color_map = {
        "completed": "#059669",
        "in_progress": "#0284C7",
        "blocked": "#DC2626",
        "delayed": "#D97706",
        "not_started": "#64748B",
    }
    activities = []
    for t in tasks:
        st = _enum_val(t.status)
        who = f" ({t.assignee.name})" if t.assignee else ""
        activities.append({
            "id": t.id,
            "type": st,
            "text": f"Task \"{t.name}\"{who} — {st.replace('_', ' ')} ({int(t.completion_percentage or 0)}%)",
            "time": str((t.updated_at or t.created_at).strftime("%b %d, %H:%M")) if (t.updated_at or t.created_at) else "Recent",
            "color": color_map.get(st, "#4F46E5"),
        })
    return activities


@router.get("/risk-alerts")
async def get_risk_alerts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Task)
        .options(selectinload(Task.project))
        .where(Task.delay_probability >= 0.35)
        .order_by(Task.delay_probability.desc())
        .limit(10)
    )
    tasks = result.scalars().all()
    return [
        {
            "id": t.id,
            "task": t.name,
            "project_id": t.project_id,
            "project": t.project.name if t.project else "Project",
            "risk": round((t.delay_probability or 0) * 100),
            "deadline": str(t.deadline.date()) if t.deadline else "",
        }
        for t in tasks
    ]


@router.get("/timeline")
async def get_delivery_timeline(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    tasks = (await db.execute(select(Task))).scalars().all()
    monthly = defaultdict(lambda: {"planned": 0, "actual": 0})
    for t in tasks:
        dt = t.deadline or t.start_date or t.created_at
        if not dt:
            continue
        label = dt.strftime("%b")
        monthly[label]["planned"] += 1
        if _enum_val(t.status) == "completed" or (t.completion_percentage or 0) >= 80:
            monthly[label]["actual"] += 1
        elif (t.completion_percentage or 0) >= 40:
            monthly[label]["actual"] += 1

    if not monthly:
        return []
    return [{"month": k, "planned": v["planned"], "actual": v["actual"]} for k, v in monthly.items()]


@router.get("/risk-distribution")
async def get_risk_distribution(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    tasks = (await db.execute(select(Task))).scalars().all()
    counts = {"low": 0, "moderate": 0, "high": 0, "critical": 0}
    for t in tasks:
        rl = _enum_val(t.risk_level)
        if rl in counts:
            counts[rl] += 1
        else:
            p = float(t.delay_probability or 0.1)
            if p <= 0.25:
                counts["low"] += 1
            elif p <= 0.50:
                counts["moderate"] += 1
            elif p <= 0.75:
                counts["high"] += 1
            else:
                counts["critical"] += 1

    total = max(1, len(tasks))
    return [
        {"name": "Low Risk", "value": round(counts["low"] / total * 100), "count": counts["low"], "color": "#059669"},
        {"name": "Moderate", "value": round(counts["moderate"] / total * 100), "count": counts["moderate"], "color": "#D97706"},
        {"name": "High Risk", "value": round(counts["high"] / total * 100), "count": counts["high"], "color": "#EA580C"},
        {"name": "Critical", "value": round(counts["critical"] / total * 100), "count": counts["critical"], "color": "#DC2626"},
    ]
