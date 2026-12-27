"""Session, CSRF, and audit-logging helpers."""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
from typing import Optional

from fastapi import HTTPException, Request, Response, status
from sqlalchemy.orm import Session as DbSession

from app.config import settings
from app.models import AuditLog, Session, User

SESSION_COOKIE_NAME = "foss_session"
CSRF_COOKIE_NAME = "foss_csrf"
SESSION_TTL_HOURS = 24 * 7
# Cookies outlive the session so the server can say it expired, not just that nobody is signed in
COOKIE_TTL_HOURS = SESSION_TTL_HOURS + 24 * 30


def utcnow() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


def hash_token(raw_token: str) -> str:
    """Hash a session or invite token with SHA-256 for storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_user_session(
    db: DbSession,
    user: User,
    request: Request,
    auth_stage: str = "authenticated",
) -> tuple[str, str, Session]:
    """Create a persisted server-side session and return (session_token, csrf_token, Session)."""
    raw_session_token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(24)
    now = utcnow()
    user_agent = (request.headers.get("user-agent") or "")[:500]
    ip_address = request.client.host if request.client else None

    session_row = Session(
        user_id=user.id,
        session_token_hash=hash_token(raw_session_token),
        auth_stage=auth_stage,
        user_agent=user_agent or None,
        device_label=user_agent[:150] if user_agent else "Browser session",
        ip_address=ip_address,
        last_seen_at=now,
        expires_at=now + timedelta(hours=SESSION_TTL_HOURS),
    )
    db.add(session_row)
    user.last_active_at = now
    db.flush()
    return raw_session_token, csrf_token, session_row


def set_session_cookies(response: Response, session_token: str, csrf_token: str) -> None:
    """Attach httpOnly session cookie and readable CSRF double-submit cookie."""
    is_prod = settings.env.strip().lower() != "development"
    max_age = COOKIE_TTL_HOURS * 3600
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_token,
        httponly=True,
        secure=is_prod,
        samesite="lax",
        path="/",
        max_age=max_age,
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        httponly=False,
        secure=is_prod,
        samesite="lax",
        path="/",
        max_age=max_age,
    )


def clear_session_cookies(response: Response) -> None:
    """Clear session and CSRF cookies."""
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    response.delete_cookie(key=CSRF_COOKIE_NAME, path="/")


def verify_csrf(request: Request) -> None:
    """Validate double-submit CSRF token on state-changing authenticated requests."""
    cookie_token = request.cookies.get(CSRF_COOKIE_NAME, "")
    header_token = request.headers.get("x-csrf-token", "")
    if not cookie_token or not header_token or not hmac.compare_digest(cookie_token, header_token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid or missing CSRF token.",
        )


def log_audit(
    db: DbSession,
    *,
    actor: Optional[User],
    actor_label: str,
    action_type: str,
    action_name: str,
    target_ref: str,
    summary: str,
    ip_address: Optional[str] = None,
) -> None:
    """Append an immutable entry to audit_logs."""
    db.add(
        AuditLog(
            actor_id=actor.id if actor else None,
            actor_label=actor_label,
            action_type=action_type,
            action_name=action_name,
            target_ref=target_ref,
            summary=summary,
            ip_address=ip_address,
        )
    )
