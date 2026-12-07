from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, WebSocket, WebSocketDisconnect
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel, Field
from typing import Optional, Set
import os
import re
import uuid

from app.database.db import get_db
from app.models.models import Task, TaskComment, TaskAttachment, Announcement, Notification, Project, User
from app.services.auth import get_current_user

router = APIRouter(prefix="/collaboration", tags=["collaboration"])

UPLOAD_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../uploads"))
os.makedirs(UPLOAD_DIR, exist_ok=True)
ALLOWED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".txt", ".md", ".csv", ".xlsx", ".json", ".docx"}
MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB


class EventBus:
    def __init__(self):
        self.connections: Set[WebSocket] = set()

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.connections.add(ws)

    def disconnect(self, ws: WebSocket):
        self.connections.discard(ws)

    async def broadcast(self, event: dict):
        dead = []
        for ws in list(self.connections):
            try:
                await ws.send_json(event)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


event_bus = EventBus()


class CommentCreate(BaseModel):
    content: str = Field(min_length=1, max_length=2000)


class AnnouncementCreate(BaseModel):
    project_id: Optional[str] = None
    title: str = Field(min_length=1, max_length=200)
    message: str = Field(min_length=1, max_length=3000)


@router.websocket("/ws/events")
async def websocket_events(websocket: WebSocket):
    await event_bus.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        event_bus.disconnect(websocket)


@router.get("/tasks/{task_id}/comments")
async def list_comments(
    task_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (await db.execute(
        select(TaskComment).where(TaskComment.task_id == task_id).order_by(TaskComment.created_at.asc())
    )).scalars().all()
    return [
        {
            "id": c.id,
            "task_id": c.task_id,
            "author_name": c.author_name,
            "content": c.content,
            "mentions": c.mentions or [],
            "created_at": c.created_at,
        }
        for c in rows
    ]


@router.post("/tasks/{task_id}/comments", status_code=201)
async def add_comment(
    task_id: str,
    data: CommentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found")

    mentions = re.findall(r"@([A-Za-z0-9_.-]+)", data.content)
    comment = TaskComment(
        id=str(uuid.uuid4()),
        task_id=task_id,
        author_id=current_user.id,
        author_name=current_user.name,
        content=data.content.strip(),
        mentions=mentions,
    )
    db.add(comment)

    if mentions:
        db.add(Notification(
            id=str(uuid.uuid4()),
            user_id=None,
            type="info",
            title=f"{current_user.name} mentioned @{', @'.join(mentions)}",
            message=f"On task '{task.name}': {data.content[:140]}",
            task_id=task.id,
            project_id=task.project_id,
        ))

    await db.commit()
    await db.refresh(comment)
    await event_bus.broadcast({"type": "comment_added", "task_id": task_id, "author": current_user.name})
    return {
        "id": comment.id,
        "task_id": comment.task_id,
        "author_name": comment.author_name,
        "content": comment.content,
        "mentions": comment.mentions or [],
        "created_at": comment.created_at,
    }


@router.get("/tasks/{task_id}/attachments")
async def list_attachments(
    task_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (await db.execute(
        select(TaskAttachment).where(TaskAttachment.task_id == task_id).order_by(TaskAttachment.created_at.desc())
    )).scalars().all()
    return [
        {
            "id": a.id,
            "task_id": a.task_id,
            "filename": a.filename,
            "file_size": a.file_size,
            "content_type": a.content_type,
            "uploaded_by": a.uploaded_by,
            "created_at": a.created_at,
        }
        for a in rows
    ]


@router.post("/tasks/{task_id}/attachments", status_code=201)
async def upload_attachment(
    task_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = (await db.execute(select(Task).where(Task.id == task_id))).scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found")

    orig_name = os.path.basename(file.filename or "upload.txt")
    ext = os.path.splitext(orig_name)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(400, f"Unsupported file extension '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}")

    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(400, "File exceeds maximum allowed size of 5 MB")

    safe_name = f"{uuid.uuid4().hex}_{re.sub(r'[^A-Za-z0-9._-]', '_', orig_name)}"
    dest_path = os.path.join(UPLOAD_DIR, safe_name)
    with open(dest_path, "wb") as fh:
        fh.write(content)

    att = TaskAttachment(
        id=str(uuid.uuid4()),
        task_id=task_id,
        filename=orig_name,
        file_size=len(content),
        content_type=file.content_type or "application/octet-stream",
        stored_path=safe_name,
        uploaded_by=current_user.name,
    )
    db.add(att)
    await db.commit()
    await db.refresh(att)
    return {
        "id": att.id,
        "task_id": att.task_id,
        "filename": att.filename,
        "file_size": att.file_size,
        "uploaded_by": att.uploaded_by,
        "created_at": att.created_at,
    }


@router.get("/announcements")
async def list_announcements(
    project_id: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = select(Announcement).order_by(Announcement.created_at.desc()).limit(25)
    if project_id:
        q = q.where((Announcement.project_id == project_id) | (Announcement.project_id.is_(None)))
    rows = (await db.execute(q)).scalars().all()
    return [
        {
            "id": a.id,
            "project_id": a.project_id,
            "author_name": a.author_name,
            "title": a.title,
            "message": a.message,
            "created_at": a.created_at,
        }
        for a in rows
    ]


@router.post("/announcements", status_code=201)
async def create_announcement(
    data: AnnouncementCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ann = Announcement(
        id=str(uuid.uuid4()),
        project_id=data.project_id or None,
        author_id=current_user.id,
        author_name=current_user.name,
        title=data.title.strip(),
        message=data.message.strip(),
    )
    db.add(ann)
    db.add(Notification(
        id=str(uuid.uuid4()),
        user_id=None,
        type="info",
        title=f"Announcement: {data.title.strip()}",
        message=data.message.strip()[:180],
        project_id=data.project_id,
    ))
    await db.commit()
    await db.refresh(ann)
    await event_bus.broadcast({"type": "announcement", "title": ann.title})
    return {
        "id": ann.id,
        "project_id": ann.project_id,
        "author_name": ann.author_name,
        "title": ann.title,
        "message": ann.message,
        "created_at": ann.created_at,
    }
