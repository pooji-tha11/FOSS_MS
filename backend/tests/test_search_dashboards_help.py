"""Phase 4 Step 14 tests: Global Search, Member Dashboard, Admin Dashboard, Announcements, and Help & Contact."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.dependencies.auth import require_club_admin
from app.models import (
    Announcement,
    AuditLog,
    Invitation,
    Notification,
    NotificationPreference,
    Project,
    ProjectMember,
    Role,
    RolePermission,
    Task,
    User,
    UserSkill,
)
from app.routers.dashboards import (
    CreateAnnouncementRequest,
    PinAnnouncementRequest,
    create_announcement,
    delete_announcement,
    get_admin_dashboard,
    get_member_dashboard,
    router as dashboards_router,
    update_announcement_pin,
)
from app.routers.help import (
    RATE_LIMIT_MAX_MESSAGES,
    ContactAdminsRequest,
    get_faqs,
    submit_contact_admins,
)
from app.routers.search import MAX_QUERY_LENGTH, MAX_RESULTS_PER_TAB, global_search
from app.routers.sprints import CreateSprintRequest, create_sprint, start_sprint
from app.routers.tasks import CreateTaskRequest, UpdateTaskRequest, create_task, update_task
from app.routers.tickets import (
    CreateTicketMessageRequest,
    CreateTicketRequest,
    add_ticket_message,
    create_ticket,
)


def _csrf_req():
    return SimpleNamespace(
        cookies={"foss_csrf": "tok"},
        headers={"x-csrf-token": "tok"},
        client=SimpleNamespace(host="127.0.0.1"),
    )


class SearchDashboardsHelpTests(unittest.TestCase):
    """Verify every Step 14 Global Search, Dashboard, Announcement, and Help & Contact rule."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        self._orig_enable = settings.enable_dev_login
        self._orig_pw = settings.dev_login_password
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "step14_test.db"
        self.engine = create_engine(
            f"sqlite:///{db_path}",
            connect_args={"check_same_thread": False, "timeout": 30},
            future=True,
        )

        @event.listens_for(self.engine, "connect")
        def _pragmas(dbapi_conn, _rec):
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON;")
            cur.close()

        Base.metadata.create_all(self.engine)
        self.SessionMaker = sessionmaker(
            bind=self.engine, autoflush=False, autocommit=False, future=True
        )
        self.db = self.SessionMaker()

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

        self.admin = User(
            public_id="USR-700",
            email="admin@test.local",
            full_name="Admin Lead",
            club_title="Club Coordinator",
            role_id=self.admin_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.member1 = User(
            public_id="USR-701",
            email="member1@test.local",
            full_name="Member One",
            club_title="API Maintainer",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.member2 = User(
            public_id="USR-702",
            email="member2@test.local",
            full_name="Member Two",
            club_title="Frontend Contributor",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.suspended_user = User(
            public_id="USR-703",
            email="suspended@test.local",
            full_name="Suspended HiddenPerson",
            role_id=self.member_role.id,
            status="suspended",
            onboarding_completed=True,
        )
        self.db.add_all([self.admin, self.member1, self.member2, self.suspended_user])
        self.db.flush()

        for u in (self.admin, self.member1, self.member2, self.suspended_user):
            self.db.add(NotificationPreference(user_id=u.id))

        self.db.add(UserSkill(user_id=self.member1.id, skill_name="UniqueSkillSearch"))

        self.open_proj = Project(
            key="OPEN",
            name="Open Club App",
            description="Public roadmap and API portal",
            visibility="club_wide",
            status="active",
            health="on_track",
            lead_id=self.member1.id,
        )
        self.priv_proj = Project(
            key="VAULT",
            name="Vault Secret Project",
            description="Confidential vaultTokenAlpha project",
            visibility="invite_only",
            status="active",
            health="at_risk",
            lead_id=self.member1.id,
        )
        self.draft_proj = Project(
            key="DRFT",
            name="Hidden Draft Idea",
            description="DraftTokenBeta",
            visibility="club_wide",
            status="draft",
            health="on_track",
            lead_id=self.admin.id,
        )
        self.db.add_all([self.open_proj, self.priv_proj, self.draft_proj])
        self.db.flush()

        self.db.add_all(
            [
                ProjectMember(
                    project_id=self.open_proj.id,
                    user_id=self.member1.id,
                    project_role="project_lead",
                ),
                ProjectMember(
                    project_id=self.open_proj.id,
                    user_id=self.member2.id,
                    project_role="contributor",
                ),
                ProjectMember(
                    project_id=self.priv_proj.id,
                    user_id=self.member1.id,
                    project_role="project_lead",
                ),
            ]
        )
        self.db.commit()

        for attr in ("admin", "member1", "member2", "suspended_user"):
            _ = getattr(self, attr).role.name

    def tearDown(self) -> None:
        settings.env = self._orig_env
        settings.enable_dev_login = self._orig_enable
        settings.dev_login_password = self._orig_pw
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()

    def test_global_search_tabs_access_rules_and_hidden_counts(self) -> None:
        """Each tab strictly enforces its module's access checks and never counts hidden records."""
        create_task(
            self.open_proj.id,
            CreateTaskRequest(
                title="Public sharedTokenAlpha task",
                description_md="Searchable inside open project",
                assignee_id=self.member2.id,
            ),
            _csrf_req(),
            self.member1,
            self.db,
        )
        create_task(
            self.priv_proj.id,
            CreateTaskRequest(
                title="Secret vaultTokenAlpha task",
                description_md="Must never leak to member2",
                assignee_id=self.member1.id,
            ),
            _csrf_req(),
            self.member1,
            self.db,
        )
        create_ticket(
            CreateTicketRequest(
                subject="Open help sharedTokenAlpha ticket",
                ticket_type="help_request",
                assignee_id=self.admin.id,
                project_id=self.open_proj.id,
            ),
            _csrf_req(),
            self.member1,
            self.member1,
            self.db,
        )

        # Member2 is NOT in priv_proj -> vaultTokenAlpha must yield 0 results & 0 counts everywhere
        res_secret = global_search(
            q="vaultTokenAlpha", tab="all", limit=20, user=self.member2, db=self.db
        )
        self.assertEqual(res_secret["items"], [])
        self.assertEqual(
            res_secret["counts"],
            {"all": 0, "tasks": 0, "projects": 0, "tickets": 0, "people": 0},
        )

        # Draft projects hidden from non-admins
        res_draft = global_search(
            q="DraftTokenBeta", tab="projects", limit=20, user=self.member2, db=self.db
        )
        self.assertEqual(res_draft["items"], [])
        self.assertEqual(res_draft["counts"]["projects"], 0)

        # Suspended people hidden from members
        res_susp_member = global_search(
            q="HiddenPerson", tab="people", limit=20, user=self.member2, db=self.db
        )
        self.assertEqual(res_susp_member["items"], [])
        res_susp_admin = global_search(
            q="HiddenPerson", tab="people", limit=20, user=self.admin, db=self.db
        )
        self.assertEqual(len(res_susp_admin["items"]), 1)

        # Member1 (member of priv_proj) CAN find vaultTokenAlpha across Tasks + Projects tabs
        res_m1 = global_search(
            q="vaultTokenAlpha", tab="all", limit=20, user=self.member1, db=self.db
        )
        self.assertEqual(res_m1["counts"]["tasks"], 1)
        self.assertEqual(res_m1["counts"]["projects"], 1)
        self.assertEqual(res_m1["counts"]["all"], 2)

        # Member2 sees open task & project-linked help_request ticket across tabs
        res_shared_tasks = global_search(
            q="sharedTokenAlpha", tab="tasks", limit=20, user=self.member2, db=self.db
        )
        self.assertEqual(len(res_shared_tasks["items"]), 1)
        self.assertEqual(res_shared_tasks["counts"]["tickets"], 1)
        self.assertEqual(res_shared_tasks["counts"]["tasks"], 1)

        # People tab skill search works for active members
        res_people = global_search(
            q="UniqueSkillSearch", tab="people", limit=20, user=self.member2, db=self.db
        )
        self.assertEqual(len(res_people["items"]), 1)
        self.assertIn("Member One", res_people["items"][0]["title"])

    def test_global_search_never_matches_or_highlights_restricted_tickets_for_non_authorized(self) -> None:
        """leave_absence and access tickets never match or highlight for project members."""
        leave_res = create_ticket(
            CreateTicketRequest(
                subject="MedicalLeavePhrase999",
                ticket_type="leave_absence",
                assignee_id=self.admin.id,
                project_id=self.open_proj.id,
                description_md="HospitalizationNote888",
            ),
            _csrf_req(),
            self.member1,
            self.member1,
            self.db,
        )
        add_ticket_message(
            leave_res["ticket"]["id"],
            CreateTicketMessageRequest(body_md="ConfidentialReplyWord777"),
            _csrf_req(),
            self.member1,
            self.member1,
            self.db,
        )

        create_ticket(
            CreateTicketRequest(
                subject="SecretRootAccessWord666",
                ticket_type="access",
                assignee_id=self.admin.id,
                project_id=self.open_proj.id,
                description_md="SudoKeyNote555",
            ),
            _csrf_req(),
            self.member1,
            self.member1,
            self.db,
        )

        # Member2 IS a contributor on open_proj, yet must get 0 matches/highlights for all private terms
        for term in (
            "MedicalLeavePhrase999",
            "HospitalizationNote888",
            "ConfidentialReplyWord777",
            "SecretRootAccessWord666",
            "SudoKeyNote555",
        ):
            r = global_search(q=term, tab="all", limit=20, user=self.member2, db=self.db)
            self.assertEqual(r["items"], [], msg=f"Leaked restricted ticket match for '{term}'")
            self.assertEqual(r["counts"]["tickets"], 0)
            self.assertEqual(r["counts"]["all"], 0)

        # Requester (member1), assignee (admin) CAN search & match them
        for authorized_user in (self.member1, self.admin):
            r = global_search(
                q="ConfidentialReplyWord777",
                tab="tickets",
                limit=20,
                user=authorized_user,
                db=self.db,
            )
            self.assertEqual(len(r["items"]), 1)
            self.assertIn("<mark>ConfidentialReplyWord777</mark>", r["items"][0]["highlighted_snippet"])

    def test_global_search_escapes_highlights_and_caps_query_and_results(self) -> None:
        """Highlighted matches HTML-escape script payloads; query length & result counts are capped."""
        create_task(
            self.open_proj.id,
            CreateTaskRequest(
                title="Audit <script>alert(1)</script> sanitizer",
                description_md="Check <img src=x onerror=alert(2)> in parser",
                assignee_id=self.member2.id,
            ),
            _csrf_req(),
            self.member1,
            self.db,
        )
        xss_res = global_search(
            q="<script>alert(1)</script>",
            tab="tasks",
            limit=20,
            user=self.member2,
            db=self.db,
        )
        self.assertEqual(len(xss_res["items"]), 1)
        self.assertNotIn("<script>", xss_res["items"][0]["highlighted_title"].lower())
        self.assertNotIn("<img", xss_res["items"][0]["highlighted_snippet"].lower())
        # Also test query with HTML metacharacters
        create_task(
            self.open_proj.id,
            CreateTaskRequest(
                title="Check <b>literal</b> angle <tag> match",
                assignee_id=self.member2.id,
            ),
            _csrf_req(),
            self.member1,
            self.db,
        )
        # Simulate direct unescaped legacy DB title containing <script>
        raw_task = Task(
            project_id=self.open_proj.id,
            task_key="OPEN-999",
            title="Legacy <script>xssToken</script> title",
            description_md="Contains <script>xssToken</script> body",
            status="todo",
            priority="medium",
            reporter_id=self.member1.id,
        )
        self.db.add(raw_task)
        self.db.commit()

        xss_match = global_search(
            q="<script>xssToken</script>",
            tab="tasks",
            limit=20,
            user=self.member2,
            db=self.db,
        )
        self.assertEqual(len(xss_match["items"]), 1)
        hl_title = xss_match["items"][0]["highlighted_title"]
        hl_snippet = xss_match["items"][0]["highlighted_snippet"]
        self.assertNotIn("<script>", hl_title.lower())
        self.assertNotIn("<script>", hl_snippet.lower())
        self.assertIn("<mark>&lt;script&gt;xssToken&lt;/script&gt;</mark>", hl_title)

        # Query length cap (> 100 chars -> 422)
        with self.assertRaises(HTTPException) as ctx_long:
            global_search(
                q="a" * (MAX_QUERY_LENGTH + 1),
                tab="all",
                limit=20,
                user=self.member2,
                db=self.db,
            )
        self.assertEqual(ctx_long.exception.status_code, 422)

        # Result count cap (25 tasks match 'BulkToken', only MAX_RESULTS_PER_TAB=20 returned)
        for i in range(25):
            self.db.add(
                Task(
                    project_id=self.open_proj.id,
                    task_key=f"OPEN-5{i:02d}",
                    title=f"BulkToken item {i}",
                    status="todo",
                    priority="low",
                    reporter_id=self.member1.id,
                )
            )
        self.db.commit()
        capped = global_search(
            q="BulkToken",
            tab="tasks",
            limit=MAX_RESULTS_PER_TAB,
            user=self.member2,
            db=self.db,
        )
        self.assertEqual(len(capped["items"]), MAX_RESULTS_PER_TAB)

    def test_dashboards_real_kpis_admin_403_and_announcements_rbac(self) -> None:
        """Member & Admin Dashboards compute viewer-scoped real KPIs; Admin Dashboard & announcements enforce 403."""
        today = datetime.now(timezone.utc).date()

        # Assign 1 task due today to member2 in open_proj, and 1 hidden task in priv_proj assigned to member1
        t1 = create_task(
            self.open_proj.id,
            CreateTaskRequest(
                title="Member2 weekly task",
                due_date=today,
                assignee_id=self.member2.id,
                story_points=5,
            ),
            _csrf_req(),
            self.member1,
            self.db,
        )["task"]
        t2 = create_task(
            self.priv_proj.id,
            CreateTaskRequest(
                title="Secret vault weekly task",
                due_date=today,
                assignee_id=self.member1.id,
                story_points=8,
            ),
            _csrf_req(),
            self.member1,
            self.db,
        )["task"]
        update_task(t2["id"], UpdateTaskRequest(status="done"), _csrf_req(), self.member1, self.db)

        # Active sprint in priv_proj (hidden from member2) & active sprint in open_proj (visible)
        sp_priv = create_sprint(
            self.priv_proj.id,
            CreateSprintRequest(name="Secret Sprint", start_date=today, end_date=today + timedelta(days=9)),
            _csrf_req(),
            self.member1,
            self.db,
        )["sprint"]
        start_sprint(sp_priv["id"], _csrf_req(), self.member1, self.db)

        # Create 1 visible help_request ticket and 1 private leave_absence ticket linked to open_proj
        create_ticket(
            CreateTicketRequest(
                subject="Visible open ticket",
                ticket_type="help_request",
                assignee_id=self.admin.id,
                project_id=self.open_proj.id,
            ),
            _csrf_req(),
            self.member1,
            self.member1,
            self.db,
        )
        create_ticket(
            CreateTicketRequest(
                subject="Private leave ticket",
                ticket_type="leave_absence",
                assignee_id=self.admin.id,
                project_id=self.open_proj.id,
            ),
            _csrf_req(),
            self.member1,
            self.member1,
            self.db,
        )

        # Admin posts 1 public pinned announcement and 1 admins-only announcement
        pub_ann = create_announcement(
            CreateAnnouncementRequest(
                title="Public Club Notice",
                body="Everyone sees this",
                audience="all",
                is_pinned=True,
            ),
            _csrf_req(),
            self.admin,
            self.db,
        )["announcement"]
        create_announcement(
            CreateAnnouncementRequest(
                title="Admins Only Notice",
                body="Internal admin note",
                audience="admins",
                is_pinned=True,
            ),
            _csrf_req(),
            self.admin,
            self.db,
        )

        # Member2 Dashboard must see ONLY open_proj (1 active), 1 weekly task (t1),
        # 1 visible open ticket (NOT the leave_absence one!), NO priv_proj sprint, and ONLY "all" announcement
        m2_dash = get_member_dashboard(self.member2, self.db)
        self.assertEqual(m2_dash["kpis"]["tasks_due_this_week"], 1)
        self.assertEqual(m2_dash["kpis"]["active_projects"], 1)
        self.assertEqual(m2_dash["kpis"]["open_tickets"], 1)
        self.assertIsNone(m2_dash["current_sprint"])
        self.assertEqual([t["id"] for t in m2_dash["tasks_due_soon"]], [t1["id"]])
        self.assertEqual([a["title"] for a in m2_dash["announcements"]], ["Public Club Notice"])

        # Add active sprint on open_proj so member2 now sees a real burn-down & sprint day
        sp_open = create_sprint(
            self.open_proj.id,
            CreateSprintRequest(name="Open Sprint 1", start_date=today, end_date=today + timedelta(days=9)),
            _csrf_req(),
            self.member1,
            self.db,
        )["sprint"]
        start_sprint(sp_open["id"], _csrf_req(), self.member1, self.db)
        m2_dash2 = get_member_dashboard(self.member2, self.db)
        self.assertEqual(m2_dash2["kpis"]["current_sprint_day"], "Day 1 of 10")
        self.assertEqual(m2_dash2["current_sprint"]["name"], "Open Sprint 1")

        # Admin Dashboard computes club-wide KPIs across all 3 active members, 2 active projects, 2 open tickets
        self.db.add(
            Invitation(
                email="invitee@test.local",
                token_hash="tokhash123",
                role_id=self.member_role.id,
                invited_by_id=self.admin.id,
                status="pending",
                expires_at=datetime.now(timezone.utc) + timedelta(days=7),
            )
        )
        self.db.commit()

        admin_dash = get_admin_dashboard(self.admin, self.db)
        self.assertEqual(admin_dash["kpis"]["total_members"], 3)
        self.assertEqual(admin_dash["kpis"]["active_projects"], 2)
        self.assertEqual(admin_dash["kpis"]["open_tickets"], 2)
        self.assertEqual(admin_dash["kpis"]["tasks_completed_this_month"], 1)
        self.assertEqual(admin_dash["kpis"]["pending_invitations"], 1)
        self.assertEqual(len(admin_dash["weekly_velocity"]["weeks"]), 6)
        self.assertEqual(admin_dash["weekly_velocity"]["weeks"][-1]["completed_count"], 1)

        # Route-level & dependency RBAC checks: Members get 403 on Admin Dashboard & announcement mutations
        admin_only_signatures = {
            ("GET", "/api/v1/dashboard/admin"),
            ("POST", "/api/v1/announcements"),
            ("PATCH", "/api/v1/announcements/{announcement_id}/pin"),
            ("DELETE", "/api/v1/announcements/{announcement_id}"),
        }
        seen_signatures = set()
        for route in dashboards_router.routes:
            for method in (route.methods or set()):
                sig = (method, route.path)
                if sig in admin_only_signatures:
                    seen_signatures.add(sig)
                    dep_calls = [d.call for d in route.dependant.dependencies]
                    self.assertIn(
                        require_club_admin,
                        dep_calls,
                        f"Missing require_club_admin on {method} {route.path}",
                    )
        self.assertEqual(seen_signatures, admin_only_signatures)

        with self.assertRaises(HTTPException) as ctx_403:
            require_club_admin(self.member2)
        self.assertEqual(ctx_403.exception.status_code, 403)
        self.assertEqual(require_club_admin(self.admin).id, self.admin.id)

        unpinned = update_announcement_pin(
            pub_ann["id"], PinAnnouncementRequest(is_pinned=False), _csrf_req(), self.admin, self.db
        )["announcement"]
        self.assertFalse(unpinned["is_pinned"])
        deleted = delete_announcement(pub_ann["id"], _csrf_req(), self.admin, self.db)
        self.assertTrue(deleted["deleted"])

    def test_help_faqs_no_password_reset_and_contact_sanitized_rate_limited(self) -> None:
        """Help FAQs exclude password reset; Message the admins sanitizes, notifies admins, and rate-limits."""
        faq_payload = get_faqs(self.member1)
        self.assertTrue(len(faq_payload["faqs"]) >= 3)
        for faq in faq_payload["faqs"]:
            combined = f"{faq['question']} {faq['answer']}".lower()
            self.assertNotIn("reset password", combined)
            self.assertNotIn("forgot password", combined)
            self.assertNotIn("reset my password", combined)

        # Muting announcements must not hide a member's request for help
        prefs = self.db.get(NotificationPreference, self.admin.id)
        prefs.announcement_inapp = False
        prefs.announcement_email = False
        self.db.commit()

        # Submit sanitized message (blocks javascript: links, keeps the rest as typed)
        first = submit_contact_admins(
            ContactAdminsRequest(
                subject="Portal <script>alert(1)</script> Inquiry",
                message="Need access to CI [click](javascript:alert(2)) <img onerror=alert(3)>",
            ),
            _csrf_req(),
            self.member1,
            self.db,
        )
        self.assertEqual(first["submission"]["subject"], "Portal <script>alert(1)</script> Inquiry")
        self.assertNotIn("javascript:", first["submission"]["message"])
        self.assertEqual(first["notified_admin_count"], 1)

        # Admin received in-app notification & AuditLog written
        admin_notifs = self.db.scalars(
            select(Notification).where(Notification.user_id == self.admin.id)
        ).all()
        self.assertEqual(len(admin_notifs), 1)
        self.assertIn("Help inquiry from Member One", admin_notifs[0].title)

        audit_row = self.db.scalar(
            select(AuditLog).where(AuditLog.action_type == "help_contact")
        )
        self.assertIsNotNone(audit_row)

        # Complete up to RATE_LIMIT_MAX_MESSAGES (3) for member1 -> 4th must raise 429
        for idx in range(1, RATE_LIMIT_MAX_MESSAGES):
            submit_contact_admins(
                ContactAdminsRequest(subject=f"Follow-up {idx}", message="Still checking"),
                _csrf_req(),
                self.member1,
                self.db,
            )

        with self.assertRaises(HTTPException) as ctx_rl:
            submit_contact_admins(
                ContactAdminsRequest(subject="Too many", message="Should hit 429"),
                _csrf_req(),
                self.member1,
                self.db,
            )
        self.assertEqual(ctx_rl.exception.status_code, 429)

        # Rate limit is per user: member2 can still contact admins without hitting member1's limit
        other_user_ok = submit_contact_admins(
            ContactAdminsRequest(subject="Member2 note", message="Independent quota"),
            _csrf_req(),
            self.member2,
            self.db,
        )
        self.assertEqual(other_user_ok["notified_admin_count"], 1)
