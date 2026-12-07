from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.database.db import init_db
from app.api import (
    auth,
    projects,
    tasks,
    predictions,
    simulation,
    dashboard,
    assistant,
    employees,
    notifications,
    propagation,
    milestones,
    organizations,
    collaboration,
    health_risk,
    imports,
    reports,
    settings_api,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    await _seed_demo_data()
    yield


app = FastAPI(
    title=settings.APP_NAME,
    description="AI-powered Project Management Platform with Deep Learning",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    lifespan=lifespan,
)

# CORS — explicit origins and trusted deployment domains when credentials are enabled
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_origin_regex=settings.ALLOWED_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount routers under /api prefix
app.include_router(auth.router, prefix="/api")
app.include_router(projects.router, prefix="/api")
app.include_router(tasks.router, prefix="/api")
app.include_router(employees.router, prefix="/api")
app.include_router(predictions.router, prefix="/api")
app.include_router(simulation.router, prefix="/api")
app.include_router(propagation.router, prefix="/api")
app.include_router(dashboard.router, prefix="/api")
app.include_router(notifications.router, prefix="/api")
app.include_router(milestones.router, prefix="/api")
app.include_router(organizations.router, prefix="/api")
app.include_router(collaboration.router, prefix="/api")
app.include_router(health_risk.router, prefix="/api")
app.include_router(imports.router, prefix="/api")
app.include_router(reports.router, prefix="/api")
app.include_router(settings_api.router, prefix="/api")
app.include_router(assistant.router, prefix="/api")


async def _seed_demo_data():
    """Insert demo user and enrich starter data non-destructively if empty."""
    from app.database.db import AsyncSessionLocal
    from app.models.models import (
        User, Employee, Project, ProjectMember, Task, TaskDependency, Notification,
        Organization, Team, TeamMember,
    )
    from app.services.auth import hash_password
    from app.services.project_sync import sync_project_metrics
    from sqlalchemy import select, func
    import uuid
    from datetime import datetime

    async with AsyncSessionLocal() as db:
        result = await db.execute(select(User).where(User.email == "demo@taskweaver.app"))
        demo_user = result.scalar_one_or_none()
        if not demo_user:
            demo_user = User(
                id=str(uuid.uuid4()),
                name="Demo User",
                email="demo@taskweaver.app",
                hashed_password=hash_password("password123"),
                role="manager",
            )
            db.add(demo_user)
            await db.flush()

        emp_count = (await db.execute(select(func.count(Employee.id)))).scalar() or 0
        if emp_count == 0:
            emp_data = [
                {"name": "Emily Chen", "email": "emily@tw.app", "department": "Engineering", "role": "Senior Frontend Dev", "skills": ["React", "TypeScript", "UI"], "performance_score": 94.0},
                {"name": "James Lee", "email": "james@tw.app", "department": "Engineering", "role": "Backend Engineer", "skills": ["Python", "FastAPI", "Payments"], "performance_score": 87.0},
                {"name": "Sarah Kim", "email": "sarah@tw.app", "department": "Engineering", "role": "Full Stack Dev", "skills": ["APIs", "Auth", "Security"], "performance_score": 81.0},
                {"name": "Tom Parker", "email": "tom@tw.app", "department": "Data", "role": "Data Engineer", "skills": ["SQL", "ETL", "Search"], "performance_score": 91.0},
                {"name": "Carol Davis", "email": "carol@tw.app", "department": "Architecture", "role": "Solutions Architect", "skills": ["Cloud", "DevOps", "Architecture"], "performance_score": 96.0},
            ]
            for e in emp_data:
                db.add(Employee(id=str(uuid.uuid4()), **e))
            await db.flush()

        employees = (await db.execute(select(Employee).order_by(Employee.name))).scalars().all()
        proj_count = (await db.execute(select(func.count(Project.id)))).scalar() or 0
        if proj_count == 0 and employees:
            proj1 = Project(
                id=str(uuid.uuid4()),
                name="E-Commerce Platform Rebuild",
                description="Complete redesign of the customer-facing e-commerce platform.",
                status="active",
                priority="high",
                category="Web Development",
                manager_id=employees[0].id,
                start_date=datetime(2026, 9, 1),
                deadline=datetime(2026, 12, 1),
                completion_percentage=65.0,
            )
            db.add(proj1)
            await db.flush()

            t1 = Task(
                id=str(uuid.uuid4()), project_id=proj1.id, name="User Authentication Module",
                description="JWT-based authentication with refresh tokens.",
                status="completed", priority="high", complexity="medium", estimated_duration=7,
                start_date=datetime(2026, 9, 5), deadline=datetime(2026, 9, 15),
                completion_percentage=100.0, assigned_to=employees[0].id,
                delay_probability=0.08, predicted_duration=7, risk_level="low", prerequisite_tasks=[],
            )
            t2 = Task(
                id=str(uuid.uuid4()), project_id=proj1.id, name="Payment Gateway Integration",
                description="Stripe and webhook settlement processing.",
                status="blocked", priority="critical", complexity="high", estimated_duration=10,
                start_date=datetime(2026, 10, 1), deadline=datetime(2026, 11, 20),
                completion_percentage=30.0, assigned_to=employees[1].id,
                delay_probability=0.82, predicted_duration=14, risk_level="critical", prerequisite_tasks=[t1.id],
            )
            t3 = Task(
                id=str(uuid.uuid4()), project_id=proj1.id, name="Product Catalog API",
                description="RESTful catalog & search endpoints.",
                status="in_progress", priority="high", complexity="medium", estimated_duration=8,
                start_date=datetime(2026, 10, 1), deadline=datetime(2026, 11, 18),
                completion_percentage=65.0, assigned_to=employees[2].id if len(employees) > 2 else employees[1].id,
                delay_probability=0.42, predicted_duration=10, risk_level="moderate", prerequisite_tasks=[t1.id],
            )
            t4 = Task(
                id=str(uuid.uuid4()), project_id=proj1.id, name="Checkout Flow & Order Processing",
                description="End-to-end cart checkout integrating catalog and payment gateway.",
                status="not_started", priority="critical", complexity="high", estimated_duration=9,
                start_date=datetime(2026, 11, 1), deadline=datetime(2026, 11, 30),
                completion_percentage=0.0, assigned_to=employees[1].id,
                delay_probability=0.68, predicted_duration=12, risk_level="high", prerequisite_tasks=[t2.id, t3.id],
            )
            for t in (t1, t2, t3, t4):
                db.add(t)
            await db.flush()

            for emp in employees[:4]:
                db.add(ProjectMember(id=str(uuid.uuid4()), project_id=proj1.id, employee_id=emp.id))

        # Backfill TaskDependency rows from existing prerequisite_tasks JSON if empty
        dep_count = (await db.execute(select(func.count(TaskDependency.id)))).scalar() or 0
        if dep_count == 0:
            all_tasks = (await db.execute(select(Task))).scalars().all()
            for t in all_tasks:
                for pid in (t.prerequisite_tasks or []):
                    db.add(TaskDependency(
                        id=str(uuid.uuid4()),
                        task_id=t.id,
                        depends_on_task_id=pid,
                        dependency_type="finish_to_start",
                        is_predicted=False,
                        approved=True,
                    ))

        # Backfill starter Notification if none exist
        notif_count = (await db.execute(select(func.count(Notification.id)))).scalar() or 0
        if notif_count == 0:
            risky = (await db.execute(
                select(Task).where(Task.status.in_(["blocked", "delayed"])).limit(2)
            )).scalars().all()
            for t in risky:
                db.add(Notification(
                    id=str(uuid.uuid4()),
                    user_id=demo_user.id,
                    type="task_blocked",
                    title=f"Critical Bottleneck: {t.name}",
                    message=f"'{t.name}' is currently blocked. Downstream tasks on the critical path may be affected.",
                    task_id=t.id,
                    project_id=t.project_id,
                ))

        await db.flush()
        org_count = (await db.execute(select(func.count(Organization.id)))).scalar() or 0
        if org_count == 0:
            org = Organization(
                id=str(uuid.uuid4()),
                name="TaskWeaver Engineering",
                slug="taskweaver-engineering",
                created_by=demo_user.id,
            )
            db.add(org)
            await db.flush()
            demo_user.organization_id = org.id
            team = Team(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                name="Core Platform Team",
                description="Full-stack, data engineering, and architecture delivery squad.",
                lead_id=employees[0].id if employees else None,
            )
            db.add(team)
            await db.flush()
            for idx, emp in enumerate(employees):
                db.add(TeamMember(
                    id=str(uuid.uuid4()),
                    team_id=team.id,
                    employee_id=emp.id,
                    role="team_leader" if idx == 0 else "member",
                ))

        all_projs = (await db.execute(select(Project))).scalars().all()
        for p in all_projs:
            await sync_project_metrics(p.id, db)

        await db.commit()


@app.get("/api/health")
async def health():
    return {"status": "ok", "app": settings.APP_NAME, "version": "1.0.0"}
