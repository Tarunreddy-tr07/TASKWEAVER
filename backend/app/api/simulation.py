from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from pydantic import BaseModel, Field
from typing import Optional, List
import uuid
from datetime import timedelta

from app.database.db import get_db
from app.models.models import Task, Project, Employee, SimulationResult, TaskHistory, User
from app.schemas.schemas import SimulationRequest
from app.services.auth import get_current_user, require_manager
from app.services.critical_path import critical_path_analyzer
from app.services.project_sync import get_approved_project_edges, sync_project_metrics

router = APIRouter(prefix="/simulation", tags=["simulation"])


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


class AdvancedSimulationRequest(BaseModel):
    project_id: str
    scenario_type: str = "delay"  # delay, duration_change, reassignment, dependency_add, monte_carlo
    task_id: Optional[str] = None
    delta_days: int = Field(default=5, ge=-30, le=90)
    new_assignee_id: Optional[str] = None
    depends_on_task_id: Optional[str] = None
    resource_availability_pct: int = Field(default=100, ge=25, le=150)


class ApplySimulationRequest(BaseModel):
    project_id: str
    task_id: str
    scenario_type: str
    delta_days: Optional[int] = None
    new_assignee_id: Optional[str] = None


@router.post("/run")
async def run_simulation(
    data: SimulationRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = (await db.execute(select(Project).where(Project.id == data.project_id))).scalar_one_or_none()
    if not proj:
        raise HTTPException(404, "Project not found")

    tasks, extra_edges = await get_approved_project_edges(data.project_id, db)
    target_task = next((t for t in tasks if t.id == data.task_id), None)
    if not target_task:
        raise HTTPException(404, "Task not found in project")

    try:
        sim = critical_path_analyzer.simulate_delay(
            tasks=tasks,
            delayed_task_id=data.task_id,
            additional_days=data.additional_delay_days,
            project_start=proj.start_date,
            extra_edges=extra_edges,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))

    original_completion = sim["original_completion_date"]
    simulated_completion = sim["simulated_completion_date"]
    sim_days = sim["total_delay"]
    affected_out = [
        {
            "task_id": at["task_id"],
            "task_name": at["task_name"],
            "original_end_date": at["original_end_date"],
            "new_end_date": at["new_end_date"],
            "delay_days": at["delay_days"],
            "is_critical": at["is_critical"],
        }
        for at in sim["affected_tasks"]
    ]

    critical_changes = []
    if sim.get("critical_path_changed"):
        critical_changes.append("Critical path shifted due to this simulated delay")
    if sim_days > 0:
        critical_changes.append(f"Project completion extended by +{sim_days} day(s)")
    else:
        critical_changes.append("Existing task slack absorbed the delay with 0 net project slip")

    sim_result = SimulationResult(
        id=str(uuid.uuid4()),
        project_id=data.project_id,
        task_id=data.task_id,
        additional_delay_days=data.additional_delay_days,
        original_completion_date=original_completion,
        simulated_completion_date=simulated_completion,
        total_project_delay=sim_days,
        affected_tasks=affected_out,
        critical_path_changes=critical_changes,
    )
    db.add(sim_result)
    await db.commit()
    await db.refresh(sim_result)

    return {
        "id": sim_result.id,
        "project_id": data.project_id,
        "task_id": data.task_id,
        "task_name": target_task.name,
        "additional_delay_days": data.additional_delay_days,
        "original_completion_date": original_completion.strftime("%Y-%m-%d"),
        "simulated_completion_date": simulated_completion.strftime("%Y-%m-%d"),
        "total_project_delay": sim_days,
        "affected_tasks": affected_out,
        "critical_path_changes": critical_changes,
        "created_at": sim_result.created_at,
    }


@router.post("/advanced")
async def run_advanced_simulation(
    data: AdvancedSimulationRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Simulate duration compression/crashing, reassignment, dependency change, resource capacity, or Monte Carlo."""
    proj = (await db.execute(select(Project).where(Project.id == data.project_id))).scalar_one_or_none()
    if not proj:
        raise HTTPException(404, "Project not found")

    tasks, extra_edges = await get_approved_project_edges(data.project_id, db)
    if not tasks:
        raise HTTPException(400, "Project has no tasks to simulate")

    orig = critical_path_analyzer.forecast_completion(tasks, proj.start_date, extra_edges=extra_edges)
    orig_date = orig["predicted_completion_date"]
    orig_days = orig["predicted_days_remaining"]
    orig_cp = set(orig["critical_path_task_ids"])

    if data.scenario_type == "monte_carlo":
        import sys, os
        root_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../.."))
        if root_dir not in sys.path:
            sys.path.insert(0, root_dir)
        from simulation.monte_carlo import MonteCarloSimulator

        mc_tasks = [
            {
                "id": t.id,
                "name": t.name,
                "estimated_duration": 0 if _enum_val(t.status) == "completed" else max(1, int(t.estimated_duration or 5)),
                "delay_probability": float(t.delay_probability or 0.25),
                "complexity": _enum_val(t.complexity) or "medium",
                "prerequisite_tasks": list(t.prerequisite_tasks or []),
            }
            for t in tasks
        ]
        mc_res = MonteCarloSimulator(mc_tasks, iterations=1200).run()
        return {
            "scenario_type": "monte_carlo",
            "original_completion_date": orig_date.strftime("%Y-%m-%d"),
            "original_days": orig_days,
            "percentiles": mc_res["percentiles"],
            "mean_duration": mc_res["mean_duration"],
            "std_duration": mc_res["std_duration"],
            "criticality_index": {
                next((t.name for t in tasks if t.id == tid), tid): val
                for tid, val in mc_res["criticality_index"].items()
            },
            "histogram": mc_res["histogram"],
        }

    # Build lightweight proxy tasks for non-destructive simulation
    scale = 100.0 / max(25, data.resource_availability_pct)
    class _SimProxy:
        def __init__(self, orig_t: Task, dur: int, prereqs: List[str]):
            self.id = orig_t.id
            self.name = orig_t.name
            self.status = orig_t.status
            self.completion_percentage = orig_t.completion_percentage
            self.prerequisite_tasks = prereqs
            self.estimated_duration = dur
            self.predicted_duration = dur

    sim_edges = list(extra_edges)
    sim_proxies = []
    notes = []

    for t in tasks:
        base_dur = int(t.predicted_duration or t.estimated_duration or 5)
        new_dur = max(1, int(round(base_dur * scale))) if _enum_val(t.status) != "completed" else 0
        prereqs = list(t.prerequisite_tasks or [])

        if data.task_id and t.id == data.task_id:
            if data.scenario_type in ("delay", "duration_change"):
                new_dur = max(1, base_dur + data.delta_days)
                notes.append(f"Task '{t.name}' duration adjusted from {base_dur}d to {new_dur}d")
            elif data.scenario_type == "reassignment" and data.new_assignee_id:
                emp = (await db.execute(select(Employee).where(Employee.id == data.new_assignee_id))).scalar_one_or_none()
                if emp:
                    perf = (emp.performance_score or 80) / 100.0
                    factor = 0.85 if perf >= 0.9 else 1.0
                    new_dur = max(1, int(round(base_dur * factor)))
                    notes.append(f"Reassigned '{t.name}' to {emp.name} (perf {emp.performance_score}%): duration {base_dur}d -> {new_dur}d")
            elif data.scenario_type == "dependency_add" and data.depends_on_task_id:
                if critical_path_analyzer.would_create_cycle(tasks, t.id, data.depends_on_task_id, extra_edges=sim_edges):
                    raise HTTPException(400, "Simulated dependency would create a cycle")
                prereqs.append(data.depends_on_task_id)
                sim_edges.append((data.depends_on_task_id, t.id))
                notes.append("Added simulated dependency edge and recalculated CPM")

        sim_proxies.append(_SimProxy(t, new_dur, prereqs))

    if data.resource_availability_pct != 100:
        notes.append(f"Resource availability modeled at {data.resource_availability_pct}%")

    sim_fc = critical_path_analyzer.forecast_completion(sim_proxies, proj.start_date, extra_edges=sim_edges)
    sim_days = sim_fc["predicted_days_remaining"]
    sim_date = orig_date + timedelta(days=sim_days - orig_days)
    sim_cp = set(sim_fc["critical_path_task_ids"])

    affected = []
    for t in tasks:
        o_ef = orig["schedule"].get(t.id, {}).get("ef", 0)
        n_ef = sim_fc["schedule"].get(t.id, {}).get("ef", o_ef)
        diff = int(round(n_ef - o_ef))
        if diff != 0 or t.id == data.task_id:
            affected.append({
                "task_id": t.id,
                "task_name": t.name,
                "original_end_date": (orig_date + timedelta(days=int(o_ef - orig_days))).strftime("%Y-%m-%d"),
                "new_end_date": (orig_date + timedelta(days=int(n_ef - orig_days))).strftime("%Y-%m-%d"),
                "delay_days": diff,
                "is_critical": t.id in sim_cp,
            })

    return {
        "scenario_type": data.scenario_type,
        "original_completion_date": orig_date.strftime("%Y-%m-%d"),
        "simulated_completion_date": sim_date.strftime("%Y-%m-%d"),
        "total_project_delay": sim_days - orig_days,
        "critical_path_changed": orig_cp != sim_cp,
        "critical_path_changes": notes + (["Critical path shifted"] if orig_cp != sim_cp else []),
        "affected_tasks": affected,
        "can_apply": data.scenario_type in ("duration_change", "reassignment") and bool(data.task_id),
    }


@router.post("/apply")
async def apply_approved_simulation(
    data: ApplySimulationRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_manager),
):
    """Commit a manager-approved What-If scenario change to the live database."""
    task = (await db.execute(select(Task).where(Task.id == data.task_id, Task.project_id == data.project_id))).scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found in project")

    if data.scenario_type == "duration_change" and data.delta_days is not None:
        old_val = task.estimated_duration
        task.estimated_duration = max(1, int(task.estimated_duration or 5) + data.delta_days)
        db.add(TaskHistory(
            id=str(uuid.uuid4()), task_id=task.id, field_changed="estimated_duration",
            old_value=str(old_val), new_value=str(task.estimated_duration), changed_by=current_user.id,
        ))
    elif data.scenario_type == "reassignment" and data.new_assignee_id:
        old_val = task.assigned_to
        task.assigned_to = data.new_assignee_id
        db.add(TaskHistory(
            id=str(uuid.uuid4()), task_id=task.id, field_changed="assigned_to",
            old_value=str(old_val), new_value=str(data.new_assignee_id), changed_by=current_user.id,
        ))
    else:
        raise HTTPException(400, "Unsupported scenario application payload")

    await db.flush()
    await sync_project_metrics(data.project_id, db)
    await db.commit()
    return {"status": "applied", "task_id": task.id, "project_id": data.project_id}


@router.get("/results/{project_id}")
async def get_simulation_results(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(SimulationResult)
        .where(SimulationResult.project_id == project_id)
        .order_by(SimulationResult.created_at.desc())
    )
    return result.scalars().all()
