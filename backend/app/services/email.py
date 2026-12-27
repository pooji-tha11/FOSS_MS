"""Email dispatch service: prints to console in development, sends via SMTP in production.

Request handlers queue emails on their database session. They are delivered by background
threads only after that session commits, so a slow or failing mail server never blocks a
request, holds the SQLite write lock, or undoes the user's change.
"""

from concurrent.futures import Future, ThreadPoolExecutor, wait
from email.message import EmailMessage
import logging
import smtplib
from typing import Optional

from sqlalchemy import event
from sqlalchemy.orm import Session as DbSession

from app.config import settings

logger = logging.getLogger("app.email")

SMTP_TIMEOUT_SECONDS = 20
SHUTDOWN_GRACE_SECONDS = 30
_PENDING_KEY = "pending_emails"
_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="email")
_in_flight: set[Future] = set()


def queue_email(db: DbSession, *, to_email: str, subject: str, body: str) -> None:
    """Send an email in the background once this session's transaction commits."""
    db.info.setdefault(_PENDING_KEY, []).append(
        {"to_email": to_email, "subject": subject, "body": body}
    )


def _deliver(message: dict[str, str]) -> None:
    """Send one email, logging failures since no request is waiting for the result."""
    try:
        send_plain_email(**message)
    except Exception:
        logger.exception(
            "Could not send email %r to %s", message["subject"], message["to_email"]
        )


@event.listens_for(DbSession, "after_commit")
def _send_queued_emails(db: DbSession) -> None:
    if db.in_nested_transaction():
        return  # Only a savepoint was released; the outer transaction may still roll back
    for message in db.info.pop(_PENDING_KEY, []):
        future = _executor.submit(_deliver, message)
        _in_flight.add(future)
        future.add_done_callback(_in_flight.discard)


@event.listens_for(DbSession, "after_rollback")
def _discard_queued_emails(db: DbSession) -> None:
    db.info.pop(_PENDING_KEY, None)


def finish_pending_emails(timeout: float = SHUTDOWN_GRACE_SECONDS) -> None:
    """Give queued emails a chance to go out before the server process exits."""
    _, unsent = wait(list(_in_flight), timeout=timeout)
    if unsent:
        logger.error("Shutting down with %d email(s) not sent.", len(unsent))


def send_plain_email(*, to_email: str, subject: str, body: str) -> None:
    """Dispatch plain-text email (stdout console in development, SMTP in production)."""
    if settings.env.strip().lower() == "development":
        print(
            "\n"
            "================ [DEV EMAIL] ================\n"
            f"To: {to_email}\n"
            f"Subject: {subject}\n"
            f"{body}\n"
            "=============================================\n"
        )
        return

    if not settings.smtp_host:
        raise RuntimeError("SMTP_HOST must be configured in production to send emails.")

    msg = EmailMessage()
    msg["From"] = settings.smtp_from
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body)

    with smtplib.SMTP(
        settings.smtp_host, settings.smtp_port, timeout=SMTP_TIMEOUT_SECONDS
    ) as server:
        server.starttls()
        if settings.smtp_user and settings.smtp_password:
            server.login(settings.smtp_user, settings.smtp_password)
        server.send_message(msg)


def queue_invitation_email(
    db: DbSession,
    *,
    to_email: str,
    inviter_name: str,
    role_display_name: str,
    invite_token: str,
    personal_message: Optional[str] = None,
) -> None:
    """Queue an onboarding invitation email."""
    invite_link = f"{settings.frontend_url.rstrip('/')}/invite/{invite_token}"
    subject = "You're invited to the FOSS Club Management Portal"
    body_lines = [
        "Hi,",
        "",
        f"{inviter_name} invited you to join the FOSS Club Management Portal as {role_display_name}.",
        f"Invitation link (expires in 7 days): {invite_link}",
    ]
    if personal_message and personal_message.strip():
        body_lines.extend(["", f"Message from {inviter_name}:", personal_message.strip()])
    queue_email(db, to_email=to_email, subject=subject, body="\n".join(body_lines))
