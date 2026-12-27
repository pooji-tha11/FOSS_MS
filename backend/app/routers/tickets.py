"""Member-side Ticket routes: visibility rules, status state machine, sanitized replies, attachments, audit."""

from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal, Optional
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, field_validator
from sqlalchemy import and_, exists, func, or_, select, true
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user, require_club_admin, require_permission
from app.models import (
    Attachment,
    Project,
    ProjectMember,
    Task,
    Ticket,
    TicketActivity,
    TicketMessage,
    User,
)
from app.routers.projects import _get_visible_project_or_404
from app.services.attachments import (
    list_entity_attachments,
    read_upload_bounded,
    store_attachment_bytes,
)
from app.services.auth import log_audit, verify_csrf
from app.services.notifications import notify_ticket_assigned, notify_ticket_mentions, notify_ticket_reply
from app.services.sanitize import sanitize_markdown

router = APIRouter(prefix="/api/v1", tags=["tickets"])
admin_router = APIRouter(prefix="/api/v1/admin/tickets", tags=["admin-tickets"])

VALID_TICKET_TYPES = (
    "help_request",
    "resource_request",
    "review_request",
    "leave_absence",
    "access",
    "infra",
    "bug_report",
)
RESTRICTED_TICKET_TYPES = ("leave_absence", "access")
VALID_PRIORITIES = ("high", "medium", "low")
VALID_STATUSES = ("open", "in_progress", "pending", "resolved", "approved", "rejected", "closed")
ACTIVE_TRIAGE_STATUSES = ("open", "in_progress", "pending")
TERMINAL_OUTCOME_STATUSES = ("resolved", "approved", "rejected")

TICKET_TYPE_LABELS = {
    "help_request": "Help request",
    "resource_request": "Resource request",
    "review_request": "Review request",
    "leave_absence": "Leave or absence",
    "access": "Access request",
    "infra": "Infra request",
    "bug_report": "Bug report",
}

STATUS_LABELS = {
    "open": "Open",
    "in_progress": "In Progress",
    "pending": "Pending",
    "resolved": "Resolved",
    "approved": "Approved",
    "rejected": "Rejected",
    "closed": "Closed",
}


def utcnow() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class CreateTicketRequest(BaseModel):
    """Create a member or project-linked support/leave/review ticket."""

    subject: str
    ticket_type: Literal[
        "help_request",
        "resource_request",
        "review_request",
        "leave_absence",
        "access",
        "infra",
        "bug_report",
    ]
    priority: Literal["high", "medium", "low"] = "medium"
    assignee_id: int
    project_id: Optional[int] = None
    task_id: Optional[int] = None
    due_date: Optional[date] = None
    description_md: str = ""

    @field_validator("subject")
    @classmethod
    def validate_subject(cls, v: str) -> str:
        cleaned = sanitize_markdown(v).strip()
        if not cleaned:
            raise ValueError("Ticket subject is required.")
        return cleaned[:200]


class UpdateTicketStatusRequest(BaseModel):
    """Validated status transition request."""

    status: Literal[
        "open",
        "in_progress",
        "pending",
        "resolved",
        "approved",
        "rejected",
        "closed",
    ]
    note: Optional[str] = None


class CreateTicketMessageRequest(BaseModel):
    """Post a sanitized reply to a ticket thread."""

    body_md: str

    @field_validator("body_md")
    @classmethod
    def validate_body(cls, v: str) -> str:
        cleaned = sanitize_markdown(v).strip()
        if not cleaned:
            raise ValueError("Reply message cannot be empty.")
        return cleaned


def _visible_ticket_clause(user: User):
    """SQLAlchemy filter implementing strict ticket visibility rules."""
    if user.role.name == "club_admin":
        return true()
    return or_(
        Ticket.requester_id == user.id,
        Ticket.assignee_id == user.id,
        and_(
            Ticket.ticket_type.notin_(RESTRICTED_TICKET_TYPES),
            Ticket.project_id.is_not(None),
            exists(
                select(ProjectMember.id).where(
                    ProjectMember.project_id == Ticket.project_id,
                    ProjectMember.user_id == user.id,
                )
            ),
        ),
    )


def _load_ticket(db: DbSession, ticket_id: int) -> Optional[Ticket]:
    return db.scalar(
        select(Ticket)
        .options(
            joinedload(Ticket.requester),
            joinedload(Ticket.assignee),
            joinedload(Ticket.project).joinedload(Project.members),
            joinedload(Ticket.task),
            joinedload(Ticket.messages).joinedload(TicketMessage.author),
            joinedload(Ticket.activities),
        )
        .where(Ticket.id == ticket_id)
    )


def _can_view_loaded_ticket(ticket: Ticket, user: User) -> bool:
    if user.role.name == "club_admin":
        return True
    if ticket.requester_id == user.id or ticket.assignee_id == user.id:
        return True
    if ticket.ticket_type in RESTRICTED_TICKET_TYPES:
        return False
    if ticket.project_id is not None and ticket.project is not None:
        return any(m.user_id == user.id for m in ticket.project.members)
    return False


def _get_visible_ticket_or_404(db: DbSession, ticket_id: int, user: User) -> Ticket:
    ticket = _load_ticket(db, ticket_id)
    if ticket is None or not _can_view_loaded_ticket(ticket, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ticket not found.")
    return ticket


def _record_ticket_activity(db: DbSession, ticket_id: int, user: User, summary: str) -> None:
    db.add(
        TicketActivity(
            ticket_id=ticket_id,
            actor_id=user.id,
            actor_label=user.full_name,
            summary=summary,
        )
    )


def can_delete_ticket_attachment(attachment: Attachment, ticket: Ticket, user: User) -> bool:
    """Uploader or Club Admin may delete attachments while the ticket is not closed."""
    if ticket.status == "closed":
        return False
    if user.role.name == "club_admin":
        return True
    return attachment.uploader_id == user.id


def _get_ticket_capabilities(ticket: Ticket, user: User) -> dict:
    is_admin = user.role.name == "club_admin"
    is_requester = ticket.requester_id == user.id
    is_assignee = ticket.assignee_id == user.id
    is_restricted = ticket.ticket_type in RESTRICTED_TICKET_TYPES
    is_closed = ticket.status == "closed"
    is_active = ticket.status in ACTIVE_TRIAGE_STATUSES

    can_reply = not is_closed and _can_view_loaded_ticket(ticket, user)
    can_close = not is_closed and (is_admin or is_requester or (is_assignee and not is_restricted))
    can_reopen = is_closed and is_admin
    can_decide = is_active and (
        is_admin if is_restricted else (is_admin or (is_assignee and not is_requester))
    )
    can_resolve = can_decide and (not is_restricted or is_admin)
    can_triage = is_active and (is_admin or (is_assignee and not is_requester))

    allowed_transitions: list[str] = []
    if is_closed:
        if can_reopen:
            allowed_transitions.append("open")
    else:
        if can_triage:
            for st in ACTIVE_TRIAGE_STATUSES:
                if st != ticket.status:
                    allowed_transitions.append(st)
        if can_resolve:
            allowed_transitions.append("resolved")
        if can_decide:
            if is_restricted or is_admin:
                allowed_transitions.append("approved")
            allowed_transitions.append("rejected")
        if can_close:
            allowed_transitions.append("closed")

    return {
        "can_reply": can_reply,
        "can_upload": can_reply,
        "can_close": can_close,
        "can_reopen": can_reopen,
        "can_approve": can_decide and (is_restricted or is_admin),
        "can_reject": can_decide,
        "can_resolve": can_resolve,
        "can_triage": can_triage,
        "allowed_transitions": allowed_transitions,
    }


def _serialize_ticket_attachment(att: Attachment, ticket: Ticket, user: User) -> dict:
    return {
        "id": att.id,
        "entity_type": att.entity_type,
        "entity_id": att.entity_id,
        "original_filename": att.original_filename,
        "mime_type": att.mime_type,
        "size_bytes": att.size_bytes,
        "uploader_id": att.uploader_id,
        "uploader_name": att.uploader.full_name if att.uploader else "Former Member",
        "created_at": att.created_at.isoformat() if att.created_at else None,
        "can_delete": can_delete_ticket_attachment(att, ticket, user),
        "download_url": f"/api/v1/attachments/{att.id}",
    }


def _serialize_ticket_summary(ticket: Ticket) -> dict:
    return {
        "id": ticket.id,
        "ticket_key": ticket.ticket_key,
        "subject": ticket.subject,
        "ticket_type": ticket.ticket_type,
        "ticket_type_label": TICKET_TYPE_LABELS.get(ticket.ticket_type, ticket.ticket_type),
        "priority": ticket.priority,
        "status": ticket.status,
        "status_label": STATUS_LABELS.get(ticket.status, ticket.status),
        "requester_id": ticket.requester_id,
        "requester": {
            "id": ticket.requester.id,
            "full_name": ticket.requester.full_name,
            "email": ticket.requester.email,
        }
        if ticket.requester
        else None,
        "assignee_id": ticket.assignee_id,
        "assignee": {
            "id": ticket.assignee.id,
            "full_name": ticket.assignee.full_name,
            "email": ticket.assignee.email,
        }
        if ticket.assignee
        else None,
        "project_id": ticket.project_id,
        "project_key": ticket.project.key if ticket.project else None,
        "project_name": ticket.project.name if ticket.project else None,
        "task_id": ticket.task_id,
        "task_key": ticket.task.task_key if ticket.task else None,
        "due_date": ticket.due_date.isoformat() if ticket.due_date else None,
        "last_activity_at": ticket.last_activity_at.isoformat() if ticket.last_activity_at else None,
        "closed_at": ticket.closed_at.isoformat() if ticket.closed_at else None,
        "created_at": ticket.created_at.isoformat() if ticket.created_at else None,
    }


def _serialize_ticket_detail(db: DbSession, ticket: Ticket, user: User) -> dict:
    ticket_atts = list_entity_attachments(db, "ticket", ticket.id)
    message_ids = [m.id for m in ticket.messages]
    msg_atts_map: dict[int, list[dict]] = {mid: [] for mid in message_ids}
    if message_ids:
        raw_msg_atts = db.scalars(
            select(Attachment)
            .options(joinedload(Attachment.uploader))
            .where(Attachment.entity_type == "ticket_message", Attachment.entity_id.in_(message_ids))
            .order_by(Attachment.created_at.asc(), Attachment.id.asc())
        ).all()
        for att in raw_msg_atts:
            msg_atts_map.setdefault(att.entity_id, []).append(
                _serialize_ticket_attachment(att, ticket, user)
            )

    data = _serialize_ticket_summary(ticket)
    data.update(
        {
            "description_md": ticket.description_md or "",
            "attachments": [_serialize_ticket_attachment(a, ticket, user) for a in ticket_atts],
            "messages": [
                {
                    "id": m.id,
                    "author_id": m.author_id,
                    "author_name": m.author.full_name if m.author else "Former Member",
                    "body_md": m.body_md,
                    "attachments": msg_atts_map.get(m.id, []),
                    "created_at": m.created_at.isoformat() if m.created_at else None,
                }
                for m in ticket.messages
            ],
            "activities": [
                {
                    "id": a.id,
                    "actor_label": a.actor_label,
                    "summary": a.summary,
                    "created_at": a.created_at.isoformat() if a.created_at else None,
                }
                for a in ticket.activities
            ],
            "capabilities": _get_ticket_capabilities(ticket, user),
        }
    )
    return data


@router.get("/tickets/form-options")
def get_ticket_form_options(
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tickets", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Return active recipient users and caller-visible projects/tasks for Create Ticket."""
    active_users = db.scalars(
        select(User)
        .options(joinedload(User.role))
        .where(User.status == "active")
        .order_by(User.full_name.asc())
    ).all()

    proj_stmt = select(Project).options(joinedload(Project.tasks)).where(Project.status != "archived")
    if user.role.name != "club_admin":
        member_proj_ids = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)
        proj_stmt = proj_stmt.where(
            Project.status != "draft",
            or_(Project.visibility == "club_wide", Project.id.in_(member_proj_ids)),
        )
    projects = db.scalars(proj_stmt.order_by(Project.name.asc())).unique().all()

    return {
        "recipients": [
            {
                "id": u.id,
                "full_name": u.full_name,
                "email": u.email,
                "role_display_name": u.role.display_name if u.role else "Member",
            }
            for u in active_users
        ],
        "projects": [
            {
                "id": p.id,
                "key": p.key,
                "name": p.name,
                "tasks": [
                    {"id": t.id, "task_key": t.task_key, "title": t.title}
                    for t in sorted(p.tasks, key=lambda x: x.id)
                ],
            }
            for p in projects
        ],
    }


@router.get("/tickets")
def list_tickets(
    scope: Literal["assigned", "raised", "all"] = "assigned",
    ticket_type: str = "all",
    status_filter: Annotated[str, Query(alias="status")] = "all",
    priority: str = "all",
    q: Optional[str] = None,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tickets", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List visible tickets for Assigned to me, Raised by me, or All visible tabs."""
    vis_clause = _visible_ticket_clause(user)

    assigned_count = db.scalar(
        select(func.count(Ticket.id)).where(vis_clause, Ticket.assignee_id == user.id)
    ) or 0
    raised_count = db.scalar(
        select(func.count(Ticket.id)).where(vis_clause, Ticket.requester_id == user.id)
    ) or 0
    all_count = db.scalar(select(func.count(Ticket.id)).where(vis_clause)) or 0

    stmt = (
        select(Ticket)
        .options(
            joinedload(Ticket.requester),
            joinedload(Ticket.assignee),
            joinedload(Ticket.project),
            joinedload(Ticket.task),
        )
        .where(vis_clause)
    )
    if scope == "assigned":
        stmt = stmt.where(Ticket.assignee_id == user.id)
    elif scope == "raised":
        stmt = stmt.where(Ticket.requester_id == user.id)

    if ticket_type != "all":
        stmt = stmt.where(Ticket.ticket_type == ticket_type)
    if status_filter != "all":
        stmt = stmt.where(Ticket.status == status_filter)
    if priority != "all":
        stmt = stmt.where(Ticket.priority == priority)
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Ticket.ticket_key).like(pattern), func.lower(Ticket.subject).like(pattern))
        )

    tickets = (
        db.scalars(stmt.order_by(Ticket.last_activity_at.desc(), Ticket.id.desc()))
        .unique()
        .all()
    )
    return {
        "items": [_serialize_ticket_summary(t) for t in tickets],
        "counts": {
            "assigned": assigned_count,
            "raised": raised_count,
            "all": all_count,
        },
    }


@router.post("/tickets", status_code=status.HTTP_201_CREATED)
def create_ticket(
    payload: CreateTicketRequest,
    request: Request,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tickets", "create")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Create a ticket addressed to an active user with optional visible project/task links."""
    verify_csrf(request)

    recipient = db.get(User, payload.assignee_id)
    if recipient is None or recipient.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Recipient in Send to must be an active club user.",
        )

    project_id = payload.project_id
    if payload.task_id is not None:
        linked_task = db.get(Task, payload.task_id)
        if linked_task is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Related task not found.")
        _get_visible_project_or_404(db, linked_task.project_id, user)
        if project_id is not None and linked_task.project_id != project_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected task does not belong to the selected project.",
            )
        project_id = linked_task.project_id
    elif project_id is not None:
        _get_visible_project_or_404(db, project_id, user)

    clean_desc = sanitize_markdown(payload.description_md)
    now = utcnow()
    ticket = Ticket(
        ticket_key=f"TMP-{uuid.uuid4().hex}",
        subject=payload.subject,
        description_md=clean_desc,
        ticket_type=payload.ticket_type,
        priority=payload.priority,
        status="open",
        requester_id=user.id,
        assignee_id=recipient.id,
        project_id=project_id,
        task_id=payload.task_id,
        due_date=payload.due_date,
        last_activity_at=now,
    )
    db.add(ticket)
    db.flush()
    ticket.ticket_key = f"TKT-{ticket.id}"

    _record_ticket_activity(db, ticket.id, user, f"opened {ticket.ticket_key}")
    _record_ticket_activity(db, ticket.id, user, f"assigned to {recipient.full_name}")
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="tickets",
        action_name="Ticket Created",
        target_ref=f"{ticket.ticket_key} · {ticket.subject}",
        summary=f"Opened {ticket.ticket_key} ({TICKET_TYPE_LABELS[ticket.ticket_type]}) sent to {recipient.full_name}",
        ip_address=request.client.host if request.client else None,
    )
    notify_ticket_assigned(db, ticket=ticket, assignee=recipient, actor=user)
    db.commit()
    loaded = _load_ticket(db, ticket.id)
    if clean_desc:
        notify_ticket_mentions(db, ticket=loaded, text=clean_desc, actor=user)
        db.commit()
    return {"ticket": _serialize_ticket_detail(db, loaded, user)}


@router.get("/tickets/{ticket_id}")
def get_ticket_detail(
    ticket_id: int,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tickets", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Return full ticket detail, attachments, messages, activity, and action capabilities (404 if hidden)."""
    ticket = _get_visible_ticket_or_404(db, ticket_id, user)
    return {"ticket": _serialize_ticket_detail(db, ticket, user)}


@router.patch("/tickets/{ticket_id}/status")
def update_ticket_status(
    ticket_id: int,
    payload: UpdateTicketStatusRequest,
    request: Request,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tickets", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Validate and apply a ticket status change, enforcing role and closed-ticket guards."""
    verify_csrf(request)
    ticket = _get_visible_ticket_or_404(db, ticket_id, user)

    old_status = ticket.status
    new_status = payload.status
    is_admin = user.role.name == "club_admin"
    is_requester = ticket.requester_id == user.id
    is_assignee = ticket.assignee_id == user.id
    is_restricted = ticket.ticket_type in RESTRICTED_TICKET_TYPES

    if new_status == old_status:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Ticket is already {STATUS_LABELS.get(old_status, old_status)}.",
        )

    # Closed tickets cannot change unless a Club Admin explicitly reopens to 'open'
    if old_status == "closed":
        if new_status != "open":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Closed tickets cannot be changed except by an admin reopening them.",
            )
        if not is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only a Club Admin can reopen a closed ticket.",
            )
        ticket.status = "open"
        ticket.closed_at = None
        audit_name = "Ticket Reopened"
        activity_summary = "reopened ticket"
    elif new_status == "closed":
        if not (is_admin or is_requester or (is_assignee and not is_restricted)):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to close this ticket.",
            )
        ticket.status = "closed"
        ticket.closed_at = utcnow()
        audit_name = "Ticket Closed"
        activity_summary = f"closed ticket (was {STATUS_LABELS.get(old_status, old_status)})"
    elif new_status in ("approved", "rejected", "resolved"):
        if old_status not in ACTIVE_TRIAGE_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot transition ticket directly from '{old_status}' to '{new_status}'.",
            )
        if is_restricted:
            if not is_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only a Club Admin can approve, reject, or resolve leave_absence and access tickets.",
                )
        else:
            if is_requester and not is_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Requesters cannot approve, reject, or resolve their own ticket.",
                )
            if not (is_admin or is_assignee):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only the ticket assignee or a Club Admin can update this ticket's outcome.",
                )
            if new_status == "approved" and not is_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only a Club Admin can mark tickets as approved.",
                )

        ticket.status = new_status
        if new_status in ("resolved", "approved"):
            ticket.closed_at = utcnow()
        audit_name = f"Ticket {STATUS_LABELS[new_status]}"
        activity_summary = f"marked ticket as {STATUS_LABELS[new_status]}"
    else:
        # Transitioning between active states ('open', 'in_progress', 'pending')
        if old_status in TERMINAL_OUTCOME_STATUSES:
            if new_status == "open" and is_admin:
                ticket.status = "open"
                ticket.closed_at = None
                audit_name = "Ticket Reopened"
                activity_summary = f"reopened ticket from {STATUS_LABELS.get(old_status, old_status)}"
            else:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Cannot move ticket from final state '{old_status}' to '{new_status}'.",
                )
        else:
            if not (is_admin or (is_assignee and not is_requester)):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only the assignee or a Club Admin can change ticket triage status.",
                )
            ticket.status = new_status
            audit_name = "Ticket Status Updated"
            activity_summary = (
                f"changed status from {STATUS_LABELS[old_status]} to {STATUS_LABELS[new_status]}"
            )

    ticket.last_activity_at = utcnow()
    if payload.note and payload.note.strip():
        clean_note = sanitize_markdown(payload.note).strip()
        if clean_note:
            db.add(TicketMessage(ticket_id=ticket.id, author_id=user.id, body_md=clean_note))
            activity_summary = f"{activity_summary} with note"

    _record_ticket_activity(db, ticket.id, user, activity_summary)
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="tickets",
        action_name=audit_name,
        target_ref=f"{ticket.ticket_key} · {ticket.subject}",
        summary=f"{ticket.ticket_key}: {old_status} -> {ticket.status}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    loaded = _load_ticket(db, ticket.id)
    return {"ticket": _serialize_ticket_detail(db, loaded, user)}


@router.post("/tickets/{ticket_id}/messages", status_code=status.HTTP_201_CREATED)
def add_ticket_message(
    ticket_id: int,
    payload: CreateTicketMessageRequest,
    request: Request,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tickets", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Post a sanitized reply to a visible, non-closed ticket."""
    verify_csrf(request)
    ticket = _get_visible_ticket_or_404(db, ticket_id, user)
    if ticket.status == "closed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Closed tickets cannot receive replies unless reopened by a Club Admin.",
        )

    msg = TicketMessage(ticket_id=ticket.id, author_id=user.id, body_md=payload.body_md)
    db.add(msg)
    db.flush()
    ticket.last_activity_at = utcnow()
    _record_ticket_activity(db, ticket.id, user, "replied to thread")
    notify_ticket_reply(db, ticket=ticket, actor=user)
    notify_ticket_mentions(db, ticket=ticket, text=payload.body_md, actor=user)
    db.commit()
    loaded = _load_ticket(db, ticket.id)
    return {"message_id": msg.id, "ticket": _serialize_ticket_detail(db, loaded, user)}


@router.post("/tickets/{ticket_id}/attachments", status_code=status.HTTP_201_CREATED)
async def upload_ticket_attachment(
    ticket_id: int,
    request: Request,
    file: UploadFile = File(...),
    message_id: Optional[int] = Form(default=None),
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("tickets", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Upload a content-validated attachment (<=10 MB) to a ticket or ticket reply message."""
    verify_csrf(request)
    ticket = _get_visible_ticket_or_404(db, ticket_id, user)
    if ticket.status == "closed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Closed tickets cannot receive attachments unless reopened by a Club Admin.",
        )

    entity_type = "ticket"
    entity_id = ticket.id
    if message_id is not None:
        target_msg = next((m for m in ticket.messages if m.id == message_id), None)
        if target_msg is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Reply message not found on this ticket.",
            )
        entity_type = "ticket_message"
        entity_id = target_msg.id

    raw_bytes = await read_upload_bounded(file)
    attachment = store_attachment_bytes(
        db,
        entity_type=entity_type,
        entity_id=entity_id,
        uploader=user,
        raw_bytes=raw_bytes,
        declared_filename=file.filename,
    )
    ticket.last_activity_at = utcnow()
    _record_ticket_activity(db, ticket.id, user, f"attached {attachment.original_filename}")
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="tickets",
        action_name="Ticket Attachment Uploaded",
        target_ref=f"{ticket.ticket_key} · {attachment.original_filename}",
        summary=f"Uploaded {attachment.original_filename} ({attachment.mime_type}, {attachment.size_bytes} bytes) to {ticket.ticket_key}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    loaded = _load_ticket(db, ticket.id)
    return {
        "attachment": _serialize_ticket_attachment(attachment, ticket, user),
        "ticket": _serialize_ticket_detail(db, loaded, user),
    }


# ---------------- ADMIN TICKETS ENDPOINTS ---------------- #


class ReassignTicketRequest(BaseModel):
    """Single ticket reassignment payload (active users only)."""

    assignee_id: int


class BulkTicketActionRequest(BaseModel):
    """Bulk reassign or close request on All Tickets (Admin)."""

    ticket_ids: list[int]
    action: Literal["reassign", "close"]
    assignee_id: Optional[int] = None


@admin_router.get("")
def admin_list_tickets(
    ticket_type: str = "all",
    status_filter: Annotated[str, Query(alias="status")] = "all",
    priority: str = "all",
    assignee_id: Optional[str] = None,
    q: Optional[str] = None,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("tickets", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List all tickets with club-wide KPIs and filters (Club Admin only)."""
    today = datetime.now(timezone.utc).date()
    week_start = today - timedelta(days=today.weekday())
    week_end_excl = week_start + timedelta(days=7)
    week_start_dt = datetime(week_start.year, week_start.month, week_start.day, tzinfo=timezone.utc)
    week_end_dt = datetime(
        week_end_excl.year, week_end_excl.month, week_end_excl.day, tzinfo=timezone.utc
    )
    completion_ts = func.coalesce(Ticket.closed_at, Ticket.updated_at)

    open_count = db.scalar(select(func.count(Ticket.id)).where(Ticket.status == "open")) or 0
    in_progress_count = (
        db.scalar(select(func.count(Ticket.id)).where(Ticket.status == "in_progress")) or 0
    )
    resolved_week_count = (
        db.scalar(
            select(func.count(Ticket.id)).where(
                Ticket.status.in_(("resolved", "approved", "closed")),
                completion_ts >= week_start_dt,
                completion_ts < week_end_dt,
            )
        )
        or 0
    )
    overdue_count = (
        db.scalar(
            select(func.count(Ticket.id)).where(
                Ticket.due_date.is_not(None),
                Ticket.due_date < today,
                Ticket.status.in_(ACTIVE_TRIAGE_STATUSES),
            )
        )
        or 0
    )

    stmt = select(Ticket).options(
        joinedload(Ticket.requester),
        joinedload(Ticket.assignee),
        joinedload(Ticket.project),
        joinedload(Ticket.task),
    )

    if ticket_type != "all":
        stmt = stmt.where(Ticket.ticket_type == ticket_type)
    if status_filter == "overdue":
        stmt = stmt.where(
            Ticket.due_date.is_not(None),
            Ticket.due_date < today,
            Ticket.status.in_(ACTIVE_TRIAGE_STATUSES),
        )
    elif status_filter != "all":
        stmt = stmt.where(Ticket.status == status_filter)
    if priority != "all":
        stmt = stmt.where(Ticket.priority == priority)
    if assignee_id and assignee_id != "all":
        if assignee_id == "unassigned":
            stmt = stmt.where(Ticket.assignee_id.is_(None))
        elif assignee_id.isdigit():
            stmt = stmt.where(Ticket.assignee_id == int(assignee_id))
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Ticket.ticket_key).like(pattern), func.lower(Ticket.subject).like(pattern))
        )

    tickets = (
        db.scalars(stmt.order_by(Ticket.last_activity_at.desc(), Ticket.id.desc()))
        .unique()
        .all()
    )

    items = []
    for t in tickets:
        row = _serialize_ticket_summary(t)
        row["is_overdue"] = bool(
            t.due_date is not None and t.due_date < today and t.status in ACTIVE_TRIAGE_STATUSES
        )
        items.append(row)

    active_users = db.scalars(
        select(User)
        .options(joinedload(User.role))
        .where(User.status == "active")
        .order_by(User.full_name.asc())
    ).all()

    return {
        "kpis": {
            "open": open_count,
            "in_progress": in_progress_count,
            "resolved_this_week": resolved_week_count,
            "overdue": overdue_count,
        },
        "items": items,
        "total": len(items),
        "active_users": [
            {
                "id": u.id,
                "full_name": u.full_name,
                "email": u.email,
                "role_display_name": u.role.display_name if u.role else "Member",
            }
            for u in active_users
        ],
    }


@admin_router.patch("/{ticket_id}/reassign")
def admin_reassign_ticket(
    ticket_id: int,
    payload: ReassignTicketRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("tickets", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Reassign a single ticket to an active club member (Club Admin only)."""
    verify_csrf(request)
    ticket = _load_ticket(db, ticket_id)
    if ticket is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ticket not found.")
    if ticket.status == "closed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Closed tickets cannot be reassigned unless reopened first.",
        )

    target_user = db.get(User, payload.assignee_id)
    if target_user is None or target_user.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Assignee must be an active club user.",
        )

    old_name = ticket.assignee.full_name if ticket.assignee else "Unassigned"
    if ticket.assignee_id != target_user.id:
        ticket.assignee_id = target_user.id
        notify_ticket_assigned(db, ticket=ticket, assignee=target_user, actor=admin)
    ticket.last_activity_at = utcnow()
    _record_ticket_activity(db, ticket.id, admin, f"reassigned from {old_name} to {target_user.full_name}")
    log_audit(
        db,
        actor=admin,
        actor_label=admin.full_name,
        action_type="tickets",
        action_name="Ticket Reassigned",
        target_ref=f"{ticket.ticket_key} · {ticket.subject}",
        summary=f"Reassigned {ticket.ticket_key} from {old_name} to {target_user.full_name}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    loaded = _load_ticket(db, ticket.id)
    return {"ticket": _serialize_ticket_summary(loaded)}


@admin_router.post("/{ticket_id}/close")
def admin_close_ticket(
    ticket_id: int,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("tickets", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Close a single ticket from Admin overview (Club Admin only, audit logged)."""
    verify_csrf(request)
    ticket = _load_ticket(db, ticket_id)
    if ticket is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ticket not found.")
    if ticket.status == "closed":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Ticket is already closed.")

    old_status = ticket.status
    ticket.status = "closed"
    ticket.closed_at = utcnow()
    ticket.last_activity_at = utcnow()
    _record_ticket_activity(db, ticket.id, admin, f"closed ticket (was {STATUS_LABELS.get(old_status, old_status)})")
    log_audit(
        db,
        actor=admin,
        actor_label=admin.full_name,
        action_type="tickets",
        action_name="Ticket Closed",
        target_ref=f"{ticket.ticket_key} · {ticket.subject}",
        summary=f"Closed {ticket.ticket_key} (was {old_status})",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    loaded = _load_ticket(db, ticket.id)
    return {"ticket": _serialize_ticket_summary(loaded)}


@admin_router.post("/bulk")
def admin_bulk_tickets(
    payload: BulkTicketActionRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("tickets", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Bulk reassign or close selected tickets (blocks bulk-close on undecided leave/access tickets)."""
    verify_csrf(request)
    unique_ids = list(dict.fromkeys(payload.ticket_ids))
    if not unique_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No tickets selected.")

    targets = (
        db.scalars(
            select(Ticket)
            .options(joinedload(Ticket.assignee))
            .where(Ticket.id.in_(unique_ids))
        )
        .unique()
        .all()
    )
    if len(targets) != len(unique_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more selected tickets were not found.",
        )

    ip_addr = request.client.host if request.client else None
    now = utcnow()

    if payload.action == "reassign":
        if payload.assignee_id is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Assignee is required.")
        target_user = db.get(User, payload.assignee_id)
        if target_user is None or target_user.status != "active":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Assignee must be an active club user.",
            )
        closed_keys = [t.ticket_key for t in targets if t.status == "closed"]
        if closed_keys:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Closed tickets ({', '.join(closed_keys)}) cannot be reassigned unless reopened first.",
            )

        for t in targets:
            old_name = t.assignee.full_name if t.assignee else "Unassigned"
            if t.assignee_id != target_user.id:
                t.assignee_id = target_user.id
                notify_ticket_assigned(db, ticket=t, assignee=target_user, actor=admin)
            t.last_activity_at = now
            _record_ticket_activity(db, t.id, admin, f"reassigned from {old_name} to {target_user.full_name}")
            log_audit(
                db,
                actor=admin,
                actor_label=admin.full_name,
                action_type="tickets",
                action_name="Ticket Reassigned",
                target_ref=f"{t.ticket_key} · {t.subject}",
                summary=f"Bulk reassigned {t.ticket_key} from {old_name} to {target_user.full_name}",
                ip_address=ip_addr,
            )

        db.commit()
        return {"updated_count": len(targets), "ticket_ids": [t.id for t in targets]}

    # Bulk Close: never bypass approval for undecided leave_absence / access tickets
    restricted_pending = [
        t.ticket_key
        for t in targets
        if t.ticket_type in RESTRICTED_TICKET_TYPES and t.status in ACTIVE_TRIAGE_STATUSES
    ]
    if restricted_pending:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Cannot bulk-close {', '.join(restricted_pending)}: "
                "leave_absence and access tickets that are still pending must be approved or rejected individually."
            ),
        )

    open_targets = [t for t in targets if t.status != "closed"]
    if not open_targets:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected tickets are already closed.",
        )

    for t in open_targets:
        old_status = t.status
        t.status = "closed"
        t.closed_at = now
        t.last_activity_at = now
        _record_ticket_activity(db, t.id, admin, f"closed ticket (was {STATUS_LABELS.get(old_status, old_status)})")
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="tickets",
            action_name="Ticket Closed",
            target_ref=f"{t.ticket_key} · {t.subject}",
            summary=f"Bulk closed {t.ticket_key} (was {old_status})",
            ip_address=ip_addr,
        )

    db.commit()
    return {"updated_count": len(open_targets), "ticket_ids": [t.id for t in open_targets]}
