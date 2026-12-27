"""Phase 2 Step 8 tests: Project Board, Tasks, visibility, RBAC, concurrent keys, drag/drop, XSS, activity."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.models import (
    Project,
    ProjectLabel,
    ProjectMember,
    Role,
    RolePermission,
    Task,
    User,
)
from app.routers.tasks import (
    CreateCommentRequest,
    CreateSubtaskRequest,
    CreateTaskRequest,
    MoveTaskRequest,
    UpdateSubtaskRequest,
    UpdateTaskRequest,
    add_comment,
    add_subtask,
    create_task,
    delete_subtask,
    delete_task,
    get_task_detail,
    list_project_tasks,
    move_task,
    update_subtask,
    update_task,
)
from app.services.sanitize import sanitize_markdown


class TasksBoardTests(unittest.TestCase):
    """Verify every Step 8 Project Board and Task rule."""

    def setUp(self) -> None:
        self._orig_env = settings.env
        self._orig_enable = settings.enable_dev_login
        self._orig_pw = settings.dev_login_password
        settings.env = "development"
        settings.enable_dev_login = True
        settings.dev_login_password = "local-test-password"

        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "tasks_test.db"
        self.engine = create_engine(
            f"sqlite:///{db_path}",
            connect_args={"check_same_thread": False, "timeout": 30},
            future=True,
        )

        @event.listens_for(self.engine, "connect")
        def _sqlite_pragmas(dbapi_conn, _rec):
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON;")
            cur.execute("PRAGMA journal_mode=WAL;")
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
                    can_create=False,
                    can_edit=False,
                    can_delete=False,
                )
            )

        self.admin_user = User(
            public_id="USR-100",
            email="admin@test.local",
            full_name="Club Admin",
            role_id=self.admin_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.lead_user = User(
            public_id="USR-101",
            email="lead@test.local",
            full_name="Project Lead",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.maintainer_user = User(
            public_id="USR-102",
            email="maintainer@test.local",
            full_name="Project Maintainer",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.contrib_user = User(
            public_id="USR-103",
            email="contrib@test.local",
            full_name="Project Contributor",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.outsider_user = User(
            public_id="USR-104",
            email="outsider@test.local",
            full_name="Plain Member",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.db.add_all(
            [
                self.admin_user,
                self.lead_user,
                self.maintainer_user,
                self.contrib_user,
                self.outsider_user,
            ]
        )
        self.db.flush()

        # Club-wide project with Lead, Maintainer, Contributor (outsider is NOT in members)
        self.open_project = Project(
            key="FOSS",
            name="FOSS Portal",
            description="Open club project",
            visibility="club_wide",
            status="active",
            lead_id=self.lead_user.id,
        )
        # Invite-only secret project with Lead only
        self.secret_project = Project(
            key="SEC",
            name="Secret Infra",
            description="Restricted invite-only project",
            visibility="invite_only",
            status="active",
            lead_id=self.lead_user.id,
        )
        self.db.add_all([self.open_project, self.secret_project])
        self.db.flush()

        self.db.add_all(
            [
                ProjectMember(
                    project_id=self.open_project.id,
                    user_id=self.lead_user.id,
                    project_role="project_lead",
                ),
                ProjectMember(
                    project_id=self.open_project.id,
                    user_id=self.maintainer_user.id,
                    project_role="maintainer",
                ),
                ProjectMember(
                    project_id=self.open_project.id,
                    user_id=self.contrib_user.id,
                    project_role="contributor",
                ),
                ProjectMember(
                    project_id=self.secret_project.id,
                    user_id=self.lead_user.id,
                    project_role="project_lead",
                ),
            ]
        )
        self.bug_label = ProjectLabel(
            project_id=self.open_project.id, name="bug", color_token="status-red"
        )
        self.db.add(self.bug_label)
        self.db.commit()

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()
        settings.env = self._orig_env
        settings.enable_dev_login = self._orig_enable
        settings.dev_login_password = self._orig_pw

    def _csrf_req(self) -> SimpleNamespace:
        return SimpleNamespace(
            headers={"x-csrf-token": "valid-csrf"},
            cookies={"foss_csrf": "valid-csrf"},
            client=SimpleNamespace(host="127.0.0.1"),
        )

    def test_invite_only_project_tasks_return_404_for_non_member(self) -> None:
        req = self._csrf_req()
        created = create_task(
            self.secret_project.id,
            CreateTaskRequest(title="Rotate deploy keys"),
            req,
            user=self.lead_user,
            db=self.db,
        )
        task_id = created["task"]["id"]
        self.assertEqual(created["task"]["task_key"], "SEC-1")

        # Outsider gets 404 (not 403) across board and every task endpoint
        with self.assertRaises(HTTPException) as ctx_list:
            list_project_tasks(
                self.secret_project.id,
                user=self.outsider_user,
                _perm=self.outsider_user,
                db=self.db,
            )
        self.assertEqual(ctx_list.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx_create:
            create_task(
                self.secret_project.id,
                CreateTaskRequest(title="Probe"),
                req,
                user=self.outsider_user,
                db=self.db,
            )
        self.assertEqual(ctx_create.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx_get:
            get_task_detail(task_id, user=self.outsider_user, _perm=self.outsider_user, db=self.db)
        self.assertEqual(ctx_get.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx_edit:
            update_task(
                task_id,
                UpdateTaskRequest(title="Hack"),
                req,
                user=self.outsider_user,
                db=self.db,
            )
        self.assertEqual(ctx_edit.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx_move:
            move_task(
                task_id,
                MoveTaskRequest(status="done", position=0),
                req,
                user=self.outsider_user,
                db=self.db,
            )
        self.assertEqual(ctx_move.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx_del:
            delete_task(task_id, req, user=self.outsider_user, db=self.db)
        self.assertEqual(ctx_del.exception.status_code, 404)

        # Club Admin can always access invite_only project tasks
        admin_view = list_project_tasks(
            self.secret_project.id,
            user=self.admin_user,
            _perm=self.admin_user,
            db=self.db,
        )
        self.assertEqual(len(admin_view["tasks"]), 1)

    def test_club_wide_role_capabilities_matrix(self) -> None:
        req = self._csrf_req()
        created = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Initial setup task", label_ids=[self.bug_label.id]),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        task_id = created["task"]["id"]

        # Plain Member can view the club_wide project board and task detail
        board = list_project_tasks(
            self.open_project.id,
            user=self.outsider_user,
            _perm=self.outsider_user,
            db=self.db,
        )
        self.assertEqual(len(board["tasks"]), 1)
        self.assertFalse(board["user_capabilities"]["can_create"])
        self.assertFalse(board["user_capabilities"]["can_edit"])
        self.assertFalse(board["user_capabilities"]["can_delete"])

        detail = get_task_detail(
            task_id, user=self.outsider_user, _perm=self.outsider_user, db=self.db
        )
        self.assertEqual(detail["task"]["task_key"], "FOSS-1")

        # Plain Member gets 403 on every mutation
        for fn in (
            lambda: create_task(
                self.open_project.id, CreateTaskRequest(title="No"), req, user=self.outsider_user, db=self.db
            ),
            lambda: update_task(
                task_id, UpdateTaskRequest(title="No"), req, user=self.outsider_user, db=self.db
            ),
            lambda: move_task(
                task_id, MoveTaskRequest(status="done", position=0), req, user=self.outsider_user, db=self.db
            ),
            lambda: delete_task(task_id, req, user=self.outsider_user, db=self.db),
            lambda: add_subtask(
                task_id, CreateSubtaskRequest(title="No"), req, user=self.outsider_user, db=self.db
            ),
            lambda: add_comment(
                task_id, CreateCommentRequest(body_md="No"), req, user=self.outsider_user, db=self.db
            ),
        ):
            with self.assertRaises(HTTPException) as ctx:
                fn()
            self.assertEqual(ctx.exception.status_code, 403)

        # Contributor can edit, move, manage subtasks, and comment — but CANNOT delete (403)
        edited = update_task(
            task_id,
            UpdateTaskRequest(title="Updated by contributor"),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        self.assertEqual(edited["task"]["title"], "Updated by contributor")

        sub_added = add_subtask(
            task_id,
            CreateSubtaskRequest(title="Write test cases"),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        sub_id = sub_added["task"]["subtasks"][0]["id"]
        sub_toggled = update_subtask(
            task_id,
            sub_id,
            UpdateSubtaskRequest(is_completed=True),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        self.assertTrue(sub_toggled["task"]["subtasks"][0]["is_completed"])

        commented = add_comment(
            task_id,
            CreateCommentRequest(body_md="Looks ready for review"),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        self.assertEqual(len(commented["task"]["comments"]), 1)

        with self.assertRaises(HTTPException) as ctx_contrib_del:
            delete_task(task_id, req, user=self.contrib_user, db=self.db)
        self.assertEqual(ctx_contrib_del.exception.status_code, 403)

        # Maintainer can delete tasks
        deleted = delete_task(task_id, req, user=self.maintainer_user, db=self.db)
        self.assertEqual(deleted["status"], "deleted")

        # Club Admin can manage tasks even without explicit ProjectMember row
        admin_task = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Admin task"),
            req,
            user=self.admin_user,
            db=self.db,
        )
        self.assertEqual(admin_task["task"]["task_key"], "FOSS-2")
        delete_task(admin_task["task"]["id"], req, user=self.admin_user, db=self.db)

    def test_assignee_must_be_project_member(self) -> None:
        req = self._csrf_req()
        with self.assertRaises(HTTPException) as ctx_create:
            create_task(
                self.open_project.id,
                CreateTaskRequest(title="Bad assignee", assignee_id=self.outsider_user.id),
                req,
                user=self.lead_user,
                db=self.db,
            )
        self.assertEqual(ctx_create.exception.status_code, 400)

        created = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Valid task", assignee_id=self.contrib_user.id),
            req,
            user=self.lead_user,
            db=self.db,
        )
        task_id = created["task"]["id"]
        self.assertEqual(created["task"]["assignee_id"], self.contrib_user.id)

        with self.assertRaises(HTTPException) as ctx_edit:
            update_task(
                task_id,
                UpdateTaskRequest(assignee_id=self.outsider_user.id),
                req,
                user=self.lead_user,
                db=self.db,
            )
        self.assertEqual(ctx_edit.exception.status_code, 400)

        # Unassigning works
        cleared = update_task(
            task_id,
            UpdateTaskRequest(assignee_id=None),
            req,
            user=self.lead_user,
            db=self.db,
        )
        self.assertIsNone(cleared["task"]["assignee_id"])

    def test_concurrent_task_creation_generates_unique_sequential_keys(self) -> None:
        project_id = self.open_project.id
        lead_id = self.lead_user.id

        def worker(idx: int) -> str:
            session = self.SessionMaker()
            try:
                user = session.get(User, lead_id)
                res = create_task(
                    project_id,
                    CreateTaskRequest(title=f"Concurrent task {idx}"),
                    self._csrf_req(),
                    user=user,
                    db=session,
                )
                return res["task"]["task_key"]
            finally:
                session.close()

        with ThreadPoolExecutor(max_workers=8) as pool:
            keys = list(pool.map(worker, range(8)))

        self.assertEqual(len(keys), 8)
        self.assertEqual(set(keys), {f"FOSS-{n}" for n in range(1, 9)})

    def test_drag_and_drop_move_persists_order_and_rejects_invalid_status(self) -> None:
        req = self._csrf_req()
        t1 = create_task(
            self.open_project.id, CreateTaskRequest(title="First"), req, user=self.lead_user, db=self.db
        )["task"]["id"]
        t2 = create_task(
            self.open_project.id, CreateTaskRequest(title="Second"), req, user=self.lead_user, db=self.db
        )["task"]["id"]
        t3 = create_task(
            self.open_project.id, CreateTaskRequest(title="Third"), req, user=self.lead_user, db=self.db
        )["task"]["id"]

        # Reorder Third to index 0 within "todo"
        move_task(t3, MoveTaskRequest(status="todo", position=0), req, user=self.contrib_user, db=self.db)
        board = list_project_tasks(
            self.open_project.id, user=self.lead_user, _perm=self.lead_user, db=self.db
        )
        todo_keys = [t["task_key"] for t in board["tasks"] if t["status"] == "todo"]
        self.assertEqual(todo_keys, ["FOSS-3", "FOSS-1", "FOSS-2"])
        todo_positions = [t["position"] for t in board["tasks"] if t["status"] == "todo"]
        self.assertEqual(todo_positions, [0, 1, 2])

        # Drag FOSS-2 into "in_progress"
        move_task(
            t2,
            MoveTaskRequest(status="in_progress", position=0),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        # Re-query fresh session to verify persistence
        fresh = self.SessionMaker()
        try:
            moved = fresh.get(Task, t2)
            self.assertEqual(moved.status, "in_progress")
            self.assertEqual(moved.position, 0)
            remaining_todo = fresh.scalars(
                select(Task)
                .where(Task.project_id == self.open_project.id, Task.status == "todo")
                .order_by(Task.position.asc())
            ).all()
            self.assertEqual([t.task_key for t in remaining_todo], ["FOSS-3", "FOSS-1"])
            self.assertEqual([t.position for t in remaining_todo], [0, 1])
        finally:
            fresh.close()

        # Invalid status values are rejected
        with self.assertRaises(ValidationError):
            MoveTaskRequest(status="deleted_by_hacker", position=0)
        with self.assertRaises(ValidationError):
            CreateTaskRequest(title="Bad", status="not_a_column")

    def test_move_next_to_a_neighbour_keeps_hidden_tasks_in_order(self) -> None:
        """Filtered boards place cards relative to a visible task, not by index."""
        req = self._csrf_req()
        ids = [
            create_task(
                self.open_project.id, CreateTaskRequest(title=t), req, user=self.lead_user, db=self.db
            )["task"]["id"]
            for t in ("A", "B", "C", "D")
        ]
        a, b, c, d = ids

        def move(task_id: int, **placement) -> list[int]:
            move_task(task_id, MoveTaskRequest(status="todo", **placement), req, user=self.lead_user, db=self.db)
            return list(self.db.scalars(select(Task.id).where(Task.status == "todo").order_by(Task.position)))

        self.assertEqual(move(a, after_task_id=c), [b, c, a, d])
        self.assertEqual(move(d, before_task_id=c), [b, d, c, a])
        self.assertEqual(move(b), [d, c, a, b])  # No placement: end of column
        self.assertEqual(move(d, after_task_id=999999), [c, a, b, d])  # Neighbour gone: end of column

    def test_update_rejects_impossible_story_points(self) -> None:
        for bad in (-5, 101, 99999):
            with self.assertRaises(ValidationError):
                UpdateTaskRequest(story_points=bad)
        self.assertEqual(UpdateTaskRequest(story_points=8).story_points, 8)
        self.assertIsNone(UpdateTaskRequest(story_points=None).story_points)

    def test_markdown_and_comment_xss_sanitization(self) -> None:
        req = self._csrf_req()
        raw_desc = (
            '<script>alert("xss")</script>'
            '<img src=x onerror="alert(1)">'
            'Check [evil](javascript:alert(2)) and [docs](https://foss.org/guide) '
            'and **keep bold**'
        )
        created = create_task(
            self.open_project.id,
            CreateTaskRequest(title="XSS check", description_md=raw_desc),
            req,
            user=self.lead_user,
            db=self.db,
        )
        task_id = created["task"]["id"]
        stored_desc = created["task"]["description_md"]
        # Clients render text escaped, so HTML is kept as typed; only unsafe links are blocked
        self.assertIn('<script>alert("xss")</script>', stored_desc)
        self.assertIn("[evil](#blocked)", stored_desc)
        self.assertNotIn("javascript:", stored_desc.lower())
        self.assertIn("[docs](https://foss.org/guide)", stored_desc)
        self.assertIn("**keep bold**", stored_desc)

        commented = add_comment(
            task_id,
            CreateCommentRequest(
                body_md='<iframe src="https://evil.test"></iframe>Hello <svg onload=alert(1)>world'
            ),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        comment_body = commented["task"]["comments"][0]["body_md"]
        self.assertEqual(
            comment_body, '<iframe src="https://evil.test"></iframe>Hello <svg onload=alert(1)>world'
        )

        for url in (
            "  JaVaScRiPt:alert(1) ",
            "java\nscript:alert(1)",
            "javascript%3Aalert(1)",
            "&#106;avascript:alert(1)",
            "vbscript:x",
            "data:text/html,x",
        ):
            self.assertTrue(sanitize_markdown(f"[x]({url})").startswith("[x](#blocked)"), url)

    def test_code_and_symbols_are_stored_unchanged(self) -> None:
        for text in (
            "use Vec<String> when a < b and c > d; data: json",
            "<form> vs <div>, and List<Map<String, Integer>>",
            "handlers[name](event) and [guide](docs/setup.md)",
            "Explain what javascript: URLs do",
        ):
            self.assertEqual(sanitize_markdown(text), text)

    def test_task_activity_history_recorded(self) -> None:
        req = self._csrf_req()
        created = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Track activity"),
            req,
            user=self.lead_user,
            db=self.db,
        )
        task_id = created["task"]["id"]

        update_task(
            task_id,
            UpdateTaskRequest(priority="high", assignee_id=self.contrib_user.id),
            req,
            user=self.lead_user,
            db=self.db,
        )
        move_task(
            task_id,
            MoveTaskRequest(status="in_review", position=0),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        sub = add_subtask(
            task_id,
            CreateSubtaskRequest(title="Verify logs"),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        sub_id = sub["task"]["subtasks"][0]["id"]
        update_subtask(
            task_id,
            sub_id,
            UpdateSubtaskRequest(is_completed=True),
            req,
            user=self.contrib_user,
            db=self.db,
        )
        delete_subtask(task_id, sub_id, req, user=self.contrib_user, db=self.db)
        add_comment(
            task_id,
            CreateCommentRequest(body_md="All checked"),
            req,
            user=self.contrib_user,
            db=self.db,
        )

        detail = get_task_detail(
            task_id, user=self.lead_user, _perm=self.lead_user, db=self.db
        )
        summaries = [a["summary"] for a in detail["task"]["activities"]]
        joined = " | ".join(summaries)
        self.assertIn("created task FOSS-1", joined)
        self.assertIn("set priority to high", joined)
        self.assertIn("assigned to Project Contributor", joined)
        self.assertIn("moved task from To Do to In Review", joined)
        self.assertIn("added subtask 'Verify logs'", joined)
        self.assertIn("completed subtask 'Verify logs'", joined)
        self.assertIn("removed subtask 'Verify logs'", joined)
        self.assertIn("commented on task", joined)
        self.assertTrue(all(a["actor_label"] and a["created_at"] for a in detail["task"]["activities"]))


if __name__ == "__main__":
    unittest.main()
