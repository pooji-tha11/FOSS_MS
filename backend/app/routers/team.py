"""Team Directory & Member Profile routes with active-member and project-visibility isolation."""

from typing import Annotated, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.database import get_db
from app.dependencies.auth import get_current_user, has_permission, require_permission
from app.models import Project, ProjectMember, Role, Task, User, UserSkill
from app.routers.projects import _get_visible_project_or_404
from app.services.notifications import user_can_access_project

router = APIRouter(prefix="/api/v1/team", tags=["team"])


def _visible_projects_for_viewer(db: DbSession, viewer: User) -> list[Project]:
    stmt = select(Project).options(joinedload(Project.members))
    if viewer.role.name != "club_admin":
        member_proj_ids = select(ProjectMember.project_id).where(ProjectMember.user_id == viewer.id)
        stmt = stmt.where(
            Project.status != "draft",
            or_(Project.visibility == "club_wide", Project.id.in_(member_proj_ids)),
        )
    return db.scalars(stmt.order_by(Project.name.asc())).unique().all()


def _serialize_directory_member(u: User) -> dict:
    return {
        "id": u.id,
        "public_id": u.public_id,
        "full_name": u.full_name,
        "email": u.email,
        "club_title": u.club_title or (u.role.display_name if u.role else "Member"),
        "role_name": u.role.name if u.role else "member",
        "role_display_name": u.role.display_name if u.role else "Member",
        "status": u.status,
        "bio": u.bio or "",
        "github_username": u.github_username or "",
        "skills": [s.skill_name for s in u.skills],
    }


@router.get("")
def list_team_directory(
    q: Optional[str] = None,
    role: str = "all",
    skill: str = "all",
    project_id: Optional[int] = None,
    status_filter: Annotated[str, Query(alias="status")] = "active",
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("members", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List club members (non-admins see active users only; filterable by role, skill, project)."""
    is_admin = user.role.name == "club_admin"

    stmt = (
        select(User)
        .join(Role, User.role_id == Role.id)
        .options(joinedload(User.role), joinedload(User.skills))
    )

    # Suspended and invited users are strictly visible to Club Admins only
    if not is_admin:
        stmt = stmt.where(User.status == "active")
    elif status_filter != "all":
        stmt = stmt.where(User.status == status_filter)

    if role in ("club_admin", "member"):
        stmt = stmt.where(Role.name == role)

    if skill and skill != "all":
        stmt = stmt.where(
            exists(
                select(UserSkill.id).where(
                    UserSkill.user_id == User.id,
                    func.lower(UserSkill.skill_name) == skill.strip().lower(),
                )
            )
        )

    if project_id is not None:
        _get_visible_project_or_404(db, project_id, user)
        stmt = stmt.where(
            exists(
                select(ProjectMember.id).where(
                    ProjectMember.project_id == project_id,
                    ProjectMember.user_id == User.id,
                )
            )
        )

    if q and q.strip():
        pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(User.full_name).like(pattern),
                func.lower(User.email).like(pattern),
                func.lower(func.coalesce(User.club_title, "")).like(pattern),
                func.lower(func.coalesce(User.github_username, "")).like(pattern),
                exists(
                    select(UserSkill.id).where(
                        UserSkill.user_id == User.id,
                        func.lower(UserSkill.skill_name).like(pattern),
                    )
                ),
            )
        )

    members = db.scalars(stmt.order_by(User.full_name.asc())).unique().all()

    # Collect distinct skill tags from visible active members
    skill_stmt = select(UserSkill.skill_name).join(User, UserSkill.user_id == User.id)
    if not is_admin:
        skill_stmt = skill_stmt.where(User.status == "active")
    distinct_skills = sorted({s for s in db.scalars(skill_stmt).all() if s}, key=str.lower)

    visible_projects = _visible_projects_for_viewer(db, user)

    return {
        "items": [_serialize_directory_member(m) for m in members],
        "total": len(members),
        "skills": distinct_skills,
        "projects": [{"id": p.id, "key": p.key, "name": p.name} for p in visible_projects],
        "is_admin": is_admin,
    }


@router.get("/{member_id}")
def get_member_profile(
    member_id: int,
    user: User = Depends(get_current_user),
    _perm: User = Depends(require_permission("members", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Return a member's profile (404 to non-admins for suspended/invited; filters hidden projects)."""
    target = db.scalar(
        select(User)
        .options(joinedload(User.role), joinedload(User.skills))
        .where(User.id == member_id)
    )
    is_admin = user.role.name == "club_admin"
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")
    if target.status != "active" and not is_admin:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")

    # Filter Projects tab strictly by what the VIEWER is allowed to see
    memberships = (
        db.scalars(
            select(ProjectMember)
            .options(joinedload(ProjectMember.project).joinedload(Project.members))
            .where(ProjectMember.user_id == target.id)
            .order_by(ProjectMember.id.asc())
        )
        .unique()
        .all()
    )
    visible_memberships = [
        pm
        for pm in memberships
        if pm.project is not None and user_can_access_project(pm.project, user)
    ]

    projects_payload = [
        {
            "id": pm.project.id,
            "key": pm.project.key,
            "name": pm.project.name,
            "status": pm.project.status,
            "visibility": pm.project.visibility,
            "project_role": pm.project_role,
            "specialty_label": pm.specialty_label or "",
        }
        for pm in visible_memberships
    ]

    # Filter Contributions strictly by what projects the VIEWER is allowed to see
    assigned_tasks = (
        db.scalars(
            select(Task)
            .options(joinedload(Task.project).joinedload(Project.members))
            .where(Task.assignee_id == target.id)
            .order_by(Task.completed_at.desc(), Task.updated_at.desc(), Task.id.desc())
        )
        .unique()
        .all()
    )
    visible_tasks = [
        t for t in assigned_tasks if t.project is not None and user_can_access_project(t.project, user)
    ]
    completed_tasks = [t for t in visible_tasks if t.status == "done"]

    return {
        "member": {
            **_serialize_directory_member(target),
            "github_url": target.github_url or "",
            "linkedin_url": target.linkedin_url or "",
            "created_at": target.created_at.isoformat() if target.created_at else None,
            "can_send_ticket": target.status == "active",
        },
        "projects": projects_payload,
        "contributions": {
            "completed_count": len(completed_tasks),
            "completed_points": sum((t.story_points or 0) for t in completed_tasks),
            "active_assigned_count": sum(1 for t in visible_tasks if t.status != "done"),
            "recent_completed": [
                {
                    "id": t.id,
                    "task_key": t.task_key,
                    "title": t.title,
                    "project_id": t.project_id,
                    "project_key": t.project.key,
                    "project_name": t.project.name,
                    "story_points": t.story_points,
                    "completed_at": (
                        t.completed_at.isoformat()
                        if t.completed_at
                        else (t.updated_at.isoformat() if t.updated_at else None)
                    ),
                }
                for t in (completed_tasks[:25] if has_permission(db, user, "tasks", "view") else [])
            ],
        },
    }
