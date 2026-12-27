"""Authentication and RBAC FastAPI dependencies."""

from datetime import timezone
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.models import ClubSettings, RolePermission, Session, User
from app.services.auth import SESSION_COOKIE_NAME, hash_token, utcnow


def get_current_session_and_user(
    request: Request,
    db: DbSession = Depends(get_db),
) -> tuple[Session, User]:
    """Validate httpOnly session cookie and return (Session, active User)."""
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    token_hash = hash_token(raw_token)
    session_row = db.scalar(
        select(Session)
        .options(joinedload(Session.user).joinedload(User.role))
        .where(Session.session_token_hash == token_hash)
    )
    if session_row is None or session_row.revoked_at is not None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session is invalid or revoked.",
        )

    now = utcnow()
    expires_at = session_row.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has expired.",
        )

    if session_row.auth_stage != "authenticated":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Two-factor verification required.",
        )

    user = session_row.user
    if user.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is not active.",
        )

    if user.role.name != "club_admin":
        cfg = db.get(ClubSettings, 1)
        if cfg is not None and cfg.maintenance_mode:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Portal is currently in maintenance mode.",
            )

    session_row.last_seen_at = now
    db.commit()
    return session_row, user


def get_current_user(
    session_and_user: tuple[Session, User] = Depends(get_current_session_and_user),
) -> User:
    """Return the authenticated, active User."""
    return session_and_user[1]


def require_club_admin(user: User = Depends(get_current_user)) -> User:
    """Require the caller to hold the Club Admin portal role."""
    if user.role.name != "club_admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Club Admin role required.",
        )
    return user


_ACTION_COLUMNS = {"view": "can_view", "create": "can_create", "edit": "can_edit", "delete": "can_delete"}


def has_permission(db: DbSession, user: User, resource: str, action: str) -> bool:
    """Return True iff the user's portal role grants an action on a resource."""
    perm = db.scalar(
        select(RolePermission).where(
            RolePermission.role_id == user.role_id,
            RolePermission.resource == resource,
        )
    )
    return perm is not None and bool(getattr(perm, _ACTION_COLUMNS[action]))


def ensure_permission(db: DbSession, user: User, resource: str, action: str) -> None:
    """Raise 403 unless the user's portal role grants an action on a resource."""
    if not has_permission(db, user, resource, action):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Missing {action} permission on {resource}.",
        )


def require_permission(resource: str, action: str):
    """Return a dependency enforcing CRUD permission on a portal resource."""

    def _checker(
        user: User = Depends(get_current_user),
        db: DbSession = Depends(get_db),
    ) -> User:
        ensure_permission(db, user, resource, action)
        return user

    return _checker
