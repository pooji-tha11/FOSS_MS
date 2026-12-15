"""Tests for My Profile & Settings (own-profile IDOR guard, notifications, sessions) and Club Settings."""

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
from app.models import AuditLog, ClubSettings, Role, RolePermission, User
from app.routers.auth import DevLoginRequest, dev_login
from app.routers.club_settings import ClubSettingsUpdateRequest, get_club_settings, update_club_settings
from app.routers.club_settings import router as settings_router
from app.routers.profile import (
    NotificationPrefsRequest,
    ProfileUpdateRequest,
    get_my_profile,
    revoke_my_session,
    update_my_notifications,
    update_my_profile,
    update_profile_by_id,
)


class ProfileAndClubSettingsTests(unittest.TestCase):
    """Verify Profile, Notifications, Sessions, Club Settings, audit logging, and 403 guards."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        self._orig_enable = settings.enable_dev_login
        self._orig_pw = settings.dev_login_password
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "profile_settings_test.db"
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
        self.member2_user = User(
            public_id="USR-003",
            email="member2@test.local",
            full_name="Second Member",
            role_id=self.member_role.id,
            status="active",
        )
        self.db.add_all([self.admin_user, self.member_user, self.member2_user])
        self.db.add(ClubSettings(id=1))
        self.db.commit()

        self.admin_req, self.admin_sess = self._login("admin@test.local")
        self.member_req, self.member_sess = self._login("member@test.local")
        self.member2_req, self.member2_sess = self._login("member2@test.local")

    def tearDown(self) -> None:
        settings.env = self._orig_env
        settings.enable_dev_login = self._orig_enable
        settings.dev_login_password = self._orig_pw
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()

    def _login(self, email: str):
        resp = Response()
        dev_login(
            DevLoginRequest(email=email, password="local-test-password"),
            SimpleNamespace(headers={"user-agent": "TestBrowser/1.0"}, client=SimpleNamespace(host="127.0.0.1"), cookies={}),
            resp,
            self.db,
        )
        cookies = resp.headers.getlist("set-cookie")
        sess = [c for c in cookies if c.startswith("foss_session=")][0].split(";", 1)[0].split("=", 1)[1]
        csrf = [c for c in cookies if c.startswith("foss_csrf=")][0].split(";", 1)[0].split("=", 1)[1]
        req = SimpleNamespace(
            cookies={"foss_session": sess, "foss_csrf": csrf},
            headers={"x-csrf-token": csrf},
            client=SimpleNamespace(host="127.0.0.1"),
        )
        session_row, _ = get_current_session_and_user(req, self.db)
        return req, session_row

    def test_edit_own_profile_and_block_editing_other_user(self) -> None:
        """Users can edit only their own profile; trying to edit another user's returns 403."""
        bundle = update_my_profile(
            ProfileUpdateRequest(
                full_name="Ananya Rao",
                bio="Open-source contributor",
                skills=["Python", "React", "python"],
                github_url="https://github.com/ananyarao",
                linkedin_url="https://linkedin.com/in/ananyarao",
            ),
            self.member_req,
            session_and_user=(self.member_sess, self.member_user),
            db=self.db,
        )
        self.assertEqual(bundle["profile"]["full_name"], "Ananya Rao")
        self.assertEqual(bundle["profile"]["skills"], ["Python", "React"])

        # Attempting to edit member2's profile -> 403
        with self.assertRaises(HTTPException) as ctx:
            update_profile_by_id(
                self.member2_user.id,
                ProfileUpdateRequest(full_name="Hacked"),
                self.member_req,
                session_and_user=(self.member_sess, self.member_user),
                db=self.db,
            )
        self.assertEqual(ctx.exception.status_code, 403)

    def test_notifications_and_sessions_isolation(self) -> None:
        """Users save notification prefs and can revoke own sessions, but not another user's (403)."""
        prefs_res = update_my_notifications(
            NotificationPrefsRequest(
                task_assigned_email=False,
                task_assigned_inapp=True,
                sprint_email=True,
                sprint_inapp=False,
                ticket_email=True,
                ticket_inapp=True,
                mention_email=False,
                mention_inapp=True,
                announcement_email=True,
                announcement_inapp=True,
            ),
            self.member_req,
            user=self.member_user,
            db=self.db,
        )
        self.assertFalse(prefs_res["notifications"]["task_assigned_email"])

        # Create a second session for member and revoke it
        second_req, second_sess = self._login("member@test.local")
        before = get_my_profile(session_and_user=(self.member_sess, self.member_user), db=self.db)
        self.assertEqual(len(before["sessions"]), 2)

        # Trying to revoke member2's session -> 403
        with self.assertRaises(HTTPException) as ctx:
            revoke_my_session(
                self.member2_sess.id,
                self.member_req,
                Response(),
                session_and_user=(self.member_sess, self.member_user),
                db=self.db,
            )
        self.assertEqual(ctx.exception.status_code, 403)

        # Revoking own second session succeeds and invalidates that session
        rev = revoke_my_session(
            second_sess.id,
            self.member_req,
            Response(),
            session_and_user=(self.member_sess, self.member_user),
            db=self.db,
        )
        self.assertFalse(rev["revoked_current"])
        with self.assertRaises(HTTPException) as ctx_revoked:
            get_current_session_and_user(second_req, self.db)
        self.assertEqual(ctx_revoked.exception.status_code, 401)

    def test_club_settings_admin_only_and_audit_logged(self) -> None:
        """Member gets 403 on Club Settings; Club Admin updates settings and records AuditLog."""
        for route in settings_router.routes:
            dep_calls = [d.call for d in route.dependant.dependencies]
            self.assertIn(require_club_admin, dep_calls)

        with self.assertRaises(HTTPException) as ctx_role:
            require_club_admin(self.member_user)
        self.assertEqual(ctx_role.exception.status_code, 403)

        with self.assertRaises(HTTPException) as ctx_perm:
            require_permission("settings", "view")(self.member_user, self.db)
        self.assertEqual(ctx_perm.exception.status_code, 403)

        initial = get_club_settings(_admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertEqual(initial["club_name"], "FOSS Club")

        updated = update_club_settings(
            ClubSettingsUpdateRequest(
                club_name="Campus FOSS Collective",
                portal_slug="campus-foss",
                maintainer_contact_email="leads@fossclub.edu",
                github_org_url="https://github.com/campus-foss",
                default_sprint_weeks=3,
                ticket_auto_close_days=7,
                public_project_directory=False,
                overdue_ticket_alerts=False,
            ),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )
        self.assertEqual(updated["club_name"], "Campus FOSS Collective")
        self.assertEqual(updated["default_sprint_weeks"], 3)

        audit = self.db.scalar(
            select(AuditLog).where(AuditLog.action_name == "Settings Saved")
        )
        self.assertIsNotNone(audit)
        self.assertIn("Club Name", audit.summary)
        self.assertIn("Sprint Duration", audit.summary)


if __name__ == "__main__":
    unittest.main()
