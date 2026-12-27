"""Project Board and Task routes: visibility, additive project roles, safe keys, drag/drop, XSS sanitization."""

from datetime import date, datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, field_validator
from sqlalchemy import exists, func, or_, select, update
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import ensure_permission, get_current_user, require_permission
from app.models import (
    Attachment,
    Project,
    ProjectLabel,
    ProjectMember,
    Task,
    TaskActivity,
    TaskComment,
    TaskLabel,
    TaskSubtask,
    User,
)
from app.routers.projects import _get_visible_project_or_404
from app.services.attachments import (
    delete_entity_attachments,
    list_entity_attachments,
    read_upload_bounded,
    store_attachment_bytes,
)
from app.services.auth import log_audit, verify_csrf
from app.services.notifications import notify_task_assigned, notify_task_mentions
from app.services.sanitize import sanitize_markdown

router = APIRouter(prefix="/api/v1", tags=["tasks"])

VALID_STATUSES = ("backlog", "todo", "in_progress", "in_review", "done")
VALID_PRIORITIES = ("high", "medium", "low")
STATUS_LABELS = {
    "backlog": "Backlog",
    "todo": "To Do",
    "in_progress": "In Progress",
    "in_review": "In Review",
    "done": "Done",
}


def _check_story_points(v: Optional[int]) -> Optional[int]:
    if v is not None and (v < 0 or v > 100):
        raise ValueError("Story points must be between 0 and 100.")
    return v


class CreateTaskRequest(BaseModel):
    """Create a task inside a project."""

    title: str
    description_md: Optional[str] = None
    status: str = "todo"
    priority: Literal["high", "medium", "low"] = "medium"
    assignee_id: Optional[int] = None
    label_ids: list[int] = []
    due_date: Optional[date] = None
    story_points: Optional[int] = None

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Task title cannot be empty.")
        return cleaned[:200]

    @field_validator("status")
    @classmethod
    def validate_status(cls, v: str) -> str:
        if v not in VALID_STATUSES:
            raise ValueError(f"Invalid task status '{v}'. Must be one of: {', '.join(VALID_STATUSES)}")
        return v

    @field_validator("story_points")
    @classmethod
    def validate_points(cls, v: Optional[int]) -> Optional[int]:
        return _check_story_points(v)


class UpdateTaskRequest(BaseModel):
    """Edit fields on an existing task."""

    title: Optional[str] = None
    description_md: Optional[str] = None
    status: Optional[str] = None
    priority: Optional[Literal["high", "medium", "low"]] = None
    assignee_id: Optional[int] = None
    label_ids: Optional[list[int]] = None
    due_date: Optional[date] = None
    story_points: Optional[int] = None

    @field_validator("status")
    @classmethod
    def validate_status(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and v not in VALID_STATUSES:
            raise ValueError(f"Invalid task status '{v}'. Must be one of: {', '.join(VALID_STATUSES)}")
        return v

    @field_validator("story_points")
    @classmethod
    def validate_points(cls, v: Optional[int]) -> Optional[int]:
        return _check_story_points(v)


class MoveTaskRequest(BaseModel):
    """Drag-and-drop task move payload.

    Filtered boards only see some tasks, so they place a card next to a neighbour
    (`before_task_id` or `after_task_id`) instead of by index. With no placement,
    or if the neighbour has left the column, the task goes to the end.
    """

    status: str
    position: Optional[int] = None
    before_task_id: Optional[int] = None
    after_task_id: Optional[int] = None

    @field_validator("status")
    @classmethod
    def validate_status(cls, v: str) -> str:
        if v not in VALID_STATUSES:
            raise ValueError(f"Invalid task status '{v}'. Must be one of: {', '.join(VALID_STATUSES)}")
        return v

    @field_validator("position")
    @classmethod
    def validate_position(cls, v: Optional[int]) -> Optional[int]:
        return None if v is None else max(0, v)


class CreateSubtaskRequest(BaseModel):
    """Add a subtask checklist item."""

    title: str

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        cleaned = sanitize_markdown(v).strip()
        if not cleaned:
            raise ValueError("Subtask title cannot be empty.")
        return cleaned[:250]


class UpdateSubtaskRequest(BaseModel):
    """Toggle or rename a subtask."""

    is_completed: Optional[bool] = None
    title: Optional[str] = None


class CreateCommentRequest(BaseModel):
    """Post a sanitized markdown comment on a task."""

    body_md: str

    @field_validator("body_md")
    @classmethod
    def validate_body(cls, v: str) -> str:
        cleaned = sanitize_markdown(v).strip()
        if not cleaned:
            raise ValueError("Comment cannot be empty.")
        return cleaned


def _get_capabilities(project: Project, user: User) -> dict[str, bool]:
    if user.role.name == "club_admin":
        return {
            "can_view": True,
            "can_create": True,
            "can_edit": True,
            "can_delete": True,
            "can_comment": True,
            "can_subtask": True,
            "can_upload": True,
        }
    pm = next((m for m in project.members if m.user_id == user.id), None)
    role = pm.project_role if pm else None
    if role in ("project_lead", "maintainer"):
        return {
            "can_view": True,
            "can_create": True,
            "can_edit": True,
            "can_delete": True,
            "can_comment": True,
            "can_subtask": True,
            "can_upload": True,
        }
    if role == "contributor":
        return {
            "can_view": True,
            "can_create": True,
            "can_edit": True,
            "can_delete": False,
            "can_comment": True,
            "can_subtask": True,
            "can_upload": True,
        }
    # Plain Member on a club_wide project: view-only
    return {
        "can_view": True,
        "can_create": False,
        "can_edit": False,
        "can_delete": False,
        "can_comment": False,
        "can_subtask": False,
        "can_upload": False,
    }


def _require_project_task_action(db: DbSession, project_id: int, user: User, action: str) -> Project:
    # Project roles add create/edit/delete rights, but only when the portal role can view tasks
    ensure_permission(db, user, "tasks", "view")
    project = _get_visible_project_or_404(db, project_id, user)
    caps = _get_capabilities(project, user)
    cap_key = f"can_{action}"
    if not caps.get(cap_key, False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Your project role does not allow '{action}' on tasks.",
        )
    return project


def _load_task(db: DbSession, task_id: int) -> Optional[Task]:
    return db.scalar(
        select(Task)
        .options(
            joinedload(Task.reporter),
            joinedload(Task.assignee),
            joinedload(Task.labels),
            joinedload(Task.subtasks),
            joinedload(Task.comments).joinedload(TaskComment.author),
            joinedload(Task.activities),
        )
        .where(Task.id == task_id)
    )


def _require_task_with_action(
    db: DbSession, task_id: int, user: User, action: str
) -> tuple[Task, Project]:
    ensure_permission(db, user, "tasks", "view")
    task = _load_task(db, task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    project = _get_visible_project_or_404(db, task.project_id, user)
    if action != "view":
        caps = _get_capabilities(project, user)
        if not caps.get(f"can_{action}", False):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Your project role does not allow '{action}' on tasks.",
            )
    return task, project


def _validate_assignee(project: Project, assignee_id: Optional[int]) -> Optional[User]:
    if assignee_id is None:
        return None
    pm = next((m for m in project.members if m.user_id == assignee_id), None)
    if pm is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Assignee must be a member of the project.",
        )
    return pm.user


def _record_task_activity(db: DbSession, task_id: int, user: User, summary: str) -> None:
    db.add(
        TaskActivity(
            task_id=task_id,
            actor_id=user.id,
            actor_label=user.full_name,
            summary=summary,
        )
    )


def _can_delete_task_attachment(attachment: Attachment, project: Project, user: User) -> bool:
    if user.role.name == "club_admin":
        return True
    pm = next((m for m in project.members if m.user_id == user.id), None)
    role = pm.project_role if pm else None
    if role in ("project_lead", "maintainer"):
        return True
    return role == "contributor" and attachment.uploader_id == user.id


def _serialize_attachment(attachment: Attachment, project: Project, user: User) -> dict:
    return {
        "id": attachment.id,
        "original_filename": attachment.original_filename,
        "mime_type": attachment.mime_type,
        "size_bytes": attachment.size_bytes,
        "uploader_id": attachment.uploader_id,
        "uploader_name": attachment.uploader.full_name if attachment.uploader else "Former Member",
        "created_at": attachment.created_at.isoformat() if attachment.created_at else None,
        "can_delete": _can_delete_task_attachment(attachment, project, user),
        "download_url": f"/api/v1/attachments/{attachment.id}",
    }


def _attachment_counts_map(db: DbSession, task_ids: list[int]) -> dict[int, int]:
    if not task_ids:
        return {}
    rows = db.execute(
        select(Attachment.entity_id, func.count(Attachment.id))
        .where(Attachment.entity_type == "task", Attachment.entity_id.in_(task_ids))
        .group_by(Attachment.entity_id)
    ).all()
    return {row[0]: row[1] for row in rows}


def _serialize_task_card(task: Task, attachments_count: int = 0) -> dict:
    done_subtasks = sum(1 for s in task.subtasks if s.is_completed)
    return {
        "id": task.id,
        "task_key": task.task_key,
        "project_id": task.project_id,
        "sprint_id": task.sprint_id,
        "title": task.title,
        "status": task.status,
        "priority": task.priority,
        "story_points": task.story_points,
        "due_date": task.due_date.isoformat() if task.due_date else None,
        "position": task.position,
        "assignee_id": task.assignee_id,
        "assignee": (
            {
                "id": task.assignee.id,
                "full_name": task.assignee.full_name,
                "email": task.assignee.email,
            }
            if task.assignee
            else None
        ),
        "reporter_id": task.reporter_id,
        "labels": [{"id": l.id, "name": l.name, "color_token": l.color_token} for l in task.labels],
        "comments_count": len(task.comments),
        "subtasks_total": len(task.subtasks),
        "subtasks_done": done_subtasks,
        "attachments_count": attachments_count,
        "completed_at": task.completed_at.isoformat() if task.completed_at else None,
    }


def _serialize_task_detail(
    task: Task, project: Project, user: User, *, db: Optional[DbSession] = None
) -> dict:
    attachments = list_entity_attachments(db, "task", task.id) if db is not None else []
    base = _serialize_task_card(task, attachments_count=len(attachments))
    base.update(
        {
            "project_key": project.key,
            "project_name": project.name,
            "project_members": [
                {
                    "user_id": m.user_id,
                    "full_name": m.user.full_name if m.user else "",
                    "email": m.user.email if m.user else "",
                    "project_role": m.project_role,
                }
                for m in project.members
            ],
            "project_labels": [
                {"id": l.id, "name": l.name, "color_token": l.color_token}
                for l in project.labels
            ],
            "description_md": task.description_md or "",
            "reporter": (
                {
                    "id": task.reporter.id,
                    "full_name": task.reporter.full_name,
                    "email": task.reporter.email,
                }
                if task.reporter
                else None
            ),
            "subtasks": [
                {
                    "id": s.id,
                    "title": s.title,
                    "is_completed": s.is_completed,
                    "position": s.position,
                }
                for s in task.subtasks
            ],
            "comments": [
                {
                    "id": c.id,
                    "author_id": c.author_id,
                    "author_name": c.author.full_name if c.author else "Former Member",
                    "body_md": c.body_md,
                    "created_at": c.created_at.isoformat() if c.created_at else None,
                }
                for c in task.comments
            ],
            "attachments": [_serialize_attachment(a, project, user) for a in attachments],
            "activities": [
                {
                    "id": a.id,
                    "actor_label": a.actor_label,
                    "summary": a.summary,
                    "created_at": a.created_at.isoformat() if a.created_at else None,
                }
                for a in task.activities
            ],
            "user_capabilities": _get_capabilities(project, user),
            "created_at": task.created_at.isoformat() if task.created_at else None,
            "updated_at": task.updated_at.isoformat() if task.updated_at else None,
        }
    )
    return base


@router.get("/tasks/my")
def list_my_tasks(
    status_filter: str = Query("all", alias="status"),
    project_id: Optional[int] = None,
    priority: str = "all",
    due_this_week: bool = False,
    q: Optional[str] = None,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tasks", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List tasks assigned to the current user across only projects they can access."""
    accessible_projects_stmt = select(Project).order_by(Project.name.asc())
    if user.role.name != "club_admin":
        accessible_projects_stmt = accessible_projects_stmt.where(
            Project.status != "draft",
            or_(
                Project.visibility == "club_wide",
                exists(
                    select(ProjectMember.id).where(
                        ProjectMember.project_id == Project.id,
                        ProjectMember.user_id == user.id,
                    )
                ),
            ),
        )
    accessible_projects = db.scalars(accessible_projects_stmt).all()

    stmt = (
        select(Task)
        .join(Project, Task.project_id == Project.id)
        .options(
            joinedload(Task.project),
            joinedload(Task.assignee),
            joinedload(Task.labels),
            joinedload(Task.subtasks),
            joinedload(Task.comments),
        )
        .where(Task.assignee_id == user.id)
    )
    if user.role.name != "club_admin":
        stmt = stmt.where(
            Project.status != "draft",
            or_(
                Project.visibility == "club_wide",
                exists(
                    select(ProjectMember.id).where(
                        ProjectMember.project_id == Project.id,
                        ProjectMember.user_id == user.id,
                    )
                ),
            ),
        )

    if status_filter != "all":
        stmt = stmt.where(Task.status == status_filter)
    if project_id is not None:
        stmt = stmt.where(Task.project_id == project_id)
    if priority != "all":
        stmt = stmt.where(Task.priority == priority)
    if due_this_week:
        today = datetime.now(timezone.utc).date()
        week_start = today - timedelta(days=today.weekday())
        week_end = week_start + timedelta(days=6)
        stmt = stmt.where(Task.due_date.is_not(None), Task.due_date >= week_start, Task.due_date <= week_end)
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Task.title).like(pattern), func.lower(Task.task_key).like(pattern))
        )

    tasks = (
        db.scalars(
            stmt.order_by(
                Task.due_date.is_(None).asc(),
                Task.due_date.asc(),
                Task.id.desc(),
            )
        )
        .unique()
        .all()
    )
    counts = _attachment_counts_map(db, [t.id for t in tasks])
    items = []
    for t in tasks:
        card = _serialize_task_card(t, attachments_count=counts.get(t.id, 0))
        card["project_key"] = t.project.key if t.project else ""
        card["project_name"] = t.project.name if t.project else ""
        items.append(card)

    return {
        "tasks": items,
        "projects": [{"id": p.id, "key": p.key, "name": p.name} for p in accessible_projects],
    }


@router.get("/projects/{project_id}/tasks")
def list_project_tasks(
    project_id: int,
    q: Optional[str] = None,
    assignee_id: Optional[int] = None,
    priority: str = "all",
    label: str = "all",
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tasks", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List tasks for a project's Kanban board (404 for non-member of invite_only)."""
    project = _get_visible_project_or_404(db, project_id, user)
    stmt = (
        select(Task)
        .options(
            joinedload(Task.assignee),
            joinedload(Task.labels),
            joinedload(Task.subtasks),
            joinedload(Task.comments),
        )
        .where(Task.project_id == project.id)
    )
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Task.title).like(pattern), func.lower(Task.task_key).like(pattern))
        )
    if assignee_id is not None:
        stmt = stmt.where(Task.assignee_id == assignee_id)
    if priority != "all":
        stmt = stmt.where(Task.priority == priority)
    if label != "all":
        stmt = stmt.join(Task.labels).where(ProjectLabel.name == label)

    tasks = db.scalars(stmt.order_by(Task.position.asc(), Task.id.asc())).unique().all()
    counts = _attachment_counts_map(db, [t.id for t in tasks])
    return {
        "project": {
            "id": project.id,
            "key": project.key,
            "name": project.name,
            "status": project.status,
            "visibility": project.visibility,
            "repo_url": project.repo_url or "",
            "lead_name": next(
                (m.user.full_name for m in project.members if m.user_id == project.lead_id and m.user),
                "Unassigned",
            ),
            "members": [
                {
                    "user_id": m.user_id,
                    "full_name": m.user.full_name if m.user else "",
                    "email": m.user.email if m.user else "",
                    "project_role": m.project_role,
                }
                for m in project.members
            ],
            "labels": [
                {"id": l.id, "name": l.name, "color_token": l.color_token}
                for l in project.labels
            ],
        },
        "tasks": [_serialize_task_card(t, attachments_count=counts.get(t.id, 0)) for t in tasks],
        "user_capabilities": _get_capabilities(project, user),
    }


@router.post("/projects/{project_id}/tasks", status_code=status.HTTP_201_CREATED)
def create_task(
    project_id: int,
    payload: CreateTaskRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Create a task with concurrency-safe sequential key (e.g. FOSS-1) and sanitized description."""
    verify_csrf(request)
    project = _require_project_task_action(db, project_id, user, "create")
    assigned_user = _validate_assignee(project, payload.assignee_id)

    # Atomic increment in SQLite write transaction prevents duplicate keys under concurrency
    row = db.execute(
        update(Project)
        .where(Project.id == project.id)
        .values(next_task_number=Project.next_task_number + 1)
        .returning(Project.next_task_number)
    ).first()
    seq_num = row[0] - 1
    task_key = f"{project.key}-{seq_num}"

    max_pos = db.scalar(
        select(func.max(Task.position)).where(
            Task.project_id == project.id, Task.status == payload.status
        )
    )
    next_pos = (max_pos + 1) if max_pos is not None else 0

    clean_desc = sanitize_markdown(payload.description_md or "") or None
    task = Task(
        task_key=task_key,
        project_id=project.id,
        title=payload.title,
        description_md=clean_desc,
        status=payload.status,
        priority=payload.priority,
        story_points=payload.story_points,
        due_date=payload.due_date,
        position=next_pos,
        reporter_id=user.id,
        assignee_id=payload.assignee_id,
        completed_at=datetime.now(timezone.utc) if payload.status == "done" else None,
    )
    db.add(task)
    db.flush()

    if payload.label_ids:
        valid_labels = {l.id for l in project.labels}
        for lid in dict.fromkeys(payload.label_ids):
            if lid in valid_labels:
                db.add(TaskLabel(task_id=task.id, label_id=lid))

    _record_task_activity(db, task.id, user, f"created task {task_key} in {STATUS_LABELS[payload.status]}")
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Task Created",
        target_ref=f"{task_key} · {task.title}",
        summary=f"Created {task_key} in {project.key}",
        ip_address=request.client.host if request.client else None,
    )
    if assigned_user is not None:
        notify_task_assigned(db, task=task, project=project, assignee=assigned_user, actor=user)
    if clean_desc:
        notify_task_mentions(db, task=task, project=project, text=clean_desc, actor=user)
    db.commit()
    loaded = _load_task(db, task.id)
    return {"task": _serialize_task_detail(loaded, project, user, db=db)}


@router.get("/tasks/{task_id}")
def get_task_detail(
    task_id: int,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tasks", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Return task details, subtasks, attachments, sanitized comments, and activity history."""
    task, project = _require_task_with_action(db, task_id, user, "view")
    return {"task": _serialize_task_detail(task, project, user, db=db)}


@router.patch("/tasks/{task_id}")
def update_task(
    task_id: int,
    payload: UpdateTaskRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Edit task properties, validating assignee membership and sanitizing markdown."""
    verify_csrf(request)
    task, project = _require_task_with_action(db, task_id, user, "edit")

    changes: list[str] = []
    if payload.title is not None:
        cleaned = payload.title.strip()
        if not cleaned:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Title cannot be empty.")
        if cleaned != task.title:
            task.title = cleaned[:200]
            changes.append("updated title")

    new_desc_for_mentions: Optional[str] = None
    if payload.description_md is not None:
        clean_desc = sanitize_markdown(payload.description_md) or None
        if clean_desc != task.description_md:
            task.description_md = clean_desc
            new_desc_for_mentions = clean_desc
            changes.append("updated description")

    if payload.status is not None and payload.status != task.status:
        old_lbl = STATUS_LABELS.get(task.status, task.status)
        new_lbl = STATUS_LABELS[payload.status]
        was_done = task.status == "done"
        task.status = payload.status
        if payload.status == "done":
            task.completed_at = datetime.now(timezone.utc)
        elif was_done:
            task.completed_at = None
        max_pos = db.scalar(
            select(func.max(Task.position)).where(
                Task.project_id == project.id, Task.status == payload.status, Task.id != task.id
            )
        )
        task.position = (max_pos + 1) if max_pos is not None else 0
        changes.append(f"moved task from {old_lbl} to {new_lbl}")

    if payload.priority is not None and payload.priority != task.priority:
        task.priority = payload.priority
        changes.append(f"set priority to {payload.priority}")

    newly_assigned_user: Optional[User] = None
    if "assignee_id" in payload.model_fields_set and payload.assignee_id != task.assignee_id:
        assignee = _validate_assignee(project, payload.assignee_id)
        task.assignee_id = payload.assignee_id
        newly_assigned_user = assignee
        changes.append(f"assigned to {assignee.full_name}" if assignee else "unassigned task")

    if "due_date" in payload.model_fields_set and payload.due_date != task.due_date:
        task.due_date = payload.due_date
        changes.append(f"set due date to {payload.due_date}" if payload.due_date else "cleared due date")

    if "story_points" in payload.model_fields_set and payload.story_points != task.story_points:
        task.story_points = payload.story_points
        changes.append(
            f"set estimate to {payload.story_points} pts" if payload.story_points is not None else "cleared estimate"
        )

    if payload.label_ids is not None:
        valid_labels = {l.id for l in project.labels}
        task.labels = [db.get(ProjectLabel, lid) for lid in dict.fromkeys(payload.label_ids) if lid in valid_labels]
        changes.append("updated labels")

    if changes:
        _record_task_activity(db, task.id, user, "; ".join(changes))
    if newly_assigned_user is not None:
        notify_task_assigned(db, task=task, project=project, assignee=newly_assigned_user, actor=user)
    if new_desc_for_mentions:
        notify_task_mentions(db, task=task, project=project, text=new_desc_for_mentions, actor=user)

    db.commit()
    loaded = _load_task(db, task.id)
    return {"task": _serialize_task_detail(loaded, project, user, db=db)}


@router.patch("/tasks/{task_id}/move")
def move_task(
    task_id: int,
    payload: MoveTaskRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Move a task across or within Kanban columns, persisting status and normalized positions."""
    verify_csrf(request)
    task, project = _require_task_with_action(db, task_id, user, "edit")

    old_status = task.status
    new_status = payload.status

    if old_status != new_status:
        old_siblings = db.scalars(
            select(Task)
            .where(Task.project_id == project.id, Task.status == old_status, Task.id != task.id)
            .order_by(Task.position.asc(), Task.id.asc())
        ).all()
        for idx, t in enumerate(old_siblings):
            t.position = idx

    target_siblings = db.scalars(
        select(Task)
        .where(Task.project_id == project.id, Task.status == new_status, Task.id != task.id)
        .order_by(Task.position.asc(), Task.id.asc())
    ).all()

    index_by_id = {t.id: idx for idx, t in enumerate(target_siblings)}
    insert_at = len(target_siblings)
    if payload.before_task_id is not None:
        insert_at = index_by_id.get(payload.before_task_id, insert_at)
    elif payload.after_task_id is not None:
        insert_at = index_by_id.get(payload.after_task_id, insert_at - 1) + 1
    elif payload.position is not None:
        insert_at = min(payload.position, insert_at)
    reordered = list(target_siblings)
    task.status = new_status
    if old_status != new_status:
        if new_status == "done":
            task.completed_at = datetime.now(timezone.utc)
        elif old_status == "done":
            task.completed_at = None
    reordered.insert(insert_at, task)
    for idx, t in enumerate(reordered):
        t.position = idx

    if old_status != new_status:
        _record_task_activity(
            db,
            task.id,
            user,
            f"moved task from {STATUS_LABELS.get(old_status, old_status)} to {STATUS_LABELS[new_status]}",
        )
    else:
        _record_task_activity(db, task.id, user, f"reordered task in {STATUS_LABELS[new_status]}")

    db.commit()
    loaded = _load_task(db, task.id)
    return {"task": _serialize_task_detail(loaded, project, user, db=db)}


@router.delete("/tasks/{task_id}")
def delete_task(
    task_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict[str, str]:
    """Delete a task and its stored attachments (Maintainer, Project Lead, or Club Admin only)."""
    verify_csrf(request)
    task, project = _require_task_with_action(db, task_id, user, "delete")

    task_key = task.task_key
    delete_entity_attachments(db, "task", task.id)
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Task Deleted",
        target_ref=f"{task_key} · {task.title}",
        summary=f"Deleted task {task_key} from {project.key}",
        ip_address=request.client.host if request.client else None,
    )
    db.delete(task)
    db.commit()
    return {"status": "deleted", "task_key": task_key}


@router.post("/tasks/{task_id}/attachments", status_code=status.HTTP_201_CREATED)
async def upload_task_attachment(
    task_id: int,
    request: Request,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Upload a content-validated attachment (<=10 MB) to a task (Contributor and above)."""
    verify_csrf(request)
    task, project = _require_task_with_action(db, task_id, user, "upload")
    raw_bytes = await read_upload_bounded(file)

    attachment = store_attachment_bytes(
        db,
        entity_type="task",
        entity_id=task.id,
        uploader=user,
        raw_bytes=raw_bytes,
        declared_filename=file.filename,
    )
    _record_task_activity(db, task.id, user, f"attached {attachment.original_filename}")
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Attachment Uploaded",
        target_ref=f"{task.task_key} · {attachment.original_filename}",
        summary=f"Uploaded {attachment.original_filename} ({attachment.mime_type}, {attachment.size_bytes} bytes) to {task.task_key}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    loaded = _load_task(db, task.id)
    return {
        "attachment": _serialize_attachment(attachment, project, user),
        "task": _serialize_task_detail(loaded, project, user, db=db),
    }


@router.post("/tasks/{task_id}/subtasks", status_code=status.HTTP_201_CREATED)
def add_subtask(
    task_id: int,
    payload: CreateSubtaskRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Add a subtask checklist item to a task."""
    verify_csrf(request)
    task, project = _require_task_with_action(db, task_id, user, "subtask")

    max_pos = db.scalar(select(func.max(TaskSubtask.position)).where(TaskSubtask.task_id == task.id))
    sub = TaskSubtask(
        task_id=task.id,
        title=payload.title,
        is_completed=False,
        position=(max_pos + 1) if max_pos is not None else 0,
    )
    db.add(sub)
    _record_task_activity(db, task.id, user, f"added subtask '{payload.title}'")
    db.commit()
    loaded = _load_task(db, task.id)
    return {"task": _serialize_task_detail(loaded, project, user, db=db)}


@router.patch("/tasks/{task_id}/subtasks/{subtask_id}")
def update_subtask(
    task_id: int,
    subtask_id: int,
    payload: UpdateSubtaskRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Toggle or rename a subtask."""
    verify_csrf(request)
    task, project = _require_task_with_action(db, task_id, user, "subtask")

    sub = next((s for s in task.subtasks if s.id == subtask_id), None)
    if sub is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Subtask not found.")

    if payload.is_completed is not None and payload.is_completed != sub.is_completed:
        sub.is_completed = payload.is_completed
        verb = "completed" if payload.is_completed else "reopened"
        _record_task_activity(db, task.id, user, f"{verb} subtask '{sub.title}'")

    if payload.title is not None:
        cleaned = sanitize_markdown(payload.title).strip()
        if cleaned and cleaned != sub.title:
            sub.title = cleaned[:250]
            _record_task_activity(db, task.id, user, f"renamed subtask to '{sub.title}'")

    db.commit()
    loaded = _load_task(db, task.id)
    return {"task": _serialize_task_detail(loaded, project, user, db=db)}


@router.delete("/tasks/{task_id}/subtasks/{subtask_id}")
def delete_subtask(
    task_id: int,
    subtask_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Delete a subtask."""
    verify_csrf(request)
    task, project = _require_task_with_action(db, task_id, user, "subtask")

    sub = next((s for s in task.subtasks if s.id == subtask_id), None)
    if sub is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Subtask not found.")

    title = sub.title
    db.delete(sub)
    _record_task_activity(db, task.id, user, f"removed subtask '{title}'")
    db.commit()
    loaded = _load_task(db, task.id)
    return {"task": _serialize_task_detail(loaded, project, user, db=db)}


@router.post("/tasks/{task_id}/comments", status_code=status.HTTP_201_CREATED)
def add_comment(
    task_id: int,
    payload: CreateCommentRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Post a sanitized markdown comment on a task and log activity."""
    verify_csrf(request)
    task, project = _require_task_with_action(db, task_id, user, "comment")

    comment = TaskComment(task_id=task.id, author_id=user.id, body_md=payload.body_md)
    db.add(comment)
    _record_task_activity(db, task.id, user, "commented on task")
    notify_task_mentions(db, task=task, project=project, text=payload.body_md, actor=user)
    db.commit()
    loaded = _load_task(db, task.id)
    return {"task": _serialize_task_detail(loaded, project, user, db=db)}
