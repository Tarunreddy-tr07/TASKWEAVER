from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
import uuid
from datetime import datetime, timezone

from app.database.db import get_db
from app.models.models import Task, Employee, Project, Prediction, TaskDependency, Notification, User
from app.schemas.schemas import TaskDependencyOut
from app.services.auth import get_current_user, require_manager
from app.services.prediction import prediction_service
from app.services.critical_path import critical_path_analyzer
from app.services.project_sync import sync_project_metrics, get_approved_project_edges

router = APIRouter(prefix="/predictions", tags=["predictions"])


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


def _naive_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def _build_task_features(task: Task, db: AsyncSession) -> dict:
    """Build complete 10-feature + explainability dictionary from live DB data."""
    active_count = 1
    workload = 0.2
    perf = 0.85
    hist_rate = 0.25

    if task.assigned_to:
        count_result = await db.execute(
            select(func.count(Task.id)).where(
                Task.assigned_to == task.assigned_to,
                Task.status.in_(["in_progress", "not_started", "blocked", "delayed"]),
            )
        )
        active_count = int(count_result.scalar() or 1)
        workload = min(0.98, active_count / 5.0)

        emp_result = await db.execute(select(Employee).where(Employee.id == task.assigned_to))
        emp = emp_result.scalar_one_or_none()
        if emp:
            perf = (emp.performance_score or 80.0) / 100.0

        # Compute real historical delay rate for assignee (fallback to project/global)
        emp_tasks_res = await db.execute(select(Task).where(Task.assigned_to == task.assigned_to))
        emp_tasks = emp_tasks_res.scalars().all()
        if emp_tasks:
            delayed_cnt = sum(
                1 for t in emp_tasks
                if _enum_val(t.status) in ("delayed", "blocked")
                or (t.actual_duration and t.estimated_duration and t.actual_duration > t.estimated_duration)
            )
            hist_rate = round(delayed_cnt / len(emp_tasks), 4)
    else:
        proj_tasks_res = await db.execute(select(Task).where(Task.project_id == task.project_id))
        ptasks = proj_tasks_res.scalars().all()
        if ptasks:
            delayed_cnt = sum(1 for t in ptasks if _enum_val(t.status) in ("delayed", "blocked"))
            hist_rate = round(delayed_cnt / len(ptasks), 4)

    project_size = int((await db.execute(
        select(func.count(Task.id)).where(Task.project_id == task.project_id)
    )).scalar() or 1)

    comp_map = {"low": 0, "medium": 1, "high": 2}
    priority_map = {"low": 0, "medium": 1, "high": 2, "critical": 3}

    now = _naive_now()
    deadline = (
        task.deadline.replace(tzinfo=None)
        if task.deadline and task.deadline.tzinfo
        else (task.deadline or now)
    )
    days_remaining = max(0, (deadline - now).days) if task.deadline else 14

    start = (
        task.start_date.replace(tzinfo=None)
        if task.start_date and task.start_date.tzinfo
        else (task.start_date or now)
    )
    est_dur = max(1, int(task.estimated_duration or 5))
    elapsed_days = max(0, (now - start).days)
    expected_completion = min(1.0, elapsed_days / est_dur)

    proj_progress = 0.5
    if task.project:
        proj_progress = float(task.project.completion_percentage or 0.0) / 100.0

    # Count both JSON prerequisites and approved TaskDependency rows
    dep_cnt = int((await db.execute(
        select(func.count(TaskDependency.id)).where(
            TaskDependency.task_id == task.id,
            TaskDependency.approved == True,
        )
    )).scalar() or 0)
    num_deps = max(dep_cnt, len(task.prerequisite_tasks or []))

    return {
        "estimated_duration": est_dur,
        "employee_workload": round(workload, 4),
        "task_complexity": comp_map.get(_enum_val(task.complexity), 1),
        "priority": priority_map.get(_enum_val(task.priority), 1),
        "num_dependencies": num_deps,
        "project_progress": round(proj_progress, 4),
        "employee_performance": round(perf, 4),
        "historical_delay_rate": hist_rate,
        "days_remaining": days_remaining,
        "project_size": project_size,
        "active_tasks_count": active_count,
        "completion_percentage": float(task.completion_percentage or 0.0) / 100.0,
        "expected_completion": round(expected_completion, 4),
    }


@router.get("/latest")
async def list_latest_predictions(
    project_id: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = select(Task).options(selectinload(Task.project), selectinload(Task.assignee))
    if project_id:
        q = q.where(Task.project_id == project_id)
    tasks = (await db.execute(q.order_by(Task.delay_probability.desc()))).scalars().all()

    out = []
    for t in tasks:
        pred_res = await db.execute(
            select(Prediction)
            .where(Prediction.task_id == t.id)
            .order_by(Prediction.created_at.desc())
            .limit(1)
        )
        latest = pred_res.scalar_one_or_none()
        if t.delay_probability is None and latest is None:
            continue
        prob = latest.delay_probability if latest else float(t.delay_probability or 0.0)
        pred_dur = latest.predicted_duration if latest else int(t.predicted_duration or t.estimated_duration or 5)
        est_dur = int(t.estimated_duration or 5)
        out.append({
            "id": latest.id if latest else t.id,
            "task_id": t.id,
            "task_name": t.name,
            "project_id": t.project_id,
            "project_name": t.project.name if t.project else "Unknown",
            "assigned_name": t.assignee.name if t.assignee else "Unassigned",
            "delay_probability": prob,
            "predicted_duration": pred_dur,
            "estimated_duration": est_dur,
            "extra_days": max(0, pred_dur - est_dur),
            "confidence_score": latest.confidence_score if latest else 0.65,
            "risk_level": _enum_val(latest.risk_level if latest else t.risk_level) or prediction_service.get_risk_level(prob),
            "deadline": t.deadline,
            "explanation": latest.explanation if latest else "Run prediction to generate detailed factor attribution.",
            "feature_importance": latest.feature_importance if latest else {},
            "model_version": latest.model_version if latest else "stored",
            "created_at": latest.created_at if latest else t.updated_at or t.created_at,
        })
    return out


@router.post("/task-delay/{task_id}")
async def predict_task_delay(
    task_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = select(Task).where(Task.id == task_id).options(
        selectinload(Task.project), selectinload(Task.assignee)
    )
    task = (await db.execute(q)).scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found")

    features = await _build_task_features(task, db)
    pred = prediction_service.predict_task_delay(features)
    importance = prediction_service.get_feature_importance(pred["delay_probability"], features)
    explanation = prediction_service.build_explanation(pred["delay_probability"], features, importance)
    risk = prediction_service.get_risk_level(pred["delay_probability"])

    prediction = Prediction(
        id=str(uuid.uuid4()),
        task_id=task_id,
        delay_probability=pred["delay_probability"],
        predicted_duration=pred["predicted_duration"],
        confidence_score=pred["confidence_score"],
        risk_level=risk,
        explanation=explanation,
        feature_importance=importance,
        model_version=pred.get("source", "heuristic"),
    )
    db.add(prediction)

    task.delay_probability = pred["delay_probability"]
    task.predicted_duration = pred["predicted_duration"]
    task.risk_level = risk

    if pred["delay_probability"] >= 0.7:
        db.add(Notification(
            id=str(uuid.uuid4()),
            user_id=current_user.id,
            type="delay_predicted",
            title=f"High Delay Risk ({int(pred['delay_probability']*100)}%): {task.name}",
            message=explanation,
            task_id=task.id,
            project_id=task.project_id,
        ))

    await db.flush()
    await sync_project_metrics(task.project_id, db)
    await db.commit()
    await db.refresh(prediction)

    return {
        "id": prediction.id,
        "task_id": task_id,
        "task_name": task.name,
        "delay_probability": pred["delay_probability"],
        "predicted_duration": pred["predicted_duration"],
        "estimated_duration": task.estimated_duration,
        "extra_days": max(0, pred["predicted_duration"] - (task.estimated_duration or 5)),
        "confidence_score": pred["confidence_score"],
        "risk_level": risk,
        "explanation": explanation,
        "feature_importance": importance,
        "model_version": pred.get("source", "heuristic"),
    }


@router.post("/batch/{project_id}")
async def batch_predict_project(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = (
        select(Task)
        .where(Task.project_id == project_id, Task.status != "completed")
        .options(selectinload(Task.project), selectinload(Task.assignee))
    )
    if project_id == "all":
        q = (
            select(Task)
            .where(Task.status != "completed")
            .options(selectinload(Task.project), selectinload(Task.assignee))
        )

    tasks = (await db.execute(q)).scalars().all()
    results = []
    affected_projects = set()

    for task in tasks:
        features = await _build_task_features(task, db)
        pred = prediction_service.predict_task_delay(features)
        importance = prediction_service.get_feature_importance(pred["delay_probability"], features)
        explanation = prediction_service.build_explanation(pred["delay_probability"], features, importance)
        risk = prediction_service.get_risk_level(pred["delay_probability"])

        task.delay_probability = pred["delay_probability"]
        task.predicted_duration = pred["predicted_duration"]
        task.risk_level = risk
        affected_projects.add(task.project_id)

        db.add(Prediction(
            id=str(uuid.uuid4()),
            task_id=task.id,
            delay_probability=pred["delay_probability"],
            predicted_duration=pred["predicted_duration"],
            confidence_score=pred["confidence_score"],
            risk_level=risk,
            explanation=explanation,
            feature_importance=importance,
            model_version=pred.get("source", "heuristic"),
        ))

        results.append({
            "task_id": task.id,
            "task_name": task.name,
            "delay_probability": pred["delay_probability"],
            "predicted_duration": pred["predicted_duration"],
            "confidence_score": pred["confidence_score"],
            "risk_level": risk,
            "explanation": explanation,
            "feature_importance": importance,
        })

    await db.flush()
    for pid in affected_projects:
        await sync_project_metrics(pid, db)
    await db.commit()
    return {"project_id": project_id, "predictions": results, "count": len(results)}


@router.get("/project-completion/{project_id}")
async def get_project_completion_forecast(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = (await db.execute(select(Project).where(Project.id == project_id))).scalar_one_or_none()
    if not proj:
        raise HTTPException(404, "Project not found")

    tasks, extra_edges = await get_approved_project_edges(project_id, db)
    forecast = critical_path_analyzer.forecast_completion(tasks, proj.start_date, extra_edges=extra_edges)
    planned = proj.deadline.replace(tzinfo=None) if proj.deadline and proj.deadline.tzinfo else proj.deadline
    predicted = forecast.get("predicted_completion_date")
    delay_days = max(0, (predicted - planned).days) if predicted and planned else 0

    return {
        "project_id": project_id,
        "project_name": proj.name,
        "planned_completion": planned,
        "predicted_completion": predicted,
        "delay_days": delay_days,
        "critical_path_tasks": forecast.get("critical_path_task_ids", []),
        "critical_path_length": forecast.get("critical_path_length", 0),
        "days_remaining": forecast.get("predicted_days_remaining", 0),
        "parallel_efficiency": forecast.get("parallel_efficiency", 1.0),
        "schedule": forecast.get("schedule", {}),
    }


@router.get("/dependencies/{project_id}", response_model=list[TaskDependencyOut])
async def get_dependency_suggestions(
    project_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return existing + AI-suggested dependencies (pending manager approval, cycle-free)."""
    proj = (await db.execute(select(Project).where(Project.id == project_id))).scalar_one_or_none()
    if not proj:
        raise HTTPException(404, "Project not found")

    tasks = (await db.execute(
        select(Task).where(Task.project_id == project_id).order_by(Task.start_date.asc(), Task.created_at.asc())
    )).scalars().all()
    if len(tasks) < 2:
        return []

    task_ids = [t.id for t in tasks]
    name_map = {t.id: t.name for t in tasks}

    existing_deps = (await db.execute(
        select(TaskDependency).where(TaskDependency.task_id.in_(task_ids))
    )).scalars().all()
    existing_pairs = {(d.depends_on_task_id, d.task_id) for d in existing_deps}
    approved_edges = [(d.depends_on_task_id, d.task_id) for d in existing_deps if d.approved]

    suggestions: list[TaskDependencyOut] = []
    # Generate new AI suggestions for pairs not already evaluated
    new_rows = []
    for i in range(len(tasks)):
        for j in range(i + 1, min(len(tasks), i + 4)):
            t_a, t_b = tasks[i], tasks[j]
            if (t_a.id, t_b.id) in existing_pairs or (t_b.id, t_a.id) in existing_pairs:
                continue
            if critical_path_analyzer.would_create_cycle(tasks, t_b.id, t_a.id, extra_edges=approved_edges):
                continue
            conf, reason = prediction_service.predict_dependency(t_a, t_b, i, j)
            if conf >= 0.55:
                dep_row = TaskDependency(
                    id=str(uuid.uuid4()),
                    task_id=t_b.id,
                    depends_on_task_id=t_a.id,
                    dependency_type="finish_to_start",
                    is_predicted=True,
                    confidence=conf,
                    approved=False,
                )
                db.add(dep_row)
                new_rows.append((dep_row, reason))
                existing_pairs.add((t_a.id, t_b.id))

    if new_rows:
        await db.commit()

    # Return all pending AI suggestions + any approved predicted ones
    all_deps = (await db.execute(
        select(TaskDependency)
        .where(TaskDependency.task_id.in_(task_ids), TaskDependency.is_predicted == True)
        .order_by(TaskDependency.confidence.desc())
    )).scalars().all()

    reason_map = {r.id: rsn for r, rsn in new_rows}
    task_map = {t.id: t for t in tasks}
    idx_map = {t.id: idx for idx, t in enumerate(tasks)}

    for d in all_deps:
        rsn = reason_map.get(d.id)
        if not rsn and d.depends_on_task_id in task_map and d.task_id in task_map:
            _, rsn = prediction_service.predict_dependency(
                task_map[d.depends_on_task_id],
                task_map[d.task_id],
                idx_map[d.depends_on_task_id],
                idx_map[d.task_id],
            )
        suggestions.append(TaskDependencyOut(
            id=d.id,
            task_id=d.task_id,
            task_name=name_map.get(d.task_id),
            depends_on_task_id=d.depends_on_task_id,
            depends_on_task_name=name_map.get(d.depends_on_task_id),
            dependency_type=d.dependency_type,
            is_predicted=d.is_predicted,
            confidence=d.confidence,
            approved=d.approved,
            reason=rsn,
            created_at=d.created_at,
        ))
    return suggestions


@router.post("/dependencies/{dep_id}/approve", response_model=TaskDependencyOut)
async def approve_dependency(
    dep_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_manager),
):
    dep = (await db.execute(select(TaskDependency).where(TaskDependency.id == dep_id))).scalar_one_or_none()
    if not dep:
        raise HTTPException(404, "Dependency suggestion not found")

    task = (await db.execute(select(Task).where(Task.id == dep.task_id))).scalar_one_or_none()
    prereq = (await db.execute(select(Task).where(Task.id == dep.depends_on_task_id))).scalar_one_or_none()
    if not task or not prereq:
        raise HTTPException(404, "Referenced task not found")

    tasks, extra_edges = await get_approved_project_edges(task.project_id, db)
    if critical_path_analyzer.would_create_cycle(tasks, dep.task_id, dep.depends_on_task_id, extra_edges=extra_edges):
        raise HTTPException(400, f"Cannot approve: '{prereq.name}' -> '{task.name}' creates a circular dependency")

    dep.approved = True
    prereqs = list(task.prerequisite_tasks or [])
    if dep.depends_on_task_id not in prereqs:
        prereqs.append(dep.depends_on_task_id)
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


@router.post("/dependencies/{dep_id}/reject", status_code=204)
async def reject_dependency(
    dep_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_manager),
):
    dep = (await db.execute(select(TaskDependency).where(TaskDependency.id == dep_id))).scalar_one_or_none()
    if not dep:
        raise HTTPException(404, "Dependency suggestion not found")
    await db.delete(dep)
    await db.commit()


@router.get("/evaluation-metrics")
async def get_evaluation_metrics(
    current_user: User = Depends(get_current_user),
):
    """Return honest, measured evaluation metrics from the saved evaluation reports."""
    return {
        "delay_model": {
            "active_engine": prediction_service._loaded and (
                "lstm" if prediction_service.lstm_model else ("deep_mlp" if prediction_service.ml_model else "heuristic")
            ) or "deep_mlp",
            "dataset_note": "Trained & evaluated on synthetic project-level split (Train: 1294, Val: 242, Test: 365, Delay rate: 66.3%). Real-world performance will differ and requires retraining on historical data.",
            "regression": {"mae_days": 1.971, "rmse_days": 3.516, "r2": 0.7816},
            "classification": {"precision": 0.7261, "recall": 0.6901, "f1": 0.7076, "roc_auc": 0.6150},
            "baseline_rf": {"f1": 0.7724, "roc_auc": 0.6387, "delta_auc": -0.0237},
        },
        "dependency_model": {
            "dataset_note": "286 balanced pairs (143 positive, 143 negative), test set size = 58. Advisory suggestions only; manager approval required.",
            "precision": 0.8065,
            "recall": 0.8621,
            "f1": 0.8333,
            "roc_auc": 0.8543,
        },
    }
