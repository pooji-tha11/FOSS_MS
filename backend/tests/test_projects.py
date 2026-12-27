"""Tests for Projects: Admin CRUD, club_wide vs invite_only 404, Project Lead guard, immutable keys, audit log."""

from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException, Response
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.dependencies.auth import get_current_session_and_user, require_club_admin
from app.models import AuditLog, ClubSettings, Project, Role, RolePermission, User
from app.routers.auth import DevLoginRequest, dev_login
from app.routers.members import (
    EditMemberRequest,
    InviteMembersRequest,
    MemberProjectAssignment,
    edit_member,
    invite_members,
    remove_member,
)
from app.routers.profile import OnboardingRequest, complete_onboarding
from app.routers.projects import (
    AdminEditProjectRequest,
    CreateProjectRequest,
    ProjectMemberInput,
    ProjectSettingsUpdateRequest,
    UpdateProjectMemberRoleRequest,
    add_project_member,
    admin_archive_project,
    admin_create_project,
    admin_delete_project,
    admin_edit_project,
    admin_router,
    get_project_detail,
    join_open_project,
    list_my_projects,
    list_pickable_projects,
    remove_project_member,
    update_project_member_role,
    update_project_settings,
)
from app.routers.tasks import CreateTaskRequest, create_task, get_task_detail


class ProjectsTests(unittest.TestCase):
    """Verify all Phase 2 Step 7 Project rules."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        self._orig_enable = settings.enable_dev_login
        self._orig_pw = settings.dev_login_password
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "projects_test.db"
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
            public_id="USR-001", email="admin@test.local", full_name="Admin User", role_id=self.admin_role.id, status="active"
        )
        self.lead_user = User(
            public_id="USR-002", email="lead@test.local", full_name="Lead Member", role_id=self.member_role.id, status="active"
        )
        self.maint_user = User(
            public_id="USR-003", email="maint@test.local", full_name="Maintainer Member", role_id=self.member_role.id, status="active"
        )
        self.contrib_user = User(
            public_id="USR-004", email="contrib@test.local", full_name="Contributor Member", role_id=self.member_role.id, status="active"
        )
        self.outsider_user = User(
            public_id="USR-005", email="outsider@test.local", full_name="Outsider Member", role_id=self.member_role.id, status="active"
        )
        self.db.add_all([self.admin_user, self.lead_user, self.maint_user, self.contrib_user, self.outsider_user])
        self.db.add(ClubSettings(id=1))
        self.db.commit()

        self.admin_req, self.admin_sess = self._login("admin@test.local")
        self.lead_req, self.lead_sess = self._login("lead@test.local")
        self.maint_req, _ = self._login("maint@test.local")
        self.contrib_req, _ = self._login("contrib@test.local")
        self.outsider_req, self.outsider_sess = self._login("outsider@test.local")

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

    def test_visibility_invite_only_returns_404_for_non_member(self) -> None:
        """club_wide is visible to all; invite_only returns 404 (not 403) to non-members."""
        pub = admin_create_project(
            CreateProjectRequest(key="OPEN", name="Open Tool", visibility="club_wide", lead_id=self.lead_user.id),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["project"]

        priv = admin_create_project(
            CreateProjectRequest(
                key="PRIV",
                name="Secret Infra",
                visibility="invite_only",
                lead_id=self.lead_user.id,
                members=[ProjectMemberInput(user_id=self.maint_user.id, project_role="maintainer")],
            ),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["project"]

        # Outsider sees OPEN in scope=open/all, never PRIV
        open_list = list_my_projects(scope="all", user=self.outsider_user, _perm=self.outsider_user, db=self.db)
        keys = [p["key"] for p in open_list["items"]]
        self.assertIn("OPEN", keys)
        self.assertNotIn("PRIV", keys)

        # Outsider can view OPEN
        self.assertEqual(get_project_detail(pub["id"], user=self.outsider_user, _perm=self.outsider_user, db=self.db)["project"]["key"], "OPEN")

        # Outsider gets 404 (NOT 403) on PRIV detail, settings, join, and member endpoints
        for fn in (
            lambda: get_project_detail(priv["id"], user=self.outsider_user, _perm=self.outsider_user, db=self.db),
            lambda: update_project_settings(priv["id"], ProjectSettingsUpdateRequest(name="Hack"), self.outsider_req, user=self.outsider_user, db=self.db),
            lambda: add_project_member(priv["id"], ProjectMemberInput(user_id=self.outsider_user.id), self.outsider_req, user=self.outsider_user, db=self.db),
            lambda: join_open_project(priv["id"], self.outsider_req, user=self.outsider_user, _perm=self.outsider_user, db=self.db),
        ):
            with self.assertRaises(HTTPException) as ctx:
                fn()
            self.assertEqual(ctx.exception.status_code, 404)

        # Admin and member (maint_user) CAN view PRIV
        self.assertEqual(get_project_detail(priv["id"], user=self.admin_user, _perm=self.admin_user, db=self.db)["project"]["key"], "PRIV")
        self.assertEqual(get_project_detail(priv["id"], user=self.maint_user, _perm=self.maint_user, db=self.db)["project"]["key"], "PRIV")

    def test_project_lead_can_edit_settings_and_members_while_maintainer_and_contributor_get_403(self) -> None:
        """Project Lead edits own project settings & members; Maintainer & Contributor get 403."""
        proj = admin_create_project(
            CreateProjectRequest(
                key="FOSS",
                name="Timetable API",
                visibility="club_wide",
                lead_id=self.lead_user.id,
                members=[
                    ProjectMemberInput(user_id=self.maint_user.id, project_role="maintainer"),
                    ProjectMemberInput(user_id=self.contrib_user.id, project_role="contributor"),
                ],
            ),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["project"]

        # Maintainer and Contributor get 403 on settings & member management
        for actor, req in ((self.maint_user, self.maint_req), (self.contrib_user, self.contrib_req)):
            with self.assertRaises(HTTPException) as ctx1:
                update_project_settings(proj["id"], ProjectSettingsUpdateRequest(name="Nope"), req, user=actor, db=self.db)
            self.assertEqual(ctx1.exception.status_code, 403)

            with self.assertRaises(HTTPException) as ctx2:
                add_project_member(proj["id"], ProjectMemberInput(user_id=self.outsider_user.id), req, user=actor, db=self.db)
            self.assertEqual(ctx2.exception.status_code, 403)

        # Project Lead succeeds
        updated = update_project_settings(
            proj["id"],
            ProjectSettingsUpdateRequest(description="Updated by lead", labels=["API", "Python"]),
            self.lead_req,
            user=self.lead_user,
            db=self.db,
        )["project"]
        self.assertEqual(updated["description"], "Updated by lead")
        self.assertEqual([l["name"] for l in updated["labels"]], ["API", "Python"])

        added = add_project_member(
            proj["id"],
            ProjectMemberInput(user_id=self.outsider_user.id, project_role="contributor"),
            self.lead_req,
            user=self.lead_user,
            db=self.db,
        )["project"]
        self.assertEqual(added["members_count"], 4)

    def test_last_project_lead_cannot_be_removed_or_demoted(self) -> None:
        """A project must always have at least one Project Lead."""
        proj = admin_create_project(
            CreateProjectRequest(
                key="LEAD",
                name="Lead Guard",
                lead_id=self.lead_user.id,
                members=[ProjectMemberInput(user_id=self.maint_user.id, project_role="maintainer")],
            ),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["project"]

        # Demoting last Project Lead -> 409
        with self.assertRaises(HTTPException) as ctx_demote:
            update_project_member_role(
                proj["id"],
                self.lead_user.id,
                UpdateProjectMemberRoleRequest(project_role="maintainer"),
                self.lead_req,
                user=self.lead_user,
                db=self.db,
            )
        self.assertEqual(ctx_demote.exception.status_code, 409)

        # Removing last Project Lead -> 409
        with self.assertRaises(HTTPException) as ctx_remove:
            remove_project_member(proj["id"], self.lead_user.id, self.lead_req, user=self.lead_user, db=self.db)
        self.assertEqual(ctx_remove.exception.status_code, 409)

        # Admin removing that user from the club entirely -> 409 while they are last Project Lead
        with self.assertRaises(HTTPException) as ctx_club_del:
            remove_member(self.lead_user.id, self.admin_req, admin=self.admin_user, _perm=self.admin_user, db=self.db)
        self.assertEqual(ctx_club_del.exception.status_code, 409)

        # Promote maintainer to second Project Lead -> now original lead CAN be demoted
        update_project_member_role(
            proj["id"],
            self.maint_user.id,
            UpdateProjectMemberRoleRequest(project_role="project_lead"),
            self.lead_req,
            user=self.lead_user,
            db=self.db,
        )
        res = update_project_member_role(
            proj["id"],
            self.lead_user.id,
            UpdateProjectMemberRoleRequest(project_role="contributor"),
            self.lead_req,
            user=self.lead_user,
            db=self.db,
        )["project"]
        self.assertEqual(res["lead_id"], self.maint_user.id)

    def test_unique_immutable_key_admin_lifecycle_and_audit_log(self) -> None:
        """Keys are unique and immutable; Admin create/edit/archive/delete all write to audit_logs."""
        for route in admin_router.routes:
            dep_calls = [d.call for d in route.dependant.dependencies]
            self.assertIn(require_club_admin, dep_calls)

        p1 = admin_create_project(
            CreateProjectRequest(key="UNIQ", name="Unique Proj", lead_id=self.lead_user.id),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["project"]

        # Duplicate key -> 409
        with self.assertRaises(HTTPException) as ctx_dup:
            admin_create_project(
                CreateProjectRequest(key="uniq", name="Dup", lead_id=self.lead_user.id),
                self.admin_req,
                admin=self.admin_user,
                _perm=self.admin_user,
                db=self.db,
            )
        self.assertEqual(ctx_dup.exception.status_code, 409)

        # Changing key -> 400
        with self.assertRaises(HTTPException) as ctx_imm:
            admin_edit_project(
                p1["id"],
                AdminEditProjectRequest(key="OTHER"),
                self.admin_req,
                admin=self.admin_user,
                _perm=self.admin_user,
                db=self.db,
            )
        self.assertEqual(ctx_imm.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx_imm2:
            update_project_settings(
                p1["id"],
                ProjectSettingsUpdateRequest(key="OTHER"),
                self.lead_req,
                user=self.lead_user,
                db=self.db,
            )
        self.assertEqual(ctx_imm2.exception.status_code, 400)

        admin_archive_project(p1["id"], self.admin_req, admin=self.admin_user, _perm=self.admin_user, db=self.db)
        admin_delete_project(p1["id"], self.admin_req, admin=self.admin_user, _perm=self.admin_user, db=self.db)

        audit_names = [a.action_name for a in self.db.scalars(select(AuditLog)).all()]
        self.assertIn("Project Created", audit_names)
        self.assertIn("Project Archived", audit_names)
        self.assertIn("Project Deleted", audit_names)

    def test_admin_edit_changes_lead_and_preserves_member_details(self) -> None:
        admin = {"admin": self.admin_user, "_perm": self.admin_user, "db": self.db}
        proj_id = admin_create_project(
            CreateProjectRequest(
                key="EDIT",
                name="Edit me",
                lead_id=self.lead_user.id,
                members=[
                    ProjectMemberInput(user_id=self.maint_user.id, project_role="maintainer", specialty_label="Infra"),
                    ProjectMemberInput(user_id=self.contrib_user.id, specialty_label="Docs"),
                ],
            ),
            self.admin_req, **admin,
        )["project"]["id"]
        self.contrib_user.status = "suspended"
        self.outsider_user.status = "suspended"
        self.db.commit()

        def edit(lead_id: int, roles: dict[int, str]) -> tuple[dict, dict[int, dict]]:
            updated = admin_edit_project(
                proj_id,
                AdminEditProjectRequest(
                    lead_id=lead_id,
                    members=[ProjectMemberInput(user_id=u, project_role=r) for u, r in roles.items()],
                ),
                self.admin_req, **admin,
            )["project"]
            return updated, {m["user_id"]: m for m in updated["members"]}

        # New lead applies, a suspended existing member is fine, and unsent labels survive
        roles = {
            self.lead_user.id: "contributor",
            self.maint_user.id: "project_lead",
            self.contrib_user.id: "contributor",
        }
        updated, members = edit(self.maint_user.id, roles)
        self.assertEqual(updated["lead_id"], self.maint_user.id)
        self.assertEqual({u: m["project_role"] for u, m in members.items()}, roles)
        self.assertEqual(members[self.maint_user.id]["specialty_label"], "Infra")
        self.assertEqual(members[self.contrib_user.id]["specialty_label"], "Docs")

        # Newly adding a suspended user, or making one the lead, is still rejected
        for lead_id, new_roles in (
            (self.maint_user.id, {**roles, self.outsider_user.id: "contributor"}),
            (self.contrib_user.id, roles),
        ):
            with self.assertRaises(HTTPException) as ctx:
                edit(lead_id, new_roles)
            self.assertEqual(ctx.exception.status_code, 400)
            self.db.rollback()

        # Omitted members are removed
        _, members = edit(self.maint_user.id, {self.maint_user.id: "project_lead", self.lead_user.id: "project_lead"})
        self.assertEqual(set(members), {self.maint_user.id, self.lead_user.id})

        # Edit Member keeps the label and hands the primary lead over on demotion
        edit_member(
            self.maint_user.id,
            EditMemberRequest(
                project_memberships=[MemberProjectAssignment(project_id=proj_id, project_role="maintainer")]
            ),
            self.admin_req, **admin,
        )
        self.db.expire_all()
        final = get_project_detail(proj_id, user=self.admin_user, _perm=self.admin_user, db=self.db)["project"]
        self.assertEqual(final["lead_id"], self.lead_user.id)
        labels = {m["user_id"]: m["specialty_label"] for m in final["members"]}
        self.assertEqual(labels[self.maint_user.id], "Infra")

    def test_project_pickers_in_invite_edit_member_and_onboarding(self) -> None:
        """Invite Member, Edit Member, and Profile Setup Wizard assign project memberships cleanly."""
        p_open = admin_create_project(
            CreateProjectRequest(key="WEB", name="Club Web", visibility="club_wide", lead_id=self.lead_user.id),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["project"]
        p_priv = admin_create_project(
            CreateProjectRequest(key="SEC", name="Security Ops", visibility="invite_only", lead_id=self.lead_user.id),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["project"]

        # Invite Member with project_ids
        inv = invite_members(
            InviteMembersRequest(emails=["invited_p@test.local"], role="member", project_ids=[p_open["id"]]),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["invited"][0]
        self.assertEqual(inv["projects_count"], 1)

        # Edit Member updates project memberships
        edited = edit_member(
            self.contrib_user.id,
            EditMemberRequest(
                project_memberships=[MemberProjectAssignment(project_id=p_open["id"], project_role="maintainer")]
            ),
            self.admin_req,
            admin=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )["member"]
        self.assertEqual(edited["projects"][0]["project_role"], "maintainer")

        # Pickable projects for regular member excludes invite_only
        pickable = list_pickable_projects(user=self.outsider_user, db=self.db)["items"]
        self.assertEqual([x["key"] for x in pickable], ["WEB"])

        # Onboarding joins club_wide project and ignores invite_only project
        complete_onboarding(
            OnboardingRequest(bio="Hi", github_username="outsider", skills=["Go"], project_ids=[p_open["id"], p_priv["id"]], skip=False),
            self.outsider_req,
            session_and_user=(self.outsider_sess, self.outsider_user),
            db=self.db,
        )
        outsider_mine = list_my_projects(scope="mine", user=self.outsider_user, _perm=self.outsider_user, db=self.db)["items"]
        self.assertEqual([x["key"] for x in outsider_mine], ["WEB"])

    def test_saving_labels_preserves_task_labels_and_colors(self) -> None:
        proj = admin_create_project(
            CreateProjectRequest(key="LBL", name="Labels", lead_id=self.lead_user.id),
            self.admin_req, admin=self.admin_user, _perm=self.admin_user, db=self.db,
        )["project"]
        ids = {l["name"]: l["id"] for l in proj["labels"]}
        task = create_task(
            proj["id"], CreateTaskRequest(title="T", label_ids=[ids["Docs"], ids["Infra"]]),
            self.lead_req, user=self.lead_user, db=self.db,
        )["task"]

        def save(labels: list[str]) -> tuple[dict, set[str]]:
            updated = update_project_settings(
                proj["id"], ProjectSettingsUpdateRequest(labels=labels), self.lead_req, user=self.lead_user, db=self.db
            )["project"]
            self.db.expire_all()
            detail = get_task_detail(task["id"], user=self.lead_user, _perm=self.lead_user, db=self.db)["task"]
            return {l["name"]: l for l in updated["labels"]}, {l["name"] for l in detail["labels"]}

        # Adding a label leaves existing ids, colors, and task assignments alone
        labels, on_task = save([*ids, "New"])
        self.assertEqual({n: labels[n]["id"] for n in ids}, ids)
        self.assertEqual(labels["Docs"]["color_token"], "status-amber")
        self.assertIn("New", labels)
        self.assertEqual(on_task, {"Docs", "Infra"})

        # A case-only rename keeps the label; dropping one removes only that label
        labels, on_task = save(["docs", "New"])
        self.assertEqual(labels["docs"]["id"], ids["Docs"])
        self.assertEqual(set(labels), {"docs", "New"})
        self.assertEqual(on_task, {"docs"})


if __name__ == "__main__":
    unittest.main()
