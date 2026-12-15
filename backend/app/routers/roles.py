"""Admin Roles and Permissions routes with fixed Club Admin and Member guardrails."""

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session as DbSession, joinedload

from app.dependencies.auth import require_club_admin, require_permission
from app.database import get_db
from app.models import Role, RolePermission, User
from app.services.auth import log_audit, verify_csrf

router = APIRouter(prefix="/api/v1/admin/roles", tags=["admin-roles"])

RESOURCE_ORDER = ("projects", "tasks", "sprints", "tickets", "members", "reports", "settings")
RESOURCE_LABELS = {
    "projects": "Projects",
    "tasks": "Tasks",
    "sprints": "Sprints",
    "tickets": "Tickets",
    "members": "Members",
    "reports": "Reports",
    "settings": "Settings",
}


class PermissionItem(BaseModel):
    """CRUD flags for one resource."""

    resource: str
    can_view: bool
    can_create: bool
    can_edit: bool
    can_delete: bool


class UpdateRolePermissionsRequest(BaseModel):
    """Payload for updating a portal role's permission matrix."""

    permissions: list[PermissionItem]


def _serialize_role(db: DbSession, role: Role) -> dict:
    member_count = db.scalar(select(func.count(User.id)).where(User.role_id == role.id)) or 0
    perm_by_res = {p.resource: p for p in role.permissions}
    ordered_perms = []
    for res in RESOURCE_ORDER:
        p = perm_by_res.get(res)
        ordered_perms.append(
            {
                "resource": res,
                "label": RESOURCE_LABELS[res],
                "can_view": bool(p.can_view) if p else False,
                "can_create": bool(p.can_create) if p else False,
                "can_edit": bool(p.can_edit) if p else False,
                "can_delete": bool(p.can_delete) if p else False,
            }
        )
    return {
        "id": role.id,
        "name": role.name,
        "display_name": role.display_name,
        "is_locked": role.name == "club_admin",
        "member_count": member_count,
        "permissions": ordered_perms,
    }


@router.get("")
def list_roles(
    _admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("settings", "view")),
    db: DbSession = Depends(get_db),
) -> dict:
    """List portal roles (Club Admin and Member) with their DB-backed CRUD matrices."""
    roles = db.scalars(
        select(Role).options(joinedload(Role.permissions)).order_by(Role.id.asc())
    ).unique().all()
    return {"items": [_serialize_role(db, r) for r in roles]}


@router.put("/{role_name}")
def update_role_permissions(
    role_name: str,
    payload: UpdateRolePermissionsRequest,
    request: Request,
    admin: User = Depends(require_club_admin),
    _perm: User = Depends(require_permission("settings", "edit")),
    db: DbSession = Depends(get_db),
) -> dict:
    """Update Member permissions while enforcing fixed Club Admin and Member guardrails."""
    verify_csrf(request)

    if role_name == "club_admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Club Admin permissions are fixed and read-only.",
        )

    role = db.scalar(
        select(Role).options(joinedload(Role.permissions)).where(Role.name == role_name)
    )
    if role is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Role not found.")

    # Validate resources and Member guardrails before applying any mutations
    seen: set[str] = set()
    for item in payload.permissions:
        if item.resource not in RESOURCE_ORDER:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unknown resource: {item.resource}",
            )
        if item.resource in seen:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Duplicate resource: {item.resource}",
            )
        seen.add(item.resource)

        if role.name == "member":
            if item.resource == "settings" and (
                item.can_view or item.can_create or item.can_edit or item.can_delete
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Member role can never be granted Settings permissions.",
                )
            if item.resource == "members" and (
                item.can_create or item.can_edit or item.can_delete
            ):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Member role can never be granted Create, Edit, or Delete rights on Members.",
                )

    existing_map = {p.resource: p for p in role.permissions}
    changes: list[str] = []

    for item in payload.permissions:
        perm = existing_map.get(item.resource)
        if perm is None:
            perm = RolePermission(
                role_id=role.id,
                resource=item.resource,
                can_view=item.can_view,
                can_create=item.can_create,
                can_edit=item.can_edit,
                can_delete=item.can_delete,
            )
            db.add(perm)
            changes.append(item.resource)
        else:
            diffs = []
            for attr, label in (
                ("can_view", "view"),
                ("can_create", "create"),
                ("can_edit", "edit"),
                ("can_delete", "delete"),
            ):
                old_val = getattr(perm, attr)
                new_val = getattr(item, attr)
                if old_val != new_val:
                    setattr(perm, attr, new_val)
                    diffs.append(f"{label}={'on' if new_val else 'off'}")
            if diffs:
                changes.append(f"{RESOURCE_LABELS[item.resource]} ({', '.join(diffs)})")

    if changes:
        log_audit(
            db,
            actor=admin,
            actor_label=admin.full_name,
            action_type="role_access",
            action_name="Role Updated",
            target_ref=f"{role.display_name} ({role.name})",
            summary=f"Updated {role.display_name} permissions: {'; '.join(changes)}",
            ip_address=request.client.host if request.client else None,
        )

    db.commit()
    db.refresh(role)
    return {"role": _serialize_role(db, role)}
