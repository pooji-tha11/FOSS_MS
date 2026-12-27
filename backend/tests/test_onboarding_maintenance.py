"""Tests for Profile Setup Wizard (onboarding) and Maintenance Mode enforcement."""

from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException, Response
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.dependencies.auth import get_current_session_and_user
from app.main import system_status
from app.models import ClubSettings, Role, RolePermission, User
from app.routers.auth import DevLoginRequest, dev_login, logout
from app.routers.club_settings import ClubSettingsUpdateRequest, update_club_settings
from app.routers.profile import OnboardingRequest, complete_onboarding


class OnboardingAndMaintenanceTests(unittest.TestCase):
    """Verify Profile Setup Wizard (complete & skip) and Maintenance Mode rules."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        self._orig_enable = settings.enable_dev_login
        self._orig_pw = settings.dev_login_password
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "onboarding_maint_test.db"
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
            onboarding_completed=False,
        )
        self.member_user = User(
            public_id="USR-002",
            email="member@test.local",
            full_name="Test Member",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=False,
        )
        self.db.add_all([self.admin_user, self.member_user])
        self.db.add(ClubSettings(id=1))
        self.db.commit()

        self.admin_req, self.admin_sess = self._login("admin@test.local")
        self.member_req, self.member_sess = self._login("member@test.local")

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
            SimpleNamespace(headers={}, client=SimpleNamespace(host="127.0.0.1"), cookies={}),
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

    def test_onboarding_wizard_complete_and_skip(self) -> None:
        """Profile Setup Wizard saves bio/github_username/skills or skips, and marks onboarding_completed."""
        bundle = complete_onboarding(
            OnboardingRequest(
                bio="Systems & Rust tinkerer",
                github_username="@ananyarao",
                skills=["Rust", "Linux"],
                skip=False,
            ),
            self.member_req,
            session_and_user=(self.member_sess, self.member_user),
            db=self.db,
        )
        self.assertTrue(bundle["profile"]["onboarding_completed"])
        self.assertEqual(bundle["profile"]["github_username"], "ananyarao")
        self.assertEqual(bundle["profile"]["skills"], ["Rust", "Linux"])

        # Admin skips onboarding
        admin_bundle = complete_onboarding(
            OnboardingRequest(skip=True),
            self.admin_req,
            session_and_user=(self.admin_sess, self.admin_user),
            db=self.db,
        )
        self.assertTrue(admin_bundle["profile"]["onboarding_completed"])

    def test_maintenance_mode_blocks_members_allows_admins(self) -> None:
        """When Club Settings maintenance_mode is on, members get 503 while Club Admins still log in."""
        update_club_settings(
            ClubSettingsUpdateRequest(
                club_name="FOSS Club",
                portal_slug="foss-club",
                maintainer_contact_email="maintainers@fossclub.edu",
                github_org_url=None,
                default_sprint_weeks=2,
                ticket_auto_close_days=14,
                public_project_directory=True,
                overdue_ticket_alerts=True,
                maintenance_mode=True,
                maintenance_eta_utc="16:00 UTC",
            ),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )

        st = system_status(db=self.db)
        self.assertTrue(st["maintenance_mode"])
        self.assertEqual(st["maintenance_eta_utc"], "16:00 UTC")

        # Existing member session is blocked with 503
        with self.assertRaises(HTTPException) as ctx_sess:
            get_current_session_and_user(self.member_req, self.db)
        self.assertEqual(ctx_sess.exception.status_code, 503)

        # ...but can still log out, which really ends the session
        logout(self.member_req, Response(), self.db)
        with self.assertRaises(HTTPException) as ctx_out:
            get_current_session_and_user(self.member_req, self.db)
        self.assertEqual(ctx_out.exception.status_code, 401)

        # New member dev-login is blocked with 503
        with self.assertRaises(HTTPException) as ctx_login:
            dev_login(
                DevLoginRequest(email="member@test.local", password="local-test-password"),
                SimpleNamespace(headers={}, client=SimpleNamespace(host="127.0.0.1"), cookies={}),
                Response(),
                self.db,
            )
        self.assertEqual(ctx_login.exception.status_code, 503)

        # Club Admin can still log in and validate session
        admin_req2, _ = self._login("admin@test.local")
        _, admin_u = get_current_session_and_user(admin_req2, self.db)
        self.assertEqual(admin_u.email, "admin@test.local")


if __name__ == "__main__":
    unittest.main()
