"""Admin and Member Project routes: visibility rules, immutable keys, Project Lead guards, audit log."""

import json
import re
from typing import Annotated, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user, require_club_admin, require_permission
from app.models import Project, ProjectLabel, ProjectMember, Task, User
from app.services.attachments import delete_entity_attachments
from app.services.auth import log_audit, verify_csrf

admin_router = APIRouter(prefix="/api/v1/admin/projects", tags=["admin-projects"])
router = APIRouter(prefix="/api/v1/projects", tags=["projects"])

KEY_RE = re.compile(r"^[A-Z0-9][A-Z0-9-]{1,19}$")
DEFAULT_COLUMNS = ["Backlog", "To Do", "In Progress", "In Review", "Done"]
DEFAULT_LABELS = [
    ("Feature", "foss-green"),
    ("Good First Issue", "status-blue"),
    ("Docs", "status-amber"),
    ("Infra", "near-black"),
]


def _validate_http_url(val: Optional[str]) -> Optional[str]:
    if val is None:
        return None
    cleaned = val.strip()
    if not cleaned:
        return None
    if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
        raise ValueError("Repository URL must start with https:// or http://")
    return cleaned[:500]


class ProjectMemberInput(BaseModel):
    """Initial or updated project member role assignment."""

    user_id: int
    project_role: Literal["project_lead", "maintainer", "contributor"] = "contributor"
    specialty_label: Optional[str] = None


class CreateProjectRequest(BaseModel):
    """Create project payload (Admin only)."""

    key: str
    name: str
    description: Optional[str] = None
    repo_url: Optional[str] = None
    license_spdx: Optional[str] = None
    tech_stack: list[str] = []
    visibility: Literal["club_wide", "invite_only"] = "club_wide"
    board_columns: list[str] = DEFAULT_COLUMNS
    default_sprint_weeks: Literal[1, 2, 3, 4] = 2
    status: Literal["draft", "active"] = "active"
    is_public_featured: bool = False
    lead_id: int
    members: list[ProjectMemberInput] = []

    @field_validator("key")
    @classmethod
    def validate_key(cls, v: str) -> str:
        cleaned = v.strip().upper()
        if not KEY_RE.match(cleaned):
            raise ValueError("Project key must be 2-20 uppercase letters, digits, or hyphens.")
        return cleaned

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Project name cannot be empty.")
        return cleaned[:150]

    @field_validator("repo_url")
    @classmethod
    def validate_repo(cls, v: Optional[str]) -> Optional[str]:
        return _validate_http_url(v)

    @field_validator("board_columns")
    @classmethod
    def validate_columns(cls, cols: list[str]) -> list[str]:
        cleaned = [c.strip() for c in cols if c and c.strip()]
        return cleaned or list(DEFAULT_COLUMNS)


class AdminEditProjectRequest(BaseModel):
    """Admin update project payload (key is immutable after creation)."""

    key: Optional[str] = None
    name: Optional[str] = None
    description: Optional[str] = None
    repo_url: Optional[str] = None
    license_spdx: Optional[str] = None
    tech_stack: Optional[list[str]] = None
    visibility: Optional[Literal["club_wide", "invite_only"]] = None
    board_columns: Optional[list[str]] = None
    default_sprint_weeks: Optional[Literal[1, 2, 3, 4]] = None
    status: Optional[Literal["draft", "active", "on_hold", "completed", "archived"]] = None
    health: Optional[Literal["on_track", "at_risk", "blocked"]] = None
    is_public_featured: Optional[bool] = None
    lead_id: Optional[int] = None
    members: Optional[list[ProjectMemberInput]] = None

    @field_validator("repo_url")
    @classmethod
    def validate_repo(cls, v: Optional[str]) -> Optional[str]:
        return _validate_http_url(v)


class ProjectSettingsUpdateRequest(BaseModel):
    """Project Lead / Admin project settings update (key is immutable)."""

    key: Optional[str] = None
    name: Optional[str] = None
    description: Optional[str] = None
    repo_url: Optional[str] = None
    license_spdx: Optional[str] = None
    tech_stack: Optional[list[str]] = None
    visibility: Optional[Literal["club_wide", "invite_only"]] = None
    board_columns: Optional[list[str]] = None
    default_sprint_weeks: Optional[Literal[1, 2, 3, 4]] = None
    status: Optional[Literal["active", "on_hold", "completed", "archived"]] = None
    notify_sprint_channel: Optional[bool] = None
    labels: Optional[list[str]] = None

    @field_validator("repo_url")
    @classmethod
    def validate_repo(cls, v: Optional[str]) -> Optional[str]:
        return _validate_http_url(v)


class UpdateProjectMemberRoleRequest(BaseModel):
    """Change a project member's role."""

    project_role: Literal["project_lead", "maintainer", "contributor"]
    specialty_label: Optional[str] = None


def _parse_json_list(raw: Optional[str], fallback: list[str]) -> list[str]:
    if not raw:
        return list(fallback)
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else list(fallback)
    except Exception:
        return list(fallback)


def _serialize_project(
    db: DbSession,
    project: Project,
    *,
    current_user: Optional[User] = None,
) -> dict:
    members_sorted = sorted(project.members, key=lambda m: (0 if m.project_role == "project_lead" else 1, m.id))
    lead_member = next((m for m in members_sorted if m.user_id == project.lead_id), None) or next(
        (m for m in members_sorted if m.project_role == "project_lead"), None
    )
    my_membership = (
        next((m for m in members_sorted if m.user_id == current_user.id), None)
        if current_user is not None
        else None
    )
    is_admin = current_user is not None and current_user.role.name == "club_admin"
    my_role = my_membership.project_role if my_membership else None
    can_manage = bool(is_admin or my_role == "project_lead")

    return {
        "id": project.id,
        "key": project.key,
        "name": project.name,
        "description": project.description or "",
        "repo_url": project.repo_url or "",
        "license_spdx": project.license_spdx or "",
        "tech_stack": _parse_json_list(project.tech_stack_json, []),
        "visibility": project.visibility,
        "board_columns": _parse_json_list(project.board_columns_json, DEFAULT_COLUMNS),
        "default_sprint_weeks": project.default_sprint_weeks,
        "status": project.status,
        "health": project.health,
        "is_public_featured": project.is_public_featured,
        "notify_sprint_channel": project.notify_sprint_channel,
        "lead_id": lead_member.user_id if lead_member else project.lead_id,
        "lead_name": lead_member.user.full_name if lead_member and lead_member.user else "Unassigned",
        "members_count": len(members_sorted),
        "members": [
            {
                "id": m.id,
                "user_id": m.user_id,
                "public_id": m.user.public_id if m.user else "",
                "full_name": m.user.full_name if m.user else "",
                "email": m.user.email if m.user else "",
                "project_role": m.project_role,
                "specialty_label": m.specialty_label or "",
            }
            for m in members_sorted
        ],
        "labels": [
            {"id": lbl.id, "name": lbl.name, "color_token": lbl.color_token}
            for lbl in sorted(project.labels, key=lambda x: x.id)
        ],
        "current_user_project_role": my_role,
        "can_manage_settings": can_manage,
        "created_at": project.created_at.isoformat() if project.created_at else None,
        "updated_at": project.updated_at.isoformat() if project.updated_at else None,
    }


def _load_project(db: DbSession, project_id: int) -> Optional[Project]:
    return db.scalar(
        select(Project)
        .options(
            joinedload(Project.members).joinedload(ProjectMember.user),
            joinedload(Project.labels),
        )
        .where(Project.id == project_id)
    )


def _get_visible_project_or_404(db: DbSession, project_id: int, user: User) -> Project:
    project = _load_project(db, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    if user.role.name == "club_admin":
        return project

    is_member = any(m.user_id == user.id for m in project.members)
    if project.status == "draft":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    if project.visibility == "invite_only" and not is_member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    return project


def _require_project_lead_or_admin(db: DbSession, project_id: int, user: User) -> Project:
    project = _get_visible_project_or_404(db, project_id, user)
    if user.role.name == "club_admin":
        return project
    membership = next((m for m in project.members if m.user_id == user.id), None)
    if membership is None or membership.project_role != "project_lead":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a Project Lead or Club Admin can manage this project.",
        )
    return project


def _sync_lead_id(project: Project) -> None:
    leads = [m for m in project.members if m.project_role == "project_lead"]
    if leads:
        if project.lead_id not in {m.user_id for m in leads}:
            project.lead_id = leads[0].user_id


# ---------------- ADMIN ENDPOINTS ---------------- #


@admin_router.get("")
def admin_list_projects(
    q: Optional[str] = None,
    archive_status: str = "active",
    _admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("projects", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List all projects for Club Admin with search and archive filter."""
    stmt = select(Project).options(
        joinedload(Project.members).joinedload(ProjectMember.user),
        joinedload(Project.labels),
    )
    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Project.name).like(pattern), func.lower(Project.key).like(pattern))
        )
    if archive_status == "active":
        stmt = stmt.where(Project.status != "archived")
    elif archive_status == "archived":
        stmt = stmt.where(Project.status == "archived")

    projects = db.scalars(stmt.order_by(Project.id.asc())).unique().all()
    eligible_users = db.scalars(
        select(User).where(User.status == "active").order_by(User.full_name.asc())
    ).all()
    return {
        "items": [_serialize_project(db, p) for p in projects],
        "total": len(projects),
        "eligible_users": [
            {"id": u.id, "full_name": u.full_name, "email": u.email, "public_id": u.public_id}
            for u in eligible_users
        ],
    }


@admin_router.post("", status_code=status.HTTP_201_CREATED)
def admin_create_project(
    payload: CreateProjectRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("projects", "create")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Create a new project (unique key, initial Project Lead required, audit logged)."""
    verify_csrf(request)
    if db.scalar(select(Project).where(Project.key == payload.key)) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Project key '{payload.key}' already exists.",
        )

    lead_user = db.get(User, payload.lead_id)
    if lead_user is None or lead_user.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Project Lead must be an active user.",
        )

    project = Project(
        key=payload.key,
        name=payload.name,
        description=payload.description.strip() if payload.description else None,
        repo_url=payload.repo_url,
        license_spdx=payload.license_spdx.strip() if payload.license_spdx else None,
        tech_stack_json=json.dumps([t.strip() for t in payload.tech_stack if t.strip()]),
        visibility=payload.visibility,
        board_columns_json=json.dumps(payload.board_columns),
        default_sprint_weeks=payload.default_sprint_weeks,
        status=payload.status,
        is_public_featured=payload.is_public_featured,
        lead_id=lead_user.id,
    )
    db.add(project)
    db.flush()

    seen_users: set[int] = {lead_user.id}
    db.add(
        ProjectMember(
            project_id=project.id,
            user_id=lead_user.id,
            project_role="project_lead",
            specialty_label="Project Lead",
        )
    )

    for m in payload.members:
        if m.user_id in seen_users:
            continue
        target_user = db.get(User, m.user_id)
        if target_user is None or target_user.status == "suspended":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid or suspended user id {m.user_id}.",
            )
        seen_users.add(m.user_id)
        db.add(
            ProjectMember(
                project_id=project.id,
                user_id=m.user_id,
                project_role=m.project_role,
                specialty_label=m.specialty_label,
            )
        )

    for lbl_name, color_tok in DEFAULT_LABELS:
        db.add(ProjectLabel(project_id=project.id, name=lbl_name, color_token=color_tok))

    log_audit(
        db,
        actor=admin,
        actor_label=admin.full_name,
        action_type="project_sprint",
        action_name="Project Created",
        target_ref=f"{project.key} · {project.name}",
        summary=f"Created {project.visibility} project {project.key} ({project.name}) led by {lead_user.full_name}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"project": _serialize_project(db, _load_project(db, project.id), current_user=admin)}


@admin_router.get("/{project_id}")
def admin_get_project(
    project_id: int,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("projects", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Fetch a single project for admin editing."""
    project = _load_project(db, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    return {"project": _serialize_project(db, project, current_user=admin)}


@admin_router.patch("/{project_id}")
def admin_edit_project(
    project_id: int,
    payload: AdminEditProjectRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("projects", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Update project fields (rejecting any project key change) and record in Audit Log."""
    verify_csrf(request)
    project = _load_project(db, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    if payload.key is not None and payload.key.strip().upper() != project.key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Project key cannot be changed after creation.",
        )

    changes: list[str] = []
    if payload.name is not None:
        cleaned = payload.name.strip()
        if not cleaned:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Project name cannot be empty.")
        if cleaned != project.name:
            project.name = cleaned[:150]
            changes.append(f"name='{project.name}'")
    if payload.description is not None:
        desc = payload.description.strip() or None
        if desc != project.description:
            project.description = desc
            changes.append("description")
    if payload.repo_url is not None or (
        "repo_url" in payload.model_fields_set and payload.repo_url is None
    ):
        if payload.repo_url != project.repo_url:
            project.repo_url = payload.repo_url
            changes.append("repo_url")
    if payload.license_spdx is not None:
        lic = payload.license_spdx.strip() or None
        if lic != project.license_spdx:
            project.license_spdx = lic
            changes.append("license")
    if payload.tech_stack is not None:
        project.tech_stack_json = json.dumps([t.strip() for t in payload.tech_stack if t.strip()])
        changes.append("tech_stack")
    if payload.visibility is not None and payload.visibility != project.visibility:
        project.visibility = payload.visibility
        changes.append(f"visibility={payload.visibility}")
    if payload.board_columns is not None:
        cols = [c.strip() for c in payload.board_columns if c and c.strip()]
        if cols:
            project.board_columns_json = json.dumps(cols)
            changes.append("board_columns")
    if payload.default_sprint_weeks is not None and payload.default_sprint_weeks != project.default_sprint_weeks:
        project.default_sprint_weeks = payload.default_sprint_weeks
        changes.append(f"sprint_weeks={payload.default_sprint_weeks}")
    if payload.status is not None and payload.status != project.status:
        project.status = payload.status
        changes.append(f"status={payload.status}")
    if payload.health is not None and payload.health != project.health:
        project.health = payload.health
        changes.append(f"health={payload.health}")
    if payload.is_public_featured is not None and payload.is_public_featured != project.is_public_featured:
        project.is_public_featured = payload.is_public_featured
        changes.append(f"public_featured={payload.is_public_featured}")

    new_lead: Optional[User] = None
    if payload.lead_id is not None and payload.lead_id != project.lead_id:
        new_lead = db.get(User, payload.lead_id)
        if new_lead is None or new_lead.status != "active":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Project Lead user.")

    current = {pm.user_id: pm for pm in project.members}
    if payload.members is not None:
        desired: dict[int, ProjectMemberInput] = {}
        for m in payload.members:
            desired.setdefault(m.user_id, m)
        kept_ids = set(desired) | ({new_lead.id} if new_lead else set())
        if new_lead is None and not any(m.project_role == "project_lead" for m in desired.values()):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A project must always have at least one Project Lead.",
            )

        # Update rows in place so fields the client did not send, like specialty labels, survive
        members_changed = False
        for uid, pm in current.items():
            if uid not in kept_ids:
                project.members.remove(pm)
                members_changed = True
        for uid, m in desired.items():
            pm = current.get(uid)
            if pm is None:
                u = db.get(User, uid)
                if u is None or u.status == "suspended":
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid user {uid}.")
                project.members.append(
                    ProjectMember(user_id=uid, project_role=m.project_role, specialty_label=m.specialty_label)
                )
                members_changed = True
                continue
            if pm.project_role != m.project_role:
                pm.project_role = m.project_role
                members_changed = True
            if "specialty_label" in m.model_fields_set and pm.specialty_label != m.specialty_label:
                pm.specialty_label = m.specialty_label
                members_changed = True
        if members_changed:
            changes.append("members")

    if new_lead is not None:
        lead_pm = next((pm for pm in project.members if pm.user_id == new_lead.id), None)
        if lead_pm is None:
            project.members.append(ProjectMember(user_id=new_lead.id, project_role="project_lead"))
        else:
            lead_pm.project_role = "project_lead"
        project.lead_id = new_lead.id
        changes.append(f"lead={new_lead.full_name}")
    _sync_lead_id(project)

    if changes:
        action_name = "Project Archived" if payload.status == "archived" else "Project Updated"
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="project_sprint",
            action_name=action_name,
            target_ref=f"{project.key} · {project.name}",
            summary=f"Updated {project.key}: {', '.join(changes)}",
            ip_address=request.client.host if request.client else None,
        )

    db.commit()
    return {"project": _serialize_project(db, _load_project(db, project.id), current_user=admin)}


@admin_router.post("/{project_id}/archive")
def admin_archive_project(
    project_id: int,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("projects", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Archive a project (Admin only)."""
    verify_csrf(request)
    project = _load_project(db, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    if project.status != "archived":
        project.status = "archived"
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="project_sprint",
            action_name="Project Archived",
            target_ref=f"{project.key} · {project.name}",
            summary=f"Archived project {project.key} ({project.name})",
            ip_address=request.client.host if request.client else None,
        )
        db.commit()

    return {"project": _serialize_project(db, _load_project(db, project.id), current_user=admin)}


@admin_router.delete("/{project_id}")
def admin_delete_project(
    project_id: int,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("projects", "delete")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Permanently delete a project (Admin only, audit logged)."""
    verify_csrf(request)
    project = _load_project(db, project_id)
    if project is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    target_ref = f"{project.key} · {project.name}"
    for tid in db.scalars(select(Task.id).where(Task.project_id == project.id)).all():
        delete_entity_attachments(db, "task", tid)
    log_audit(
        db,
        actor=admin,
        actor_label=admin.full_name,
        action_type="project_sprint",
        action_name="Project Deleted",
        target_ref=target_ref,
        summary=f"Deleted project {target_ref}",
        ip_address=request.client.host if request.client else None,
    )
    db.delete(project)
    db.commit()
    return {"status": "deleted", "key": project.key}


# ---------------- MEMBER & PROJECT LEAD ENDPOINTS ---------------- #


@router.get("/pickable")
def list_pickable_projects(
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """List projects available for Invite Member, Edit Member, or Profile Setup Wizard."""
    stmt = select(Project).where(Project.status.notin_(["draft", "archived"]))
    if user.role.name != "club_admin":
        stmt = stmt.where(Project.visibility == "club_wide")
    projects = db.scalars(stmt.order_by(Project.name.asc())).all()
    return {
        "items": [
            {
                "id": p.id,
                "key": p.key,
                "name": p.name,
                "visibility": p.visibility,
                "description": p.description or "",
                "tech_stack": _parse_json_list(p.tech_stack_json, []),
            }
            for p in projects
        ]
    }


@router.get("")
def list_my_projects(
    q: Optional[str] = None,
    status_filter: Annotated[str, Query(alias="status")] = "all",
    scope: str = "mine",
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("projects", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List projects visible to the caller (mine vs open club_wide projects)."""
    stmt = select(Project).options(
        joinedload(Project.members).joinedload(ProjectMember.user),
        joinedload(Project.labels),
    )

    if user.role.name != "club_admin":
        stmt = stmt.where(Project.status != "draft")

    if scope == "mine":
        stmt = stmt.join(ProjectMember, ProjectMember.project_id == Project.id).where(
            ProjectMember.user_id == user.id
        )
    elif scope == "open":
        stmt = stmt.where(Project.visibility == "club_wide", Project.status != "archived")
    else:
        # Visible projects: all club_wide + invite_only where caller is a member (or all for admin)
        if user.role.name != "club_admin":
            member_proj_ids = select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)
            stmt = stmt.where(
                or_(Project.visibility == "club_wide", Project.id.in_(member_proj_ids))
            )

    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(func.lower(Project.name).like(pattern), func.lower(Project.key).like(pattern))
        )
    if status_filter != "all":
        stmt = stmt.where(Project.status == status_filter)

    projects = db.scalars(stmt.order_by(Project.id.asc())).unique().all()
    return {
        "items": [_serialize_project(db, p, current_user=user) for p in projects],
        "total": len(projects),
    }


@router.post("/{project_id}/join")
def join_open_project(
    project_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("projects", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Allow a member to join a club_wide active project as Contributor (404 for invite_only)."""
    verify_csrf(request)
    project = _get_visible_project_or_404(db, project_id, user)
    if project.visibility != "club_wide" or project.status == "archived":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    existing = next((m for m in project.members if m.user_id == user.id), None)
    if existing is None:
        db.add(ProjectMember(project_id=project.id, user_id=user.id, project_role="contributor"))
        log_audit(
            db,
            actor=user,
            actor_label=user.full_name,
            action_type="project_sprint",
            action_name="Project Joined",
            target_ref=f"{project.key} · {project.name}",
            summary=f"{user.full_name} joined {project.key} as Contributor",
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
    return {"project": _serialize_project(db, _load_project(db, project.id), current_user=user)}


@router.get("/{project_id}")
def get_project_detail(
    project_id: int,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("projects", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Return Project Overview & Members (non-members get 404 on invite_only projects)."""
    project = _get_visible_project_or_404(db, project_id, user)
    eligible_users = []
    if user.role.name == "club_admin" or any(
        m.user_id == user.id and m.project_role == "project_lead" for m in project.members
    ):
        eligible_users = [
            {"id": u.id, "full_name": u.full_name, "email": u.email, "public_id": u.public_id}
            for u in db.scalars(
                select(User).where(User.status == "active").order_by(User.full_name.asc())
            ).all()
        ]
    return {
        "project": _serialize_project(db, project, current_user=user),
        "eligible_users": eligible_users,
    }


@router.patch("/{project_id}/settings")
def update_project_settings(
    project_id: int,
    payload: ProjectSettingsUpdateRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Update Project Settings (Project Lead of this project or Club Admin; 404 for invite_only non-member)."""
    verify_csrf(request)
    project = _require_project_lead_or_admin(db, project_id, user)

    if payload.key is not None and payload.key.strip().upper() != project.key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Project key cannot be changed after creation.",
        )

    changes: list[str] = []
    if payload.name is not None:
        cleaned = payload.name.strip()
        if not cleaned:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Project name cannot be empty.")
        if cleaned != project.name:
            project.name = cleaned[:150]
            changes.append(f"name='{project.name}'")
    if payload.description is not None:
        desc = payload.description.strip() or None
        if desc != project.description:
            project.description = desc
            changes.append("description")
    if "repo_url" in payload.model_fields_set and payload.repo_url != project.repo_url:
        project.repo_url = payload.repo_url
        changes.append("repo_url")
    if payload.license_spdx is not None:
        lic = payload.license_spdx.strip() or None
        if lic != project.license_spdx:
            project.license_spdx = lic
            changes.append("license")
    if payload.tech_stack is not None:
        project.tech_stack_json = json.dumps([t.strip() for t in payload.tech_stack if t.strip()])
        changes.append("tech_stack")
    if payload.visibility is not None and payload.visibility != project.visibility:
        project.visibility = payload.visibility
        changes.append(f"visibility={payload.visibility}")
    if payload.board_columns is not None:
        cols = [c.strip() for c in payload.board_columns if c and c.strip()]
        if cols:
            project.board_columns_json = json.dumps(cols)
            changes.append("board_columns")
    if payload.default_sprint_weeks is not None and payload.default_sprint_weeks != project.default_sprint_weeks:
        project.default_sprint_weeks = payload.default_sprint_weeks
        changes.append(f"sprint_weeks={payload.default_sprint_weeks}")
    if payload.status is not None and payload.status != project.status:
        project.status = payload.status
        changes.append(f"status={payload.status}")
    if payload.notify_sprint_channel is not None and payload.notify_sprint_channel != project.notify_sprint_channel:
        project.notify_sprint_channel = payload.notify_sprint_channel
        changes.append(f"notify_sprint_channel={payload.notify_sprint_channel}")
    if payload.labels is not None:
        desired: dict[str, str] = {}
        for raw_lbl in payload.labels:
            lbl = raw_lbl.strip()[:60].strip()
            if lbl:
                desired.setdefault(lbl.lower(), lbl)

        # Diff against existing rows: recreating a label would drop it from every task using it
        labels_changed = False
        for existing_lbl in list(project.labels):
            new_name = desired.pop(existing_lbl.name.lower(), None)
            if new_name is None:
                db.delete(existing_lbl)
                labels_changed = True
            elif new_name != existing_lbl.name:
                existing_lbl.name = new_name
                labels_changed = True
        for lbl in desired.values():
            db.add(ProjectLabel(project_id=project.id, name=lbl, color_token="foss-green"))
            labels_changed = True
        if labels_changed:
            changes.append("labels")

    if changes:
        action_name = "Project Archived" if payload.status == "archived" else "Project Settings Updated"
        log_audit(
            db,
            actor=user,
            actor_label=user.full_name,
            action_type="project_sprint",
            action_name=action_name,
            target_ref=f"{project.key} · {project.name}",
            summary=f"Updated settings on {project.key}: {', '.join(changes)}",
            ip_address=request.client.host if request.client else None,
        )

    db.commit()
    return {"project": _serialize_project(db, _load_project(db, project.id), current_user=user)}


@router.post("/{project_id}/members", status_code=status.HTTP_201_CREATED)
def add_project_member(
    project_id: int,
    payload: ProjectMemberInput,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Add a member to a project (Project Lead of this project or Club Admin)."""
    verify_csrf(request)
    project = _require_project_lead_or_admin(db, project_id, user)

    target_user = db.get(User, payload.user_id)
    if target_user is None or target_user.status == "suspended":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or suspended user.")

    if any(m.user_id == payload.user_id for m in project.members):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="User is already a project member.")

    db.add(
        ProjectMember(
            project_id=project.id,
            user_id=target_user.id,
            project_role=payload.project_role,
            specialty_label=payload.specialty_label,
        )
    )
    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Project Member Added",
        target_ref=f"{project.key} · {target_user.email}",
        summary=f"Added {target_user.full_name} to {project.key} as {payload.project_role}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"project": _serialize_project(db, _load_project(db, project.id), current_user=user)}


@router.patch("/{project_id}/members/{member_user_id}")
def update_project_member_role(
    project_id: int,
    member_user_id: int,
    payload: UpdateProjectMemberRoleRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Change a project member's role (cannot demote the last Project Lead)."""
    verify_csrf(request)
    project = _require_project_lead_or_admin(db, project_id, user)

    pm = next((m for m in project.members if m.user_id == member_user_id), None)
    if pm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project member not found.")

    lead_count = sum(1 for m in project.members if m.project_role == "project_lead")
    if pm.project_role == "project_lead" and payload.project_role != "project_lead" and lead_count <= 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A project must always have at least one Project Lead.",
        )

    old_role = pm.project_role
    pm.project_role = payload.project_role
    if payload.specialty_label is not None:
        pm.specialty_label = payload.specialty_label.strip() or None
    _sync_lead_id(project)

    if old_role != payload.project_role:
        log_audit(
            db,
            actor=user,
            actor_label=user.full_name,
            action_type="project_sprint",
            action_name="Project Member Role Updated",
            target_ref=f"{project.key} · {pm.user.email if pm.user else member_user_id}",
            summary=f"Changed project role on {project.key} from {old_role} to {payload.project_role}",
            ip_address=request.client.host if request.client else None,
        )

    db.commit()
    return {"project": _serialize_project(db, _load_project(db, project.id), current_user=user)}


@router.delete("/{project_id}/members/{member_user_id}")
def remove_project_member(
    project_id: int,
    member_user_id: int,
    request: Request,
    user: User = Depends(get_current_user),
    db: DbSession = Depends(get_db),
) -> dict:
    """Remove a member from a project (cannot remove the last Project Lead)."""
    verify_csrf(request)
    project = _require_project_lead_or_admin(db, project_id, user)

    pm = next((m for m in project.members if m.user_id == member_user_id), None)
    if pm is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project member not found.")

    lead_count = sum(1 for m in project.members if m.project_role == "project_lead")
    if pm.project_role == "project_lead" and lead_count <= 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot remove the last Project Lead from a project.",
        )

    target_email = pm.user.email if pm.user else str(member_user_id)
    db.delete(pm)
    db.flush()
    db.refresh(project)
    _sync_lead_id(project)

    log_audit(
        db,
        actor=user,
        actor_label=user.full_name,
        action_type="project_sprint",
        action_name="Project Member Removed",
        target_ref=f"{project.key} · {target_email}",
        summary=f"Removed {target_email} from project {project.key}",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"project": _serialize_project(db, _load_project(db, project.id), current_user=user)}
