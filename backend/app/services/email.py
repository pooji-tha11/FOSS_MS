"""Email dispatch service: prints to console in development, sends via SMTP in production."""

from email.message import EmailMessage
import smtplib
from typing import Optional

from app.config import settings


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

    with smtplib.SMTP(settings.smtp_host, settings.smtp_port) as server:
        server.starttls()
        if settings.smtp_user and settings.smtp_password:
            server.login(settings.smtp_user, settings.smtp_password)
        server.send_message(msg)


def send_invitation_email(
    *,
    to_email: str,
    inviter_name: str,
    role_display_name: str,
    invite_token: str,
    personal_message: Optional[str] = None,
) -> None:
    """Send an onboarding invitation email."""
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
    send_plain_email(to_email=to_email, subject=subject, body="\n".join(body_lines))


def send_notification_email(*, to_email: str, subject: str, body: str) -> None:
    """Send a notification alert email respecting console/SMTP environment settings."""
    send_plain_email(to_email=to_email, subject=subject, body=body)
