"""Admin-only, read-only Audit Log routes (search, filter, pagination, CSV export)."""

import csv
from datetime import datetime, time, timedelta, timezone
import io
import math
from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session as DbSession

from app.database import get_db
from app.dependencies.auth import require_club_admin, require_permission
from app.models import AuditLog, User
from app.services.auth import utcnow

router = APIRouter(prefix="/api/v1/admin/audit-logs", tags=["admin-audit-logs"])


def _parse_date(date_str: str, *, end_of_day: bool = False) -> datetime:
    try:
        parsed = datetime.strptime(date_str.strip(), "%Y-%m-%d").date()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid date format '{date_str}'. Expected YYYY-MM-DD.",
        ) from exc
    t = time(23, 59, 59, 999999) if end_of_day else time(0, 0, 0)
    return datetime.combine(parsed, t, tzinfo=timezone.utc)


def _apply_audit_filters(
    stmt,
    *,
    q: Optional[str],
    date_range: str,
    start_date: Optional[str],
    end_date: Optional[str],
    actor: str,
    action_type: str,
):
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(AuditLog.target_ref).like(pattern),
                func.lower(AuditLog.summary).like(pattern),
                func.lower(AuditLog.action_name).like(pattern),
                func.lower(AuditLog.actor_label).like(pattern),
            )
        )

    now = utcnow()
    if date_range == "7d":
        stmt = stmt.where(AuditLog.created_at >= now - timedelta(days=7))
    elif date_range == "30d":
        stmt = stmt.where(AuditLog.created_at >= now - timedelta(days=30))
    elif date_range == "semester":
        stmt = stmt.where(AuditLog.created_at >= now - timedelta(days=180))
    elif date_range != "all":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid date_range. Use 'all', '7d', '30d', or 'semester'.",
        )

    if start_date and start_date.strip():
        stmt = stmt.where(AuditLog.created_at >= _parse_date(start_date, end_of_day=False))
    if end_date and end_date.strip():
        stmt = stmt.where(AuditLog.created_at <= _parse_date(end_date, end_of_day=True))

    if actor != "all":
        stmt = stmt.where(AuditLog.actor_label == actor)

    if action_type != "all":
        stmt = stmt.where(AuditLog.action_type == action_type)

    return stmt


def _serialize_log(entry: AuditLog) -> dict:
    return {
        "id": entry.id,
        "actor_id": entry.actor_id,
        "actor_label": entry.actor_label,
        "action_type": entry.action_type,
        "action_name": entry.action_name,
        "target_ref": entry.target_ref,
        "summary": entry.summary,
        "ip_address": entry.ip_address,
        "created_at": entry.created_at.isoformat() if entry.created_at else None,
    }


def _csv_safe(value: Optional[str]) -> str:
    text = value or ""
    if text.startswith(("=", "+", "-", "@")):
        return "'" + text
    return text


@router.get("")
def list_audit_logs(
    q: Optional[str] = None,
    date_range: str = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    actor: str = "all",
    action_type: str = "all",
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
    _admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("reports", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List immutable audit log events with search, filters, and pagination."""
    base_stmt = _apply_audit_filters(
        select(AuditLog),
        q=q,
        date_range=date_range,
        start_date=start_date,
        end_date=end_date,
        actor=actor,
        action_type=action_type,
    )

    total = db.scalar(select(func.count()).select_from(base_stmt.subquery())) or 0
    total_pages = max(1, math.ceil(total / page_size))
    offset = (page - 1) * page_size

    rows = db.scalars(
        base_stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset(offset)
        .limit(page_size)
    ).all()

    distinct_actors = db.scalars(
        select(AuditLog.actor_label).distinct().order_by(AuditLog.actor_label.asc())
    ).all()

    return {
        "items": [_serialize_log(r) for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "actors": list(distinct_actors),
    }


@router.get("/export")
def export_audit_logs_csv(
    q: Optional[str] = None,
    date_range: str = "all",
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    actor: str = "all",
    action_type: str = "all",
    _admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("reports", "view")),
    db: DbSession = Depends(get_db),
) -> Response:
    """Export filtered audit log events as CSV."""
    stmt = _apply_audit_filters(
        select(AuditLog),
        q=q,
        date_range=date_range,
        start_date=start_date,
        end_date=end_date,
        actor=actor,
        action_type=action_type,
    ).order_by(AuditLog.created_at.desc(), AuditLog.id.desc())

    rows = db.scalars(stmt).all()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Timestamp (UTC)", "Actor", "Action Type", "Action", "Target", "Summary", "IP Address"])
    for r in rows:
        ts = r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else ""
        writer.writerow([
            ts,
            _csv_safe(r.actor_label),
            _csv_safe(r.action_type),
            _csv_safe(r.action_name),
            _csv_safe(r.target_ref),
            _csv_safe(r.summary),
            _csv_safe(r.ip_address),
        ])

    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="audit_log.csv"'},
    )
