from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from typing import Optional
from datetime import datetime, timezone
from collections import defaultdict

from app.database.db import get_db
from app.models.models import Project, Task, Employee, User
from app.services.auth import get_current_user
from app.api.health_risk import _compute_project_health_and_risk
from app.services.project_sync import get_approved_project_edges

router = APIRouter(prefix="/reports", tags=["reports"])


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


@router.get("/portfolio")
async def get_portfolio_analytics(
    status: Optional[str] = None,
    category: Optional[str] = None,
    department: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    q = select(Project).order_by(Project.created_at.desc())
    if status and status != "all":
        q = q.where(Project.status == status)
    if category and category != "all":
        q = q.where(Project.category == category)
    projects = (await db.execute(q)).scalars().all()

    all_tasks = (await db.execute(select(Task).options(selectinload(Task.project)))).scalars().all()
    emp_q = select(Employee).options(selectinload(Employee.tasks).selectinload(Task.project))
    if department and department != "all":
        emp_q = emp_q.where(Employee.department == department)
    employees = (await db.execute(emp_q)).scalars().all()

    emp_active_counts: dict[str, int] = {}
    for t in all_tasks:
        if t.assigned_to and _enum_val(t.status) != "completed":
            emp_active_counts[t.assigned_to] = emp_active_counts.get(t.assigned_to, 0) + 1

    health_items = []
    overdue_projects = 0
    at_risk_projects = 0
    for p in projects:
        ptasks, edges = await get_approved_project_edges(p.id, db)
        hr = _compute_project_health_and_risk(p, ptasks, edges, emp_active_counts)
        health_items.append(hr)
        if hr["health_score"] < 80:
            at_risk_projects += 1
        if p.deadline:
            dl = p.deadline.replace(tzinfo=None) if p.deadline.tzinfo else p.deadline
            if dl < now and _enum_val(p.status) != "completed":
                overdue_projects += 1

    avg_health = round(sum(h["health_score"] for h in health_items) / len(health_items), 1) if health_items else 100.0

    # Category summary
    cat_map = defaultdict(lambda: {"cat": "", "completed": 0, "delayed": 0, "active": 0})
    proj_map = {p.id: p for p in projects}
    for t in all_tasks:
        p = proj_map.get(t.project_id)
        if not p:
            continue
        c = p.category or "General"
        cat_map[c]["cat"] = c
        st = _enum_val(t.status)
        if st == "completed":
            cat_map[c]["completed"] += 1
        elif st in ("delayed", "blocked"):
            cat_map[c]["delayed"] += 1
        else:
            cat_map[c]["active"] += 1

    # Cross-project resource visibility
    cross_project_allocations = []
    team_performance = []
    for e in employees:
        etasks = e.tasks or []
        active_tasks = [t for t in etasks if _enum_val(t.status) != "completed"]
        completed_tasks = [t for t in etasks if _enum_val(t.status) == "completed"]
        on_time = sum(
            1 for t in completed_tasks
            if _enum_val(t.status) == "completed" and (not t.actual_duration or not t.estimated_duration or t.actual_duration <= t.estimated_duration)
        )
        est_hours = sum(min(16, max(4, int((t.estimated_duration or 5) * 1.5))) for t in active_tasks)
        util = round(min(130.0, (est_hours / max(1, e.capacity_hours_per_week or 40)) * 100.0), 1)

        proj_names = sorted({t.project.name for t in active_tasks if t.project})
        if len(proj_names) >= 2 or util > 85.0:
            cross_project_allocations.append({
                "employee_id": e.id,
                "name": e.name,
                "department": e.department,
                "project_count": len(proj_names),
                "projects": proj_names,
                "active_tasks": len(active_tasks),
                "utilization_percentage": util,
                "over_allocated": util > 85.0,
            })

        team_performance.append({
            "name": e.name,
            "department": e.department or "Engineering",
            "score": round(e.performance_score or 85.0, 1),
            "tasks": len(etasks),
            "completed": len(completed_tasks),
            "onTime": on_time,
            "utilization": util,
        })

    return {
        "summary": {
            "total_projects": len(projects),
            "active_projects": sum(1 for p in projects if _enum_val(p.status) == "active"),
            "completed_projects": sum(1 for p in projects if _enum_val(p.status) == "completed"),
            "projects_at_risk": at_risk_projects,
            "overdue_projects": overdue_projects,
            "avg_health_score": avg_health,
        },
        "category_breakdown": list(cat_map.values()),
        "team_performance": sorted(team_performance, key=lambda x: x["score"], reverse=True),
        "cross_project_allocations": cross_project_allocations,
        "project_health": health_items,
    }
