from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from typing import Optional
from datetime import datetime

from app.database.db import get_db
from app.models.models import Project, Task, Employee, ProjectMember, User
from app.schemas.schemas import (
    ProjectCreate, ProjectUpdate, ProjectOut, ProjectListResponse,
    ProjectMemberCreate, ProjectMemberOut,
)
from app.services.auth import get_current_user, require_manager

router = APIRouter(prefix="/projects", tags=["projects"])


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


def _parse_dt(val: Optional[str]) -> Optional[datetime]:
    if not val:
        return None
    try:
        return datetime.fromisoformat(val.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(400, f"Invalid ISO date format: {val}")


def _compute_task_stats(tasks):
    total = len(tasks)
    completed = sum(1 for t in tasks if _enum_val(t.status) == "completed")
    delayed = sum(1 for t in tasks if _enum_val(t.status) in ("delayed", "blocked"))
    return total, completed, delayed


def _project_to_out(p: Project) -> ProjectOut:
    total_t, completed_t, delayed_t = _compute_task_stats(p.tasks or [])
    return ProjectOut(
        id=p.id,
        name=p.name,
        description=p.description or "",
        status=_enum_val(p.status),
        priority=_enum_val(p.priority),
        category=p.category or "",
        manager_id=p.manager_id,
        manager_name=p.manager.name if p.manager else None,
        start_date=p.start_date,
        deadline=p.deadline,
        completion_percentage=round(float(p.completion_percentage or 0.0), 1),
        total_tasks=total_t,
        completed_tasks=completed_t,
        delayed_tasks=delayed_t,
        predicted_completion_date=p.predicted_completion_date,
        predicted_delay_days=p.predicted_delay_days or 0,
        risk_level=_enum_val(p.risk_level) if p.risk_level else None,
        is_archived=bool(getattr(p, "is_archived", False)),
        team_members=[m.employee_id for m in (p.members or [])],
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


@router.get("", response_model=ProjectListResponse)
async def list_projects(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    status: Optional[str] = None,
    search: Optional[str] = None,
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = select(Project).options(
        selectinload(Project.tasks),
        selectinload(Project.manager),
        selectinload(Project.members),
    )
    if not include_archived:
        q = q.where((Project.is_archived == False) | (Project.is_archived.is_(None)))
    if status:
        q = q.where(Project.status == status)
    if search:
        q = q.where(Project.name.ilike(f"%{search}%"))

    total_q = select(func.count()).select_from(q.subquery())
    total = (await db.execute(total_q)).scalar() or 0

    q = q.offset((page - 1) * page_size).limit(page_size).order_by(Project.created_at.desc())
    result = await db.execute(q)
    projects = result.scalars().all()

    return ProjectListResponse(
        items=[_project_to_out(p) for p in projects],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=ProjectOut, status_code=201)
async def create_project(
    data: ProjectCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = Project(
        name=data.name.strip(),
        description=data.description or "",
        status=data.status,
        priority=data.priority,
        category=data.category or "",
        manager_id=data.manager_id or None,
        start_date=_parse_dt(data.start_date),
        deadline=_parse_dt(data.deadline),
    )
    db.add(proj)
    await db.commit()
    return await get_project(proj.id, db, current_user)


@router.get("/{project_id}", response_model=ProjectOut)
async def get_project(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = select(Project).where(Project.id == project_id).options(
        selectinload(Project.tasks),
        selectinload(Project.manager),
        selectinload(Project.members),
    )
    result = await db.execute(q)
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Project not found")
    return _project_to_out(p)


@router.put("/{project_id}", response_model=ProjectOut)
async def update_project(
    project_id: str,
    data: ProjectUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Project).where(Project.id == project_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Project not found")

    for field, val in data.model_dump(exclude_none=True).items():
        if field in ("deadline", "start_date"):
            setattr(p, field, _parse_dt(val))
        else:
            setattr(p, field, val)

    await db.commit()
    return await get_project(project_id, db, current_user)


@router.delete("/{project_id}", status_code=204)
async def delete_project(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_manager),
):
    result = await db.execute(select(Project).where(Project.id == project_id))
    p = result.scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Project not found")
    await db.delete(p)
    await db.commit()


@router.get("/{project_id}/members", response_model=list[ProjectMemberOut])
async def list_project_members(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj_res = await db.execute(select(Project.id).where(Project.id == project_id))
    if not proj_res.scalar_one_or_none():
        raise HTTPException(404, "Project not found")

    result = await db.execute(
        select(ProjectMember)
        .where(ProjectMember.project_id == project_id)
        .options(selectinload(ProjectMember.employee))
    )
    members = result.scalars().all()
    return [
        ProjectMemberOut(
            id=m.id,
            project_id=m.project_id,
            employee_id=m.employee_id,
            employee_name=m.employee.name if m.employee else None,
            employee_role=m.employee.role if m.employee else None,
            department=m.employee.department if m.employee else None,
            joined_at=m.joined_at,
        )
        for m in members
    ]


@router.post("/{project_id}/members", response_model=ProjectMemberOut, status_code=201)
async def add_project_member(
    project_id: str,
    data: ProjectMemberCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj_res = await db.execute(select(Project.id).where(Project.id == project_id))
    if not proj_res.scalar_one_or_none():
        raise HTTPException(404, "Project not found")

    emp_res = await db.execute(select(Employee).where(Employee.id == data.employee_id))
    emp = emp_res.scalar_one_or_none()
    if not emp:
        raise HTTPException(404, "Employee not found")

    existing = await db.execute(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.employee_id == data.employee_id,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(400, "Employee is already a member of this project")

    pm = ProjectMember(project_id=project_id, employee_id=data.employee_id)
    db.add(pm)
    await db.commit()
    await db.refresh(pm)
    return ProjectMemberOut(
        id=pm.id,
        project_id=pm.project_id,
        employee_id=pm.employee_id,
        employee_name=emp.name,
        employee_role=emp.role,
        department=emp.department,
        joined_at=pm.joined_at,
    )
