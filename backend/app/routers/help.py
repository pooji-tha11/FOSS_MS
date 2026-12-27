"""Help & Contact routes: FAQs (no password-reset FAQ) and sanitized, rate-limited Message the Admins."""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.models import HelpContactMessage, Role, User
from app.services.auth import log_audit, verify_csrf
from app.services.notifications import dispatch_notification
from app.services.sanitize import sanitize_markdown

router = APIRouter(prefix="/api/v1/help", tags=["help"])

RATE_LIMIT_MAX_MESSAGES = 3
RATE_LIMIT_WINDOW_MINUTES = 15

PORTAL_FAQS = [
    {
        "id": "raise-ticket",
        "question": "How do I raise a support or infra ticket?",
        "answer": (
            "Click the green Create button in the top bar and select New Ticket, or open Tickets from the sidebar "
            "and click Create Ticket. Choose a category such as Infra, Access, Resource, Review, or Leave/Absence, "
            "select an active recipient, optionally link a project, and submit."
        ),
    },
    {
        "id": "club-sprints",
        "question": "How do club sprints work?",
        "answer": (
            "Projects run on recurring sprints (defaulting to two weeks). Project Leads and Club Admins plan and "
            "start sprints, Maintainers assign tasks between the backlog and active sprint, and every project "
            "member can participate in the Sprint Retrospective when a sprint wraps up."
        ),
    },
    {
        "id": "project-visibility",
        "question": "What is the difference between Club-wide and Invite-only projects?",
        "answer": (
            "Club-wide projects are visible across the club directory so active members can browse boards and "
            "contributions. Invite-only projects and their tasks, sprints, attachments, and retrospectives are "
            "strictly hidden from non-members."
        ),
    },
    {
        "id": "google-and-2fa",
        "question": "How do I manage notifications and account security?",
        "answer": (
            "Open Profile from the sidebar to review active sessions, update your bio/skills, and configure Email "
            "or In-app notification toggles. Access to the portal is invite-only without local passwords; contact a "
            "Club Admin if you need help with account access."
        ),
    },
]


def utcnow() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class ContactAdminsRequest(BaseModel):
    """Sanitized 'Message the admins' payload."""

    subject: str
    message: str

    @field_validator("subject")
    @classmethod
    def validate_subject(cls, v: str) -> str:
        cleaned = sanitize_markdown(v).strip()
        if not cleaned:
            raise ValueError("Subject is required.")
        return cleaned[:200]

    @field_validator("message")
    @classmethod
    def validate_message(cls, v: str) -> str:
        cleaned = sanitize_markdown(v).strip()
        if not cleaned:
            raise ValueError("Message is required.")
        return cleaned[:2000]


@router.get("/faqs")
def get_faqs(
    _user: User = Depends(get_current_user),
) -> dict:
    """Return portal FAQs (excludes any password or password-reset guidance)."""
    return {
        "faqs": PORTAL_FAQS,
        "rate_limit": {
            "max_messages": RATE_LIMIT_MAX_MESSAGES,
            "window_minutes": RATE_LIMIT_WINDOW_MINUTES,
        },
    }


@router.post("/contact", status_code=status.HTTP_201_CREATED)
def submit_contact_admins(
    payload: ContactAdminsRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Sanitize and rate-limit a help message, then notify all active Club Admins."""
    verify_csrf(request)

    cutoff = utcnow() - timedelta(minutes=RATE_LIMIT_WINDOW_MINUTES)
    recent_count = (
        db.scalar(
            select(func.count(HelpContactMessage.id)).where(
                HelpContactMessage.user_id == user.id,
                HelpContactMessage.created_at >= cutoff,
            )
        )
        or 0
    )
    if recent_count >= RATE_LIMIT_MAX_MESSAGES:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"You can send at most {RATE_LIMIT_MAX_MESSAGES} messages every "
                f"{RATE_LIMIT_WINDOW_MINUTES} minutes. Please try again later."
            ),
        )

    submission = HelpContactMessage(
        user_id=user.id,
        subject=payload.subject,
        message=payload.message,
    )
    db.add(submission)
    db.flush()

    admins = (
        db.scalars(
            select(User)
            .join(Role, User.role_id == Role.id)
            .options(joinedload(User.role))
            .where(User.status == "active", Role.name == "club_admin")
        )
        .unique()
        .all()
    )
    notified_admin_ids = []
    for admin_user in admins:
        # Always delivered: a member asking for help is not an announcement admins can mute
        dispatch_notification(
            db,
            recipient=admin_user,
            actor=user,
            category="announcement",
            title=f"Help inquiry from {user.full_name}: {payload.subject}",
            target_url="/notifications",
            email_subject=f"[Help & Contact] {payload.subject}",
            email_body=(
                f"Hi {admin_user.full_name},\n\n"
                f"{user.full_name} ({user.email}) sent a Help & Contact message:\n\n"
                f"Subject: {payload.subject}\n"
                f"Message:\n{payload.message}\n"
            ),
            ignore_preferences=True,
        )
        if admin_user.id != user.id:
            notified_admin_ids.append(admin_user.id)

    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="help_contact",
        action_name="Help Message Sent",
        target_ref=f"help:{submission.id}",
        summary=f"{user.full_name} sent a help message to admins ({payload.subject}).",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()

    return {
        "submission": {
            "id": submission.id,
            "subject": submission.subject,
            "message": submission.message,
            "created_at": submission.created_at.isoformat() if submission.created_at else None,
        },
        "notified_admin_count": len(notified_admin_ids),
        "remaining_quota": max(0, RATE_LIMIT_MAX_MESSAGES - (recent_count + 1)),
    }
