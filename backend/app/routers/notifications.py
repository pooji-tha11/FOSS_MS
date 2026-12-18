"""User notification feed and mark-as-read endpoints (strictly owner-scoped)."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.models import Notification, User
from app.services.auth import verify_csrf

router = APIRouter(prefix="/api/v1/notifications", tags=["notifications"])


def _serialize_notification(n: Notification) -> dict:
    return {
        "id": n.id,
        "category": n.category,
        "title": n.title,
        "target_url": n.target_url,
        "actor_id": n.actor_id,
        "actor_name": n.actor.full_name if n.actor else "System",
        "is_read": n.is_read,
        "created_at": n.created_at.isoformat() if n.created_at else None,
    }


def _unread_count(db: DbSession, user_id: int) -> int:
    return (
        db.scalar(
            select(func.count(Notification.id)).where(
                Notification.user_id == user_id,
                Notification.is_read.is_(False),
            )
        )
        or 0
    )


@router.get("")
def list_notifications(
    filter_by: Literal["all", "unread", "mentions"] = "all",
    limit: int = 50,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """List only the authenticated user's notifications with unread badge count."""
    safe_limit = max(1, min(limit, 100))
    stmt = (
        select(Notification)
        .options(joinedload(Notification.actor))
        .where(Notification.user_id == user.id)
    )
    if filter_by == "unread":
        stmt = stmt.where(Notification.is_read.is_(False))
    elif filter_by == "mentions":
        stmt = stmt.where(Notification.category == "mention")

    items = (
        db.scalars(stmt.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(safe_limit))
        .all()
    )
    return {
        "items": [_serialize_notification(n) for n in items],
        "unread_count": _unread_count(db, user.id),
    }


@router.post("/{notification_id}/read")
def mark_notification_read(
    notification_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Mark one notification read (only allowed for its recipient; 403 otherwise)."""
    verify_csrf(request)
    notif = db.scalar(
        select(Notification)
        .options(joinedload(Notification.actor))
        .where(Notification.id == notification_id)
    )
    if notif is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    if notif.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can manage only your own notifications.",
        )

    if not notif.is_read:
        notif.is_read = True
        db.commit()

    return {
        "notification": _serialize_notification(notif),
        "unread_count": _unread_count(db, user.id),
    }


@router.post("/read-all")
def mark_all_notifications_read(
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Mark all of the current user's notifications as read."""
    verify_csrf(request)
    db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.is_read.is_(False))
        .values(is_read=True)
    )
    db.commit()
    return {"unread_count": 0}
