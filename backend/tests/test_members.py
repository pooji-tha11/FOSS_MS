"""Tests for Members Management endpoints, RBAC (403 for members), session revocation, last-admin guard, and audit log."""

from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException, Response
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.dependencies.auth import get_current_session_and_user, require_club_admin, require_permission
from app.models import AuditLog, Invitation, Role, RolePermission, User
from app.routers.auth import DevLoginRequest, dev_login
from app.routers.members import (
    BulkMemberActionRequest,
    EditMemberRequest,
    InviteMembersRequest,
    bulk_member_action,
    edit_member,
    invite_members,
    list_members,
    remove_member,
)


class MembersManagementTests(unittest.TestCase):
    """Verify Members Management rules, permissions, session termination, and audit trail."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        self._orig_enable = settings.enable_dev_login
        self._orig_pw = settings.dev_login_password
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "members_test.db"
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
                    can_create=False,
                    can_edit=False,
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

        self.admin_req = self._login_req("admin@test.local")
        self.member_req = self._login_req("member@test.local")

    def tearDown(self) -> None:
        settings.env = self._orig_env
        settings.enable_dev_login = self._orig_enable
        settings.dev_login_password = self._orig_pw
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()

    def _login_req(self, email: str):
        resp = Response()
        dev_login(
            DevLoginRequest(email=email, password="local-test-password"),
            SimpleNamespace(headers={}, client=SimpleNamespace(host="127.0.0.1"), cookies={}),
            resp,
            self.db,
        )
        cookies = resp.headers.getlist("set-cookie")
        sess = [c for c in cookies if c.startswith("foss_session=")][0].split(";", 1)[0].split("=", 1)[1]
        csrf = [c for c in cookies if c.startswith("foss_csrf=")][0].split(";", 1)[0].split("=", 1)[1]
        return SimpleNamespace(
            cookies={"foss_session": sess, "foss_csrf": csrf},
            headers={"x-csrf-token": csrf},
            client=SimpleNamespace(host="127.0.0.1"),
        )

    def test_member_gets_403_on_all_members_endpoints(self) -> None:
        """Every Members Management route must enforce Club Admin + CRUD permissions and reject Member (403)."""
        from app.routers.members import router as members_router

        self.assertGreaterEqual(len(members_router.routes), 5)
        for route in members_router.routes:
            dep_calls = [d.call for d in route.dependant.dependencies]
            self.assertIn(require_club_admin, dep_calls, f"Missing require_club_admin on {route.path}")

        with self.assertRaises(HTTPException) as ctx1:
            require_club_admin(self.member_user)
        self.assertEqual(ctx1.exception.status_code, 403)

        for action in ("create", "edit", "delete"):
            checker = require_permission("members", action)
            with self.assertRaises(HTTPException) as ctx:
                checker(self.member_user, self.db)
            self.assertEqual(ctx.exception.status_code, 403)

        # Missing CSRF token on state-changing member endpoint -> 403
        no_csrf_req = SimpleNamespace(
            cookies=self.admin_req.cookies,
            headers={},
            client=SimpleNamespace(host="127.0.0.1"),
        )
        with self.assertRaises(HTTPException) as ctx_csrf:
            invite_members(
                InviteMembersRequest(emails=["x@test.local"]),
                no_csrf_req,
                admin=self.admin_user,
                _perm=self.admin_user,
                db=self.db,
            )
        self.assertEqual(ctx_csrf.exception.status_code, 403)

    def test_list_search_and_filter_members(self) -> None:
        """List, search, and filter by role and status against the database."""
        all_res = list_members(q=None, role="all", status_filter="all", _admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertEqual(all_res["total"], 2)
        self.assertEqual(all_res["active_admin_count"], 1)

        search_res = list_members(q="member@test", role="all", status_filter="all", _admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertEqual(search_res["total"], 1)
        self.assertEqual(search_res["items"][0]["email"], "member@test.local")

        role_res = list_members(q=None, role="club_admin", status_filter="all", _admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertEqual(role_res["total"], 1)

    def test_invite_dev_login_activates_and_audits(self) -> None:
        """Inviting creates invited user + invitation + audit log; dev login marks them active."""
        res = invite_members(
            InviteMembersRequest(emails=["newbie@test.local"], role="member", personal_message="Welcome"),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )
        self.assertEqual(res["invited"][0]["status"], "invited")

        inv = self.db.scalar(select(Invitation).where(Invitation.email == "newbie@test.local"))
        self.assertIsNotNone(inv)
        self.assertEqual(inv.status, "pending")

        # Dev login activates invited user and accepts invitation
        newbie_req = self._login_req("newbie@test.local")
        _, newbie = get_current_session_and_user(newbie_req, self.db)
        self.assertEqual(newbie.status, "active")

        self.db.refresh(inv)
        self.assertEqual(inv.status, "accepted")

        audit_names = [a.action_name for a in self.db.scalars(select(AuditLog)).all()]
        self.assertIn("Invite Sent", audit_names)
        self.assertIn("Invited Member Activated", audit_names)

    def test_reactivating_never_joined_member_restores_invitation(self) -> None:
        """Suspending then reactivating an invited person must not skip accepting the invitation."""
        admin = {"admin": self.admin_user, "_perm": self.admin_user, "db": self.db}
        email = "newbie@test.local"
        user_id = invite_members(InviteMembersRequest(emails=[email]), self.admin_req, **admin)["invited"][0]["id"]
        inv = self.db.scalar(select(Invitation).where(Invitation.email == email))

        def single(new_status: str) -> str:
            return edit_member(user_id, EditMemberRequest(status=new_status), self.admin_req, **admin)["member"]["status"]

        def bulk(action: str) -> str:
            return bulk_member_action(
                BulkMemberActionRequest(user_ids=[user_id], action=action), self.admin_req, **admin
            )["items"][0]["status"]

        for suspend, reactivate in (
            (lambda: single("suspended"), lambda: single("active")),
            (lambda: bulk("suspend"), lambda: bulk("activate")),
        ):
            self.assertEqual(suspend(), "suspended")
            self.db.refresh(inv)
            self.assertEqual(inv.status, "revoked")
            self.assertEqual(reactivate(), "invited")
            self.db.refresh(inv)
            self.assertEqual(inv.status, "pending")

        # Once they have joined, reactivating makes them active again
        self._login_req(email)
        self.assertEqual(bulk("suspend"), "suspended")
        self.assertEqual(bulk("activate"), "active")

    def test_suspend_reactivate_and_remove_revoke_sessions(self) -> None:
        """Suspending or removing immediately revokes all user sessions and logs to audit_logs."""
        # Suspend member -> session fails immediately
        edit_member(
            self.member_user.id,
            EditMemberRequest(status="suspended"),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )
        with self.assertRaises(HTTPException) as ctx_susp:
            get_current_session_and_user(self.member_req, self.db)
        self.assertEqual(ctx_susp.exception.status_code, 401)

        # Reactivate member -> can log in again
        edit_member(
            self.member_user.id,
            EditMemberRequest(status="active"),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )
        new_member_req = self._login_req("member@test.local")

        # Promote to club_admin, then remove -> session ends immediately and FK constraints succeed
        edit_member(
            self.member_user.id,
            EditMemberRequest(role="club_admin"),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )
        remove_member(
            self.member_user.id,
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )
        with self.assertRaises(HTTPException) as ctx_rem:
            get_current_session_and_user(new_member_req, self.db)
        self.assertEqual(ctx_rem.exception.status_code, 401)

        audit_names = [a.action_name for a in self.db.scalars(select(AuditLog)).all()]
        self.assertIn("Member Suspended", audit_names)
        self.assertIn("Member Reactivated", audit_names)
        self.assertIn("Role Updated", audit_names)
        self.assertIn("Member Removed", audit_names)

    def test_last_active_club_admin_protected(self) -> None:
        """Removing, suspending, or demoting the last active Club Admin must be blocked (409)."""
        with self.assertRaises(HTTPException) as ctx_demote:
            edit_member(
                self.admin_user.id,
                EditMemberRequest(role="member"),
                self.admin_req,
                admin=self.admin_user,
                _perm=self.admin_user,
                db=self.db,
            )
        self.assertEqual(ctx_demote.exception.status_code, 409)

        with self.assertRaises(HTTPException) as ctx_suspend:
            edit_member(
                self.admin_user.id,
                EditMemberRequest(status="suspended"),
                self.admin_req,
                admin=self.admin_user,
                _perm=self.admin_user,
                db=self.db,
            )
        self.assertEqual(ctx_suspend.exception.status_code, 409)

        with self.assertRaises(HTTPException) as ctx_bulk:
            bulk_member_action(
                BulkMemberActionRequest(user_ids=[self.admin_user.id], action="suspend"),
                self.admin_req,
                admin=self.admin_user,
                _perm=self.admin_user,
                db=self.db,
            )
        self.assertEqual(ctx_bulk.exception.status_code, 409)

        with self.assertRaises(HTTPException) as ctx_remove:
            remove_member(
                self.admin_user.id,
                self.admin_req,
                admin=self.admin_user,
                _perm=self.admin_user,
                db=self.db,
            )
        self.assertEqual(ctx_remove.exception.status_code, 409)


if __name__ == "__main__":
    unittest.main()
