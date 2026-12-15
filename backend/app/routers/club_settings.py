"""Admin-only Club Settings routes with audit logging."""

import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, field_validator
from sqlalchemy.orm import Session as DbSession

from app.database import get_db
from app.dependencies.auth import require_club_admin, require_permission
from app.models import ClubSettings, User
from app.services.auth import log_audit, verify_csrf

router = APIRouter(prefix="/api/v1/admin/settings", tags=["admin-settings"])

SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class ClubSettingsUpdateRequest(BaseModel):
    """Editable club identity and workspace default fields."""

    club_name: str
    portal_slug: str
    maintainer_contact_email: str
    github_org_url: Optional[str] = None
    default_sprint_weeks: Literal[1, 2, 3]
    ticket_auto_close_days: Optional[Literal[7, 14]] = None
    public_project_directory: bool
    overdue_ticket_alerts: bool
    maintenance_mode: bool = False
    maintenance_eta_utc: Optional[str] = None

    @field_validator("club_name")
    @classmethod
    def validate_club_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Club name cannot be empty.")
        return cleaned[:150]

    @field_validator("portal_slug")
    @classmethod
    def validate_slug(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not cleaned or not SLUG_RE.match(cleaned):
            raise ValueError("Portal slug must contain lowercase letters, numbers, and hyphens only.")
        return cleaned[:100]

    @field_validator("maintainer_contact_email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@", 1)[1]:
            raise ValueError("Invalid maintainer contact email.")
        return cleaned[:255]

    @field_validator("github_org_url")
    @classmethod
    def validate_github_org(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
            raise ValueError("GitHub Organization URL must start with https:// or http://")
        return cleaned[:500]


def _get_or_create_settings(db: DbSession) -> ClubSettings:
    cfg = db.get(ClubSettings, 1)
    if cfg is None:
        cfg = ClubSettings(id=1)
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
    return cfg


def _serialize_settings(cfg: ClubSettings) -> dict:
    return {
        "club_name": cfg.club_name,
        "portal_slug": cfg.portal_slug,
        "maintainer_contact_email": cfg.maintainer_contact_email,
        "github_org_url": cfg.github_org_url or "",
        "default_sprint_weeks": cfg.default_sprint_weeks,
        "ticket_auto_close_days": cfg.ticket_auto_close_days,
        "public_project_directory": cfg.public_project_directory,
        "overdue_ticket_alerts": cfg.overdue_ticket_alerts,
        "maintenance_mode": cfg.maintenance_mode,
        "maintenance_eta_utc": cfg.maintenance_eta_utc or "",
        "updated_at": cfg.updated_at.isoformat() if cfg.updated_at else None,
    }


@router.get("")
def get_club_settings(
    _admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("settings", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Return singleton Club Settings (Club Admin only)."""
    return _serialize_settings(_get_or_create_settings(db))


@router.put("")
def update_club_settings(
    payload: ClubSettingsUpdateRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("settings", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Save Club Settings and record every changed field in audit_logs."""
    verify_csrf(request)
    cfg = _get_or_create_settings(db)

    fields = (
        ("club_name", "Club Name"),
        ("portal_slug", "Portal Slug"),
        ("maintainer_contact_email", "Maintainer Contact Email"),
        ("github_org_url", "GitHub Organization"),
        ("default_sprint_weeks", "Sprint Duration"),
        ("ticket_auto_close_days", "Ticket Auto-Close"),
        ("public_project_directory", "Public Project Directory"),
        ("overdue_ticket_alerts", "Overdue Ticket Alerts"),
        ("maintenance_mode", "Maintenance Mode"),
        ("maintenance_eta_utc", "Maintenance ETA"),
    )
    changes: list[str] = []
    for attr, label in fields:
        old_val = getattr(cfg, attr)
        new_val = getattr(payload, attr)
        if old_val != new_val:
            setattr(cfg, attr, new_val)
            changes.append(f"{label}: {old_val!r} -> {new_val!r}")

    if changes:
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="club_settings",
            action_name="Settings Saved",
            target_ref="Club Settings",
            summary=f"Updated club settings ({'; '.join(changes)})",
            ip_address=request.client.host if request.client else None,
        )

    db.commit()
    db.refresh(cfg)
    return _serialize_settings(cfg)
