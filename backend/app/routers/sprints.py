"""Sprint, Backlog Planning, Burn-down, and Sprint Retrospective routes."""

from datetime import date, datetime, timedelta, timezone
from typing import Literal, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import ensure_permission, get_current_user, has_permission, require_permission
from app.models import (
    Project,
    ProjectMember,
    RetroCard,
    RetroVote,
    Sprint,
    Task,
    TaskActivity,
    User,
)
from app.routers.projects import _get_visible_project_or_404
from app.routers.tasks import _attachment_counts_map, _serialize_task_card
from app.services.auth import log_audit, verify_csrf
from app.services.notifications import (
    dispatch_notification,
    notify_sprint_update,
    resolve_mentions,
    user_can_access_project,
)
from app.services.sanitize import sanitize_markdown

router = APIRouter(prefix="/api/v1", tags=["sprints"])

MAX_RETRO_VOTES_PER_SPRINT = 3
VALID_RETRO_COLUMNS = ("went_well", "to_improve", "action_item")


def utcnow() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class CreateSprintRequest(BaseModel):
    """Create a planned sprint inside a project (Project Lead or Club Admin)."""

    name: str
    goal: Optional[str] = None
    capacity_points: int = 20
    start_date: Optional[date] = None
    end_date: Optional[date] = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Sprint name cannot be empty.")
        return cleaned[:150]

    @field_validator("capacity_points")
    @classmethod
    def validate_capacity(cls, v: int) -> int:
        if v < 0 or v > 1000:
            raise ValueError("Capacity points must be between 0 and 1000.")
        return v


class UpdateSprintRequest(BaseModel):
    """Edit sprint fields (Project Lead or Club Admin)."""

    name: Optional[str] = None
    goal: Optional[str] = None
    capacity_points: Optional[int] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None

    @field_validator("capacity_points")
    @classmethod
    def validate_capacity(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and (v < 0 or v > 1000):
            raise ValueError("Capacity points must be between 0 and 1000.")
        return v


class CompleteSprintRequest(BaseModel):
    """Optional configuration when completing an active sprint."""

    move_unfinished_to_backlog: bool = True


class CreateRetroCardRequest(BaseModel):
    """Add a card to a sprint retrospective (content sanitized)."""

    column_type: Literal["went_well", "to_improve", "action_item"]
    content: str
    owner_id: Optional[int] = None

    @field_validator("content")
    @classmethod
    def validate_content(cls, v: str) -> str:
        cleaned = sanitize_markdown(v).strip()
        if not cleaned:
            raise ValueError("Retro card content cannot be empty.")
        return cleaned[:1000]


def _get_project_role(project: Project, user: User) -> Optional[str]:
    if user.role.name == "club_admin":
        return "club_admin"
    pm = next((m for m in project.members if m.user_id == user.id), None)
    return pm.project_role if pm else None


def _require_sprint_manager(project: Project, user: User) -> None:
    role = _get_project_role(project, user)
    if role not in ("club_admin", "project_lead"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Project Leads of this project or Club Admins can manage sprints and finish retros.",
        )


def _require_sprint_planner(project: Project, user: User) -> None:
    role = _get_project_role(project, user)
    if role not in ("club_admin", "project_lead", "maintainer"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Maintainer role or higher is required to move tasks into or out of a sprint.",
        )


def _require_retro_participant(project: Project, user: User) -> None:
    role = _get_project_role(project, user)
    if role is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only members of this project can participate in its retrospective.",
        )


def _get_visible_sprint_or_404(db: DbSession, sprint_id: int, user: User) -> tuple[Sprint, Project]:
    # Project roles add sprint rights, but only when the portal role can view sprints
    ensure_permission(db, user, "sprints", "view")
    sprint = db.scalar(select(Sprint).where(Sprint.id == sprint_id))
    if sprint is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sprint not found.")
    project = _get_visible_project_or_404(db, sprint.project_id, user)
    return sprint, project


def _load_project_tasks(db: DbSession, project_id: int, *, sprint_id: Optional[int], in_sprint: bool) -> list[Task]:
    stmt = (
        select(Task)
        .options(
            joinedload(Task.assignee),
            joinedload(Task.labels),
            joinedload(Task.subtasks),
            joinedload(Task.comments),
        )
        .where(Task.project_id == project_id)
    )
    if in_sprint:
        stmt = stmt.where(Task.sprint_id == sprint_id)
    else:
        stmt = stmt.where(Task.sprint_id.is_(None))
    return db.scalars(stmt.order_by(Task.position.asc(), Task.id.asc())).unique().all()


def _compute_burndown(sprint: Sprint, sprint_tasks: list[Task]) -> dict:
    """Compute day-by-day ideal vs remaining work from Task.completed_at timestamps."""
    start = sprint.start_date or (
        sprint.started_at.date() if sprint.started_at else sprint.created_at.date()
    )
    end = sprint.end_date or (start + timedelta(days=14))
    if end < start:
        end = start

    # Limit chart horizon cleanly if extreme range given
    total_days = min(90, (end - start).days + 1)
    days = [start + timedelta(days=i) for i in range(total_days)]

    use_points = any((t.story_points or 0) > 0 for t in sprint_tasks)
    unit = "pts" if use_points else "tasks"

    def _weight(t: Task) -> int:
        return (t.story_points or 0) if use_points else 1

    total_scope = sum(_weight(t) for t in sprint_tasks)
    completed_now = sum(_weight(t) for t in sprint_tasks if t.status == "done")
    today = datetime.now(timezone.utc).date()

    # Completed sprints stop plotting remaining at completion date if within range
    if sprint.status == "completed" and sprint.completed_at is not None:
        eval_cutoff = min(days[-1], max(days[0], sprint.completed_at.date()))
    else:
        eval_cutoff = min(days[-1], today)

    num_spans = max(1, len(days) - 1)
    series = []
    for idx, day_d in enumerate(days):
        ideal = round(total_scope * (num_spans - idx) / num_spans, 2) if len(days) > 1 else 0.0
        if sprint.status == "planned" and today < start and idx > 0:
            remaining = None
        elif day_d <= eval_cutoff or (idx == 0 and today < start):
            done_by_day = sum(
                _weight(t)
                for t in sprint_tasks
                if t.status == "done" and t.completed_at is not None and t.completed_at.date() <= day_d
            )
            remaining = max(0, total_scope - done_by_day)
        else:
            remaining = None

        series.append(
            {
                "date": day_d.isoformat(),
                "label": day_d.strftime("%b %d").replace(" 0", " "),
                "ideal": ideal,
                "remaining": remaining,
            }
        )

    return {
        "unit": unit,
        "start_date": start.isoformat(),
        "end_date": days[-1].isoformat(),
        "total_scope": total_scope,
        "completed_scope": completed_now,
        "remaining_scope": max(0, total_scope - completed_now),
        "capacity_points": sprint.capacity_points,
        "points_committed": sum((t.story_points or 0) for t in sprint_tasks),
        "points_done": sum((t.story_points or 0) for t in sprint_tasks if t.status == "done"),
        "tasks_total": len(sprint_tasks),
        "tasks_done": sum(1 for t in sprint_tasks if t.status == "done"),
        "series": series,
    }


def _sprint_capabilities(project: Project, user: User) -> dict:
    role = _get_project_role(project, user)
    return {
        "can_manage_sprint": role in ("club_admin", "project_lead"),
        "can_assign_tasks": role in ("club_admin", "project_lead", "maintainer"),
        "can_participate_retro": role is not None,
        "can_finish_retro": role in ("club_admin", "project_lead"),
    }


def _serialize_sprint_summary(sprint: Sprint, project: Project, user: User, *, tasks: Optional[list[Task]] = None) -> dict:
    sprint_tasks = tasks if tasks is not None else sprint.tasks
    tasks_total = len(sprint_tasks)
    tasks_done = sum(1 for t in sprint_tasks if t.status == "done")
    points_total = sum((t.story_points or 0) for t in sprint_tasks)
    points_done = sum((t.story_points or 0) for t in sprint_tasks if t.status == "done")
    return {
        "id": sprint.id,
        "public_id": sprint.public_id,
        "project_id": sprint.project_id,
        "project_key": project.key,
        "project_name": project.name,
        "name": sprint.name,
        "goal": sprint.goal or "",
        "status": sprint.status,
        "capacity_points": sprint.capacity_points,
        "start_date": sprint.start_date.isoformat() if sprint.start_date else None,
        "end_date": sprint.end_date.isoformat() if sprint.end_date else None,
        "started_at": sprint.started_at.isoformat() if sprint.started_at else None,
        "completed_at": sprint.completed_at.isoformat() if sprint.completed_at else None,
        "retro_finished": sprint.retro_finished_at is not None,
        "retro_finished_at": sprint.retro_finished_at.isoformat() if sprint.retro_finished_at else None,
        "tasks_total": tasks_total,
        "tasks_done": tasks_done,
        "points_total": points_total,
        "points_done": points_done,
        "capabilities": _sprint_capabilities(project, user),
    }


def _serialize_task_lists(
    db: DbSession, user: User, sprint_tasks: list[Task], backlog_tasks: list[Task]
) -> dict[str, list[dict]]:
    """Return sprint and backlog task cards, or empty lists if the user cannot view tasks."""
    if not has_permission(db, user, "tasks", "view"):
        return {"sprint_tasks": [], "backlog_tasks": []}
    counts = _attachment_counts_map(db, [t.id for t in sprint_tasks + backlog_tasks])
    return {
        "sprint_tasks": [_serialize_task_card(t, attachments_count=counts.get(t.id, 0)) for t in sprint_tasks],
        "backlog_tasks": [_serialize_task_card(t, attachments_count=counts.get(t.id, 0)) for t in backlog_tasks],
    }


def _serialize_planning_bundle(db: DbSession, sprint: Sprint, project: Project, user: User) -> dict:
    sprint_tasks = _load_project_tasks(db, project.id, sprint_id=sprint.id, in_sprint=True)
    backlog_tasks = _load_project_tasks(db, project.id, sprint_id=None, in_sprint=False)
    task_cards = _serialize_task_lists(db, user, sprint_tasks, backlog_tasks)

    return {
        "sprint": _serialize_sprint_summary(sprint, project, user, tasks=sprint_tasks),
        "project": {
            "id": project.id,
            "key": project.key,
            "name": project.name,
            "visibility": project.visibility,
            "status": project.status,
        },
        **task_cards,
        "burndown": _compute_burndown(sprint, sprint_tasks),
        "capabilities": _sprint_capabilities(project, user),
    }


def _serialize_retro_state(db: DbSession, sprint: Sprint, project: Project, user: User) -> dict:
    cards = db.scalars(
        select(RetroCard)
        .options(
            joinedload(RetroCard.author),
            joinedload(RetroCard.owner),
            joinedload(RetroCard.votes),
        )
        .where(RetroCard.sprint_id == sprint.id)
        .order_by(RetroCard.created_at.asc(), RetroCard.id.asc())
    ).unique().all()

    user_votes_used = sum(
        1 for c in cards if any(v.user_id == user.id for v in c.votes)
    )
    is_finished = sprint.retro_finished_at is not None
    role = _get_project_role(project, user)
    caps = _sprint_capabilities(project, user)

    serialized_cards = []
    for c in cards:
        user_voted = any(v.user_id == user.id for v in c.votes)
        can_delete = (not is_finished) and (
            role in ("club_admin", "project_lead", "maintainer") or c.author_id == user.id
        )
        serialized_cards.append(
            {
                "id": c.id,
                "sprint_id": c.sprint_id,
                "column_type": c.column_type,
                "content": c.content,
                "author_id": c.author_id,
                "author_name": c.author.full_name if c.author else "Former Member",
                "owner_id": c.owner_id,
                "owner_name": c.owner.full_name if c.owner else None,
                "votes_count": len(c.votes),
                "user_voted": user_voted,
                "can_delete": can_delete,
                "created_at": c.created_at.isoformat() if c.created_at else None,
            }
        )

    finished_by_name = None
    if sprint.retro_finished_by_id:
        finisher = db.get(User, sprint.retro_finished_by_id)
        finished_by_name = finisher.full_name if finisher else None

    return {
        "sprint": _serialize_sprint_summary(sprint, project, user),
        "project": {
            "id": project.id,
            "key": project.key,
            "name": project.name,
            "members": [
                {
                    "user_id": m.user_id,
                    "full_name": m.user.full_name if m.user else "",
                    "project_role": m.project_role,
                }
                for m in project.members
            ],
        },
        "cards": serialized_cards,
        "max_votes": MAX_RETRO_VOTES_PER_SPRINT,
        "votes_used": user_votes_used,
        "votes_remaining": max(0, MAX_RETRO_VOTES_PER_SPRINT - user_votes_used),
        "is_finished": is_finished,
        "retro_finished_at": sprint.retro_finished_at.isoformat() if sprint.retro_finished_at else None,
        "retro_finished_by_name": finished_by_name,
        "capabilities": caps,
    }


@router.get("/sprints")
def list_sprints(
    project_id: Optional[int] = None,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("sprints", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List sprints across visible projects (404 if requesting an invisible invite_only project)."""
    if project_id is not None:
        filtered_proj = _get_visible_project_or_404(db, project_id, user)
        visible_projects = [filtered_proj]
    else:
        stmt = select(Project).options(joinedload(Project.members))
        if user.role.name != "club_admin":
            member_proj_ids = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)
            stmt = stmt.where(
                Project.status != "draft",
                or_(Project.visibility == "club_wide", Project.id.in_(member_proj_ids)),
            )
        visible_projects = db.scalars(stmt.order_by(Project.name.asc())).unique().all()

    proj_map = {p.id: p for p in visible_projects}
    sprints = []
    if proj_map:
        raw_sprints = (
            db.scalars(
                select(Sprint)
                .options(joinedload(Sprint.tasks))
                .where(Sprint.project_id.in_(list(proj_map.keys())))
                .order_by(Sprint.created_at.desc(), Sprint.id.desc())
            )
            .unique()
            .all()
        )
        for s in raw_sprints:
            proj = proj_map[s.project_id]
            sprints.append(_serialize_sprint_summary(s, proj, user))

    manageable_projects = [
        {"id": p.id, "key": p.key, "name": p.name, "default_sprint_weeks": p.default_sprint_weeks}
        for p in visible_projects
        if p.status != "archived" and _get_project_role(p, user) in ("club_admin", "project_lead")
    ]

    return {
        "items": sprints,
        "active": [s for s in sprints if s["status"] == "active"],
        "planned": [s for s in sprints if s["status"] == "planned"],
        "completed": [s for s in sprints if s["status"] in ("completed", "archived")],
        "projects": [{"id": p.id, "key": p.key, "name": p.name} for p in visible_projects],
        "manageable_projects": manageable_projects,
    }


@router.post("/projects/{project_id}/sprints", status_code=status.HTTP_201_CREATED)
def create_sprint(
    project_id: int,
    payload: CreateSprintRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Create a planned sprint (Project Lead of this project or Club Admin only)."""
    verify_csrf(request)
    ensure_permission(db, user, "sprints", "view")
    project = _get_visible_project_or_404(db, project_id, user)
    _require_sprint_manager(project, user)

    if payload.start_date and payload.end_date and payload.end_date < payload.start_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="End date must be on or after start date.",
        )

    sprint = Sprint(
        public_id=f"TMP-{uuid.uuid4().hex}",
        project_id=project.id,
        name=payload.name,
        goal=(payload.goal or "").strip() or None,
        status="planned",
        capacity_points=payload.capacity_points,
        start_date=payload.start_date,
        end_date=payload.end_date,
        created_by_id=user.id,
    )
    db.add(sprint)
    db.flush()
    sprint.public_id = f"SPR-{sprint.id}"

    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Sprint Created",
        target_ref=f"{sprint.public_id} · {sprint.name}",
        summary=f"Created sprint {sprint.public_id} ({sprint.name}) in {project.key}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return _serialize_planning_bundle(db, sprint, project, user)


@router.get("/projects/{project_id}/planning")
def get_project_planning(
    project_id: int,
    sprint_id: Optional[int] = None,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("sprints", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Project Backlog tab payload reusing the Sprint Detail & Planning panel."""
    project = _get_visible_project_or_404(db, project_id, user)
    sprints = (
        db.scalars(
            select(Sprint)
            .options(joinedload(Sprint.tasks))
            .where(Sprint.project_id == project.id)
            .order_by(Sprint.created_at.desc(), Sprint.id.desc())
        )
        .unique()
        .all()
    )

    selected = None
    if sprint_id is not None:
        selected = next((s for s in sprints if s.id == sprint_id), None)
        if selected is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sprint not found.")
    else:
        selected = (
            next((s for s in sprints if s.status == "active"), None)
            or next((s for s in sprints if s.status == "planned"), None)
            or (sprints[0] if sprints else None)
        )

    backlog_tasks = _load_project_tasks(db, project.id, sprint_id=None, in_sprint=False)
    sprint_tasks = (
        _load_project_tasks(db, project.id, sprint_id=selected.id, in_sprint=True)
        if selected is not None
        else []
    )
    task_cards = _serialize_task_lists(db, user, sprint_tasks, backlog_tasks)

    return {
        "project": {
            "id": project.id,
            "key": project.key,
            "name": project.name,
            "visibility": project.visibility,
            "status": project.status,
            "default_sprint_weeks": project.default_sprint_weeks,
        },
        "sprints": [_serialize_sprint_summary(s, project, user) for s in sprints],
        "selected_sprint": (
            _serialize_sprint_summary(selected, project, user, tasks=sprint_tasks)
            if selected is not None
            else None
        ),
        **task_cards,
        "burndown": _compute_burndown(selected, sprint_tasks) if selected is not None else None,
        "capabilities": _sprint_capabilities(project, user),
    }


@router.get("/sprints/{sprint_id}")
def get_sprint_detail(
    sprint_id: int,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("sprints", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Return Sprint Detail, Planning (sprint + backlog tasks), and Burn-down chart data."""
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    return _serialize_planning_bundle(db, sprint, project, user)


@router.patch("/sprints/{sprint_id}")
def update_sprint(
    sprint_id: int,
    payload: UpdateSprintRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Edit sprint details (Project Lead or Club Admin only)."""
    verify_csrf(request)
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    _require_sprint_manager(project, user)

    if sprint.status in ("completed", "archived"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Completed sprints cannot be edited.",
        )

    if payload.name is not None:
        cleaned = payload.name.strip()
        if not cleaned:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Sprint name cannot be empty.")
        sprint.name = cleaned[:150]
    if "goal" in payload.model_fields_set:
        sprint.goal = (payload.goal or "").strip() or None
    if payload.capacity_points is not None:
        sprint.capacity_points = payload.capacity_points
    if "start_date" in payload.model_fields_set:
        sprint.start_date = payload.start_date
    if "end_date" in payload.model_fields_set:
        sprint.end_date = payload.end_date

    if sprint.start_date and sprint.end_date and sprint.end_date < sprint.start_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="End date must be on or after start date.",
        )

    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Sprint Updated",
        target_ref=f"{sprint.public_id} · {sprint.name}",
        summary=f"Updated sprint {sprint.public_id} in {project.key}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return _serialize_planning_bundle(db, sprint, project, user)


@router.post("/sprints/{sprint_id}/start")
def start_sprint(
    sprint_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Start a planned sprint (enforces at most one active sprint per project)."""
    verify_csrf(request)
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    _require_sprint_manager(project, user)

    if sprint.status != "planned":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only planned sprints can be started.",
        )

    existing_active = db.scalar(
        select(Sprint).where(
            Sprint.project_id == project.id,
            Sprint.status == "active",
            Sprint.id != sprint.id,
        )
    )
    if existing_active is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Project {project.key} already has an active sprint ({existing_active.name}). Complete it first.",
        )

    now = utcnow()
    sprint.status = "active"
    sprint.started_at = now
    if sprint.start_date is None:
        sprint.start_date = now.date()
    if sprint.end_date is None:
        sprint.end_date = sprint.start_date + timedelta(days=project.default_sprint_weeks * 7)

    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Sprint Started",
        target_ref=f"{sprint.public_id} · {sprint.name}",
        summary=f"Started sprint {sprint.public_id} in {project.key}",
        ip_address=request.client.host if request.client else None,
    )
    notify_sprint_update(db, sprint=sprint, project=project, actor=user, event_verb="started")
    db.commit()
    return _serialize_planning_bundle(db, sprint, project, user)


@router.post("/sprints/{sprint_id}/complete")
def complete_sprint(
    sprint_id: int,
    request: Request,
    payload: CompleteSprintRequest = CompleteSprintRequest(),
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Complete an active sprint (Project Lead or Club Admin only)."""
    verify_csrf(request)
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    _require_sprint_manager(project, user)

    if sprint.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only active sprints can be completed.",
        )

    now = utcnow()
    sprint.status = "completed"
    sprint.completed_at = now

    if payload.move_unfinished_to_backlog:
        unfinished = db.scalars(
            select(Task).where(Task.sprint_id == sprint.id, Task.status != "done")
        ).all()
        for t in unfinished:
            t.sprint_id = None
            db.add(
                TaskActivity(
                    task_id=t.id,
                    actor_id=user.id,
                    actor_label=user.full_name,
                    summary=f"returned unfinished task from completed sprint {sprint.name} to backlog",
                )
            )

    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Sprint Completed",
        target_ref=f"{sprint.public_id} · {sprint.name}",
        summary=f"Completed sprint {sprint.public_id} in {project.key}",
        ip_address=request.client.host if request.client else None,
    )
    notify_sprint_update(db, sprint=sprint, project=project, actor=user, event_verb="completed")
    db.commit()
    return _serialize_planning_bundle(db, sprint, project, user)


@router.post("/sprints/{sprint_id}/tasks/{task_id}")
def add_task_to_sprint(
    sprint_id: int,
    task_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Move a task into a sprint (requires Maintainer, Project Lead, or Club Admin)."""
    verify_csrf(request)
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    ensure_permission(db, user, "tasks", "view")
    _require_sprint_planner(project, user)

    if sprint.status in ("completed", "archived"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot add tasks to a completed sprint.",
        )

    task = db.get(Task, task_id)
    if task is None or task.project_id != project.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found in this project.",
        )

    if task.sprint_id != sprint.id:
        task.sprint_id = sprint.id
        if task.status == "backlog":
            task.status = "todo"
        db.add(
            TaskActivity(
                task_id=task.id,
                actor_id=user.id,
                actor_label=user.full_name,
                summary=f"added task to sprint {sprint.name}",
            )
        )
        db.commit()

    return _serialize_planning_bundle(db, sprint, project, user)


@router.delete("/sprints/{sprint_id}/tasks/{task_id}")
def remove_task_from_sprint(
    sprint_id: int,
    task_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Move a task out of a sprint back to backlog (requires Maintainer or above)."""
    verify_csrf(request)
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    ensure_permission(db, user, "tasks", "view")
    _require_sprint_planner(project, user)

    if sprint.status in ("completed", "archived"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot modify tasks on a completed sprint.",
        )

    task = db.get(Task, task_id)
    if task is None or task.project_id != project.id or task.sprint_id != sprint.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task is not in this sprint.",
        )

    task.sprint_id = None
    db.add(
        TaskActivity(
            task_id=task.id,
            actor_id=user.id,
            actor_label=user.full_name,
            summary=f"removed task from sprint {sprint.name} to backlog",
        )
    )
    db.commit()
    return _serialize_planning_bundle(db, sprint, project, user)


# ---------------- SPRINT RETROSPECTIVE ROUTES ---------------- #


@router.get("/sprints/{sprint_id}/retro")
def get_sprint_retro(
    sprint_id: int,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("sprints", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Fetch retrospective board and caller vote quota (404 for non-member of invite_only project)."""
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    return _serialize_retro_state(db, sprint, project, user)


@router.post("/sprints/{sprint_id}/retro/cards", status_code=status.HTTP_201_CREATED)
def add_retro_card(
    sprint_id: int,
    payload: CreateRetroCardRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Add a sanitized retro card (any project member or Club Admin; blocked once finished)."""
    verify_csrf(request)
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    _require_retro_participant(project, user)

    if sprint.retro_finished_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This retrospective has been finished and is read-only.",
        )

    if payload.owner_id is not None:
        is_project_member = any(m.user_id == payload.owner_id for m in project.members)
        if not is_project_member:
            owner_user = db.get(User, payload.owner_id)
            if owner_user is None or owner_user.role.name != "club_admin":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Action item owner must be a member of the project.",
                )

    card = RetroCard(
        sprint_id=sprint.id,
        author_id=user.id,
        column_type=payload.column_type,
        content=payload.content,
        owner_id=payload.owner_id,
    )
    db.add(card)
    for mentioned in resolve_mentions(db, payload.content):
        if user_can_access_project(project, mentioned):
            dispatch_notification(
                db,
                recipient=mentioned,
                actor=user,
                category="mention",
                title=f"{user.full_name} mentioned you in {sprint.name} Retrospective",
                target_url=f"/sprints/{sprint.id}/retro",
                email_subject=f"[{project.key}] Mention in {sprint.name} Retrospective",
            )
    db.commit()
    return _serialize_retro_state(db, sprint, project, user)


@router.delete("/sprints/retro/cards/{card_id}")
def delete_retro_card(
    card_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Delete a retro card while retro is open (card author, Maintainer+, or Club Admin)."""
    verify_csrf(request)
    card = db.get(RetroCard, card_id)
    if card is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Retro card not found.")
    sprint, project = _get_visible_sprint_or_404(db, card.sprint_id, user)

    if sprint.retro_finished_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This retrospective has been finished and is read-only.",
        )

    role = _get_project_role(project, user)
    if role not in ("club_admin", "project_lead", "maintainer") and card.author_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own retro cards.",
        )

    db.delete(card)
    db.commit()
    return _serialize_retro_state(db, sprint, project, user)


@router.post("/sprints/retro/cards/{card_id}/vote")
def vote_retro_card(
    card_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Cast 1 vote on a retro card (max 3 votes per user per sprint, max 1 vote per card)."""
    verify_csrf(request)
    card = db.get(RetroCard, card_id)
    if card is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Retro card not found.")
    sprint, project = _get_visible_sprint_or_404(db, card.sprint_id, user)
    _require_retro_participant(project, user)

    if sprint.retro_finished_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This retrospective has been finished and is read-only.",
        )

    existing = db.get(RetroVote, (card.id, user.id))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already voted for this card.",
        )

    votes_in_sprint = (
        db.scalar(
            select(func.count(RetroVote.card_id))
            .join(RetroCard, RetroVote.card_id == RetroCard.id)
            .where(RetroCard.sprint_id == sprint.id, RetroVote.user_id == user.id)
        )
        or 0
    )
    if votes_in_sprint >= MAX_RETRO_VOTES_PER_SPRINT:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Maximum of {MAX_RETRO_VOTES_PER_SPRINT} votes per person per sprint reached.",
        )

    db.add(RetroVote(card_id=card.id, user_id=user.id))
    db.commit()
    return _serialize_retro_state(db, sprint, project, user)


@router.delete("/sprints/retro/cards/{card_id}/vote")
def unvote_retro_card(
    card_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Remove the caller's vote from a retro card while retro is open."""
    verify_csrf(request)
    card = db.get(RetroCard, card_id)
    if card is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Retro card not found.")
    sprint, project = _get_visible_sprint_or_404(db, card.sprint_id, user)
    _require_retro_participant(project, user)

    if sprint.retro_finished_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This retrospective has been finished and is read-only.",
        )

    existing = db.get(RetroVote, (card.id, user.id))
    if existing is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Vote not found.")

    db.delete(existing)
    db.commit()
    return _serialize_retro_state(db, sprint, project, user)


@router.post("/sprints/{sprint_id}/retro/finish")
def finish_sprint_retro(
    sprint_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Finish a sprint retrospective, locking it read-only (Project Lead or Club Admin only)."""
    verify_csrf(request)
    sprint, project = _get_visible_sprint_or_404(db, sprint_id, user)
    _require_sprint_manager(project, user)

    if sprint.retro_finished_at is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Retrospective is already finished.",
        )

    sprint.retro_finished_at = utcnow()
    sprint.retro_finished_by_id = user.id
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Retrospective Finished",
        target_ref=f"{sprint.public_id} · {sprint.name}",
        summary=f"Finished retrospective for {sprint.public_id} in {project.key}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return _serialize_retro_state(db, sprint, project, user)
