"""Phase 1 Step 1/2 backend auth, CSRF, startup guard, and RBAC tests."""

import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException, Response
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.config import Settings, settings
from app.database import Base
from app.dependencies.auth import get_current_session_and_user, require_club_admin
from app.main import validate_startup_security
from app.models import Role, User
from app.routers.auth import DevLoginRequest, admin_check, dev_login, logout
from app.services.auth import SESSION_TTL_HOURS


class AuthSecurityTests(unittest.TestCase):
    """Verify ENV default, production guard, httpOnly sessions, role checks, and CSRF rejection."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        self._orig_enable = settings.enable_dev_login
        self._orig_pw = settings.dev_login_password

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "test.db"
        self.engine = create_engine(f"sqlite:///{db_path}", future=True)
        Base.metadata.create_all(self.engine)
        SessionMaker = sessionmaker(bind=self.engine, autoflush=False, autocommit=False, future=True)
        self.db = SessionMaker()

        admin_role = Role(name="club_admin", display_name="Club Admin")
        member_role = Role(name="member", display_name="Member")
        self.db.add_all([admin_role, member_role])
        self.db.flush()

        self.db.add_all([
            User(
                public_id="USR-001",
                email="admin@test.local",
                full_name="Test Admin",
                role_id=admin_role.id,
                status="active",
            ),
            User(
                public_id="USR-002",
                email="member@test.local",
                full_name="Test Member",
                role_id=member_role.id,
                status="active",
            ),
            User(
                public_id="USR-003",
                email="suspended@test.local",
                full_name="Suspended Member",
                role_id=member_role.id,
                status="suspended",
            ),
        ])
        self.db.commit()

    def tearDown(self) -> None:
        settings.env = self._orig_env
        settings.enable_dev_login = self._orig_enable
        settings.dev_login_password = self._orig_pw
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()

    def test_env_defaults_to_production(self) -> None:
        """When ENV is missing, Settings.env must default to 'production'."""
        old = os.environ.pop("ENV", None)
        try:
            fresh = Settings(_env_file=None)
            self.assertEqual(fresh.env, "production")
        finally:
            if old is not None:
                os.environ["ENV"] = old

    def test_refuses_dev_login_in_production(self) -> None:
        """Backend must refuse to start if dev login is enabled when ENV != development."""
        settings.env = "production"
        settings.enable_dev_login = True
        with self.assertRaises(RuntimeError):
            validate_startup_security()

    def test_csrf_required_on_state_changing_logout(self) -> None:
        """State-changing POST /api/v1/auth/logout without a valid CSRF token must be rejected (403)."""
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        fake_req = SimpleNamespace(headers={}, client=SimpleNamespace(host="127.0.0.1"), cookies={})
        resp = Response()
        dev_login(
            DevLoginRequest(email="admin@test.local", password="local-test-password"),
            fake_req,
            resp,
            self.db,
        )
        cookies = resp.headers.getlist("set-cookie")
        session_tok = [c for c in cookies if c.startswith("foss_session=")][0].split(";", 1)[0].split("=", 1)[1]
        csrf_tok = [c for c in cookies if c.startswith("foss_csrf=")][0].split(";", 1)[0].split("=", 1)[1]

        # Cookies outlive the session, so an expired one is reported as expired
        for cookie in cookies:
            max_age = int(cookie.split("Max-Age=")[1].split(";")[0])
            self.assertGreater(max_age, SESSION_TTL_HOURS * 3600)

        # Missing CSRF header -> 403
        bad_req_missing = SimpleNamespace(
            cookies={"foss_session": session_tok, "foss_csrf": csrf_tok},
            headers={},
        )
        with self.assertRaises(HTTPException) as ctx_missing:
            logout(bad_req_missing, Response(), self.db)
        self.assertEqual(ctx_missing.exception.status_code, 403)

        # Wrong CSRF header -> 403
        bad_req_wrong = SimpleNamespace(
            cookies={"foss_session": session_tok, "foss_csrf": csrf_tok},
            headers={"x-csrf-token": "wrong-csrf-token"},
        )
        with self.assertRaises(HTTPException) as ctx_wrong:
            logout(bad_req_wrong, Response(), self.db)
        self.assertEqual(ctx_wrong.exception.status_code, 403)

        # Valid CSRF header -> 200 and session revoked
        good_req = SimpleNamespace(
            cookies={"foss_session": session_tok, "foss_csrf": csrf_tok},
            headers={"x-csrf-token": csrf_tok},
        )
        result = logout(good_req, Response(), self.db)
        self.assertEqual(result["status"], "logged_out")
        with self.assertRaises(HTTPException) as ctx_after:
            get_current_session_and_user(SimpleNamespace(cookies={"foss_session": session_tok}), self.db)
        self.assertEqual(ctx_after.exception.status_code, 401)

    def test_role_checks_and_suspended_user(self) -> None:
        """Club Admin passes admin_check; Member gets 403; suspended user cannot log in."""
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        fake_req = SimpleNamespace(headers={}, client=SimpleNamespace(host="127.0.0.1"), cookies={})
        with self.assertRaises(HTTPException) as ctx_susp:
            dev_login(
                DevLoginRequest(email="suspended@test.local", password="local-test-password"),
                fake_req,
                Response(),
                self.db,
            )
        self.assertEqual(ctx_susp.exception.status_code, 403)

        resp_m = Response()
        dev_login(
            DevLoginRequest(email="member@test.local", password="local-test-password"),
            fake_req,
            resp_m,
            self.db,
        )
        m_tok = [c for c in resp_m.headers.getlist("set-cookie") if c.startswith("foss_session=")][0].split(";", 1)[0].split("=", 1)[1]
        _, member_user = get_current_session_and_user(SimpleNamespace(cookies={"foss_session": m_tok}), self.db)
        with self.assertRaises(HTTPException) as ctx_role:
            require_club_admin(member_user)
        self.assertEqual(ctx_role.exception.status_code, 403)

        resp_a = Response()
        dev_login(
            DevLoginRequest(email="admin@test.local", password="local-test-password"),
            fake_req,
            resp_a,
            self.db,
        )
        a_tok = [c for c in resp_a.headers.getlist("set-cookie") if c.startswith("foss_session=")][0].split(";", 1)[0].split("=", 1)[1]
        _, admin_user = get_current_session_and_user(SimpleNamespace(cookies={"foss_session": a_tok}), self.db)
        self.assertEqual(admin_check(require_club_admin(admin_user))["role"], "club_admin")


if __name__ == "__main__":
    unittest.main()
