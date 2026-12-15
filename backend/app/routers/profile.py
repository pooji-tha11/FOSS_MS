"""My Profile and Settings routes: profile, notifications, and active session management."""

from datetime import timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, field_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session as DbSession

from app.database import get_db
from app.dependencies.auth import get_current_session_and_user, get_current_user
from app.models import NotificationPreference, Project, ProjectMember, Session, User, UserSkill
from app.services.auth import clear_session_cookies, utcnow, verify_csrf

router = APIRouter(prefix="/api/v1/profile", tags=["profile"])


def _validate_http_url(val: Optional[str]) -> Optional[str]:
    if val is None:
        return None
    cleaned = val.strip()
    if not cleaned:
        return None
    if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
        raise ValueError("URL must start with https:// or http://")
    return cleaned[:500]


class ProfileUpdateRequest(BaseModel):
    """Editable fields on a user's own profile."""

    full_name: str
    bio: Optional[str] = None
    skills: list[str] = []
    github_url: Optional[str] = None
    linkedin_url: Optional[str] = None

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Full name cannot be empty.")
        return cleaned[:150]

    @field_validator("github_url", "linkedin_url")
    @classmethod
    def validate_links(cls, v: Optional[str]) -> Optional[str]:
        return _validate_http_url(v)

    @field_validator("skills")
    @classmethod
    def normalize_skills(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in values:
            s = raw.strip()
            if not s:
                continue
            key = s.lower()
            if key not in seen:
                seen.add(key)
                cleaned.append(s[:80])
        return cleaned[:25]


class NotificationPrefsRequest(BaseModel):
    """Email and in-app notification preference matrix."""

    task_assigned_email: bool
    task_assigned_inapp: bool
    sprint_email: bool
    sprint_inapp: bool
    ticket_email: bool
    ticket_inapp: bool
    mention_email: bool
    mention_inapp: bool
    announcement_email: bool
    announcement_inapp: bool


class OnboardingRequest(BaseModel):
    """Profile Setup Wizard payload (bio, GitHub username, skill tags, starter projects, or skip)."""

    bio: Optional[str] = None
    github_username: Optional[str] = None
    skills: list[str] = []
    project_ids: list[int] = []
    skip: bool = False

    @field_validator("skills")
    @classmethod
    def normalize_skills(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in values:
            s = raw.strip()
            if not s:
                continue
            key = s.lower()
            if key not in seen:
                seen.add(key)
                cleaned.append(s[:80])
        return cleaned[:25]


def _get_or_create_prefs(db: DbSession, user_id: int) -> NotificationPreference:
    prefs = db.get(NotificationPreference, user_id)
    if prefs is None:
        prefs = NotificationPreference(user_id=user_id)
        db.add(prefs)
        db.commit()
        db.refresh(prefs)
    return prefs


def _serialize_profile_bundle(db: DbSession, user: User, current_session_id: int) -> dict:
    skills = db.scalars(
        select(UserSkill.skill_name)
        .where(UserSkill.user_id == user.id)
        .order_by(UserSkill.id.asc())
    ).all()
    prefs = _get_or_create_prefs(db, user.id)

    now = utcnow()
    raw_sessions = db.scalars(
        select(Session)
        .where(Session.user_id == user.id, Session.revoked_at.is_(None))
        .order_by(Session.last_seen_at.desc())
    ).all()
    active_sessions = []
    for s in raw_sessions:
        exp = s.expires_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp <= now:
            continue
        active_sessions.append(
            {
                "id": s.id,
                "device_label": s.device_label or "Browser session",
                "ip_address": s.ip_address,
                "location_label": s.location_label,
                "last_seen_at": s.last_seen_at.isoformat() if s.last_seen_at else None,
                "created_at": s.created_at.isoformat() if s.created_at else None,
                "is_current": s.id == current_session_id,
            }
        )

    return {
        "profile": {
            "id": user.id,
            "public_id": user.public_id,
            "email": user.email,
            "full_name": user.full_name,
            "club_title": user.club_title or user.role.display_name,
            "bio": user.bio or "",
            "github_username": user.github_username or "",
            "github_url": user.github_url or "",
            "linkedin_url": user.linkedin_url or "",
            "role": user.role.name,
            "role_display_name": user.role.display_name,
            "onboarding_completed": user.onboarding_completed,
            "skills": list(skills),
        },
        "notifications": {
            "task_assigned_email": prefs.task_assigned_email,
            "task_assigned_inapp": prefs.task_assigned_inapp,
            "sprint_email": prefs.sprint_email,
            "sprint_inapp": prefs.sprint_inapp,
            "ticket_email": prefs.ticket_email,
            "ticket_inapp": prefs.ticket_inapp,
            "mention_email": prefs.mention_email,
            "mention_inapp": prefs.mention_inapp,
            "announcement_email": prefs.announcement_email,
            "announcement_inapp": prefs.announcement_inapp,
        },
        "sessions": active_sessions,
    }


def _apply_profile_update(db: DbSession, user: User, payload: ProfileUpdateRequest) -> None:
    user.full_name = payload.full_name
    user.bio = payload.bio.strip() if payload.bio else None
    user.github_url = payload.github_url
    user.linkedin_url = payload.linkedin_url

    db.execute(delete(UserSkill).where(UserSkill.user_id == user.id))
    for skill in payload.skills:
        db.add(UserSkill(user_id=user.id, skill_name=skill))

    db.commit()
    db.refresh(user)


@router.get("")
def get_my_profile(
    session_and_user: tuple[Session, User] = Depends(get_current_session_and_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Fetch the signed-in user's profile, notification preferences, and active sessions."""
    session_row, user = session_and_user
    return _serialize_profile_bundle(db, user, session_row.id)


@router.put("")
def update_my_profile(
    payload: ProfileUpdateRequest,
    request: Request,
    session_and_user: tuple[Session, User] = Depends(get_current_session_and_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Update the signed-in user's own profile (name, bio, skills, links)."""
    verify_csrf(request)
    session_row, user = session_and_user
    _apply_profile_update(db, user, payload)
    return _serialize_profile_bundle(db, user, session_row.id)


@router.put("/notifications")
def update_my_notifications(
    payload: NotificationPrefsRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Update the signed-in user's email and in-app notification preferences."""
    verify_csrf(request)
    prefs = _get_or_create_prefs(db, user.id)
    for field, val in payload.model_dump().items():
        setattr(prefs, field, val)
    db.commit()
    db.refresh(prefs)
    return {"notifications": payload.model_dump()}


@router.post("/onboarding")
def complete_onboarding(
    payload: OnboardingRequest,
    request: Request,
    session_and_user: tuple[Session, User] = Depends(get_current_session_and_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Complete or skip the Profile Setup Wizard (no avatar upload, no project picker in Phase 1)."""
    verify_csrf(request)
    session_row, user = session_and_user
    if not payload.skip:
        user.bio = payload.bio.strip() if payload.bio and payload.bio.strip() else None
        gh = (payload.github_username or "").strip().lstrip("@")
        user.github_username = gh[:100] if gh else None
        if gh and not user.github_url:
            user.github_url = f"https://github.com/{gh}"
        db.execute(delete(UserSkill).where(UserSkill.user_id == user.id))
        for skill in payload.skills:
            db.add(UserSkill(user_id=user.id, skill_name=skill))
        if payload.project_ids:
            open_projects = db.scalars(
                select(Project).where(
                    Project.id.in_(payload.project_ids),
                    Project.visibility == "club_wide",
                    Project.status.notin_(["draft", "archived"]),
                )
            ).all()
            for proj in open_projects:
                existing_pm = db.scalar(
                    select(ProjectMember).where(
                        ProjectMember.project_id == proj.id,
                        ProjectMember.user_id == user.id,
                    )
                )
                if existing_pm is None:
                    db.add(
                        ProjectMember(
                            project_id=proj.id,
                            user_id=user.id,
                            project_role="contributor",
                        )
                    )

    user.onboarding_completed = True
    db.commit()
    db.refresh(user)
    return _serialize_profile_bundle(db, user, session_row.id)


@router.put("/{user_id}")
def update_profile_by_id(
    user_id: int,
    payload: ProfileUpdateRequest,
    request: Request,
    session_and_user: tuple[Session, User] = Depends(get_current_session_and_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Guard against editing another user's profile (403)."""
    verify_csrf(request)
    session_row, user = session_and_user
    if user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only edit your own profile.",
        )
    _apply_profile_update(db, user, payload)
    return _serialize_profile_bundle(db, user, session_row.id)


@router.delete("/sessions/{session_id}")
def revoke_my_session(
    session_id: int,
    request: Request,
    response: Response,
    session_and_user: tuple[Session, User] = Depends(get_current_session_and_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Revoke one of the current user's active sessions (403 for another user's session)."""
    verify_csrf(request)
    current_session, user = session_and_user
    target = db.get(Session, session_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found.")
    if target.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot log out another user's session.",
        )

    if target.revoked_at is None:
        target.revoked_at = utcnow()
        db.commit()

    revoked_current = target.id == current_session.id
    if revoked_current:
        clear_session_cookies(response)

    return {"status": "revoked", "session_id": session_id, "revoked_current": revoked_current}
