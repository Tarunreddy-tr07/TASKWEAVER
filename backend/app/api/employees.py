from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from pydantic import BaseModel
import uuid

from app.database.db import get_db
from app.models.models import Employee, Task, TaskHistory, Notification, User
from app.services.auth import get_current_user, require_manager
from app.services.project_sync import sync_project_metrics

router = APIRouter(prefix="/employees", tags=["employees"])


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


def _compute_employee_workload(emp: Employee) -> dict:
    all_tasks = emp.tasks or []
    active = [t for t in all_tasks if _enum_val(t.status) != "completed"]
    overdue = [t for t in all_tasks if _enum_val(t.status) in ("delayed", "blocked")]
    # Estimate weekly hours: each active task contributes min(16h, max(4h, duration*1.5h))
    est_hours = sum(min(16, max(4, int((t.estimated_duration or 5) * 1.5))) for t in active)
    capacity = emp.capacity_hours_per_week or 40
    utilization = round(min(130.0, (est_hours / max(1, capacity)) * 100.0), 1)
    return {
        "active_tasks": len(active),
        "pending_tasks": len([t for t in active if _enum_val(t.status) == "not_started"]),
        "overdue_tasks": len(overdue),
        "estimated_hours_per_week": est_hours,
        "capacity_hours_per_week": capacity,
        "utilization_percentage": utilization,
        "overloaded": utilization > 85.0,
        "tasks": active,
    }


@router.get("")
async def list_employees(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Employee).options(selectinload(Employee.tasks)).order_by(Employee.name)
    )
    employees = result.scalars().all()
    out = []
    for emp in employees:
        wl = _compute_employee_workload(emp)
        out.append({
            "id": emp.id,
            "name": emp.name,
            "email": emp.email,
            "department": emp.department or "Engineering",
            "role": emp.role or "Engineer",
            "skills": emp.skills or [],
            "performance_score": emp.performance_score or 80.0,
            "capacity_hours_per_week": wl["capacity_hours_per_week"],
            "active_tasks": wl["active_tasks"],
            "workload_percentage": wl["utilization_percentage"],
        })
    return out


@router.get("/workload")
async def get_team_workload(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Employee)
        .options(selectinload(Employee.tasks).selectinload(Task.project))
        .order_by(Employee.name)
    )
    employees = result.scalars().all()
    items = []
    for emp in employees:
        wl = _compute_employee_workload(emp)
        items.append({
            "employee_id": emp.id,
            "employee_name": emp.name,
            "role": emp.role or "Engineer",
            "department": emp.department or "Engineering",
            "skills": emp.skills or [],
            "performance_score": emp.performance_score or 80.0,
            "active_tasks": wl["active_tasks"],
            "pending_tasks": wl["pending_tasks"],
            "overdue_tasks": wl["overdue_tasks"],
            "estimated_hours_per_week": wl["estimated_hours_per_week"],
            "capacity_hours_per_week": wl["capacity_hours_per_week"],
            "utilization_percentage": wl["utilization_percentage"],
            "overloaded": wl["overloaded"],
            "tasks": [
                {
                    "id": t.id,
                    "name": t.name,
                    "project_id": t.project_id,
                    "project_name": t.project.name if t.project else None,
                    "priority": _enum_val(t.priority),
                    "status": _enum_val(t.status),
                    "complexity": _enum_val(t.complexity),
                    "estimated_duration": t.estimated_duration or 5,
                    "deadline": t.deadline,
                    "delay_probability": t.delay_probability,
                }
                for t in wl["tasks"]
            ],
        })
    return items


class ReassignApprovalRequest(BaseModel):
    task_id: str
    to_employee_id: str


@router.get("/recommendations/rebalance")
async def get_rebalance_recommendations(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Suggest manager-approved task reassignments from overloaded (>80%) to underutilized (<70%) members."""
    employees = (await db.execute(
        select(Employee).options(selectinload(Employee.tasks).selectinload(Task.project)).order_by(Employee.name)
    )).scalars().all()

    wl_map = {e.id: _compute_employee_workload(e) for e in employees}
    overloaded = [e for e in employees if wl_map[e.id]["utilization_percentage"] >= 70.0 and wl_map[e.id]["active_tasks"] >= 2]
    candidates = sorted(
        [e for e in employees if wl_map[e.id]["utilization_percentage"] < 70.0],
        key=lambda e: wl_map[e.id]["utilization_percentage"],
    )

    recs = []
    for src in overloaded:
        src_tasks = [t for t in wl_map[src.id]["tasks"] if _enum_val(t.status) != "completed"]
        if not src_tasks or not candidates:
            continue
        # Pick highest risk or not_started task to offload
        task = sorted(src_tasks, key=lambda t: (float(t.delay_probability or 0.0), _enum_val(t.status) == "not_started"), reverse=True)[0]
        # Score candidate by available capacity + skill match
        best_target = None
        best_score = -1.0
        t_words = set((task.name or "").lower().split())
        for cand in candidates:
            if cand.id == src.id:
                continue
            cand_skills = set(s.lower() for s in (cand.skills or []))
            overlap = len(t_words & cand_skills)
            avail = 100.0 - wl_map[cand.id]["utilization_percentage"]
            score = avail + overlap * 15.0 + (cand.performance_score or 80) * 0.2
            if score > best_score:
                best_score = score
                best_target = cand

        if best_target:
            recs.append({
                "task_id": task.id,
                "task_name": task.name,
                "project_id": task.project_id,
                "project_name": task.project.name if task.project else "Project",
                "from_employee_id": src.id,
                "from_employee_name": src.name,
                "from_utilization": wl_map[src.id]["utilization_percentage"],
                "to_employee_id": best_target.id,
                "to_employee_name": best_target.name,
                "to_utilization": wl_map[best_target.id]["utilization_percentage"],
                "reason": (
                    f"{src.name} is at {wl_map[src.id]['utilization_percentage']}% utilization; "
                    f"{best_target.name} has bandwidth ({wl_map[best_target.id]['utilization_percentage']}% utilized) "
                    f"and matching skills ({', '.join(best_target.skills or ['Engineering'])})."
                ),
            })
    return recs


@router.post("/recommendations/apply")
async def apply_rebalance_recommendation(
    data: ReassignApprovalRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_manager),
):
    task = (await db.execute(select(Task).where(Task.id == data.task_id))).scalar_one_or_none()
    emp = (await db.execute(select(Employee).where(Employee.id == data.to_employee_id))).scalar_one_or_none()
    if not task or not emp:
        raise HTTPException(404, "Task or target employee not found")

    old_assignee = task.assigned_to
    task.assigned_to = emp.id
    db.add(TaskHistory(
        id=str(uuid.uuid4()), task_id=task.id, field_changed="assigned_to",
        old_value=str(old_assignee), new_value=emp.id, changed_by=current_user.id,
    ))
    db.add(Notification(
        id=str(uuid.uuid4()), user_id=None, type="info",
        title=f"Reassignment Approved: {task.name}",
        message=f"Manager {current_user.name} reassigned '{task.name}' to {emp.name}.",
        task_id=task.id, project_id=task.project_id,
    ))
    await db.flush()
    await sync_project_metrics(task.project_id, db)
    await db.commit()
    return {"status": "approved", "task_id": task.id, "assigned_to": emp.id, "assigned_name": emp.name}


@router.get("/{employee_id}")
async def get_employee(
    employee_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Employee).where(Employee.id == employee_id).options(selectinload(Employee.tasks))
    )
    emp = result.scalar_one_or_none()
    if not emp:
        raise HTTPException(404, "Employee not found")
    wl = _compute_employee_workload(emp)
    return {
        "id": emp.id,
        "name": emp.name,
        "email": emp.email,
        "department": emp.department or "Engineering",
        "role": emp.role or "Engineer",
        "skills": emp.skills or [],
        "performance_score": emp.performance_score or 80.0,
        "capacity_hours_per_week": wl["capacity_hours_per_week"],
        "active_tasks": wl["active_tasks"],
        "workload_percentage": wl["utilization_percentage"],
    }
