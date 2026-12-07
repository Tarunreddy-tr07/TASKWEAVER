from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from datetime import datetime
import io
import os
import uuid
import pandas as pd

from app.database.db import get_db
from app.models.models import Project, Task, TaskDependency, Employee, User
from app.services.auth import get_current_user
from app.services.prediction import prediction_service
from app.services.project_sync import sync_project_metrics

router = APIRouter(prefix="/import", tags=["import"])

ALLOWED_IMPORT_EXT = {".csv", ".xlsx", ".xls"}
MAX_IMPORT_BYTES = 5 * 1024 * 1024


class ImportedTaskRow(BaseModel):
    temp_id: str
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    estimated_duration: int = Field(default=5, ge=1, le=365)
    priority: str = "medium"
    complexity: str = "medium"
    status: str = "not_started"
    deadline: Optional[str] = None
    assigned_to: Optional[str] = None


class ApprovedPair(BaseModel):
    from_temp_id: str
    to_temp_id: str


class ImportCommitRequest(BaseModel):
    project_name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = ""
    category: Optional[str] = "Imported Project"
    priority: str = "medium"
    deadline: Optional[str] = None
    tasks: List[ImportedTaskRow]
    approved_dependencies: List[ApprovedPair] = []


def _pick_col(cols: List[str], candidates: List[str]) -> Optional[str]:
    lower_map = {c.lower().strip(): c for c in cols}
    for cand in candidates:
        if cand in lower_map:
            return lower_map[cand]
    for c in cols:
        cl = c.lower()
        if any(cand in cl for cand in candidates):
            return c
    return None


@router.post("/parse")
async def parse_project_file(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    fname = os.path.basename(file.filename or "tasks.csv")
    ext = os.path.splitext(fname)[1].lower()
    if ext not in ALLOWED_IMPORT_EXT:
        raise HTTPException(400, f"Unsupported format '{ext}'. Please upload CSV or Excel (.csv, .xlsx).")

    raw = await file.read()
    if len(raw) > MAX_IMPORT_BYTES:
        raise HTTPException(400, "Import file exceeds 5 MB limit.")

    try:
        if ext == ".csv":
            df = pd.read_csv(io.BytesIO(raw))
        else:
            df = pd.read_excel(io.BytesIO(raw))
    except Exception as e:
        raise HTTPException(400, f"Could not parse spreadsheet: {e}")

    if df.empty:
        raise HTTPException(400, "Uploaded spreadsheet has no rows.")

    df = df.head(100)  # Cap preview cleanly
    cols = list(df.columns.astype(str))
    col_name = _pick_col(cols, ["task_name", "name", "title", "task"])
    col_desc = _pick_col(cols, ["description", "details", "notes"])
    col_dur = _pick_col(cols, ["estimated_duration", "duration", "days", "estimate"])
    col_prio = _pick_col(cols, ["priority"])
    col_comp = _pick_col(cols, ["complexity"])
    col_status = _pick_col(cols, ["status"])
    col_deadline = _pick_col(cols, ["deadline", "due_date", "due"])
    col_assignee = _pick_col(cols, ["assigned_to", "assignee", "owner", "employee"])

    if not col_name:
        raise HTTPException(400, f"Could not detect a task name column from headers: {cols}")

    emps = (await db.execute(select(Employee))).scalars().all()
    emp_by_name = {e.name.lower(): e.id for e in emps}

    parsed_rows = []
    warnings = []
    for idx, row in df.iterrows():
        raw_name = str(row.get(col_name, "")).strip()
        if not raw_name or raw_name.lower() == "nan":
            warnings.append(f"Row {idx + 2}: skipped empty task name")
            continue

        dur = 5
        if col_dur and pd.notna(row.get(col_dur)):
            try:
                dur = max(1, min(365, int(float(row.get(col_dur)))))
            except Exception:
                warnings.append(f"Row {idx + 2}: invalid duration, defaulted to 5d")

        prio = str(row.get(col_prio, "medium")).lower().strip() if col_prio and pd.notna(row.get(col_prio)) else "medium"
        if prio not in ("low", "medium", "high", "critical"):
            prio = "medium"

        comp = str(row.get(col_comp, "medium")).lower().strip() if col_comp and pd.notna(row.get(col_comp)) else "medium"
        if comp not in ("low", "medium", "high"):
            comp = "medium"

        status_val = str(row.get(col_status, "not_started")).lower().strip().replace(" ", "_") if col_status and pd.notna(row.get(col_status)) else "not_started"
        if status_val not in ("not_started", "in_progress", "in_review", "completed", "blocked", "delayed"):
            status_val = "not_started"

        dl_str = None
        if col_deadline and pd.notna(row.get(col_deadline)):
            try:
                dl_str = pd.to_datetime(row.get(col_deadline)).strftime("%Y-%m-%d")
            except Exception:
                warnings.append(f"Row {idx + 2}: unrecognized deadline date")

        assignee_id = None
        if col_assignee and pd.notna(row.get(col_assignee)):
            aname = str(row.get(col_assignee)).lower().strip()
            assignee_id = next((eid for nm, eid in emp_by_name.items() if aname in nm), None)

        parsed_rows.append({
            "temp_id": f"imp_{len(parsed_rows) + 1}",
            "name": raw_name[:200],
            "description": str(row.get(col_desc, "")).strip() if col_desc and pd.notna(row.get(col_desc)) else "",
            "estimated_duration": dur,
            "priority": prio,
            "complexity": comp,
            "status": status_val,
            "deadline": dl_str,
            "assigned_to": assignee_id,
        })

    # Suggest dependencies without auto-approving
    class _RowObj:
        def __init__(self, d):
            self.name = d["name"]
            self.priority = d["priority"]
            self.complexity = d["complexity"]

    suggested_deps = []
    for i in range(len(parsed_rows)):
        for j in range(i + 1, min(len(parsed_rows), i + 3)):
            conf, reason = prediction_service.predict_dependency(
                _RowObj(parsed_rows[i]), _RowObj(parsed_rows[j]), i, j
            )
            if conf >= 0.62:
                suggested_deps.append({
                    "from_temp_id": parsed_rows[i]["temp_id"],
                    "from_name": parsed_rows[i]["name"],
                    "to_temp_id": parsed_rows[j]["temp_id"],
                    "to_name": parsed_rows[j]["name"],
                    "confidence": conf,
                    "reason": reason,
                })

    return {
        "filename": fname,
        "detected_columns": {
            "name": col_name,
            "duration": col_dur,
            "priority": col_prio,
            "complexity": col_comp,
            "status": col_status,
            "deadline": col_deadline,
            "assignee": col_assignee,
        },
        "tasks": parsed_rows,
        "suggested_dependencies": suggested_deps,
        "warnings": warnings,
    }


@router.post("/commit", status_code=201)
async def commit_project_import(
    data: ImportCommitRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not data.tasks:
        raise HTTPException(400, "At least one task is required to create project")

    dl_dt = None
    if data.deadline:
        dl_dt = datetime.fromisoformat(data.deadline.replace("Z", "+00:00"))

    proj = Project(
        id=str(uuid.uuid4()),
        name=data.project_name.strip(),
        description=data.description or "Created via Smart Project Import",
        status="active",
        priority=data.priority,
        category=data.category or "Imported Project",
        start_date=datetime.utcnow(),
        deadline=dl_dt,
        completion_percentage=0.0,
    )
    db.add(proj)
    await db.flush()

    temp_to_real: Dict[str, Task] = {}
    for row in data.tasks:
        t_dl = datetime.fromisoformat(row.deadline.replace("Z", "+00:00")) if row.deadline else dl_dt
        task = Task(
            id=str(uuid.uuid4()),
            project_id=proj.id,
            name=row.name.strip(),
            description=row.description,
            assigned_to=row.assigned_to or None,
            priority=row.priority,
            status=row.status,
            complexity=row.complexity,
            estimated_duration=row.estimated_duration,
            start_date=datetime.utcnow(),
            deadline=t_dl,
            completion_percentage=100.0 if row.status == "completed" else 0.0,
            prerequisite_tasks=[],
        )
        db.add(task)
        temp_to_real[row.temp_id] = task

    await db.flush()

    # Apply ONLY user-approved dependencies (cycle-safe)
    for pair in data.approved_dependencies:
        src = temp_to_real.get(pair.from_temp_id)
        dst = temp_to_real.get(pair.to_temp_id)
        if not src or not dst or src.id == dst.id:
            continue
        db.add(TaskDependency(
            id=str(uuid.uuid4()),
            task_id=dst.id,
            depends_on_task_id=src.id,
            dependency_type="finish_to_start",
            is_predicted=True,
            approved=True,
        ))
        dst.prerequisite_tasks = list(dst.prerequisite_tasks or []) + [src.id]

    await db.flush()
    await sync_project_metrics(proj.id, db)
    await db.commit()

    return {"project_id": proj.id, "project_name": proj.name, "tasks_created": len(temp_to_real)}
