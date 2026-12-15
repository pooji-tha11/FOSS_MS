"""Seed script for Phase 1: roles, permissions, club_settings, initial Club Admin, and dev test users."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import SessionLocal
from app.models import (
    AuditLog,
    ClubSettings,
    NotificationPreference,
    Role,
    RolePermission,
    User,
)

RESOURCES = ("projects", "tasks", "sprints", "tickets", "members", "reports", "settings")

DEFAULT_MEMBER_PERMS: dict[str, tuple[bool, bool, bool, bool]] = {
    "projects": (True, False, False, False),
    "tasks": (True, True, True, False),
    "sprints": (True, False, False, False),
    "tickets": (True, True, True, False),
    "members": (True, False, False, False),
    "reports": (True, False, False, False),
    "settings": (False, False, False, False),
}

DEV_TEST_USERS: list[tuple[str, str, str, str]] = [
    # (email, full_name, role_name, status)
    ("admin@test.local", "Test Club Admin", "club_admin", "active"),
    ("member@test.local", "Test Member One", "member", "active"),
    ("member2@test.local", "Test Member Two", "member", "active"),
    ("suspended@test.local", "Test Suspended Member", "member", "suspended"),
]


def _get_or_create_role(db: Session, name: str, display_name: str) -> Role:
    role = db.scalar(select(Role).where(Role.name == name))
    if role is None:
        role = Role(name=name, display_name=display_name)
        db.add(role)
        db.flush()
    return role


def _ensure_role_permissions(db: Session, role: Role, is_admin: bool) -> None:
    for resource in RESOURCES:
        perm = db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == role.id,
                RolePermission.resource == resource,
            )
        )
        if perm is None:
            vals = (True, True, True, True) if is_admin else DEFAULT_MEMBER_PERMS[resource]
            db.add(
                RolePermission(
                    role_id=role.id,
                    resource=resource,
                    can_view=vals[0],
                    can_create=vals[1],
                    can_edit=vals[2],
                    can_delete=vals[3],
                )
            )


def _next_public_id(db: Session) -> str:
    count = db.scalar(select(func.count(User.id))) or 0
    candidate = count + 1
    while db.scalar(select(User).where(User.public_id == f"USR-{candidate:03d}")) is not None:
        candidate += 1
    return f"USR-{candidate:03d}"


def _ensure_user(
    db: Session,
    *,
    email: str,
    full_name: str,
    role: Role,
    status: str,
) -> User:
    normalized = email.strip().lower()
    existing = db.scalar(select(User).where(User.email == normalized))
    if existing is not None:
        print(f"User already exists: {normalized} ({existing.role.name}, {existing.status})")
        return existing

    user = User(
        public_id=_next_public_id(db),
        email=normalized,
        full_name=full_name,
        club_title=role.display_name,
        role_id=role.id,
        status=status,
        onboarding_completed=False,
    )
    db.add(user)
    db.flush()
    db.add(NotificationPreference(user_id=user.id))
    db.add(
        AuditLog(
            actor_id=None,
            actor_label="System (Seed)",
            action_type="role_access",
            action_name="User Seeded",
            target_ref=f"{user.public_id} · {user.email}",
            summary=f"Seeded {role.display_name} ({user.email}) with status '{status}'",
        )
    )
    print(f"Seeded {role.display_name}: {normalized} (status={status})")
    return user


def seed() -> None:
    """Seed initial roles, permissions, club settings, first Club Admin, and dev test users."""
    admin_email = settings.seed_admin_email.strip().lower()
    if not admin_email:
        raise ValueError("SEED_ADMIN_EMAIL must be set in .env before running seed.py")

    db = SessionLocal()
    try:
        club_admin_role = _get_or_create_role(db, "club_admin", "Club Admin")
        member_role = _get_or_create_role(db, "member", "Member")
        role_map = {"club_admin": club_admin_role, "member": member_role}

        _ensure_role_permissions(db, club_admin_role, is_admin=True)
        _ensure_role_permissions(db, member_role, is_admin=False)

        if db.get(ClubSettings, 1) is None:
            db.add(ClubSettings(id=1))

        _ensure_user(
            db,
            email=admin_email,
            full_name=settings.seed_admin_name.strip() or "Club Admin",
            role=club_admin_role,
            status="active",
        )

        if settings.env.strip().lower() == "development":
            for email, full_name, role_name, user_status in DEV_TEST_USERS:
                _ensure_user(
                    db,
                    email=email,
                    full_name=full_name,
                    role=role_map[role_name],
                    status=user_status,
                )

        db.commit()
    finally:
        db.close()


if __name__ == "__main__":
    seed()
