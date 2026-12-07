from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel, Field
from typing import Optional
from datetime import datetime
import uuid

from app.database.db import get_db
from app.models.models import Milestone, Project, User
from app.services.auth import get_current_user

router = APIRouter(prefix="/milestones", tags=["milestones"])


class MilestoneCreate(BaseModel):
    project_id: str
    title: str = Field(min_length=1, max_length=200)
    description: Optional[str] = ""
    due_date: str
    status: str = "upcoming"


class MilestoneUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    due_date: Optional[str] = None
    status: Optional[str] = None


@router.get("")
async def list_milestones(
    project_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = select(Milestone).order_by(Milestone.due_date.asc())
    if project_id:
        q = q.where(Milestone.project_id == project_id)
    rows = (await db.execute(q)).scalars().all()
    return [
        {
            "id": m.id,
            "project_id": m.project_id,
            "title": m.title,
            "description": m.description or "",
            "due_date": m.due_date,
            "status": m.status,
            "created_at": m.created_at,
        }
        for m in rows
    ]


@router.post("", status_code=201)
async def create_milestone(
    data: MilestoneCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = (await db.execute(select(Project.id).where(Project.id == data.project_id))).scalar_one_or_none()
    if not proj:
        raise HTTPException(404, "Project not found")
    try:
        due_dt = datetime.fromisoformat(data.due_date.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(400, f"Invalid due_date: {data.due_date}")

    m = Milestone(
        id=str(uuid.uuid4()),
        project_id=data.project_id,
        title=data.title.strip(),
        description=data.description or "",
        due_date=due_dt,
        status=data.status,
    )
    db.add(m)
    await db.commit()
    await db.refresh(m)
    return {
        "id": m.id,
        "project_id": m.project_id,
        "title": m.title,
        "description": m.description or "",
        "due_date": m.due_date,
        "status": m.status,
        "created_at": m.created_at,
    }


@router.put("/{milestone_id}")
async def update_milestone(
    milestone_id: str,
    data: MilestoneUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    m = (await db.execute(select(Milestone).where(Milestone.id == milestone_id))).scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Milestone not found")
    for field, val in data.model_dump(exclude_none=True).items():
        if field == "due_date":
            setattr(m, field, datetime.fromisoformat(val.replace("Z", "+00:00")))
        else:
            setattr(m, field, val)
    await db.commit()
    await db.refresh(m)
    return {
        "id": m.id,
        "project_id": m.project_id,
        "title": m.title,
        "description": m.description or "",
        "due_date": m.due_date,
        "status": m.status,
        "created_at": m.created_at,
    }


@router.delete("/{milestone_id}", status_code=204)
async def delete_milestone(
    milestone_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    m = (await db.execute(select(Milestone).where(Milestone.id == milestone_id))).scalar_one_or_none()
    if not m:
        raise HTTPException(404, "Milestone not found")
    await db.delete(m)
    await db.commit()
