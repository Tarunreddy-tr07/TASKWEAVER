from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel, Field
from typing import Optional
import re
import uuid

from app.database.db import get_db
from app.models.models import Organization, Team, TeamMember, Employee, User
from app.services.auth import get_current_user, require_manager

router = APIRouter(prefix="/organizations", tags=["organizations"])


class OrgCreate(BaseModel):
    name: str = Field(min_length=2, max_length=150)


class TeamCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: Optional[str] = ""
    lead_id: Optional[str] = None


class TeamMemberAdd(BaseModel):
    employee_id: str
    role: str = "member"


class RoleUpdate(BaseModel):
    role: str


@router.get("/me")
async def get_my_organization(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    org = None
    if getattr(current_user, "organization_id", None):
        org = (await db.execute(select(Organization).where(Organization.id == current_user.organization_id))).scalar_one_or_none()
    if not org:
        org = (await db.execute(select(Organization).limit(1))).scalar_one_or_none()
    if not org:
        return None
    return {"id": org.id, "name": org.name, "slug": org.slug, "created_at": org.created_at}


@router.post("", status_code=201)
async def create_organization(
    data: OrgCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    slug_base = re.sub(r"[^a-z0-9]+", "-", data.name.lower()).strip("-") or "workspace"
    slug = f"{slug_base}-{uuid.uuid4().hex[:4]}"
    org = Organization(id=str(uuid.uuid4()), name=data.name.strip(), slug=slug, created_by=current_user.id)
    db.add(org)
    current_user.organization_id = org.id
    await db.commit()
    await db.refresh(org)
    return {"id": org.id, "name": org.name, "slug": org.slug, "created_at": org.created_at}


@router.get("/teams")
async def list_teams(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    teams = (await db.execute(select(Team).order_by(Team.created_at.desc()))).scalars().all()
    emps = (await db.execute(select(Employee))).scalars().all()
    emp_map = {e.id: e for e in emps}
    members = (await db.execute(select(TeamMember))).scalars().all()

    out = []
    for t in teams:
        t_members = [m for m in members if m.team_id == t.id]
        lead = emp_map.get(t.lead_id) if t.lead_id else None
        out.append({
            "id": t.id,
            "name": t.name,
            "description": t.description or "",
            "lead_id": t.lead_id,
            "lead_name": lead.name if lead else None,
            "members": [
                {
                    "id": m.id,
                    "employee_id": m.employee_id,
                    "name": emp_map[m.employee_id].name if m.employee_id in emp_map else "Member",
                    "department": emp_map[m.employee_id].department if m.employee_id in emp_map else "",
                    "role": m.role,
                }
                for m in t_members
            ],
            "created_at": t.created_at,
        })
    return out


@router.post("/teams", status_code=201)
async def create_team(
    data: TeamCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_manager),
):
    org = (await db.execute(select(Organization).limit(1))).scalar_one_or_none()
    team = Team(
        id=str(uuid.uuid4()),
        organization_id=org.id if org else None,
        name=data.name.strip(),
        description=data.description or "",
        lead_id=data.lead_id or None,
    )
    db.add(team)
    await db.commit()
    await db.refresh(team)
    return {"id": team.id, "name": team.name, "description": team.description, "lead_id": team.lead_id, "members": []}


@router.post("/teams/{team_id}/members", status_code=201)
async def add_team_member(
    team_id: str,
    data: TeamMemberAdd,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_manager),
):
    team = (await db.execute(select(Team).where(Team.id == team_id))).scalar_one_or_none()
    emp = (await db.execute(select(Employee).where(Employee.id == data.employee_id))).scalar_one_or_none()
    if not team or not emp:
        raise HTTPException(404, "Team or employee not found")

    existing = (await db.execute(
        select(TeamMember).where(TeamMember.team_id == team_id, TeamMember.employee_id == data.employee_id)
    )).scalar_one_or_none()
    if existing:
        raise HTTPException(400, "Employee already in team")

    tm = TeamMember(id=str(uuid.uuid4()), team_id=team_id, employee_id=data.employee_id, role=data.role)
    db.add(tm)
    await db.commit()
    return {"id": tm.id, "team_id": team_id, "employee_id": emp.id, "name": emp.name, "role": tm.role}


@router.get("/users")
async def list_users(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    users = (await db.execute(select(User).order_by(User.created_at.desc()))).scalars().all()
    return [
        {
            "id": u.id,
            "name": u.name,
            "email": u.email,
            "role": u.role.value if hasattr(u.role, "value") else str(u.role),
            "is_active": u.is_active,
        }
        for u in users
    ]


@router.put("/users/{user_id}/role")
async def update_user_role(
    user_id: str,
    data: RoleUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_manager),
):
    if data.role not in ("admin", "manager", "member"):
        raise HTTPException(400, "Invalid role")
    u = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not u:
        raise HTTPException(404, "User not found")
    u.role = data.role
    await db.commit()
    return {"id": u.id, "name": u.name, "role": data.role}
