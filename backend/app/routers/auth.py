"""Authentication routes (temporary dev login for ENV=development, session info, logout)."""

from datetime import timezone
import hmac
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.config import settings
from app.database import get_db
from app.dependencies.auth import (
    get_current_user,
    require_club_admin,
)
from app.models import ClubSettings, Invitation, RolePermission, Session, User
from app.services.auth import (
    SESSION_COOKIE_NAME,
    clear_session_cookies,
    create_user_session,
    hash_token,
    log_audit,
    set_session_cookies,
    utcnow,
    verify_csrf,
)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


class DevLoginRequest(BaseModel):
    """Request body for temporary development-only login."""

    email: str
    password: str

    @field_validator("email")
    @classmethod
    def validate_email_format(cls, value: str) -> str:
        """Accept standard and .local test emails."""
        cleaned = value.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@", 1)[1]:
            raise ValueError("Invalid email address.")
        return cleaned


@router.post("/dev-login")
def dev_login(
    payload: DevLoginRequest,
    request: Request,
    response: Response,
    db: DbSession = Depends(get_db),
) -> dict:
    """Authenticate using shared DEV_LOGIN_PASSWORD when ENV=development."""
    if (
        settings.env.strip().lower() != "development"
        or not settings.enable_dev_login
        or not settings.dev_login_password
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dev login is disabled.",
        )

    if not hmac.compare_digest(payload.password, settings.dev_login_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    normalized_email = payload.email.strip().lower()
    user = db.scalar(
        select(User).options(joinedload(User.role)).where(User.email == normalized_email)
    )
    ip_address = request.client.host if request.client else None

    if user is None:
        log_audit(
            db,
            actor=None,
            actor_label=normalized_email,
            action_type="auth_2fa",
            action_name="Dev Login Rejected",
            target_ref=normalized_email,
            summary="Uninvited email attempted dev login",
            ip_address=ip_address,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access is invite-only.",
        )

    if user.status == "suspended":
        log_audit(
            db,
            actor=user,
            actor_label=user.full_name,
            action_type="auth_2fa",
            action_name="Dev Login Blocked",
            target_ref=f"{user.public_id} · {user.email}",
            summary=f"Login blocked for user with status '{user.status}'",
            ip_address=ip_address,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Account is {user.status}.",
        )

    if user.status == "invited":
        now = utcnow()
        all_invites = db.scalars(
            select(Invitation).where(Invitation.email == normalized_email)
        ).all()
        if all_invites:
            valid_pending = []
            for inv in all_invites:
                if inv.status != "pending":
                    continue
                exp = inv.expires_at
                if exp.tzinfo is None:
                    exp = exp.replace(tzinfo=timezone.utc)
                if exp > now:
                    valid_pending.append(inv)
            if not valid_pending:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Invitation is expired or revoked. Ask a Club Admin for a new invite.",
                )
            for inv in valid_pending:
                inv.status = "accepted"
                inv.accepted_at = now
        user.status = "active"
        log_audit(
            db,
            actor=user,
            actor_label=user.full_name,
            action_type="auth_2fa",
            action_name="Invited Member Activated",
            target_ref=f"{user.public_id} · {user.email}",
            summary=f"Accepted invitation and activated {user.email} via dev login",
            ip_address=ip_address,
        )
    elif user.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Account is {user.status}.",
        )

    if user.role.name != "club_admin":
        cfg = db.get(ClubSettings, 1)
        if cfg is not None and cfg.maintenance_mode:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Portal is currently in maintenance mode.",
            )

    session_token, csrf_token, _ = create_user_session(db, user, request)
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="auth_2fa",
        action_name="Dev Login Success",
        target_ref=f"{user.public_id} · {user.email}",
        summary=f"Signed in via temporary dev login ({user.role.display_name})",
        ip_address=ip_address,
    )
    db.commit()
    set_session_cookies(response, session_token, csrf_token)

    return {
        "user": {
            "public_id": user.public_id,
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role.name,
            "role_display_name": user.role.display_name,
            "status": user.status,
            "onboarding_completed": user.onboarding_completed,
        }
    }


@router.get("/me")
def get_me(
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Return the authenticated user's profile summary and portal permissions."""
    perms = db.scalars(
        select(RolePermission).where(RolePermission.role_id == user.role_id)
    ).all()
    return {
        "public_id": user.public_id,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role.name,
        "role_display_name": user.role.display_name,
        "status": user.status,
        "onboarding_completed": user.onboarding_completed,
        "permissions": {
            p.resource: {
                "view": p.can_view,
                "create": p.can_create,
                "edit": p.can_edit,
                "delete": p.can_delete,
            }
            for p in perms
        },
    }


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: DbSession = Depends(get_db),
) -> dict[str, str]:
    """Revoke the current server-side session and clear httpOnly cookies.

    Skips the usual session checks so logging out also works during maintenance
    or once the session has expired.
    """
    verify_csrf(request)
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    if raw_token:
        session_row = db.scalar(select(Session).where(Session.session_token_hash == hash_token(raw_token)))
        if session_row is not None and session_row.revoked_at is None:
            session_row.revoked_at = utcnow()
            db.commit()
    clear_session_cookies(response)
    return {"status": "logged_out"}


@router.get("/admin-check")
def admin_check(admin: User = Depends(require_club_admin)) -> dict[str, str]:
    """Verify backend Club Admin role enforcement."""
    return {"status": "ok", "role": admin.role.name, "email": admin.email}
