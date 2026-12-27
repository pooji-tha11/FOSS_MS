"""Phase 4 Step 12 tests: Sprints, Backlog Planning, Burn-down (Task.completed_at), and Retrospectives."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models import (
    AuditLog,
    Project,
    ProjectMember,
    Role,
    RolePermission,
    Task,
    User,
)
from app.routers.sprints import (
    CompleteSprintRequest,
    CreateRetroCardRequest,
    CreateSprintRequest,
    UpdateSprintRequest,
    add_retro_card,
    add_task_to_sprint,
    complete_sprint,
    create_sprint,
    delete_retro_card,
    finish_sprint_retro,
    get_project_planning,
    get_sprint_detail,
    get_sprint_retro,
    list_sprints,
    remove_task_from_sprint,
    start_sprint,
    unvote_retro_card,
    update_sprint,
    vote_retro_card,
)
from app.routers.tasks import (
    CreateTaskRequest,
    MoveTaskRequest,
    UpdateTaskRequest,
    create_task,
    move_task,
    update_task,
)
from app.routers.dashboards import get_member_dashboard


class SprintsAndRetroTests(unittest.TestCase):
    """Verify every Step 12 Sprint, Burn-down, Planning, and Retrospective rule."""

    def setUp(self) -> None:
        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "sprints_test.db"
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
            public_id="USR-500",
            email="admin@test.local",
            full_name="Club Admin",
            role_id=self.admin_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.lead = User(
            public_id="USR-501",
            email="lead@test.local",
            full_name="Project Lead",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.maintainer = User(
            public_id="USR-502",
            email="maint@test.local",
            full_name="Project Maintainer",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.contributor = User(
            public_id="USR-503",
            email="contrib@test.local",
            full_name="Project Contributor",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.outsider = User(
            public_id="USR-504",
            email="outsider@test.local",
            full_name="Plain Member",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.db.add_all([self.admin, self.lead, self.maintainer, self.contributor, self.outsider])
        self.db.flush()

        self.open_project = Project(
            key="TIM",
            name="Timetable API",
            visibility="club_wide",
            status="active",
            default_sprint_weeks=2,
            lead_id=self.lead.id,
        )
        self.other_open_project = Project(
            key="WEB",
            name="Club Web",
            visibility="club_wide",
            status="active",
            default_sprint_weeks=2,
            lead_id=self.admin.id,
        )
        self.secret_project = Project(
            key="SEC",
            name="Secret Security",
            visibility="invite_only",
            status="active",
            default_sprint_weeks=2,
            lead_id=self.lead.id,
        )
        self.db.add_all([self.open_project, self.other_open_project, self.secret_project])
        self.db.flush()

        self.db.add_all(
            [
                ProjectMember(
                    project_id=self.open_project.id, user_id=self.lead.id, project_role="project_lead"
                ),
                ProjectMember(
                    project_id=self.open_project.id,
                    user_id=self.maintainer.id,
                    project_role="maintainer",
                ),
                ProjectMember(
                    project_id=self.open_project.id,
                    user_id=self.contributor.id,
                    project_role="contributor",
                ),
                ProjectMember(
                    project_id=self.secret_project.id,
                    user_id=self.lead.id,
                    project_role="project_lead",
                ),
            ]
        )
        self.db.commit()

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()

    def _csrf_req(self) -> SimpleNamespace:
        return SimpleNamespace(
            headers={"x-csrf-token": "csrf-ok"},
            cookies={"foss_csrf": "csrf-ok"},
            client=SimpleNamespace(host="127.0.0.1"),
        )

    def test_switching_view_off_blocks_tasks_and_sprints_even_for_project_leads(self) -> None:
        req = self._csrf_req()
        lead = {"user": self.lead, "db": self.db}

        def set_view(resource: str, allowed: bool) -> None:
            perm = self.db.scalar(
                select(RolePermission).where(
                    RolePermission.role_id == self.lead.role_id, RolePermission.resource == resource
                )
            )
            perm.can_view = allowed
            self.db.commit()

        def assert_forbidden(func, *args, **kwargs) -> None:
            with self.assertRaises(HTTPException) as ctx:
                func(*args, **kwargs)
            self.assertEqual(ctx.exception.status_code, 403)

        # Project roles still add rights that the portal Member role lacks
        sprint_id = create_sprint(self.open_project.id, CreateSprintRequest(name="S"), req, **lead)["sprint"]["id"]
        task_id = create_task(
            self.open_project.id, CreateTaskRequest(title="T", assignee_id=self.lead.id), req, **lead
        )["task"]["id"]
        add_task_to_sprint(sprint_id, task_id, req, **lead)
        start_sprint(sprint_id, req, **lead)
        self.assertEqual(len(get_member_dashboard(**lead)["tasks_due_soon"]), 1)

        set_view("tasks", False)
        assert_forbidden(create_task, self.open_project.id, CreateTaskRequest(title="X"), req, **lead)
        assert_forbidden(update_task, task_id, UpdateTaskRequest(title="X"), req, **lead)
        assert_forbidden(remove_task_from_sprint, sprint_id, task_id, req, **lead)
        self.assertEqual(get_sprint_detail(sprint_id, _perm=self.lead, **lead)["sprint_tasks"], [])
        dash = get_member_dashboard(**lead)
        self.assertEqual(dash["tasks_due_soon"], [])
        self.assertIsNotNone(dash["current_sprint"])

        set_view("sprints", False)
        assert_forbidden(create_sprint, self.open_project.id, CreateSprintRequest(name="X"), req, **lead)
        assert_forbidden(update_sprint, sprint_id, UpdateSprintRequest(name="X"), req, **lead)
        assert_forbidden(
            add_retro_card, sprint_id, CreateRetroCardRequest(column_type="went_well", content="X"), req, **lead
        )
        self.assertIsNone(get_member_dashboard(**lead)["current_sprint"])

    def test_sprint_lifecycle_permissions_and_single_active_sprint_invariant(self) -> None:
        req = self._csrf_req()
        # Maintainer, Contributor, and plain Member CANNOT create sprints (403)
        for non_mgr in (self.maintainer, self.contributor, self.outsider):
            with self.assertRaises(HTTPException) as ctx_create:
                create_sprint(
                    self.open_project.id,
                    CreateSprintRequest(name="Unauthorized Sprint"),
                    req,
                    user=non_mgr,
                    db=self.db,
                )
            self.assertEqual(ctx_create.exception.status_code, 403)

        # Lead of open_project CANNOT create a sprint on other_open_project (403)
        with self.assertRaises(HTTPException) as ctx_other:
            create_sprint(
                self.other_open_project.id,
                CreateSprintRequest(name="Wrong project"),
                req,
                user=self.lead,
                db=self.db,
            )
        self.assertEqual(ctx_other.exception.status_code, 403)

        # Project Lead CAN create, edit, start, and complete sprints
        s1_id = create_sprint(
            self.open_project.id,
            CreateSprintRequest(name="Sprint 1", goal="Initial delivery", capacity_points=15),
            req,
            user=self.lead,
            db=self.db,
        )["sprint"]["id"]
        s2_id = create_sprint(
            self.open_project.id,
            CreateSprintRequest(name="Sprint 2", goal="Next phase", capacity_points=20),
            req,
            user=self.admin,
            db=self.db,
        )["sprint"]["id"]

        for non_mgr in (self.maintainer, self.contributor, self.outsider):
            with self.assertRaises(HTTPException) as ctx_edit:
                update_sprint(
                    s1_id,
                    UpdateSprintRequest(name="Hack"),
                    req,
                    user=non_mgr,
                    db=self.db,
                )
            self.assertEqual(ctx_edit.exception.status_code, 403)
            with self.assertRaises(HTTPException) as ctx_start:
                start_sprint(s1_id, req, user=non_mgr, db=self.db)
            self.assertEqual(ctx_start.exception.status_code, 403)

        edited = update_sprint(
            s1_id,
            UpdateSprintRequest(name="Sprint 1 — Core API", capacity_points=25),
            req,
            user=self.lead,
            db=self.db,
        )
        self.assertEqual(edited["sprint"]["name"], "Sprint 1 — Core API")
        self.assertEqual(edited["sprint"]["capacity_points"], 25)

        started = start_sprint(s1_id, req, user=self.lead, db=self.db)
        self.assertEqual(started["sprint"]["status"], "active")

        # Starting Sprint 2 while Sprint 1 is active MUST fail with 409 Conflict
        with self.assertRaises(HTTPException) as ctx_dup:
            start_sprint(s2_id, req, user=self.admin, db=self.db)
        self.assertEqual(ctx_dup.exception.status_code, 409)

        # Maintainer cannot complete sprint (403); Lead can complete
        with self.assertRaises(HTTPException) as ctx_comp_m:
            complete_sprint(
                s1_id, req, CompleteSprintRequest(move_unfinished_to_backlog=True), user=self.maintainer, db=self.db
            )
        self.assertEqual(ctx_comp_m.exception.status_code, 403)

        completed = complete_sprint(
            s1_id, req, CompleteSprintRequest(move_unfinished_to_backlog=True), user=self.lead, db=self.db
        )
        self.assertEqual(completed["sprint"]["status"], "completed")

        # After Sprint 1 completes, Sprint 2 can start cleanly
        started2 = start_sprint(s2_id, req, user=self.lead, db=self.db)
        self.assertEqual(started2["sprint"]["status"], "active")

        audit_names = self.db.scalars(
            select(AuditLog.action_name).where(AuditLog.action_type == "project_sprint")
        ).all()
        for expected in ("Sprint Created", "Sprint Updated", "Sprint Started", "Sprint Completed"):
            self.assertIn(expected, audit_names)

    def test_moving_tasks_into_or_out_of_sprint_requires_maintainer_or_above(self) -> None:
        req = self._csrf_req()
        sprint_id = create_sprint(
            self.open_project.id,
            CreateSprintRequest(name="Planning Sprint"),
            req,
            user=self.lead,
            db=self.db,
        )["sprint"]["id"]

        t_id = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Implement iCal feed", status="backlog", story_points=5),
            req,
            user=self.contributor,
            db=self.db,
        )["task"]["id"]

        other_task_id = create_task(
            self.other_open_project.id,
            CreateTaskRequest(title="Other project task", story_points=3),
            req,
            user=self.admin,
            db=self.db,
        )["task"]["id"]

        # Contributor & plain Member get 403 moving tasks into/out of a sprint
        for denied_user in (self.contributor, self.outsider):
            with self.assertRaises(HTTPException) as ctx_add:
                add_task_to_sprint(sprint_id, t_id, req, user=denied_user, db=self.db)
            self.assertEqual(ctx_add.exception.status_code, 403)

        # Maintainer CAN move task into sprint (backlog -> todo automatically)
        added = add_task_to_sprint(sprint_id, t_id, req, user=self.maintainer, db=self.db)
        self.assertEqual([t["id"] for t in added["sprint_tasks"]], [t_id])
        self.assertEqual(added["backlog_tasks"], [])
        self.assertEqual(self.db.get(Task, t_id).status, "todo")

        # Cannot add task from another project (404)
        with self.assertRaises(HTTPException) as ctx_cross:
            add_task_to_sprint(sprint_id, other_task_id, req, user=self.admin, db=self.db)
        self.assertEqual(ctx_cross.exception.status_code, 404)

        # Contributor CANNOT remove task from sprint (403)
        with self.assertRaises(HTTPException) as ctx_rem:
            remove_task_from_sprint(sprint_id, t_id, req, user=self.contributor, db=self.db)
        self.assertEqual(ctx_rem.exception.status_code, 403)

        # Maintainer CAN remove task back to backlog
        removed = remove_task_from_sprint(sprint_id, t_id, req, user=self.maintainer, db=self.db)
        self.assertEqual(removed["sprint_tasks"], [])
        self.assertEqual([t["id"] for t in removed["backlog_tasks"]], [t_id])

        # Project planning endpoint reuses the same structure
        planning = get_project_planning(
            self.open_project.id, user=self.outsider, _perm=self.outsider, db=self.db
        )
        self.assertEqual(planning["selected_sprint"]["id"], sprint_id)
        self.assertFalse(planning["capabilities"]["can_assign_tasks"])

    def test_invite_only_sprint_and_retro_return_404_for_non_member(self) -> None:
        req = self._csrf_req()
        sec_sprint_id = create_sprint(
            self.secret_project.id,
            CreateSprintRequest(name="Secret Sprint"),
            req,
            user=self.lead,
            db=self.db,
        )["sprint"]["id"]
        retro = add_retro_card(
            sec_sprint_id,
            CreateRetroCardRequest(column_type="went_well", content="Zero leaks"),
            req,
            user=self.lead,
            db=self.db,
        )
        card_id = retro["cards"][0]["id"]

        # Outsider gets 404 on every invite_only sprint & retro endpoint
        with self.assertRaises(HTTPException) as ctx_list_proj:
            list_sprints(
                project_id=self.secret_project.id, user=self.outsider, _perm=self.outsider, db=self.db
            )
        self.assertEqual(ctx_list_proj.exception.status_code, 404)

        all_vis = list_sprints(user=self.outsider, _perm=self.outsider, db=self.db)
        self.assertEqual(all_vis["items"], [])

        for fn in (
            lambda: get_sprint_detail(sec_sprint_id, user=self.outsider, _perm=self.outsider, db=self.db),
            lambda: get_project_planning(self.secret_project.id, user=self.outsider, _perm=self.outsider, db=self.db),
            lambda: get_sprint_retro(sec_sprint_id, user=self.outsider, _perm=self.outsider, db=self.db),
            lambda: add_retro_card(
                sec_sprint_id,
                CreateRetroCardRequest(column_type="went_well", content="Probe"),
                req,
                user=self.outsider,
                db=self.db,
            ),
            lambda: vote_retro_card(card_id, req, user=self.outsider, db=self.db),
            lambda: finish_sprint_retro(sec_sprint_id, req, user=self.outsider, db=self.db),
        ):
            with self.assertRaises(HTTPException) as ctx:
                fn()
            self.assertEqual(ctx.exception.status_code, 404)

        # Club Admin can open and finish it
        admin_retro = get_sprint_retro(sec_sprint_id, user=self.admin, _perm=self.admin, db=self.db)
        self.assertEqual(len(admin_retro["cards"]), 1)

    def test_burndown_computed_from_task_completed_at_timestamps(self) -> None:
        req = self._csrf_req()
        now_dt = datetime.now(timezone.utc)
        today = now_dt.date()
        start_d = today - timedelta(days=3)
        end_d = today + timedelta(days=1)

        sprint_id = create_sprint(
            self.open_project.id,
            CreateSprintRequest(
                name="Burndown Sprint",
                capacity_points=10,
                start_date=start_d,
                end_date=end_d,
            ),
            req,
            user=self.lead,
            db=self.db,
        )["sprint"]["id"]
        start_sprint(sprint_id, req, user=self.lead, db=self.db)

        t1 = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Task 5pt", story_points=5),
            req,
            user=self.contributor,
            db=self.db,
        )["task"]["id"]
        t2 = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Task 3pt", story_points=3),
            req,
            user=self.contributor,
            db=self.db,
        )["task"]["id"]
        t3 = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Task 2pt", story_points=2),
            req,
            user=self.contributor,
            db=self.db,
        )["task"]["id"]

        for tid in (t1, t2, t3):
            add_task_to_sprint(sprint_id, tid, req, user=self.maintainer, db=self.db)

        # Mark t1 done via Kanban drag-move (records completed_at), simulate completion 2 days ago
        move_task(t1, MoveTaskRequest(status="done", position=0), req, user=self.contributor, db=self.db)
        task1 = self.db.get(Task, t1)
        self.assertIsNotNone(task1.completed_at)
        task1.completed_at = now_dt - timedelta(days=2)

        # Mark t2 done today via update_task
        update_task(t2, UpdateTaskRequest(status="done"), req, user=self.contributor, db=self.db)
        self.assertIsNotNone(self.db.get(Task, t2).completed_at)

        # Mark t3 done then revert to in_progress -> completed_at must clear to None!
        move_task(t3, MoveTaskRequest(status="done", position=1), req, user=self.contributor, db=self.db)
        self.assertIsNotNone(self.db.get(Task, t3).completed_at)
        move_task(
            t3, MoveTaskRequest(status="in_progress", position=0), req, user=self.contributor, db=self.db
        )
        self.assertIsNone(self.db.get(Task, t3).completed_at)
        self.db.commit()

        detail = get_sprint_detail(sprint_id, user=self.lead, _perm=self.lead, db=self.db)
        bd = detail["burndown"]
        self.assertEqual(bd["unit"], "pts")
        self.assertEqual(bd["total_scope"], 10)
        self.assertEqual(bd["completed_scope"], 8)
        self.assertEqual(bd["remaining_scope"], 2)

        series = bd["series"]
        self.assertEqual(len(series), 5)  # today-3 .. today+1
        # Day 0 (today-3): ideal 10, remaining 10
        self.assertEqual(series[0]["ideal"], 10.0)
        self.assertEqual(series[0]["remaining"], 10)
        # Day 1 (today-2): 5pt done -> remaining 5
        self.assertEqual(series[1]["ideal"], 7.5)
        self.assertEqual(series[1]["remaining"], 5)
        # Day 2 (today-1): still 5 remaining
        self.assertEqual(series[2]["ideal"], 5.0)
        self.assertEqual(series[2]["remaining"], 5)
        # Day 3 (today): 3pt done -> remaining 2
        self.assertEqual(series[3]["ideal"], 2.5)
        self.assertEqual(series[3]["remaining"], 2)
        # Day 4 (tomorrow): ideal 0, future remaining is None
        self.assertEqual(series[4]["ideal"], 0.0)
        self.assertIsNone(series[4]["remaining"])

    def test_retro_vote_limits_sanitization_and_finish_read_only(self) -> None:
        req = self._csrf_req()
        sprint_id = create_sprint(
            self.open_project.id,
            CreateSprintRequest(name="Retro Sprint"),
            req,
            user=self.lead,
            db=self.db,
        )["sprint"]["id"]

        # Non-member on club_wide project can view retro, but CANNOT add cards or vote (403)
        view_outsider = get_sprint_retro(sprint_id, user=self.outsider, _perm=self.outsider, db=self.db)
        self.assertFalse(view_outsider["capabilities"]["can_participate_retro"])
        with self.assertRaises(HTTPException) as ctx_out_card:
            add_retro_card(
                sprint_id,
                CreateRetroCardRequest(column_type="went_well", content="Hi"),
                req,
                user=self.outsider,
                db=self.db,
            )
        self.assertEqual(ctx_out_card.exception.status_code, 403)

        # Any project member (Contributor+) can add cards; text is kept as typed
        r1 = add_retro_card(
            sprint_id,
            CreateRetroCardRequest(
                column_type="went_well",
                content='<script>alert(1)</script><img src=x onerror=alert(2)>Great CI **checks** [docs](https://foss.org)',
            ),
            req,
            user=self.contributor,
            db=self.db,
        )
        c1_id = r1["cards"][0]["id"]
        self.assertIn("<script>alert(1)</script>", r1["cards"][0]["content"])
        self.assertIn("Great CI **checks**", r1["cards"][0]["content"])

        c2_id = add_retro_card(
            sprint_id,
            CreateRetroCardRequest(column_type="to_improve", content="Slow seed script"),
            req,
            user=self.maintainer,
            db=self.db,
        )["cards"][-1]["id"]
        c3_id = add_retro_card(
            sprint_id,
            CreateRetroCardRequest(
                column_type="action_item", content="Document test fixtures", owner_id=self.contributor.id
            ),
            req,
            user=self.lead,
            db=self.db,
        )["cards"][-1]["id"]
        c4_id = add_retro_card(
            sprint_id,
            CreateRetroCardRequest(column_type="went_well", content="Fast reviews"),
            req,
            user=self.contributor,
            db=self.db,
        )["cards"][-1]["id"]

        # Outsider cannot vote (403)
        with self.assertRaises(HTTPException) as ctx_out_vote:
            vote_retro_card(c1_id, req, user=self.outsider, db=self.db)
        self.assertEqual(ctx_out_vote.exception.status_code, 403)

        # Max 1 vote per card per person & max 3 votes per person per sprint
        v1 = vote_retro_card(c1_id, req, user=self.contributor, db=self.db)
        self.assertEqual(v1["votes_used"], 1)
        self.assertEqual(v1["votes_remaining"], 2)

        with self.assertRaises(HTTPException) as ctx_dup_card:
            vote_retro_card(c1_id, req, user=self.contributor, db=self.db)
        self.assertEqual(ctx_dup_card.exception.status_code, 409)

        vote_retro_card(c2_id, req, user=self.contributor, db=self.db)
        v3 = vote_retro_card(c3_id, req, user=self.contributor, db=self.db)
        self.assertEqual(v3["votes_used"], 3)
        self.assertEqual(v3["votes_remaining"], 0)

        # 4th vote in the same sprint MUST be blocked (400)
        with self.assertRaises(HTTPException) as ctx_max_votes:
            vote_retro_card(c4_id, req, user=self.contributor, db=self.db)
        self.assertEqual(ctx_max_votes.exception.status_code, 400)

        # Unvoting frees a vote so contributor can vote on c4
        unvote_retro_card(c2_id, req, user=self.contributor, db=self.db)
        v_swap = vote_retro_card(c4_id, req, user=self.contributor, db=self.db)
        self.assertEqual(v_swap["votes_used"], 3)

        # Maintainer and Contributor CANNOT finish retro (403)
        for non_finisher in (self.maintainer, self.contributor):
            with self.assertRaises(HTTPException) as ctx_fin:
                finish_sprint_retro(sprint_id, req, user=non_finisher, db=self.db)
            self.assertEqual(ctx_fin.exception.status_code, 403)

        # Project Lead finishes retro -> locked read-only
        finished = finish_sprint_retro(sprint_id, req, user=self.lead, db=self.db)
        self.assertTrue(finished["is_finished"])

        for fn in (
            lambda: add_retro_card(
                sprint_id,
                CreateRetroCardRequest(column_type="went_well", content="After finish"),
                req,
                user=self.lead,
                db=self.db,
            ),
            lambda: vote_retro_card(c2_id, req, user=self.lead, db=self.db),
            lambda: unvote_retro_card(c1_id, req, user=self.contributor, db=self.db),
            lambda: delete_retro_card(c1_id, req, user=self.admin, db=self.db),
        ):
            with self.assertRaises(HTTPException) as ctx_locked:
                fn()
            self.assertEqual(ctx_locked.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
