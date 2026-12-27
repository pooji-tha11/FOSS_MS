"""Phase 4 Step 13 tests: Notifications, Privacy, Preferences, Team Directory, and Member Profiles."""

import contextlib
import io
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.models import (
    Notification,
    NotificationPreference,
    Project,
    ProjectMember,
    Role,
    RolePermission,
    User,
    UserSkill,
)
from app.routers.notifications import (
    list_notifications,
    mark_all_notifications_read,
    mark_notification_read,
)
from app.routers.sprints import (
    CompleteSprintRequest,
    CreateRetroCardRequest,
    CreateSprintRequest,
    add_retro_card,
    complete_sprint,
    create_sprint,
    start_sprint,
)
from app.routers.tasks import (
    CreateCommentRequest,
    CreateTaskRequest,
    UpdateTaskRequest,
    add_comment,
    create_task,
    update_task,
)
from app.routers.team import get_member_profile, list_team_directory
from app.routers.tickets import (
    CreateTicketMessageRequest,
    BulkTicketActionRequest,
    CreateTicketRequest,
    ReassignTicketRequest,
    add_ticket_message,
    admin_bulk_tickets,
    admin_reassign_ticket,
    create_ticket,
)
from app.services.email import finish_pending_emails


def _csrf_req():
    return SimpleNamespace(
        cookies={"foss_csrf": "tok"},
        headers={"x-csrf-token": "tok"},
        client=SimpleNamespace(host="127.0.0.1"),
    )


class NotificationsAndTeamTests(unittest.TestCase):
    """Verify every Step 13 Notifications, Privacy, Preferences, and Team Directory rule."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        settings.env = "development"

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "notif_team_test.db"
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

        self.admin = User(
            public_id="USR-600",
            email="admin@test.local",
            full_name="Club Admin",
            club_title="Portal Coordinator",
            github_username="clubadmin",
            role_id=self.admin_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.lead = User(
            public_id="USR-601",
            email="lead@test.local",
            full_name="Alice Lead",
            club_title="Backend Lead",
            github_username="alicelead",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.contrib = User(
            public_id="USR-602",
            email="contrib@test.local",
            full_name="Bob Builder",
            club_title="Systems Maintainer",
            github_username="bobbuilder",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.outsider = User(
            public_id="USR-603",
            email="outsider@test.local",
            full_name="Eve Outsider",
            club_title="UI Designer",
            github_username="eveoutsider",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.suspended_user = User(
            public_id="USR-604",
            email="suspended@test.local",
            full_name="Sam Suspended",
            github_username="samsuspended",
            role_id=self.member_role.id,
            status="suspended",
            onboarding_completed=True,
        )
        self.invited_user = User(
            public_id="USR-605",
            email="invited@test.local",
            full_name="Ivy Invited",
            github_username="ivyinvited",
            role_id=self.member_role.id,
            status="invited",
            onboarding_completed=False,
        )
        self.db.add_all(
            [
                self.admin,
                self.lead,
                self.contrib,
                self.outsider,
                self.suspended_user,
                self.invited_user,
            ]
        )
        self.db.flush()

        for u in (
            self.admin,
            self.lead,
            self.contrib,
            self.outsider,
            self.suspended_user,
            self.invited_user,
        ):
            self.db.add(NotificationPreference(user_id=u.id))

        self.db.add_all(
            [
                UserSkill(user_id=self.lead.id, skill_name="FastAPI"),
                UserSkill(user_id=self.contrib.id, skill_name="React"),
                UserSkill(user_id=self.contrib.id, skill_name="Rust"),
                UserSkill(user_id=self.outsider.id, skill_name="Figma"),
                UserSkill(user_id=self.suspended_user.id, skill_name="SuspendedSkill"),
            ]
        )

        self.public_proj = Project(
            key="PUB",
            name="Public Portal",
            description="Open club project",
            visibility="club_wide",
            status="active",
            lead_id=self.lead.id,
        )
        self.private_proj = Project(
            key="SEC",
            name="Secret Infra",
            description="Invite-only project",
            visibility="invite_only",
            status="active",
            lead_id=self.lead.id,
        )
        self.db.add_all([self.public_proj, self.private_proj])
        self.db.flush()

        self.db.add_all(
            [
                ProjectMember(
                    project_id=self.public_proj.id,
                    user_id=self.lead.id,
                    project_role="project_lead",
                ),
                ProjectMember(
                    project_id=self.public_proj.id,
                    user_id=self.contrib.id,
                    project_role="contributor",
                ),
                ProjectMember(
                    project_id=self.private_proj.id,
                    user_id=self.lead.id,
                    project_role="project_lead",
                ),
                ProjectMember(
                    project_id=self.private_proj.id,
                    user_id=self.contrib.id,
                    project_role="maintainer",
                ),
            ]
        )
        self.db.commit()

        # Refresh relationships so role is eagerly loaded
        for attr in ("admin", "lead", "contrib", "outsider", "suspended_user", "invited_user"):
            u = getattr(self, attr)
            _ = u.role.name

    def tearDown(self) -> None:
        settings.env = self._orig_env
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()

    def test_notifications_triggers_isolation_and_mark_read(self) -> None:
        """Task assigned, mention, ticket reply, and sprint updates create scoped notifications."""
        # 1. Task assigned
        created_task = create_task(
            self.public_proj.id,
            CreateTaskRequest(
                title="Build notifications bell",
                assignee_id=self.contrib.id,
                priority="high",
            ),
            _csrf_req(),
            self.lead,
            self.db,
        )
        task_id = created_task["task"]["id"]

        # 2. Mention on task comment
        add_comment(
            task_id,
            CreateCommentRequest(body_md="Hey @bobbuilder please verify the dropdown states."),
            _csrf_req(),
            self.lead,
            self.db,
        )

        # 3. Sprint start + complete update
        sp = create_sprint(
            self.public_proj.id,
            CreateSprintRequest(name="Sprint Alpha", capacity_points=10),
            _csrf_req(),
            self.lead,
            self.db,
        )
        sprint_id = sp["sprint"]["id"]
        start_sprint(sprint_id, _csrf_req(), self.lead, self.db)
        complete_sprint(sprint_id, _csrf_req(), CompleteSprintRequest(), self.lead, self.db)

        # 4. Ticket reply (lead -> contrib, then lead replies -> notifies contrib; contrib replies -> notifies lead)
        tkt = create_ticket(
            CreateTicketRequest(
                subject="Need staging server access doc",
                ticket_type="help_request",
                assignee_id=self.contrib.id,
                description_md="Could you share the setup steps?",
            ),
            _csrf_req(),
            self.lead,
            self.lead,
            self.db,
        )
        ticket_id = tkt["ticket"]["id"]
        add_ticket_message(
            ticket_id,
            CreateTicketMessageRequest(body_md="Here is an extra detail for you."),
            _csrf_req(),
            self.lead,
            self.lead,
            self.db,
        )

        # Contrib should see task_assigned, mention, 2x sprint_update, ticket assigned, ticket reply = 6 unread
        contrib_feed = list_notifications("all", 50, self.contrib, self.db)
        categories = {n["category"] for n in contrib_feed["items"]}
        self.assertEqual(
            categories,
            {"task_assigned", "mention", "sprint_update", "ticket_reply"},
        )
        self.assertEqual(contrib_feed["unread_count"], 6)

        # Filter by mentions
        mentions_feed = list_notifications("mentions", 50, self.contrib, self.db)
        self.assertEqual(len(mentions_feed["items"]), 1)
        self.assertEqual(mentions_feed["items"][0]["category"], "mention")

        # Outsider sees zero of contrib's notifications & gets 403 marking contrib's read
        outsider_feed = list_notifications("all", 50, self.outsider, self.db)
        self.assertEqual(outsider_feed["items"], [])
        first_id = contrib_feed["items"][0]["id"]
        with self.assertRaises(HTTPException) as ctx:
            mark_notification_read(first_id, _csrf_req(), self.outsider, self.db)
        self.assertEqual(ctx.exception.status_code, 403)

        # Contrib marks one read, unread count drops by 1
        marked = mark_notification_read(first_id, _csrf_req(), self.contrib, self.db)
        self.assertTrue(marked["notification"]["is_read"])
        self.assertEqual(marked["unread_count"], 5)

        unread_only = list_notifications("unread", 50, self.contrib, self.db)
        self.assertEqual(len(unread_only["items"]), 5)

        # Mark all as read clears unread count
        all_done = mark_all_notifications_read(_csrf_req(), self.contrib, self.db)
        self.assertEqual(all_done["unread_count"], 0)
        self.assertEqual(list_notifications("unread", 50, self.contrib, self.db)["items"], [])

    def test_ticket_assignee_notified_on_create_and_reassign(self) -> None:
        """New assignees are told once; self-assignment and unchanged assignees stay silent."""
        def titles(user: User) -> list[str]:
            return [n["title"] for n in list_notifications("all", 50, user, self.db)["items"]]

        def create(subject: str, ticket_type: str, assignee: User) -> int:
            return create_ticket(
                CreateTicketRequest(subject=subject, ticket_type=ticket_type, assignee_id=assignee.id),
                _csrf_req(), self.lead, self.lead, self.db,
            )["ticket"]["id"]

        def reassign(ticket_id: int, assignee: User) -> None:
            admin_reassign_ticket(
                ticket_id, ReassignTicketRequest(assignee_id=assignee.id),
                _csrf_req(), self.admin, self.admin, self.db,
            )

        public_id = create("Fix the printer", "help_request", self.contrib)
        self.assertEqual(len(titles(self.contrib)), 1)
        self.assertIn("Fix the printer", titles(self.contrib)[0])

        reassign(public_id, self.contrib)  # Unchanged
        self.assertEqual(len(titles(self.contrib)), 1)
        reassign(public_id, self.outsider)
        self.assertIn("Fix the printer", titles(self.outsider)[0])

        private_id = create("SECRET_REASON", "leave_absence", self.contrib)
        admin_bulk_tickets(
            BulkTicketActionRequest(ticket_ids=[public_id, private_id], action="reassign", assignee_id=self.outsider.id),
            _csrf_req(), self.admin, self.admin, self.db,
        )
        self.assertEqual(len(titles(self.outsider)), 2)  # Only the private one is new to them
        self.assertNotIn("SECRET_REASON", " ".join(titles(self.contrib) + titles(self.outsider)))

        create("Note to self", "help_request", self.lead)
        self.assertEqual(titles(self.lead), [])

    def test_notifications_access_control_for_invite_only_and_inactive_users(self) -> None:
        """Mentions, sprint updates, and inactive targets never notify unauthorized/inactive users."""
        sp = create_sprint(
            self.private_proj.id,
            CreateSprintRequest(name="Hidden Sprint"),
            _csrf_req(),
            self.lead,
            self.db,
        )
        sprint_id = sp["sprint"]["id"]
        start_sprint(sprint_id, _csrf_req(), self.lead, self.db)

        priv_task = create_task(
            self.private_proj.id,
            CreateTaskRequest(
                title="Private task mentioning outsider",
                description_md="Ping @eveoutsider @samsuspended @ivyinvited",
                assignee_id=self.contrib.id,
            ),
            _csrf_req(),
            self.lead,
            self.db,
        )
        add_comment(
            priv_task["task"]["id"],
            CreateCommentRequest(body_md="Also @eveoutsider @bobbuilder check this"),
            _csrf_req(),
            self.lead,
            self.db,
        )
        add_retro_card(
            sprint_id,
            CreateRetroCardRequest(
                column_type="action_item",
                content="Retro ping @eveoutsider @bobbuilder",
            ),
            _csrf_req(),
            self.lead,
            self.db,
        )

        # Outsider has NO access to private_proj -> must receive 0 notifications
        outsider_notifs = self.db.scalars(
            select(Notification).where(Notification.user_id == self.outsider.id)
        ).all()
        self.assertEqual(outsider_notifs, [])

        # Inactive users must NEVER receive notifications
        for inactive_u in (self.suspended_user, self.invited_user):
            notifs = self.db.scalars(
                select(Notification).where(Notification.user_id == inactive_u.id)
            ).all()
            self.assertEqual(notifs, [])

        # Contrib IS a member of private_proj -> received sprint_update, task_assigned, and mentions
        contrib_categories = [
            n.category
            for n in self.db.scalars(
                select(Notification).where(Notification.user_id == self.contrib.id)
            ).all()
        ]
        self.assertIn("sprint_update", contrib_categories)
        self.assertIn("task_assigned", contrib_categories)
        self.assertIn("mention", contrib_categories)

    def test_private_ticket_notifications_and_emails_redact_content(self) -> None:
        """leave_absence and access tickets use generic messages and hide from project members."""
        secret_subject = "PRIVATE_MEDICAL_ABSENCE_REASON"
        secret_body = "CONFIDENTIAL_DETAILS @outsider @bobbuilder"

        stdout_buf = io.StringIO()
        with contextlib.redirect_stdout(stdout_buf):
            tkt = create_ticket(
                CreateTicketRequest(
                    subject=secret_subject,
                    ticket_type="leave_absence",
                    assignee_id=self.admin.id,
                    project_id=self.public_proj.id,
                    description_md=secret_body,
                ),
                _csrf_req(),
                self.lead,
                self.lead,
                self.db,
            )
            add_ticket_message(
                tkt["ticket"]["id"],
                CreateTicketMessageRequest(body_md="REPLY_SECRET_TEXT @bobbuilder @outsider"),
                _csrf_req(),
                self.lead,
                self.lead,
                self.db,
            )
            finish_pending_emails()

        printed_emails = stdout_buf.getvalue()
        self.assertIn("[DEV EMAIL]", printed_emails)
        self.assertNotIn(secret_subject, printed_emails)
        self.assertNotIn("PRIVATE_MEDICAL_ABSENCE_REASON", printed_emails)
        self.assertNotIn("CONFIDENTIAL_DETAILS", printed_emails)
        self.assertNotIn("REPLY_SECRET_TEXT", printed_emails)

        # Even though public_proj is club_wide and contrib (bobbuilder) is a member, leave_absence is hidden!
        contrib_notifs = self.db.scalars(
            select(Notification).where(Notification.user_id == self.contrib.id)
        ).all()
        self.assertEqual(contrib_notifs, [])

        # Admin (assignee) got generic notification with zero subject/body leakage
        admin_notifs = self.db.scalars(
            select(Notification).where(Notification.user_id == self.admin.id)
        ).all()
        self.assertTrue(len(admin_notifs) >= 1)
        for n in admin_notifs:
            self.assertNotIn(secret_subject, n.title)
            self.assertNotIn("REPLY_SECRET_TEXT", n.title)
            self.assertIn("private ticket", n.title.lower())

    def test_notification_preferences_and_dev_console_email(self) -> None:
        """Disable in-app or email per category; dev environment prints console emails iff enabled."""
        pref = self.db.get(NotificationPreference, self.contrib.id)
        pref.task_assigned_inapp = False
        pref.task_assigned_email = True
        pref.mention_inapp = True
        pref.mention_email = False
        self.db.commit()

        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            task_res = create_task(
                self.public_proj.id,
                CreateTaskRequest(
                    title="Pref check task",
                    assignee_id=self.contrib.id,
                ),
                _csrf_req(),
                self.lead,
                self.db,
            )
            add_comment(
                task_res["task"]["id"],
                CreateCommentRequest(body_md="Mentioning @bobbuilder without email"),
                _csrf_req(),
                self.lead,
                self.db,
            )
            finish_pending_emails()

        out = buf.getvalue()
        # Email sent for task_assigned, NOT for mention
        self.assertIn("Assigned to you", out)
        self.assertNotIn("Mentioned you", out)

        # In-app notification created for mention, NOT for task_assigned
        notifs = self.db.scalars(
            select(Notification).where(Notification.user_id == self.contrib.id)
        ).all()
        self.assertEqual([n.category for n in notifs], ["mention"])

    def test_team_directory_visibility_filters_and_member_profile_isolation(self) -> None:
        """Directory shows active only to members, enforces filters, and hides invite_only data on profiles."""
        # Member sees only active users even if status=all is requested
        member_dir = list_team_directory(
            q=None,
            role="all",
            skill="all",
            project_id=None,
            status_filter="all",
            user=self.outsider,
            _perm=self.outsider,
            db=self.db,
        )
        returned_emails = {m["email"] for m in member_dir["items"]}
        self.assertEqual(
            returned_emails,
            {"admin@test.local", "lead@test.local", "contrib@test.local", "outsider@test.local"},
        )
        self.assertNotIn("SuspendedSkill", member_dir["skills"])
        # Non-member shouldn't see private_proj in filter dropdown
        self.assertNotIn(self.private_proj.id, [p["id"] for p in member_dir["projects"]])

        # Club Admin can list invited / suspended users
        admin_invited = list_team_directory(
            q=None,
            role="all",
            skill="all",
            project_id=None,
            status_filter="invited",
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )
        self.assertEqual([m["email"] for m in admin_invited["items"]], ["invited@test.local"])

        # Skill filter & search q & role filter
        rust_dir = list_team_directory(
            q="builder",
            role="member",
            skill="Rust",
            project_id=self.public_proj.id,
            status_filter="active",
            user=self.outsider,
            _perm=self.outsider,
            db=self.db,
        )
        self.assertEqual([m["email"] for m in rust_dir["items"]], ["contrib@test.local"])

        # Non-member filtering directory by invite_only project gets 404
        with self.assertRaises(HTTPException) as ctx_proj:
            list_team_directory(
                q=None,
                role="all",
                skill="all",
                project_id=self.private_proj.id,
                status_filter="active",
                user=self.outsider,
                _perm=self.outsider,
                db=self.db,
            )
        self.assertEqual(ctx_proj.exception.status_code, 404)

        # Non-admin gets 404 for suspended or invited user's profile; Admin can open them
        for hidden_user in (self.suspended_user, self.invited_user):
            with self.assertRaises(HTTPException) as ctx_prof:
                get_member_profile(hidden_user.id, self.outsider, self.outsider, self.db)
            self.assertEqual(ctx_prof.exception.status_code, 404)

            admin_view = get_member_profile(hidden_user.id, self.admin, self.admin, self.db)
            self.assertEqual(admin_view["member"]["email"], hidden_user.email)
            self.assertFalse(admin_view["member"]["can_send_ticket"])

        # Create & complete 1 task for contrib in public_proj and 1 in private_proj
        pub_t = create_task(
            self.public_proj.id,
            CreateTaskRequest(title="Public done task", assignee_id=self.contrib.id, story_points=3),
            _csrf_req(),
            self.lead,
            self.db,
        )["task"]
        update_task(pub_t["id"], UpdateTaskRequest(status="done"), _csrf_req(), self.contrib, self.db)

        priv_t = create_task(
            self.private_proj.id,
            CreateTaskRequest(title="Secret done task", assignee_id=self.contrib.id, story_points=8),
            _csrf_req(),
            self.lead,
            self.db,
        )["task"]
        update_task(priv_t["id"], UpdateTaskRequest(status="done"), _csrf_req(), self.contrib, self.db)

        # Outsider viewing contrib's profile sees public_proj only (NO private_proj or secret task!)
        outsider_profile = get_member_profile(self.contrib.id, self.outsider, self.outsider, self.db)
        self.assertTrue(outsider_profile["member"]["can_send_ticket"])
        self.assertEqual([p["key"] for p in outsider_profile["projects"]], ["PUB"])
        self.assertEqual(outsider_profile["contributions"]["completed_count"], 1)
        self.assertEqual(outsider_profile["contributions"]["completed_points"], 3)
        self.assertEqual(
            [t["title"] for t in outsider_profile["contributions"]["recent_completed"]],
            ["Public done task"],
        )

        # Lead (member of BOTH projects) and Admin see BOTH projects and both tasks
        lead_profile = get_member_profile(self.contrib.id, self.lead, self.lead, self.db)
        self.assertEqual({p["key"] for p in lead_profile["projects"]}, {"PUB", "SEC"})
        self.assertEqual(lead_profile["contributions"]["completed_count"], 2)
        self.assertEqual(lead_profile["contributions"]["completed_points"], 11)
