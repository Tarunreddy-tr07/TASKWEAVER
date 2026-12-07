from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import selectinload
from pydantic import BaseModel, Field
from datetime import datetime, timezone

from app.database.db import get_db
from app.models.models import Project, Task, Employee, User
from app.services.auth import get_current_user
from app.services.critical_path import critical_path_analyzer
from app.services.project_sync import get_approved_project_edges

router = APIRouter(tags=["risk-health"])

# Configurable health scoring weights (sum normalized automatically)
HEALTH_WEIGHTS = {
    "delay_probability": 0.25,
    "overdue_percentage": 0.20,
    "critical_path_risk": 0.20,
    "dependency_bottleneck": 0.15,
    "workload_imbalance": 0.10,
    "schedule_deviation": 0.10,
}


class HealthWeightsUpdate(BaseModel):
    delay_probability: float = Field(ge=0.0, le=1.0)
    overdue_percentage: float = Field(ge=0.0, le=1.0)
    critical_path_risk: float = Field(ge=0.0, le=1.0)
    dependency_bottleneck: float = Field(ge=0.0, le=1.0)
    workload_imbalance: float = Field(ge=0.0, le=1.0)
    schedule_deviation: float = Field(ge=0.0, le=1.0)


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


def _compute_project_health_and_risk(
    proj: Project,
    tasks: list[Task],
    extra_edges: list[tuple],
    emp_active_counts: dict[str, int],
) -> dict:
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    total = len(tasks)
    if total == 0:
        return {
            "project_id": proj.id,
            "project_name": proj.name,
            "health_score": 100,
            "classification": "Healthy",
            "risk_score": 0,
            "risk_level": "low",
            "delayed_tasks": 0,
            "blocked_tasks": 0,
            "critical_path_risk": "low",
            "factors": {"schedule_risk": 0, "resource_risk": 0, "dependency_risk": 0, "scope_risk": 0, "technical_risk": 0},
            "contributors": [],
            "weights": HEALTH_WEIGHTS,
            "recommendations": ["Add tasks and dependencies to initialize project health telemetry."],
            "mitigation": "No tasks added yet.",
        }

    incomplete = [t for t in tasks if _enum_val(t.status) != "completed"]
    delayed_tasks = sum(1 for t in tasks if _enum_val(t.status) == "delayed")
    blocked_tasks = sum(1 for t in tasks if _enum_val(t.status) == "blocked")

    # 1. Delay probability penalty (0..100)
    probs = [float(t.delay_probability) for t in incomplete if t.delay_probability is not None]
    avg_delay_prob = sum(probs) / len(probs) if probs else 0.15
    delay_penalty = round(avg_delay_prob * 100, 1)

    # 2. Overdue task percentage (0..100)
    overdue = 0
    for t in incomplete:
        if t.deadline:
            dl = t.deadline.replace(tzinfo=None) if t.deadline.tzinfo else t.deadline
            if dl < now:
                overdue += 1
        elif _enum_val(t.status) in ("delayed", "blocked"):
            overdue += 1
    overdue_pct = round((overdue / max(1, len(incomplete))) * 100, 1) if incomplete else 0.0

    # 3. Critical path risk (0..100)
    forecast = critical_path_analyzer.forecast_completion(tasks, proj.start_date, extra_edges=extra_edges)
    cp_ids = set(forecast.get("critical_path_task_ids", []))
    cp_tasks = [t for t in tasks if t.id in cp_ids]
    cp_probs = [float(t.delay_probability or 0.25) for t in cp_tasks]
    cp_blocked = sum(1 for t in cp_tasks if _enum_val(t.status) in ("blocked", "delayed"))
    cp_risk = round(min(100.0, (sum(cp_probs) / len(cp_probs) * 100 if cp_probs else 10.0) + cp_blocked * 15), 1)

    # 4. Dependency bottleneck (0..100)
    high_dep_tasks = sum(1 for t in incomplete if len(t.prerequisite_tasks or []) >= 2 or _enum_val(t.status) == "blocked")
    dep_risk = round(min(100.0, (high_dep_tasks / max(1, total)) * 120 + blocked_tasks * 15), 1)

    # 5. Workload imbalance (0..100)
    overloaded_tasks = sum(1 for t in incomplete if t.assigned_to and emp_active_counts.get(t.assigned_to, 1) > 4)
    workload_risk = round(min(100.0, (overloaded_tasks / max(1, len(incomplete))) * 100 + 15), 1) if incomplete else 0.0

    # 6. Schedule deviation (0..100)
    delay_days = max(0, int(proj.predicted_delay_days or 0))
    if proj.deadline and forecast.get("predicted_completion_date"):
        planned = proj.deadline.replace(tzinfo=None) if proj.deadline.tzinfo else proj.deadline
        delay_days = max(delay_days, (forecast["predicted_completion_date"] - planned).days)
    sched_dev_risk = round(min(100.0, delay_days * 6.5), 1)

    # Normalize weights
    w_sum = sum(HEALTH_WEIGHTS.values()) or 1.0
    w = {k: v / w_sum for k, v in HEALTH_WEIGHTS.items()}

    weighted_risk = (
        delay_penalty * w["delay_probability"]
        + overdue_pct * w["overdue_percentage"]
        + cp_risk * w["critical_path_risk"]
        + dep_risk * w["dependency_bottleneck"]
        + workload_risk * w["workload_imbalance"]
        + sched_dev_risk * w["schedule_deviation"]
    )
    health_score = int(round(max(0.0, min(100.0, 100.0 - weighted_risk))))
    risk_score = 100 - health_score

    classification = "Healthy" if health_score >= 80 else ("Needs Attention" if health_score >= 60 else "Critical")
    risk_level = "low" if risk_score <= 25 else ("moderate" if risk_score <= 50 else ("high" if risk_score <= 75 else "critical"))

    contributors = [
        {"factor": "Delay Probability", "score": delay_penalty, "weight": round(w["delay_probability"] * 100), "impact": round(delay_penalty * w["delay_probability"], 1)},
        {"factor": "Overdue Tasks", "score": overdue_pct, "weight": round(w["overdue_percentage"] * 100), "impact": round(overdue_pct * w["overdue_percentage"], 1)},
        {"factor": "Critical Path Risk", "score": cp_risk, "weight": round(w["critical_path_risk"] * 100), "impact": round(cp_risk * w["critical_path_risk"], 1)},
        {"factor": "Dependency Bottlenecks", "score": dep_risk, "weight": round(w["dependency_bottleneck"] * 100), "impact": round(dep_risk * w["dependency_bottleneck"], 1)},
        {"factor": "Workload Imbalance", "score": workload_risk, "weight": round(w["workload_imbalance"] * 100), "impact": round(workload_risk * w["workload_imbalance"], 1)},
        {"factor": "Schedule Deviation", "score": sched_dev_risk, "weight": round(w["schedule_deviation"] * 100), "impact": round(sched_dev_risk * w["schedule_deviation"], 1)},
    ]

    recs = []
    if blocked_tasks > 0:
        recs.append(f"Resolve {blocked_tasks} blocked task(s) to unlock downstream dependencies.")
    if cp_risk >= 60:
        recs.append("Prioritize critical-path tasks — zero slack means every delayed day extends delivery.")
    if workload_risk >= 50:
        recs.append("Rebalance assignments from overloaded team members (requires manager approval).")
    if delay_days > 0:
        recs.append(f"Schedule shows +{delay_days}d deviation; simulate crashing or dependency adjustment in What-If Simulator.")
    if not recs:
        recs.append("Project schedule and risk indicators are within healthy thresholds.")

    tech_risk = round(
        sum(1 for t in incomplete if _enum_val(t.complexity) == "high") / max(1, len(incomplete)) * 100, 1
    )

    return {
        "project_id": proj.id,
        "project_name": proj.name,
        "health_score": health_score,
        "classification": classification,
        "risk_score": risk_score,
        "risk_level": risk_level,
        "delayed_tasks": delayed_tasks,
        "blocked_tasks": blocked_tasks,
        "critical_path_risk": "critical" if cp_risk >= 75 else ("high" if cp_risk >= 50 else ("moderate" if cp_risk >= 25 else "low")),
        "factors": {
            "schedule_risk": round(max(sched_dev_risk, overdue_pct), 1),
            "resource_risk": workload_risk,
            "dependency_risk": dep_risk,
            "scope_risk": delay_penalty,
            "technical_risk": tech_risk,
        },
        "contributors": sorted(contributors, key=lambda c: c["impact"], reverse=True),
        "weights": HEALTH_WEIGHTS,
        "recommendations": recs,
        "mitigation": recs[0],
    }


@router.get("/risk/projects")
async def get_all_project_risks(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    projects = (await db.execute(select(Project).order_by(Project.created_at.desc()))).scalars().all()
    all_tasks = (await db.execute(select(Task))).scalars().all()
    emp_active: dict[str, int] = {}
    for t in all_tasks:
        if t.assigned_to and _enum_val(t.status) != "completed":
            emp_active[t.assigned_to] = emp_active.get(t.assigned_to, 0) + 1

    results = []
    for p in projects:
        ptasks, edges = await get_approved_project_edges(p.id, db)
        results.append(_compute_project_health_and_risk(p, ptasks, edges, emp_active))
    return results


@router.get("/health/score/{project_id}")
async def get_project_health(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = (await db.execute(select(Project).where(Project.id == project_id))).scalar_one_or_none()
    if not proj:
        raise HTTPException(404, "Project not found")
    all_tasks = (await db.execute(select(Task))).scalars().all()
    emp_active: dict[str, int] = {}
    for t in all_tasks:
        if t.assigned_to and _enum_val(t.status) != "completed":
            emp_active[t.assigned_to] = emp_active.get(t.assigned_to, 0) + 1
    ptasks, edges = await get_approved_project_edges(project_id, db)
    return _compute_project_health_and_risk(proj, ptasks, edges, emp_active)


@router.put("/health/weights")
async def update_health_weights(
    data: HealthWeightsUpdate,
    current_user: User = Depends(get_current_user),
):
    HEALTH_WEIGHTS.update(data.model_dump())
    return {"status": "ok", "weights": HEALTH_WEIGHTS}
