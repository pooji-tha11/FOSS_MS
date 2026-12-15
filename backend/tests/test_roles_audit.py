"""Tests for DB-backed require_permission, Roles & Permissions guardrails, Audit Log, and 403s."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException, Response
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.dependencies.auth import require_club_admin, require_permission
from app.models import AuditLog, Role, RolePermission, User
from app.routers.audit_logs import export_audit_logs_csv, list_audit_logs
from app.routers.audit_logs import router as audit_router
from app.routers.auth import DevLoginRequest, dev_login
from app.routers.roles import PermissionItem, UpdateRolePermissionsRequest, list_roles, update_role_permissions
from app.routers.roles import router as roles_router


class RolesAndAuditTests(unittest.TestCase):
    """Verify DB-backed permissions, guardrails, immediate effect, audit log filters/export, and 403s."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        self._orig_enable = settings.enable_dev_login
        self._orig_pw = settings.dev_login_password
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "roles_audit_test.db"
        self.engine = create_engine(f"sqlite:///{db_path}", future=True)

        @event.listens_for(self.engine, "connect")
        def _fk_on(dbapi_conn, _rec):
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON;")
            cur.close()

        Base.metadata.create_all(self.engine)
        SessionMaker = sessionmaker(bind=self.engine, autoflush=False, autocommit=False, future=True)
        self.db = SessionMaker()

        self.admin_role = Role(name="club_admin", display_name="Club Admin")
        self.member_role = Role(name="member", display_name="Member")
        self.db.add_all([self.admin_role, self.member_role])
        self.db.flush()

        for res in ("projects", "tasks", "sprints", "tickets", "members", "reports", "settings"):
            self.db.add(
                RolePermission(
                    role_id=self.admin_role.id,
                    resource=res,
                    can_view=True,
                    can_create=True,
                    can_edit=True,
                    can_delete=True,
                )
            )
            self.db.add(
                RolePermission(
                    role_id=self.member_role.id,
                    resource=res,
                    can_view=(res != "settings"),
                    can_create=(res in ("tasks", "tickets")),
                    can_edit=(res in ("tasks", "tickets")),
                    can_delete=False,
                )
            )

        self.admin_user = User(
            public_id="USR-001",
            email="admin@test.local",
            full_name="Test Admin",
            role_id=self.admin_role.id,
            status="active",
        )
        self.member_user = User(
            public_id="USR-002",
            email="member@test.local",
            full_name="Test Member",
            role_id=self.member_role.id,
            status="active",
        )
        self.db.add_all([self.admin_user, self.member_user])
        self.db.commit()

        resp = Response()
        dev_login(
            DevLoginRequest(email="admin@test.local", password="local-test-password"),
            SimpleNamespace(headers={}, client=SimpleNamespace(host="127.0.0.1"), cookies={}),
            resp,
            self.db,
        )
        cookies = resp.headers.getlist("set-cookie")
        sess = [c for c in cookies if c.startswith("foss_session=")][0].split(";", 1)[0].split("=", 1)[1]
        csrf = [c for c in cookies if c.startswith("foss_csrf=")][0].split(";", 1)[0].split("=", 1)[1]
        self.admin_req = SimpleNamespace(
            cookies={"foss_session": sess, "foss_csrf": csrf},
            headers={"x-csrf-token": csrf},
            client=SimpleNamespace(host="127.0.0.1"),
        )

    def tearDown(self) -> None:
        settings.env = self._orig_env
        settings.enable_dev_login = self._orig_enable
        settings.dev_login_password = self._orig_pw
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()

    def _member_perm_payload(self, **overrides) -> UpdateRolePermissionsRequest:
        items = []
        for res in ("projects", "tasks", "sprints", "tickets", "members", "reports", "settings"):
            vals = overrides.get(
                res,
                {
                    "can_view": res != "settings",
                    "can_create": res in ("tasks", "tickets"),
                    "can_edit": res in ("tasks", "tickets"),
                    "can_delete": False,
                },
            )
            items.append(PermissionItem(resource=res, **vals))
        return UpdateRolePermissionsRequest(permissions=items)

    def test_require_permission_reads_db_and_updates_immediately(self) -> None:
        """require_permission must read role_permissions from DB (even for club_admin) with instant effect."""
        # 1. Verify no hardcoded bypass for club_admin: if DB flag is False, require_permission denies
        admin_reports = self.db.scalar(
            select(RolePermission).where(
                RolePermission.role_id == self.admin_role.id,
                RolePermission.resource == "reports",
            )
        )
        admin_reports.can_delete = False
        self.db.commit()
        with self.assertRaises(HTTPException) as ctx_admin_db:
            require_permission("reports", "delete")(self.admin_user, self.db)
        self.assertEqual(ctx_admin_db.exception.status_code, 403)
        admin_reports.can_delete = True
        self.db.commit()

        # 2. Member initially lacks reports.create
        with self.assertRaises(HTTPException) as ctx_before:
            require_permission("reports", "create")(self.member_user, self.db)
        self.assertEqual(ctx_before.exception.status_code, 403)

        # 3. Admin grants reports.create -> takes effect immediately without restart and writes AuditLog
        payload = self._member_perm_payload(
            reports={"can_view": True, "can_create": True, "can_edit": False, "can_delete": False}
        )
        update_role_permissions(
            "member",
            payload,
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )
        self.assertEqual(require_permission("reports", "create")(self.member_user, self.db).id, self.member_user.id)

        audit = self.db.scalar(
            select(AuditLog).where(AuditLog.action_name == "Role Updated")
        )
        self.assertIsNotNone(audit)
        self.assertIn("Reports (create=on)", audit.summary)

    def test_role_guardrails_enforced(self) -> None:
        """Club Admin is read-only; Member cannot receive Settings or Members C/E/D."""
        with self.assertRaises(HTTPException) as ctx_admin:
            update_role_permissions(
                "club_admin",
                self._member_perm_payload(),
                self.admin_req,
                admin=self.admin_user,
                _perm=self.admin_user,
                db=self.db,
            )
        self.assertEqual(ctx_admin.exception.status_code, 403)

        # Member cannot be granted any Settings permission
        for flag in ("can_view", "can_create", "can_edit", "can_delete"):
            bad = {"can_view": False, "can_create": False, "can_edit": False, "can_delete": False}
            bad[flag] = True
            with self.assertRaises(HTTPException) as ctx_set:
                update_role_permissions(
                    "member",
                    self._member_perm_payload(settings=bad),
                    self.admin_req,
                    admin=self.admin_user,
                    _perm=self.admin_user,
                    db=self.db,
                )
            self.assertEqual(ctx_set.exception.status_code, 400)

        # Member cannot be granted Members create/edit/delete
        for flag in ("can_create", "can_edit", "can_delete"):
            bad = {"can_view": True, "can_create": False, "can_edit": False, "can_delete": False}
            bad[flag] = True
            with self.assertRaises(HTTPException) as ctx_mem:
                update_role_permissions(
                    "member",
                    self._member_perm_payload(members=bad),
                    self.admin_req,
                    admin=self.admin_user,
                    _perm=self.admin_user,
                    db=self.db,
                )
            self.assertEqual(ctx_mem.exception.status_code, 400)

    def test_member_gets_403_on_roles_and_audit_endpoints(self) -> None:
        """A Member must receive 403 on all Roles & Permissions and Audit Log routes."""
        for r in list(roles_router.routes) + list(audit_router.routes):
            dep_calls = [d.call for d in r.dependant.dependencies]
            self.assertIn(require_club_admin, dep_calls, f"Missing require_club_admin on {r.path}")

        with self.assertRaises(HTTPException) as ctx_admin:
            require_club_admin(self.member_user)
        self.assertEqual(ctx_admin.exception.status_code, 403)

        for res, act in (("settings", "view"), ("settings", "edit"), ("reports", "view")):
            checker = require_permission(res, act)
            if res == "settings":
                with self.assertRaises(HTTPException) as ctx:
                    checker(self.member_user, self.db)
                self.assertEqual(ctx.exception.status_code, 403)

    def test_audit_log_filters_pagination_csv_and_immutability(self) -> None:
        """Verify search, date/actor/action_type filters, pagination, CSV export, and no update/delete routes."""
        # Confirm no PUT/PATCH/DELETE methods exist on audit_router
        for route in audit_router.routes:
            methods = set(getattr(route, "methods", set()))
            self.assertTrue(methods.issubset({"GET", "HEAD"}), f"Unexpected methods {methods} on {route.path}")

        old_ts = datetime.now(timezone.utc) - timedelta(days=45)
        self.db.add_all([
            AuditLog(
                actor_id=self.admin_user.id,
                actor_label="Test Admin",
                action_type="club_settings",
                action_name="Settings Saved",
                target_ref="Club Settings",
                summary="Updated sprint duration",
                created_at=old_ts,
            ),
            AuditLog(
                actor_id=None,
                actor_label="System",
                action_type="tickets",
                action_name="Auto-Close",
                target_ref="TKT-101",
                summary="=CMD|calc formula test",
            ),
        ])
        self.db.commit()

        # Filter by actor
        by_actor = list_audit_logs(actor="System", _admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertEqual(by_actor["total"], 1)
        self.assertEqual(by_actor["items"][0]["target_ref"], "TKT-101")

        # Filter by action_type + search
        by_type = list_audit_logs(
            q="sprint", action_type="club_settings", _admin=self.admin_user, _perm=self.admin_user, db=self.db
        )
        self.assertEqual(by_type["total"], 1)

        # Filter by date_range=7d excludes 45-day-old row
        last_7d = list_audit_logs(date_range="7d", _admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertTrue(all(item["action_name"] != "Settings Saved" for item in last_7d["items"]))

        # Pagination
        p1 = list_audit_logs(page=1, page_size=2, _admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertEqual(len(p1["items"]), 2)
        self.assertGreaterEqual(p1["total_pages"], 2)

        # CSV export neutralizes leading '=' formula injection
        csv_resp = export_audit_logs_csv(actor="System", _admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertEqual(csv_resp.media_type, "text/csv; charset=utf-8")
        self.assertIn("'=CMD|calc formula test", csv_resp.body.decode("utf-8"))


if __name__ == "__main__":
    unittest.main()
