from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from typing import Optional
from datetime import datetime
import uuid

from app.database.db import get_db
from app.models.models import Task, Project, Employee, TaskHistory, TaskDependency, Notification, User
from app.schemas.schemas import TaskCreate, TaskUpdate, TaskOut, TaskDependencyCreate, TaskDependencyOut
from app.services.auth import get_current_user
from app.services.critical_path import critical_path_analyzer
from app.services.project_sync import sync_project_metrics, get_approved_project_edges

router = APIRouter(prefix="/tasks", tags=["tasks"])


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


def _parse_dt(val: Optional[str]) -> Optional[datetime]:
    if not val:
        return None
    try:
        return datetime.fromisoformat(val.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(400, f"Invalid ISO date format: {val}")


async def _task_to_out(task: Task) -> TaskOut:
    return TaskOut(
        id=task.id,
        name=task.name,
        description=task.description or "",
        project_id=task.project_id,
        project_name=task.project.name if task.project else None,
        assigned_to=task.assigned_to,
        assigned_name=task.assignee.name if task.assignee else None,
        priority=_enum_val(task.priority),
        status=_enum_val(task.status),
        complexity=_enum_val(task.complexity),
        estimated_duration=task.estimated_duration,
        actual_duration=task.actual_duration,
        start_date=task.start_date,
        deadline=task.deadline,
        completion_percentage=task.completion_percentage,
        prerequisite_tasks=task.prerequisite_tasks or [],
        labels=task.labels or [],
        subtasks=task.subtasks or [],
        delay_probability=task.delay_probability,
        predicted_duration=task.predicted_duration,
        risk_level=_enum_val(task.risk_level) if task.risk_level else None,
        created_at=task.created_at,
        updated_at=task.updated_at,
    )


@router.get("")
async def list_tasks(
    project_id: Optional[str] = None,
    assigned_to: Optional[str] = None,
    status: Optional[str] = None,
    priority: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = select(Task).options(selectinload(Task.project), selectinload(Task.assignee))
    if project_id:
        q = q.where(Task.project_id == project_id)
    if assigned_to:
        q = q.where(Task.assigned_to == assigned_to)
    if status:
        q = q.where(Task.status == status)
    if priority:
        q = q.where(Task.priority == priority)
    q = q.offset((page - 1) * page_size).limit(page_size).order_by(Task.created_at.desc())
    result = await db.execute(q)
    tasks = result.scalars().all()
    return [await _task_to_out(t) for t in tasks]


@router.post("", status_code=201)
async def create_task(
    data: TaskCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj_res = await db.execute(select(Project.id).where(Project.id == data.project_id))
    if not proj_res.scalar_one_or_none():
        raise HTTPException(404, "Project not found")

    if data.assigned_to:
        emp_res = await db.execute(select(Employee.id).where(Employee.id == data.assigned_to))
        if not emp_res.scalar_one_or_none():
            raise HTTPException(404, "Assigned employee not found")

    task = Task(
        name=data.name.strip(),
        description=data.description or "",
        project_id=data.project_id,
        assigned_to=data.assigned_to or None,
        priority=data.priority,
        status=data.status,
        complexity=data.complexity,
        estimated_duration=data.estimated_duration,
        start_date=_parse_dt(data.start_date),
        deadline=_parse_dt(data.deadline),
        completion_percentage=100.0 if data.status == "completed" else data.completion_percentage,
        prerequisite_tasks=data.prerequisite_tasks or [],
        labels=data.labels or [],
        subtasks=data.subtasks or [],
    )
    db.add(task)
    await db.flush()

    # Sync approved TaskDependency records
    for dep_id in (data.prerequisite_tasks or []):
        if dep_id != task.id:
            db.add(TaskDependency(
                id=str(uuid.uuid4()),
                task_id=task.id,
                depends_on_task_id=dep_id,
                dependency_type="finish_to_start",
                is_predicted=False,
                approved=True,
            ))

    await sync_project_metrics(data.project_id, db)
    await db.commit()

    q = select(Task).where(Task.id == task.id).options(selectinload(Task.project), selectinload(Task.assignee))
    task = (await db.execute(q)).scalar_one()
    return await _task_to_out(task)


@router.get("/{task_id}")
async def get_task(task_id: str, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    q = select(Task).where(Task.id == task_id).options(selectinload(Task.project), selectinload(Task.assignee))
    task = (await db.execute(q)).scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found")
    return await _task_to_out(task)


@router.put("/{task_id}")
async def update_task(
    task_id: str,
    data: TaskUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = select(Task).where(Task.id == task_id).options(selectinload(Task.project), selectinload(Task.assignee))
    task = (await db.execute(q)).scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found")

    updates = data.model_dump(exclude_none=True)

    # Validate prerequisite cycles if prerequisite_tasks changed
    if "prerequisite_tasks" in updates:
        tasks, extra_edges = await get_approved_project_edges(task.project_id, db)
        for dep_id in updates["prerequisite_tasks"]:
            if critical_path_analyzer.would_create_cycle(tasks, task_id, dep_id, extra_edges=extra_edges):
                raise HTTPException(400, f"Circular dependency detected involving task {dep_id}")

    old_status = _enum_val(task.status)

    for field, val in updates.items():
        old_val = _enum_val(getattr(task, field)) if hasattr(getattr(task, field), "value") else getattr(task, field)
        new_val = _parse_dt(val) if field in ("deadline", "start_date") else val
        if str(old_val) != str(new_val):
            db.add(TaskHistory(
                id=str(uuid.uuid4()),
                task_id=task.id,
                field_changed=field,
                old_value=str(old_val),
                new_value=str(new_val),
                changed_by=current_user.id,
            ))
        setattr(task, field, new_val)

    # Auto-align completion % when marked completed
    if updates.get("status") == "completed" and "completion_percentage" not in updates:
        task.completion_percentage = 100.0

    # Emit notification if task enters blocked/delayed
    new_status = _enum_val(task.status)
    if new_status in ("blocked", "delayed") and new_status != old_status:
        db.add(Notification(
            id=str(uuid.uuid4()),
            user_id=current_user.id,
            type="task_blocked" if new_status == "blocked" else "risk_alert",
            title=f"Task {new_status.title()}: {task.name}",
            message=f"'{task.name}' moved to {new_status}. Check downstream dependencies and critical path impact.",
            task_id=task.id,
            project_id=task.project_id,
        ))

    await db.flush()
    await sync_project_metrics(task.project_id, db)
    await db.commit()

    q = select(Task).where(Task.id == task_id).options(selectinload(Task.project), selectinload(Task.assignee))
    task = (await db.execute(q)).scalar_one()
    return await _task_to_out(task)


@router.delete("/{task_id}", status_code=204)
async def delete_task(task_id: str, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found")
    project_id = task.project_id
    await db.delete(task)
    await db.flush()
    await sync_project_metrics(project_id, db)
    await db.commit()


@router.get("/{task_id}/history")
async def get_task_history(task_id: str, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    result = await db.execute(
        select(TaskHistory).where(TaskHistory.task_id == task_id).order_by(TaskHistory.changed_at.desc())
    )
    return result.scalars().all()


@router.get("/{task_id}/dependencies", response_model=list[TaskDependencyOut])
async def list_task_dependencies(
    task_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found")

    deps = (await db.execute(
        select(TaskDependency).where(TaskDependency.task_id == task_id)
    )).scalars().all()

    proj_tasks = (await db.execute(select(Task).where(Task.project_id == task.project_id))).scalars().all()
    name_map = {t.id: t.name for t in proj_tasks}

    return [
        TaskDependencyOut(
            id=d.id,
            task_id=d.task_id,
            task_name=task.name,
            depends_on_task_id=d.depends_on_task_id,
            depends_on_task_name=name_map.get(d.depends_on_task_id),
            dependency_type=d.dependency_type,
            is_predicted=d.is_predicted,
            confidence=d.confidence,
            approved=d.approved,
            created_at=d.created_at,
        )
        for d in deps
    ]


@router.post("/{task_id}/dependencies", response_model=TaskDependencyOut, status_code=201)
async def add_task_dependency(
    task_id: str,
    data: TaskDependencyCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    prereq = (await db.execute(select(Task).where(Task.id == data.depends_on_task_id))).scalar_one_or_none()
    if not task or not prereq:
        raise HTTPException(404, "Task or prerequisite task not found")
    if task.project_id != prereq.project_id:
        raise HTTPException(400, "Both tasks must belong to the same project")
    if task_id == data.depends_on_task_id:
        raise HTTPException(400, "A task cannot depend on itself")

    existing = (await db.execute(
        select(TaskDependency).where(
            TaskDependency.task_id == task_id,
            TaskDependency.depends_on_task_id == data.depends_on_task_id,
        )
    )).scalar_one_or_none()
    if existing:
        raise HTTPException(400, "Dependency already exists")

    tasks, extra_edges = await get_approved_project_edges(task.project_id, db)
    if critical_path_analyzer.would_create_cycle(tasks, task_id, data.depends_on_task_id, extra_edges=extra_edges):
        raise HTTPException(400, f"Circular dependency rejected: adding '{prereq.name}' -> '{task.name}' creates a cycle")

    dep = TaskDependency(
        id=str(uuid.uuid4()),
        task_id=task_id,
        depends_on_task_id=data.depends_on_task_id,
        dependency_type=data.dependency_type,
        is_predicted=False,
        approved=True,
    )
    db.add(dep)

    prereqs = list(task.prerequisite_tasks or [])
    if data.depends_on_task_id not in prereqs:
        prereqs.append(data.depends_on_task_id)
        task.prerequisite_tasks = prereqs

    await db.flush()
    await sync_project_metrics(task.project_id, db)
    await db.commit()
    await db.refresh(dep)

    return TaskDependencyOut(
        id=dep.id,
        task_id=dep.task_id,
        task_name=task.name,
        depends_on_task_id=dep.depends_on_task_id,
        depends_on_task_name=prereq.name,
        dependency_type=dep.dependency_type,
        is_predicted=dep.is_predicted,
        confidence=dep.confidence,
        approved=dep.approved,
        created_at=dep.created_at,
    )


@router.delete("/{task_id}/dependencies/{dep_id}", status_code=204)
async def remove_task_dependency(
    task_id: str,
    dep_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    dep = (await db.execute(
        select(TaskDependency).where(TaskDependency.id == dep_id, TaskDependency.task_id == task_id)
    )).scalar_one_or_none()
    if not dep:
        raise HTTPException(404, "Dependency not found")

    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    if task and task.prerequisite_tasks:
        task.prerequisite_tasks = [pid for pid in task.prerequisite_tasks if pid != dep.depends_on_task_id]

    await db.delete(dep)
    if task:
        await db.flush()
        await sync_project_metrics(task.project_id, db)
    await db.commit()
