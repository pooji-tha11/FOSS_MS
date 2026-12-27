"""Admin Members Management routes: list/filter, invite, edit role, suspend/reactivate, remove."""

from datetime import timedelta
import json
import secrets
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, field_validator
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import require_club_admin, require_permission
from app.models import AuditLog, Invitation, NotificationPreference, Project, ProjectMember, Role, Session, User
from app.services.auth import hash_token, log_audit, utcnow, verify_csrf
from app.services.email import queue_invitation_email

router = APIRouter(prefix="/api/v1/admin/members", tags=["admin-members"])

INVITE_TTL_DAYS = 7


class InviteMembersRequest(BaseModel):
    """Invite one or more members by email."""

    emails: list[str]
    role: Literal["member", "club_admin"] = "member"
    project_ids: list[int] = []
    personal_message: Optional[str] = None

    @field_validator("emails")
    @classmethod
    def validate_emails(cls, values: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in values:
            addr = raw.strip().lower()
            if not addr:
                continue
            if "@" not in addr or "." not in addr.split("@", 1)[1]:
                raise ValueError(f"Invalid email address: {raw}")
            if addr not in seen:
                seen.add(addr)
                cleaned.append(addr)
        if not cleaned:
            raise ValueError("Provide at least one email address.")
        return cleaned


class MemberProjectAssignment(BaseModel):
    """Project assignment on Edit Member."""

    project_id: int
    project_role: Literal["project_lead", "maintainer", "contributor"] = "contributor"


class EditMemberRequest(BaseModel):
    """Update a member's portal role, active/suspended status, display name, or project memberships."""

    role: Optional[Literal["member", "club_admin"]] = None
    status: Optional[Literal["active", "suspended"]] = None
    full_name: Optional[str] = None
    project_memberships: Optional[list[MemberProjectAssignment]] = None


class BulkMemberActionRequest(BaseModel):
    """Apply a role change or status change across multiple members."""

    user_ids: list[int]
    action: Literal["change_role", "suspend", "activate"]
    role: Optional[Literal["member", "club_admin"]] = None


def _active_admin_count(db: DbSession) -> int:
    return (
        db.scalar(
            select(func.count(User.id))
            .join(Role, User.role_id == Role.id)
            .where(User.status == "active", Role.name == "club_admin")
        )
        or 0
    )


def _next_public_id(db: DbSession) -> str:
    max_id = db.scalar(select(func.max(User.id))) or 0
    candidate = max_id + 1
    while db.scalar(select(User).where(User.public_id == f"USR-{candidate:03d}")) is not None:
        candidate += 1
    return f"USR-{candidate:03d}"


def _serialize_member(db: DbSession, user: User) -> dict:
    pms = db.scalars(
        select(ProjectMember)
        .options(joinedload(ProjectMember.project))
        .where(ProjectMember.user_id == user.id)
        .order_by(ProjectMember.id.asc())
    ).all()
    return {
        "id": user.id,
        "public_id": user.public_id,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role.name,
        "role_display_name": user.role.display_name,
        "status": user.status,
        "projects_count": len(pms),
        "projects": [
            {
                "project_id": pm.project_id,
                "key": pm.project.key if pm.project else "",
                "name": pm.project.name if pm.project else "",
                "project_role": pm.project_role,
            }
            for pm in pms
        ],
        "last_active_at": user.last_active_at.isoformat() if user.last_active_at else None,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


def _revoke_user_sessions(db: DbSession, user_id: int) -> None:
    now = utcnow()
    db.execute(
        update(Session)
        .where(Session.user_id == user_id, Session.revoked_at.is_(None))
        .values(revoked_at=now)
    )


def _reactivate_member(db: DbSession, user: User) -> str:
    """Lift a suspension and return the audit summary.

    Someone suspended before accepting their invitation goes back to "invited", with
    the invitation reopened, so reactivating never skips the acceptance step.
    """
    invites = db.scalars(
        select(Invitation).where(Invitation.email == user.email).order_by(Invitation.id.desc())
    ).all()
    never_joined = user.last_active_at is None and all(inv.accepted_at is None for inv in invites)
    if not invites or not never_joined:
        user.status = "active"
        return f"Reactivated member {user.email}"

    user.status = "invited"
    invites[0].status = "pending"
    invites[0].expires_at = utcnow() + timedelta(days=INVITE_TTL_DAYS)
    return f"Lifted suspension and reopened the invitation for {user.email}"


def _revoke_pending_invitations(db: DbSession, email: str) -> None:
    db.execute(
        update(Invitation)
        .where(Invitation.email == email, Invitation.status == "pending")
        .values(status="revoked")
    )


@router.get("")
def list_members(
    q: Optional[str] = None,
    role: str = "all",
    status_filter: str = Query(default="all", alias="status"),
    _admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("members", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List, search, and filter members from the database."""
    stmt = select(User).options(joinedload(User.role)).join(Role, User.role_id == Role.id)

    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(User.full_name).like(pattern),
                func.lower(User.email).like(pattern),
                func.lower(User.public_id).like(pattern),
            )
        )
    if role != "all":
        stmt = stmt.where(Role.name == role)
    if status_filter != "all":
        stmt = stmt.where(User.status == status_filter)

    users = db.scalars(stmt.order_by(User.id.asc())).all()
    return {
        "items": [_serialize_member(db, u) for u in users],
        "total": len(users),
        "active_admin_count": _active_admin_count(db),
    }


@router.post("/invite", status_code=status.HTTP_201_CREATED)
def invite_members(
    payload: InviteMembersRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("members", "create")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Invite one or more members by email, creating invited users and 7-day invitations."""
    verify_csrf(request)
    target_role = db.scalar(select(Role).where(Role.name == payload.role))
    if target_role is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")

    existing_users = {
        u.email: u
        for u in db.scalars(
            select(User).options(joinedload(User.role)).where(User.email.in_(payload.emails))
        ).all()
    }
    conflicts = [
        f"{email} ({existing_users[email].status})"
        for email in payload.emails
        if email in existing_users and existing_users[email].status != "invited"
    ]
    if conflicts:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Already exists in portal: {', '.join(conflicts)}",
        )

    now = utcnow()
    expires_at = now + timedelta(days=INVITE_TTL_DAYS)
    ip_address = request.client.host if request.client else None
    invited_items: list[dict] = []

    for email in payload.emails:
        user = existing_users.get(email)
        if user is None:
            local_name = email.split("@", 1)[0].replace(".", " ").replace("_", " ").title()
            user = User(
                public_id=_next_public_id(db),
                email=email,
                full_name=local_name[:150],
                club_title=target_role.display_name,
                role_id=target_role.id,
                status="invited",
                onboarding_completed=False,
            )
            db.add(user)
            db.flush()
            db.add(NotificationPreference(user_id=user.id))
            user.role = target_role
        else:
            user.role_id = target_role.id
            user.role = target_role
            _revoke_pending_invitations(db, email)

        raw_token = secrets.token_urlsafe(32)
        valid_project_ids: list[int] = []
        if payload.project_ids:
            projs = db.scalars(select(Project).where(Project.id.in_(payload.project_ids))).all()
            valid_project_ids = [p.id for p in projs]
            for pid in valid_project_ids:
                existing_pm = db.scalar(
                    select(ProjectMember).where(
                        ProjectMember.project_id == pid, ProjectMember.user_id == user.id
                    )
                )
                if existing_pm is None:
                    db.add(ProjectMember(project_id=pid, user_id=user.id, project_role="contributor"))

        db.add(
            Invitation(
                email=email,
                token_hash=hash_token(raw_token),
                role_id=target_role.id,
                invited_by_id=admin.id,
                personal_message=payload.personal_message,
                preset_project_ids_json=json.dumps(valid_project_ids) if valid_project_ids else None,
                status="pending",
                expires_at=expires_at,
            )
        )
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="role_access",
            action_name="Invite Sent",
            target_ref=f"{user.public_id} · {email}",
            summary=f"Invited {email} as {target_role.display_name}",
            ip_address=ip_address,
        )
        queue_invitation_email(
            db,
            to_email=email,
            inviter_name=admin.full_name,
            role_display_name=target_role.display_name,
            invite_token=raw_token,
            personal_message=payload.personal_message,
        )
        db.flush()
        invited_items.append(_serialize_member(db, user))

    db.commit()
    return {"invited": invited_items}


@router.patch("/{user_id}")
def edit_member(
    user_id: int,
    payload: EditMemberRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("members", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Update a member's role, active/suspended status, or name with last-admin guard."""
    verify_csrf(request)
    user = db.scalar(select(User).options(joinedload(User.role)).where(User.id == user_id))
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")

    if user.status == "invited" and payload.status == "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invited users become active when they accept their invitation and sign in.",
        )

    old_role = user.role.name
    old_status = user.status
    new_role_name = payload.role or old_role
    new_status = payload.status or old_status

    is_active_admin = old_status == "active" and old_role == "club_admin"
    loses_admin_seat = new_role_name != "club_admin" or new_status != "active"
    if is_active_admin and loses_admin_seat and _active_admin_count(db) <= 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot demote or suspend the last active Club Admin.",
        )

    ip_address = request.client.host if request.client else None

    if payload.role and payload.role != old_role:
        new_role_obj = db.scalar(select(Role).where(Role.name == payload.role))
        if new_role_obj is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")
        user.role_id = new_role_obj.id
        user.role = new_role_obj
        user.club_title = new_role_obj.display_name
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="role_access",
            action_name="Role Updated",
            target_ref=f"{user.public_id} · {user.email}",
            summary=f"Changed portal role from {old_role} to {new_role_obj.name}",
            ip_address=ip_address,
        )

    if payload.status and payload.status != old_status:
        if payload.status == "suspended":
            user.status = "suspended"
            _revoke_user_sessions(db, user.id)
            _revoke_pending_invitations(db, user.email)
            log_audit(
                db,
                actor=admin,
                actor_label=admin.full_name,
                action_type="role_access",
                action_name="Member Suspended",
                target_ref=f"{user.public_id} · {user.email}",
                summary=f"Suspended member {user.email} and revoked active sessions",
                ip_address=ip_address,
            )
        elif payload.status == "active":
            summary = _reactivate_member(db, user)
            log_audit(
                db,
                actor=admin,
                actor_label=admin.full_name,
                action_type="role_access",
                action_name="Member Reactivated",
                target_ref=f"{user.public_id} · {user.email}",
                summary=summary,
                ip_address=ip_address,
            )

    if payload.full_name is not None and payload.full_name.strip() != user.full_name:
        cleaned_name = payload.full_name.strip()
        if not cleaned_name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Name cannot be empty.")
        user.full_name = cleaned_name[:150]
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="role_access",
            action_name="Member Updated",
            target_ref=f"{user.public_id} · {user.email}",
            summary=f"Updated display name to {user.full_name}",
            ip_address=ip_address,
        )

    if payload.project_memberships is not None:
        current_pms = db.scalars(
            select(ProjectMember)
            .options(joinedload(ProjectMember.project))
            .where(ProjectMember.user_id == user.id)
        ).all()
        desired_map = {pm.project_id: pm.project_role for pm in payload.project_memberships}

        for cur_pm in current_pms:
            if cur_pm.project_role == "project_lead":
                new_role_on_proj = desired_map.get(cur_pm.project_id)
                if new_role_on_proj != "project_lead":
                    lead_count = (
                        db.scalar(
                            select(func.count(ProjectMember.id)).where(
                                ProjectMember.project_id == cur_pm.project_id,
                                ProjectMember.project_role == "project_lead",
                            )
                        )
                        or 0
                    )
                    if lead_count <= 1:
                        proj_label = cur_pm.project.key if cur_pm.project else cur_pm.project_id
                        raise HTTPException(
                            status_code=status.HTTP_409_CONFLICT,
                            detail=f"Cannot remove or demote the last Project Lead on project {proj_label}.",
                        )

        # Update rows in place so specialty labels and join dates survive
        current_by_project = {pm.project_id: pm for pm in current_pms}
        for pid, cur_pm in current_by_project.items():
            if pid not in desired_map:
                db.delete(cur_pm)
        for pid, prole in desired_map.items():
            if pid in current_by_project:
                current_by_project[pid].project_role = prole
                continue
            if db.get(Project, pid) is None:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown project id {pid}.")
            db.add(ProjectMember(project_id=pid, user_id=user.id, project_role=prole))

        # Projects this user no longer leads need another of their leads as primary
        db.flush()
        for cur_pm in current_pms:
            proj = cur_pm.project
            if proj and proj.lead_id == user.id and desired_map.get(proj.id) != "project_lead":
                proj.lead_id = db.scalar(
                    select(ProjectMember.user_id)
                    .where(
                        ProjectMember.project_id == proj.id,
                        ProjectMember.project_role == "project_lead",
                    )
                    .order_by(ProjectMember.id.asc())
                )
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="project_sprint",
            action_name="Project Memberships Updated",
            target_ref=f"{user.public_id} · {user.email}",
            summary=f"Updated project memberships for {user.email}",
            ip_address=ip_address,
        )

    db.commit()
    db.refresh(user)
    return {"member": _serialize_member(db, user)}


@router.post("/bulk")
def bulk_member_action(
    payload: BulkMemberActionRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("members", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Apply bulk role change, suspend, or reactivation with last-admin protection."""
    verify_csrf(request)
    if not payload.user_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No members selected.")
    if payload.action == "change_role" and payload.role is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Role is required.")

    targets = db.scalars(
        select(User).options(joinedload(User.role)).where(User.id.in_(payload.user_ids))
    ).all()
    if not targets:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No matching members found.")

    active_admins_total = _active_admin_count(db)
    admins_losing_seat = sum(
        1
        for u in targets
        if u.status == "active"
        and u.role.name == "club_admin"
        and (
            payload.action == "suspend"
            or (payload.action == "change_role" and payload.role != "club_admin")
        )
    )
    if active_admins_total - admins_losing_seat < 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot demote or suspend the last active Club Admin.",
        )

    ip_address = request.client.host if request.client else None
    new_role_obj = None
    if payload.action == "change_role":
        new_role_obj = db.scalar(select(Role).where(Role.name == payload.role))
        if new_role_obj is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")

    updated: list[dict] = []
    for u in targets:
        if payload.action == "change_role" and new_role_obj is not None:
            if u.role_id != new_role_obj.id:
                old_role = u.role.name
                u.role_id = new_role_obj.id
                u.role = new_role_obj
                u.club_title = new_role_obj.display_name
                log_audit(
                    db,
                    actor=admin,
                    actor_label=admin.full_name,
                    action_type="role_access",
                    action_name="Role Updated",
                    target_ref=f"{u.public_id} · {u.email}",
                    summary=f"Bulk role change from {old_role} to {new_role_obj.name}",
                    ip_address=ip_address,
                )
        elif payload.action == "suspend":
            if u.status != "suspended":
                u.status = "suspended"
                _revoke_user_sessions(db, u.id)
                _revoke_pending_invitations(db, u.email)
                log_audit(
                    db,
                    actor=admin,
                    actor_label=admin.full_name,
                    action_type="role_access",
                    action_name="Member Suspended",
                    target_ref=f"{u.public_id} · {u.email}",
                    summary=f"Bulk suspended member {u.email} and revoked active sessions",
                    ip_address=ip_address,
                )
        elif payload.action == "activate":
            if u.status == "suspended":
                summary = _reactivate_member(db, u)
                log_audit(
                    db,
                    actor=admin,
                    actor_label=admin.full_name,
                    action_type="role_access",
                    action_name="Member Reactivated",
                    target_ref=f"{u.public_id} · {u.email}",
                    summary=summary,
                    ip_address=ip_address,
                )
        updated.append(_serialize_member(db, u))

    db.commit()
    return {"items": updated}


@router.delete("/{user_id}")
def remove_member(
    user_id: int,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("members", "delete")),
    db: DbSession = Depends(get_db),
) -> dict[str, str]:
    """Remove a member from the club, terminating all sessions and logging to audit_logs."""
    verify_csrf(request)
    user = db.scalar(select(User).options(joinedload(User.role)).where(User.id == user_id))
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")

    if user.status == "active" and user.role.name == "club_admin" and _active_admin_count(db) <= 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot remove the last active Club Admin.",
        )

    # Guard against removing the last Project Lead of any project
    user_lead_pms = db.scalars(
        select(ProjectMember)
        .options(joinedload(ProjectMember.project))
        .where(ProjectMember.user_id == user.id, ProjectMember.project_role == "project_lead")
    ).all()
    for pm in user_lead_pms:
        lead_count = (
            db.scalar(
                select(func.count(ProjectMember.id)).where(
                    ProjectMember.project_id == pm.project_id,
                    ProjectMember.project_role == "project_lead",
                )
            )
            or 0
        )
        if lead_count <= 1:
            proj_key = pm.project.key if pm.project else str(pm.project_id)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot remove user because they are the last Project Lead on project {proj_key}.",
            )

    ip_address = request.client.host if request.client else None
    target_ref = f"{user.public_id} · {user.email}"
    removed_email = user.email

    # Revoke active sessions immediately before deleting user
    _revoke_user_sessions(db, user.id)
    db.execute(delete(Invitation).where(Invitation.email == removed_email))
    db.execute(update(AuditLog).where(AuditLog.actor_id == user.id).values(actor_id=None))
    db.execute(update(Invitation).where(Invitation.invited_by_id == user.id).values(invited_by_id=None))

    log_audit(
        db,
        actor=admin if admin.id != user.id else None,
        actor_label=admin.full_name,
        action_type="role_access",
        action_name="Member Removed",
        target_ref=target_ref,
        summary=f"Removed {removed_email} from the club and ended all sessions",
        ip_address=ip_address,
    )

    db.delete(user)
    db.commit()
    return {"status": "removed", "email": removed_email}
