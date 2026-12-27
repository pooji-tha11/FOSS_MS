"""Notification creation, @mention resolution, access checks, privacy scrubbing, and email dispatch."""

import re
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.config import settings
from app.models import (
    Notification,
    NotificationPreference,
    Project,
    RolePermission,
    Sprint,
    Task,
    Ticket,
    User,
)
from app.services.email import queue_email

MENTION_RE = re.compile(
    r"(?:^|(?<=[\s(\[,]))@([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|[A-Za-z0-9._-]{2,})"
)

RESTRICTED_TICKET_TYPES = ("leave_absence", "access")

_PREF_MAP = {
    "task_assigned": ("task_assigned_inapp", "task_assigned_email"),
    "sprint_update": ("sprint_inapp", "sprint_email"),
    "ticket_reply": ("ticket_inapp", "ticket_email"),
    "mention": ("mention_inapp", "mention_email"),
    "announcement": ("announcement_inapp", "announcement_email"),
}


def _has_view_permission(db: DbSession, user: User, resource: str) -> bool:
    perm = db.scalar(
        select(RolePermission).where(
            RolePermission.role_id == user.role_id,
            RolePermission.resource == resource,
        )
    )
    if perm is None:
        return True
    return bool(perm.can_view)


def user_can_access_project(project: Project, user: User) -> bool:
    """Return True iff an active user may view the given project."""
    if user.status != "active":
        return False
    if user.role and user.role.name == "club_admin":
        return True
    if project.status == "draft":
        return False
    if project.visibility == "invite_only":
        return any(m.user_id == user.id for m in project.members)
    return True


def user_can_access_task(db: DbSession, task: Task, project: Project, user: User) -> bool:
    """Return True iff active user can view both tasks and parent project."""
    return user_can_access_project(project, user) and _has_view_permission(db, user, "tasks")


def user_can_access_ticket(db: DbSession, ticket: Ticket, user: User) -> bool:
    """Return True iff active user satisfies ticket visibility rules (incl. leave_absence/access)."""
    if user.status != "active":
        return False
    if not _has_view_permission(db, user, "tickets"):
        return False
    if user.role and user.role.name == "club_admin":
        return True
    if ticket.requester_id == user.id or ticket.assignee_id == user.id:
        return True
    if ticket.ticket_type in RESTRICTED_TICKET_TYPES:
        return False
    if ticket.project_id is not None and ticket.project is not None:
        return any(m.user_id == user.id for m in ticket.project.members)
    return False


def resolve_mentions(db: DbSession, text: str) -> list[User]:
    """Resolve @mentions by github_username, email, unique email local-part, or name slug."""
    raw_tokens = [m.group(1).rstrip(".,!?:;)") for m in MENTION_RE.finditer(text or "")]
    if not raw_tokens:
        return []

    active_users = db.scalars(
        select(User).options(joinedload(User.role)).where(User.status == "active")
    ).all()

    by_key: dict[str, User] = {}
    local_counts: dict[str, int] = {}
    for u in active_users:
        local = (u.email or "").split("@")[0].lower()
        if local:
            local_counts[local] = local_counts.get(local, 0) + 1

    for u in active_users:
        if u.email:
            by_key[u.email.lower()] = u
            local = u.email.split("@")[0].lower()
            if local_counts.get(local) == 1:
                by_key.setdefault(local, u)
        if u.github_username:
            by_key[u.github_username.strip().lstrip("@").lower()] = u
        if u.full_name:
            compact = u.full_name.strip().lower()
            for sep in ("", "_", "."):
                slug = re.sub(r"\s+", sep, compact)
                if slug:
                    by_key.setdefault(slug, u)

    matched: list[User] = []
    seen_ids: set[int] = set()
    for tok in raw_tokens:
        u = by_key.get(tok.lower())
        if u is not None and u.id not in seen_ids:
            seen_ids.add(u.id)
            matched.append(u)
    return matched


def dispatch_notification(
    db: DbSession,
    *,
    recipient: Optional[User],
    actor: Optional[User],
    category: str,
    title: str,
    target_url: str,
    email_subject: Optional[str] = None,
    email_body: Optional[str] = None,
    ignore_preferences: bool = False,
) -> Optional[Notification]:
    """Create in-app notification and/or queue email, honoring user preferences unless told not to."""
    if recipient is None or recipient.status != "active":
        return None
    if actor is not None and recipient.id == actor.id:
        return None

    inapp_attr, email_attr = _PREF_MAP.get(category, ("announcement_inapp", "announcement_email"))
    prefs = None if ignore_preferences else db.get(NotificationPreference, recipient.id)
    allow_inapp = bool(getattr(prefs, inapp_attr)) if prefs is not None else True
    allow_email = bool(getattr(prefs, email_attr)) if prefs is not None else True

    created: Optional[Notification] = None
    if allow_inapp:
        created = Notification(
            user_id=recipient.id,
            category=category,
            title=title[:255],
            target_url=target_url[:500],
            actor_id=actor.id if actor else None,
            is_read=False,
        )
        db.add(created)
        db.flush()

    if allow_email and recipient.email:
        base_url = settings.frontend_url.rstrip("/")
        full_link = f"{base_url}{target_url}" if target_url.startswith("/") else target_url
        subj = email_subject or title
        body = email_body or f"Hi {recipient.full_name},\n\n{title}\n\nOpen in portal: {full_link}"
        queue_email(db, to_email=recipient.email, subject=subj, body=body)

    return created


def notify_task_assigned(
    db: DbSession, *, task: Task, project: Project, assignee: Optional[User], actor: User
) -> Optional[Notification]:
    """Notify newly assigned user if they can access the task."""
    if assignee is None:
        return None
    if assignee.role is None:
        assignee = db.scalar(select(User).options(joinedload(User.role)).where(User.id == assignee.id))
    if assignee is None or not user_can_access_task(db, task, project, assignee):
        return None

    return dispatch_notification(
        db,
        recipient=assignee,
        actor=actor,
        category="task_assigned",
        title=f"{actor.full_name} assigned you {task.task_key}: {task.title}",
        target_url=f"/projects/{project.id}/board?task={task.id}",
        email_subject=f"[{task.task_key}] Assigned to you",
    )


def notify_task_mentions(
    db: DbSession, *, task: Task, project: Project, text: str, actor: User
) -> list[Notification]:
    """Notify mentioned users who have access to the task."""
    created: list[Notification] = []
    for candidate in resolve_mentions(db, text):
        if not user_can_access_task(db, task, project, candidate):
            continue
        item = dispatch_notification(
            db,
            recipient=candidate,
            actor=actor,
            category="mention",
            title=f"{actor.full_name} mentioned you on {task.task_key}: {task.title}",
            target_url=f"/projects/{project.id}/board?task={task.id}",
            email_subject=f"[{task.task_key}] You were mentioned",
        )
        if item is not None:
            created.append(item)
    return created


def notify_ticket_mentions(
    db: DbSession, *, ticket: Ticket, text: str, actor: User
) -> list[Notification]:
    """Notify mentioned users who can access the ticket, using generic text for private tickets."""
    is_restricted = ticket.ticket_type in RESTRICTED_TICKET_TYPES
    created: list[Notification] = []
    for candidate in resolve_mentions(db, text):
        if not user_can_access_ticket(db, ticket, candidate):
            continue
        if is_restricted:
            title = f"You were mentioned on private ticket {ticket.ticket_key}"
            subj = f"[{ticket.ticket_key}] Private ticket notification"
            body = (
                f"Hi {candidate.full_name},\n\n"
                f"You were mentioned on private ticket {ticket.ticket_key}.\n"
                f"Sign in to view details: {settings.frontend_url.rstrip('/')}/tickets/{ticket.id}"
            )
        else:
            title = f"{actor.full_name} mentioned you in {ticket.ticket_key}: {ticket.subject}"
            subj = f"[{ticket.ticket_key}] You were mentioned"
            body = None

        item = dispatch_notification(
            db,
            recipient=candidate,
            actor=actor,
            category="mention",
            title=title,
            target_url=f"/tickets/{ticket.id}",
            email_subject=subj,
            email_body=body,
        )
        if item is not None:
            created.append(item)
    return created


def notify_ticket_assigned(
    db: DbSession, *, ticket: Ticket, assignee: User, actor: User
) -> Optional[Notification]:
    """Notify the person a ticket was sent or reassigned to, hiding private ticket content."""
    if not user_can_access_ticket(db, ticket, assignee):
        return None
    if ticket.ticket_type in RESTRICTED_TICKET_TYPES:
        title = f"Private ticket {ticket.ticket_key} was assigned to you"
        body = (
            f"Hi {assignee.full_name},\n\n"
            f"Private ticket {ticket.ticket_key} was assigned to you.\n"
            f"Sign in to view details: {settings.frontend_url.rstrip('/')}/tickets/{ticket.id}"
        )
    else:
        title = f"{actor.full_name} assigned you {ticket.ticket_key}: {ticket.subject}"
        body = None

    return dispatch_notification(
        db,
        recipient=assignee,
        actor=actor,
        category="ticket_reply",
        title=title,
        target_url=f"/tickets/{ticket.id}",
        email_subject=f"[{ticket.ticket_key}] Assigned to you",
        email_body=body,
    )


def _notify_ticket_event(
    db: DbSession, *, ticket: Ticket, recipient: Optional[User], event: str, email_label: str
) -> Optional[Notification]:
    """Tell one person about a system ticket event, hiding private ticket content."""
    if recipient is None or not user_can_access_ticket(db, ticket, recipient):
        return None
    if ticket.ticket_type in RESTRICTED_TICKET_TYPES:
        title = f"Private ticket {ticket.ticket_key} {event}"
    else:
        title = f"{ticket.ticket_key} {event}: {ticket.subject}"
    return dispatch_notification(
        db,
        recipient=recipient,
        actor=None,
        category="ticket_reply",
        title=title,
        target_url=f"/tickets/{ticket.id}",
        email_subject=f"[{ticket.ticket_key}] {email_label}",
    )


def notify_ticket_overdue(db: DbSession, *, ticket: Ticket) -> Optional[Notification]:
    """Remind the assignee that their ticket is past its due date."""
    return _notify_ticket_event(
        db, ticket=ticket, recipient=ticket.assignee, event="is overdue", email_label="Overdue"
    )


def notify_ticket_auto_closed(db: DbSession, *, ticket: Ticket, days: int) -> Optional[Notification]:
    """Tell the requester their ticket was closed for inactivity."""
    return _notify_ticket_event(
        db,
        ticket=ticket,
        recipient=ticket.requester,
        event=f"was closed after {days} days without activity",
        email_label="Closed",
    )


def notify_ticket_reply(
    db: DbSession, *, ticket: Ticket, actor: User
) -> list[Notification]:
    """Notify accessible requester/assignee on ticket reply, hiding private ticket content."""
    is_restricted = ticket.ticket_type in RESTRICTED_TICKET_TYPES
    candidates: list[User] = []
    seen_ids: set[int] = set()
    for uid in (ticket.requester_id, ticket.assignee_id):
        if uid and uid != actor.id and uid not in seen_ids:
            seen_ids.add(uid)
            u = db.scalar(select(User).options(joinedload(User.role)).where(User.id == uid))
            if u is not None and user_can_access_ticket(db, ticket, u):
                candidates.append(u)

    created: list[Notification] = []
    for recipient in candidates:
        if is_restricted:
            title = f"New activity on private ticket {ticket.ticket_key}"
            subj = f"[{ticket.ticket_key}] Private ticket update"
            body = (
                f"Hi {recipient.full_name},\n\n"
                f"There is a new update on private ticket {ticket.ticket_key}.\n"
                f"Sign in to view details: {settings.frontend_url.rstrip('/')}/tickets/{ticket.id}"
            )
        else:
            title = f"{actor.full_name} replied on {ticket.ticket_key}: {ticket.subject}"
            subj = f"[{ticket.ticket_key}] New reply"
            body = None

        item = dispatch_notification(
            db,
            recipient=recipient,
            actor=actor,
            category="ticket_reply",
            title=title,
            target_url=f"/tickets/{ticket.id}",
            email_subject=subj,
            email_body=body,
        )
        if item is not None:
            created.append(item)
    return created


def notify_sprint_update(
    db: DbSession, *, sprint: Sprint, project: Project, actor: User, event_verb: str
) -> list[Notification]:
    """Notify active project members who can access the project on sprint start/completion."""
    created: list[Notification] = []
    for pm in project.members:
        member_user = pm.user or db.scalar(
            select(User).options(joinedload(User.role)).where(User.id == pm.user_id)
        )
        if member_user is None or member_user.id == actor.id:
            continue
        if not user_can_access_project(project, member_user):
            continue
        if not _has_view_permission(db, member_user, "sprints"):
            continue
        item = dispatch_notification(
            db,
            recipient=member_user,
            actor=actor,
            category="sprint_update",
            title=f"{actor.full_name} {event_verb} {sprint.name} in {project.name}",
            target_url=f"/sprints/{sprint.id}",
            email_subject=f"[{project.key}] {sprint.name} {event_verb}",
        )
        if item is not None:
            created.append(item)
    return created
