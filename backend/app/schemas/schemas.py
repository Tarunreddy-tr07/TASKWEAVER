from datetime import datetime
from typing import Optional, List, Dict, Any
from pydantic import BaseModel, EmailStr, Field


# ─── Auth ─────────────────────────────────────────────────────────────────

class UserCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(min_length=6, max_length=128)
    role: str = "member"


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    id: str
    name: str
    email: str
    role: str
    created_at: datetime

    class Config:
        from_attributes = True


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


# ─── Employee & Workload ──────────────────────────────────────────────────

class EmployeeOut(BaseModel):
    id: str
    name: str
    email: str
    department: Optional[str] = None
    role: Optional[str] = None
    skills: List[str] = []
    performance_score: float
    capacity_hours_per_week: int
    active_tasks: int = 0
    workload_percentage: float = 0.0

    class Config:
        from_attributes = True


class ProjectMemberCreate(BaseModel):
    employee_id: str


class ProjectMemberOut(BaseModel):
    id: str
    project_id: str
    employee_id: str
    employee_name: Optional[str] = None
    employee_role: Optional[str] = None
    department: Optional[str] = None
    joined_at: datetime


# ─── Project ──────────────────────────────────────────────────────────────

class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = ""
    status: str = "planning"
    priority: str = "medium"
    category: Optional[str] = ""
    manager_id: Optional[str] = None
    start_date: Optional[str] = None
    deadline: Optional[str] = None


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = None
    priority: Optional[str] = None
    category: Optional[str] = None
    manager_id: Optional[str] = None
    start_date: Optional[str] = None
    deadline: Optional[str] = None
    completion_percentage: Optional[float] = None
    is_archived: Optional[bool] = None


class ProjectOut(BaseModel):
    id: str
    name: str
    description: Optional[str]
    status: str
    priority: str
    category: Optional[str]
    manager_id: Optional[str]
    manager_name: Optional[str] = None
    start_date: Optional[datetime]
    deadline: Optional[datetime]
    completion_percentage: float
    total_tasks: int = 0
    completed_tasks: int = 0
    delayed_tasks: int = 0
    predicted_completion_date: Optional[datetime] = None
    predicted_delay_days: Optional[int] = 0
    risk_level: Optional[str] = None
    is_archived: bool = False
    team_members: List[str] = []
    created_at: datetime
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class ProjectListResponse(BaseModel):
    items: List[ProjectOut]
    total: int
    page: int
    page_size: int


# ─── Task & Dependencies ──────────────────────────────────────────────────

class TaskCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = ""
    project_id: str
    assigned_to: Optional[str] = None
    priority: str = "medium"
    status: str = "not_started"
    complexity: str = "medium"
    estimated_duration: int = Field(default=5, ge=1, le=365)
    start_date: Optional[str] = None
    deadline: Optional[str] = None
    completion_percentage: float = Field(default=0.0, ge=0.0, le=100.0)
    prerequisite_tasks: List[str] = []
    labels: List[str] = []
    subtasks: List[Dict[str, Any]] = []


class TaskUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    assigned_to: Optional[str] = None
    priority: Optional[str] = None
    status: Optional[str] = None
    complexity: Optional[str] = None
    estimated_duration: Optional[int] = Field(default=None, ge=1, le=365)
    actual_duration: Optional[int] = Field(default=None, ge=1, le=365)
    start_date: Optional[str] = None
    deadline: Optional[str] = None
    completion_percentage: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    prerequisite_tasks: Optional[List[str]] = None
    labels: Optional[List[str]] = None
    subtasks: Optional[List[Dict[str, Any]]] = None


class TaskOut(BaseModel):
    id: str
    name: str
    description: Optional[str]
    project_id: str
    project_name: Optional[str] = None
    assigned_to: Optional[str]
    assigned_name: Optional[str] = None
    priority: str
    status: str
    complexity: str
    estimated_duration: Optional[int]
    actual_duration: Optional[int]
    start_date: Optional[datetime]
    deadline: Optional[datetime]
    completion_percentage: float
    prerequisite_tasks: List[str] = []
    labels: List[str] = []
    subtasks: List[Dict[str, Any]] = []
    delay_probability: Optional[float] = None
    predicted_duration: Optional[int] = None
    risk_level: Optional[str] = None
    created_at: datetime
    updated_at: Optional[datetime]

    class Config:
        from_attributes = True


class TaskDependencyCreate(BaseModel):
    depends_on_task_id: str
    dependency_type: str = "finish_to_start"


class TaskDependencyOut(BaseModel):
    id: str
    task_id: str
    task_name: Optional[str] = None
    depends_on_task_id: str
    depends_on_task_name: Optional[str] = None
    dependency_type: str
    is_predicted: bool
    confidence: Optional[float] = None
    approved: bool
    reason: Optional[str] = None
    created_at: Optional[datetime] = None


# ─── Predictions ──────────────────────────────────────────────────────────

class PredictionOut(BaseModel):
    id: str
    task_id: str
    task_name: Optional[str] = None
    delay_probability: float
    predicted_duration: int
    confidence_score: float
    risk_level: str
    explanation: str
    feature_importance: dict
    created_at: datetime

    class Config:
        from_attributes = True


# ─── Simulation & Propagation ─────────────────────────────────────────────

class SimulationRequest(BaseModel):
    project_id: str
    task_id: str
    additional_delay_days: int = Field(ge=1, le=90)
    employee_reallocation: Optional[dict] = None


class AffectedTask(BaseModel):
    task_id: str
    task_name: str
    original_end_date: str
    new_end_date: str
    delay_days: int
    is_critical: bool


class SimulationResponse(BaseModel):
    id: str
    project_id: str
    task_id: str
    additional_delay_days: int
    original_completion_date: str
    simulated_completion_date: str
    total_project_delay: int
    affected_tasks: List[AffectedTask]
    critical_path_changes: List[str]
    created_at: datetime

    class Config:
        from_attributes = True


class PropagationRequest(BaseModel):
    task_id: str
    delay_days: int = Field(ge=1, le=90)


class PropagatedTask(BaseModel):
    task_id: str
    task_name: str
    delay_inherited: int
    new_start_date: str
    new_end_date: str
    depth: int
    is_critical: bool = False


class PropagationResponse(BaseModel):
    root_task_id: str
    root_task_name: str
    affected_tasks: List[PropagatedTask]
    total_delay_days: int
    project_impact_days: int
    critical_path_affected: bool
    critical_path_task_ids: List[str] = []


# ─── Dashboard ────────────────────────────────────────────────────────────

class KPIResponse(BaseModel):
    total_projects: int
    active_projects: int
    completed_tasks: int
    delayed_tasks: int
    high_risk_tasks: int
    on_time_completion_rate: float


# ─── Notifications ────────────────────────────────────────────────────────

class NotificationOut(BaseModel):
    id: str
    type: str
    title: str
    message: str
    task_id: Optional[str] = None
    project_id: Optional[str] = None
    read: bool
    created_at: datetime

    class Config:
        from_attributes = True


# ─── Assistant ────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    message: str
    context: Optional[dict] = None


class ChatResponse(BaseModel):
    response: str
    sources: List[str] = []
