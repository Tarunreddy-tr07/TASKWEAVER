from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload

from app.database.db import get_db
from app.models.models import Task, Project, Employee, User
from app.schemas.schemas import ChatRequest
from app.services.auth import get_current_user
from app.services.critical_path import critical_path_analyzer
from app.services.project_sync import get_approved_project_edges
from app.config import settings

router = APIRouter(prefix="/assistant", tags=["assistant"])


def _enum_val(v) -> str:
    return v.value if hasattr(v, "value") else str(v or "")


async def _gather_live_intelligence(db: AsyncSession, project_id: str | None = None) -> dict:
    projects = (await db.execute(select(Project).options(selectinload(Project.tasks)))).scalars().all()
    employees = (await db.execute(select(Employee).options(selectinload(Employee.tasks)))).scalars().all()

    selected_proj = next((p for p in projects if p.id == project_id), None) if project_id else (projects[0] if projects else None)

    all_tasks = (await db.execute(
        select(Task).options(selectinload(Task.project), selectinload(Task.assignee))
    )).scalars().all()

    risky_tasks = sorted(
        [t for t in all_tasks if t.delay_probability is not None],
        key=lambda t: float(t.delay_probability or 0),
        reverse=True,
    )[:5]

    cp_task_names: list[str] = []
    if selected_proj:
        ptasks, edges = await get_approved_project_edges(selected_proj.id, db)
        cp_ids = set(critical_path_analyzer.get_critical_path(ptasks, extra_edges=edges))
        cp_task_names = [t.name for t in ptasks if t.id in cp_ids]

    emp_workloads = []
    for e in employees:
        active = [t for t in (e.tasks or []) if _enum_val(t.status) != "completed"]
        est_h = sum(min(16, max(4, int((t.estimated_duration or 5) * 1.5))) for t in active)
        util = round(min(130.0, (est_h / max(1, e.capacity_hours_per_week or 40)) * 100.0), 1)
        emp_workloads.append({"emp": e, "active": active, "util": util})

    overloaded = sorted([w for w in emp_workloads if w["util"] >= 70.0], key=lambda w: w["util"], reverse=True)
    available = sorted([w for w in emp_workloads if w["util"] < 65.0], key=lambda w: w["util"])

    suggested_actions = []
    if overloaded and available and overloaded[0]["active"]:
        src = overloaded[0]
        dst = available[0]
        cand_task = src["active"][0]
        suggested_actions.append({
            "id": f"reassign-{cand_task.id}",
            "type": "reassign_task",
            "title": f"Reassign '{cand_task.name}' to {dst['emp'].name}",
            "reason": f"{src['emp'].name} is at {src['util']}% utilization while {dst['emp'].name} is at {dst['util']}%.",
            "payload": {"task_id": cand_task.id, "to_employee_id": dst["emp"].id},
        })

    return {
        "total_proj": len(projects),
        "active_proj": sum(1 for p in projects if _enum_val(p.status) == "active"),
        "delayed_tasks": sum(1 for t in all_tasks if _enum_val(t.status) in ("delayed", "blocked")),
        "high_risk_count": sum(1 for t in all_tasks if _enum_val(t.risk_level) in ("high", "critical")),
        "selected_proj": selected_proj,
        "risky_tasks": risky_tasks,
        "cp_task_names": cp_task_names,
        "emp_workloads": emp_workloads,
        "overloaded": overloaded,
        "available": available,
        "suggested_actions": suggested_actions,
    }


def _build_system_prompt(info: dict) -> str:
    proj = info["selected_proj"]
    proj_summary = (
        f"Active Focus Project: {proj.name} (status={_enum_val(proj.status)}, completion={proj.completion_percentage}%, "
        f"predicted_delay={proj.predicted_delay_days or 0}d, risk={_enum_val(proj.risk_level) or 'unknown'})"
        if proj else "No active project selected."
    )
    risky_lines = "\n".join(
        f"- {t.name} ({t.project.name if t.project else ''}): {int((t.delay_probability or 0)*100)}% delay prob, "
        f"status={_enum_val(t.status)}, assignee={t.assignee.name if t.assignee else 'Unassigned'}"
        for t in info["risky_tasks"]
    ) or "No task predictions recorded yet."

    wl_lines = "\n".join(
        f"- {w['emp'].name}: {w['util']}% utilized ({len(w['active'])} active tasks)"
        for w in info["emp_workloads"]
    ) or "No employee workload data."

    cp_text = ", ".join(info["cp_task_names"]) or "No critical path computed."

    return f"""LIVE TASKWEAVER DATABASE CONTEXT:
- Total Projects: {info['total_proj']} ({info['active_proj']} active)
- Delayed/Blocked Tasks: {info['delayed_tasks']}
- High/Critical Risk Tasks: {info['high_risk_count']}
- {proj_summary}
- Critical Path Tasks for Focus Project: {cp_text}

Top Delay-Risk Tasks:
{risky_lines}

Team Workload:
{wl_lines}

STRICT RULES:
1. Ground every statistic ONLY in the LIVE DATABASE CONTEXT above. Never fabricate numbers or dates.
2. Clearly distinguish ACTUAL FACTS from AI RECOMMENDATIONS.
3. If data for a user's question is missing, explicitly state that it is not available in the database.
4. For any reassignment or schedule modification request, explain the recommendation and remind the manager that approval is required (never claim to have modified the database automatically).
"""


@router.post("/chat")
async def chat(
    request: ChatRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    project_id = (request.context or {}).get("project_id")
    info = await _gather_live_intelligence(db, project_id=project_id)
    system_prompt = _build_system_prompt(info)

    msg_lower = request.message.lower()
    want_actions = any(w in msg_lower for w in ("reassign", "rebalance", "reduce", "overload", "action", "earlier", "focus"))
    actions_out = info["suggested_actions"] if want_actions else []

    if settings.GROQ_API_KEY:
        try:
            from groq import Groq
            client = Groq(api_key=settings.GROQ_API_KEY)
            completion = client.chat.completions.create(
                model=settings.GROQ_MODEL,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": request.message},
                ],
                max_tokens=1024,
                temperature=0.25,
            )
            response_text = completion.choices[0].message.content
            return {
                "response": response_text,
                "sources": ["Live SQLite/SQLAlchemy DB", "CPM Critical Path", "Delay Prediction Engine", f"Groq ({settings.GROQ_MODEL})"],
                "suggested_actions": actions_out,
            }
        except Exception as e:
            print(f"[Groq error]: {e}")

    # Deterministic live-DB fallback if Groq unavailable
    if any(w in msg_lower for w in ("overload", "workload", "reassign", "rebalance")):
        lines = [f"• {w['emp'].name}: {w['util']}% ({len(w['active'])} active tasks)" for w in info["emp_workloads"]]
        resp = "**Live Team Workload Analysis:**\n\n" + "\n".join(lines)
        if actions_out:
            resp += f"\n\n**AI Recommendation (Approval Required):** {actions_out[0]['title']} — {actions_out[0]['reason']}"
    elif any(w in msg_lower for w in ("critical", "block", "path")):
        cp = ", ".join(info["cp_task_names"]) or "None computed yet"
        resp = f"**Critical Path Tasks:** {cp}\n\nAny delay on these zero-slack tasks directly delays project completion."
    else:
        risky_txt = "\n".join(
            f"• {t.name}: {int((t.delay_probability or 0)*100)}% delay risk ({_enum_val(t.status)})"
            for t in info["risky_tasks"]
        ) or "No predicted tasks yet."
        resp = f"**Live Project Summary ({info['active_proj']} active / {info['total_proj']} total):**\n\n{risky_txt}"

    return {
        "response": resp,
        "sources": ["Live database", "CPM Critical Path"],
        "suggested_actions": actions_out,
    }
