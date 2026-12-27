"""Member Dashboard, Admin Dashboard (admin-only), and Announcements endpoints."""

from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user, has_permission, require_club_admin
from app.models import (
    Announcement,
    AuditLog,
    Invitation,
    Project,
    ProjectMember,
    Sprint,
    Task,
    Ticket,
    User,
)
from app.routers.sprints import _compute_burndown
from app.routers.tickets import ACTIVE_TRIAGE_STATUSES, RESTRICTED_TICKET_TYPES
from app.services.auth import log_audit, verify_csrf
from app.services.notifications import (
    dispatch_notification,
    user_can_access_project,
    user_can_access_ticket,
)
from app.services.sanitize import sanitize_markdown

router = APIRouter(prefix="/api/v1", tags=["dashboards"])


def utcnow() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class CreateAnnouncementRequest(BaseModel):
    """Create a club-wide or admin-only announcement (Club Admin only)."""

    title: str = ""
    body: str
    audience: Literal["all", "admins"] = "all"
    is_pinned: bool = True

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        return sanitize_markdown(v).strip()[:200]

    @field_validator("body")
    @classmethod
    def validate_body(cls, v: str) -> str:
        cleaned = sanitize_markdown(v).strip()
        if not cleaned:
            raise ValueError("Announcement body is required.")
        return cleaned[:2000]


class PinAnnouncementRequest(BaseModel):
    """Toggle pinned state of an announcement."""

    is_pinned: bool


def _serialize_announcement(a: Announcement) -> dict:
    return {
        "id": a.id,
        "title": a.title,
        "body": a.body,
        "audience": a.audience,
        "is_pinned": a.is_pinned,
        "author_id": a.author_id,
        "author_name": a.author.full_name if a.author else "Club Admin",
        "author_role": "Admin",
        "created_at": a.created_at.isoformat() if a.created_at else None,
    }


def _list_visible_announcements(db: DbSession, user: User, limit: int = 8) -> list[dict]:
    stmt = select(Announcement).options(joinedload(Announcement.author))
    if not (user.role and user.role.name == "club_admin"):
        stmt = stmt.where(Announcement.audience == "all")
    rows = (
        db.scalars(
            stmt.order_by(
                Announcement.is_pinned.desc(),
                Announcement.created_at.desc(),
                Announcement.id.desc(),
            ).limit(limit)
        )
        .unique()
        .all()
    )
    return [_serialize_announcement(r) for r in rows]


@router.get("/announcements")
def list_announcements(
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """List announcements visible to the signed-in user."""
    return {"items": _list_visible_announcements(db, user, limit=25)}


@router.post("/announcements", status_code=status.HTTP_201_CREATED)
def create_announcement(
    payload: CreateAnnouncementRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    db: DbSession = Depends(get_db),
) -> dict:
    """Create and optionally pin a club announcement (Club Admin only)."""
    verify_csrf(request)
    row = Announcement(
        author_id=admin.id,
        title=payload.title,
        body=payload.body,
        audience=payload.audience,
        is_pinned=payload.is_pinned,
    )
    db.add(row)
    db.flush()

    target_stmt = select(User).options(joinedload(User.role)).where(User.status == "active")
    recipients = db.scalars(target_stmt).all()
    summary_label = payload.title or payload.body[:80]
    for recipient in recipients:
        if payload.audience == "admins" and (not recipient.role or recipient.role.name != "club_admin"):
            continue
        dispatch_notification(
            db,
            recipient=recipient,
            actor=admin,
            category="announcement",
            title=f"Announcement from {admin.full_name}: {summary_label}",
            target_url="/dashboard",
            email_subject=f"[FOSS Club] {summary_label}",
        )

    log_audit(
        db,
        actor=admin,
        actor_label=admin.full_name,
        action_type="club_settings",
        action_name="Announcement Created",
        target_ref=f"announcement:{row.id}",
        summary=f"{admin.full_name} posted announcement ({payload.audience}, pinned={payload.is_pinned}).",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()

    created = db.scalar(
        select(Announcement).options(joinedload(Announcement.author)).where(Announcement.id == row.id)
    )
    return {"announcement": _serialize_announcement(created)}


@router.patch("/announcements/{announcement_id}/pin")
def update_announcement_pin(
    announcement_id: int,
    payload: PinAnnouncementRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    db: DbSession = Depends(get_db),
) -> dict:
    """Pin or unpin an existing announcement (Club Admin only)."""
    verify_csrf(request)
    row = db.scalar(
        select(Announcement)
        .options(joinedload(Announcement.author))
        .where(Announcement.id == announcement_id)
    )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Announcement not found.")

    row.is_pinned = payload.is_pinned
    log_audit(
        db,
        actor=admin,
        actor_label=admin.full_name,
        action_type="club_settings",
        action_name="Announcement Pinned" if payload.is_pinned else "Announcement Unpinned",
        target_ref=f"announcement:{row.id}",
        summary=f"{admin.full_name} {'pinned' if payload.is_pinned else 'unpinned'} announcement #{row.id}.",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"announcement": _serialize_announcement(row)}


@router.delete("/announcements/{announcement_id}")
def delete_announcement(
    announcement_id: int,
    request: Request,
    admin: User = Depends(require_club_admin),
    db: DbSession = Depends(get_db),
) -> dict:
    """Delete an announcement (Club Admin only)."""
    verify_csrf(request)
    row = db.get(Announcement, announcement_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Announcement not found.")

    log_audit(
        db,
        actor=admin,
        actor_label=admin.full_name,
        action_type="club_settings",
        action_name="Announcement Deleted",
        target_ref=f"announcement:{row.id}",
        summary=f"{admin.full_name} deleted announcement #{row.id}.",
        ip_address=request.client.host if request.client else None,
    )
    db.delete(row)
    db.commit()
    return {"deleted": True}


@router.get("/dashboard/member")
def get_member_dashboard(
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Compute real Member Dashboard KPIs and widgets strictly from viewer-accessible data."""
    now = utcnow()
    today = now.date()
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)
    is_admin = bool(user.role and user.role.name == "club_admin")
    can_view_projects = has_permission(db, user, "projects", "view")
    can_view_tasks = has_permission(db, user, "tasks", "view")
    can_view_sprints = has_permission(db, user, "sprints", "view")

    # Accessible projects (all non-draft visible projects; active counted separately)
    all_projects = (
        db.scalars(
            select(Project)
            .options(joinedload(Project.members))
            .order_by(Project.updated_at.desc(), Project.id.desc())
        )
        .unique()
        .all()
    )
    accessible_projects = [p for p in all_projects if user_can_access_project(p, user)]
    accessible_project_ids = [p.id for p in accessible_projects]
    active_projects = (
        [p for p in accessible_projects if p.status == "active"] if can_view_projects else []
    )

    # Map project role for quick capability calculation
    role_by_project: dict[int, Optional[str]] = {}
    for p in accessible_projects:
        if is_admin:
            role_by_project[p.id] = "club_admin"
        else:
            pm = next((m for m in p.members if m.user_id == user.id), None)
            role_by_project[p.id] = pm.project_role if pm else None

    # Prioritise projects the user belongs to, then other club_wide active projects
    sorted_active_projects = sorted(
        active_projects,
        key=lambda p: (0 if role_by_project.get(p.id) else 1, p.name.lower()),
    )

    # Batch task progress across accessible active projects
    task_counts_by_proj: dict[int, dict[str, int]] = {}
    if accessible_project_ids:
        proj_tasks = db.scalars(
            select(Task).where(Task.project_id.in_(accessible_project_ids))
        ).all()
        for t in proj_tasks:
            bucket = task_counts_by_proj.setdefault(t.project_id, {"total": 0, "done": 0})
            bucket["total"] += 1
            if t.status == "done":
                bucket["done"] += 1

    my_projects_payload = []
    for p in sorted_active_projects[:5]:
        counts = task_counts_by_proj.get(p.id, {"total": 0, "done": 0})
        pct = round((counts["done"] / counts["total"]) * 100) if counts["total"] > 0 else 0
        my_projects_payload.append(
            {
                "id": p.id,
                "key": p.key,
                "name": p.name,
                "total_tasks": counts["total"],
                "done_tasks": counts["done"],
                "progress_pct": pct,
                "health": p.health,
            }
        )

    # Accessible tasks assigned to the user
    assigned_tasks: list[Task] = []
    if can_view_tasks and accessible_project_ids:
        assigned_tasks = (
            db.scalars(
                select(Task)
                .options(joinedload(Task.project))
                .where(
                    Task.assignee_id == user.id,
                    Task.project_id.in_(accessible_project_ids),
                    Task.status != "done",
                )
            )
            .unique()
            .all()
        )

    tasks_due_this_week = sum(
        1 for t in assigned_tasks if t.due_date is not None and week_start <= t.due_date <= week_end
    )

    priority_rank = {"high": 0, "medium": 1, "low": 2}
    assigned_tasks.sort(
        key=lambda t: (
            0 if t.due_date is not None else 1,
            t.due_date or today,
            priority_rank.get(t.priority, 1),
            -t.id,
        )
    )
    due_soon_payload = [
        {
            "id": t.id,
            "task_key": t.task_key,
            "title": t.title,
            "project_id": t.project_id,
            "project_name": t.project.name if t.project else "",
            "project_key": t.project.key if t.project else "",
            "status": t.status,
            "priority": t.priority,
            "due_date": t.due_date.isoformat() if t.due_date else None,
            "is_overdue": bool(t.due_date is not None and t.due_date < today),
            "can_toggle": role_by_project.get(t.project_id)
            in ("club_admin", "project_lead", "maintainer", "contributor"),
        }
        for t in assigned_tasks[:6]
    ]

    # Accessible open tickets
    candidate_tickets = (
        db.scalars(
            select(Ticket)
            .options(joinedload(Ticket.project).joinedload(Project.members))
            .where(Ticket.status.in_(ACTIVE_TRIAGE_STATUSES))
            .order_by(Ticket.last_activity_at.desc(), Ticket.id.desc())
        )
        .unique()
        .all()
    )
    visible_open_tickets = [t for t in candidate_tickets if user_can_access_ticket(db, t, user)]
    open_tickets_payload = [
        {
            "id": t.id,
            "ticket_key": t.ticket_key,
            "subject": t.subject,
            "ticket_type": t.ticket_type,
            "priority": t.priority,
            "status": t.status,
            "due_date": t.due_date.isoformat() if t.due_date else None,
            "is_overdue": bool(t.due_date is not None and t.due_date < today),
        }
        for t in visible_open_tickets[:5]
    ]

    # Active sprint in accessible projects (prefer member's own projects first)
    current_sprint_payload = None
    sprint_day_value = "No active sprint"
    if can_view_sprints and accessible_project_ids:
        active_sprints = (
            db.scalars(
                select(Sprint)
                .options(joinedload(Sprint.project), joinedload(Sprint.tasks))
                .where(Sprint.status == "active", Sprint.project_id.in_(accessible_project_ids))
                .order_by(Sprint.started_at.desc(), Sprint.id.desc())
            )
            .unique()
            .all()
        )
        if active_sprints:
            active_sprints.sort(
                key=lambda s: (0 if role_by_project.get(s.project_id) else 1, -s.id)
            )
            chosen = active_sprints[0]
            sprint_tasks = list(chosen.tasks or [])
            burndown = _compute_burndown(chosen, sprint_tasks)
            start_d = chosen.start_date or (
                chosen.started_at.date() if chosen.started_at else chosen.created_at.date()
            )
            end_d = chosen.end_date or (start_d + timedelta(days=14))
            total_days = max(1, (end_d - start_d).days + 1)
            elapsed = max(1, min(total_days, (today - start_d).days + 1)) if today >= start_d else 0
            sprint_day_value = f"Day {elapsed} of {total_days}" if elapsed > 0 else "Starts soon"
            tasks_total = len(sprint_tasks)
            tasks_done = sum(1 for t in sprint_tasks if t.status == "done")
            completion_pct = round((tasks_done / tasks_total) * 100) if tasks_total > 0 else 0

            current_sprint_payload = {
                "id": chosen.id,
                "name": chosen.name,
                "project_id": chosen.project_id,
                "project_key": chosen.project.key if chosen.project else "",
                "project_name": chosen.project.name if chosen.project else "",
                "start_date": start_d.isoformat(),
                "end_date": end_d.isoformat(),
                "day_label": sprint_day_value,
                "tasks_total": tasks_total,
                "tasks_done": tasks_done,
                "completion_pct": completion_pct,
                "burndown": burndown,
            }

    return {
        "kpis": {
            "tasks_due_this_week": tasks_due_this_week,
            "active_projects": len(active_projects),
            "open_tickets": len(visible_open_tickets),
            "current_sprint_day": sprint_day_value,
        },
        "tasks_due_soon": due_soon_payload,
        "my_projects": my_projects_payload,
        "open_tickets": open_tickets_payload,
        "current_sprint": current_sprint_payload,
        "announcements": _list_visible_announcements(db, user, limit=6),
    }


@router.get("/dashboard/admin")
def get_admin_dashboard(
    admin: User = Depends(require_club_admin),
    db: DbSession = Depends(get_db),
) -> dict:
    """Compute club-wide Admin Dashboard KPIs, 6-week velocity, alerts, and activity (403 for members)."""
    now = utcnow()
    today = now.date()
    month_start = datetime(today.year, today.month, 1, tzinfo=timezone.utc)
    this_week_start = today - timedelta(days=today.weekday())

    active_members = (
        db.scalar(select(func.count(User.id)).where(User.status == "active")) or 0
    )
    invited_members = (
        db.scalar(select(func.count(User.id)).where(User.status == "invited")) or 0
    )
    pending_invitations = (
        db.scalar(select(func.count(Invitation.id)).where(Invitation.status == "pending")) or 0
    )

    all_projects = (
        db.scalars(
            select(Project)
            .options(joinedload(Project.members).joinedload(ProjectMember.user))
            .order_by(Project.updated_at.desc(), Project.id.desc())
        )
        .unique()
        .all()
    )
    active_projects_count = sum(1 for p in all_projects if p.status == "active")
    archived_projects_count = sum(1 for p in all_projects if p.status == "archived")

    all_tickets = db.scalars(select(Ticket)).all()
    open_tickets = [t for t in all_tickets if t.status in ACTIVE_TRIAGE_STATUSES]
    urgent_open_tickets = sum(1 for t in open_tickets if t.priority == "high")
    unassigned_open_tickets = [t for t in open_tickets if t.assignee_id is None]
    pending_restricted_tickets = [
        t for t in open_tickets if t.ticket_type in RESTRICTED_TICKET_TYPES
    ]

    all_tasks = db.scalars(select(Task)).all()
    tasks_completed_this_month = 0
    for t in all_tasks:
        if t.status != "done" or t.completed_at is None:
            continue
        comp = t.completed_at
        if comp.tzinfo is None:
            comp = comp.replace(tzinfo=timezone.utc)
        if comp >= month_start:
            tasks_completed_this_month += 1

    # 6-week completed tasks chart (W1 = 5 weeks ago .. W6 = current Monday-Sunday week)
    weekly_velocity = []
    for offset in range(5, -1, -1):
        w_start = this_week_start - timedelta(days=7 * offset)
        w_end = w_start + timedelta(days=6)
        count = 0
        for t in all_tasks:
            if t.status != "done" or t.completed_at is None:
                continue
            comp_date = t.completed_at.date()
            if w_start <= comp_date <= w_end:
                count += 1
        weekly_velocity.append(
            {
                "label": f"W{6 - offset}",
                "week_start": w_start.isoformat(),
                "week_end": w_end.isoformat(),
                "completed_count": count,
            }
        )
    avg_per_week = round(sum(w["completed_count"] for w in weekly_velocity) / 6, 1)

    # Projects at a glance
    tasks_by_proj: dict[int, dict[str, int]] = {}
    for t in all_tasks:
        bucket = tasks_by_proj.setdefault(t.project_id, {"total": 0, "done": 0})
        bucket["total"] += 1
        if t.status == "done":
            bucket["done"] += 1

    lead_users_by_id = {
        u.id: u.full_name
        for u in db.scalars(select(User).where(User.id.in_([p.lead_id for p in all_projects if p.lead_id]))).all()
    } if any(p.lead_id for p in all_projects) else {}

    projects_glance = []
    for p in all_projects:
        if p.status == "archived":
            continue
        counts = tasks_by_proj.get(p.id, {"total": 0, "done": 0})
        pct = round((counts["done"] / counts["total"]) * 100) if counts["total"] > 0 else 0
        lead_name = lead_users_by_id.get(p.lead_id, "Unassigned")
        projects_glance.append(
            {
                "id": p.id,
                "key": p.key,
                "name": p.name,
                "status": p.status,
                "visibility": p.visibility,
                "health": p.health,
                "lead_name": lead_name,
                "done_tasks": counts["done"],
                "total_tasks": counts["total"],
                "progress_pct": pct,
            }
        )

    # Overdue tasks in active sprints
    active_sprint_ids = set(
        db.scalars(select(Sprint.id).where(Sprint.status == "active")).all()
    )
    overdue_sprint_tasks = sum(
        1
        for t in all_tasks
        if t.sprint_id in active_sprint_ids
        and t.status != "done"
        and t.due_date is not None
        and t.due_date < today
    )

    # Needs your attention items (strictly real counts)
    needs_attention = []
    if overdue_sprint_tasks > 0:
        needs_attention.append(
            {
                "key": "overdue_sprint_tasks",
                "title": f"{overdue_sprint_tasks} overdue task{'s' if overdue_sprint_tasks != 1 else ''} in active sprints",
                "detail": "Tasks past due date inside running sprints",
                "target_url": "/sprints",
                "severity": "amber",
            }
        )
    if len(unassigned_open_tickets) > 0:
        needs_attention.append(
            {
                "key": "unassigned_tickets",
                "title": f"{len(unassigned_open_tickets)} unassigned support ticket{'s' if len(unassigned_open_tickets) != 1 else ''}",
                "detail": "Open tickets waiting for an assignee",
                "target_url": "/admin/tickets",
                "severity": "red",
            }
        )
    if len(pending_restricted_tickets) > 0:
        needs_attention.append(
            {
                "key": "restricted_approvals",
                "title": f"{len(pending_restricted_tickets)} leave or access request{'s' if len(pending_restricted_tickets) != 1 else ''} awaiting decision",
                "detail": "Requires Club Admin approval or rejection",
                "target_url": "/admin/tickets",
                "severity": "amber",
            }
        )
    if pending_invitations > 0:
        needs_attention.append(
            {
                "key": "pending_invites",
                "title": f"{pending_invitations} pending member invitation{'s' if pending_invitations != 1 else ''}",
                "detail": "Invited accounts waiting to sign in",
                "target_url": "/admin/members",
                "severity": "blue",
            }
        )

    # Recent activity from AuditLog
    recent_logs = db.scalars(
        select(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(8)
    ).all()
    recent_activity = [
        {
            "id": log.id,
            "actor_label": log.actor_label,
            "action_type": log.action_type,
            "action_name": log.action_name,
            "target_ref": log.target_ref,
            "summary": log.summary,
            "created_at": log.created_at.isoformat() if log.created_at else None,
        }
        for log in recent_logs
    ]

    return {
        "kpis": {
            "total_members": active_members,
            "invited_members": invited_members,
            "active_projects": active_projects_count,
            "archived_projects": archived_projects_count,
            "open_tickets": len(open_tickets),
            "urgent_open_tickets": urgent_open_tickets,
            "tasks_completed_this_month": tasks_completed_this_month,
            "pending_invitations": pending_invitations,
        },
        "weekly_velocity": {
            "avg_per_week": avg_per_week,
            "weeks": weekly_velocity,
        },
        "projects_at_a_glance": projects_glance[:8],
        "needs_attention": needs_attention,
        "recent_activity": recent_activity,
        "announcements": _list_visible_announcements(db, admin, limit=12),
    }
