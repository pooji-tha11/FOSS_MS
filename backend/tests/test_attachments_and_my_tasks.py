"""Phase 2 Step 9 tests: task attachments security/service and My Tasks visibility/filters."""

import asyncio
from datetime import datetime, timedelta, timezone
import io
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
import zipfile

from fastapi import HTTPException, UploadFile
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.config import ROOT_DIR, settings
from app.database import Base
from app.models import (
    Attachment,
    Project,
    ProjectMember,
    Role,
    RolePermission,
    Task,
    User,
)
from app.routers.attachments import delete_attachment, download_attachment
from app.routers.tasks import (
    CreateTaskRequest,
    create_task,
    delete_task,
    get_task_detail,
    list_my_tasks,
    upload_task_attachment,
)
from app.services.attachments import MAX_ATTACHMENT_BYTES, get_upload_root


def _make_zip_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("hello.txt", "zipped content")
    return buf.getvalue()


class AttachmentsAndMyTasksTests(unittest.TestCase):
    """Verify Step 9 attachment security rules and My Tasks endpoint."""

    def setUp(self) -> None:
        self._orig_upload_dir = settings.upload_dir
        self._tmp_dir = tempfile.TemporaryDirectory()
        self.upload_path = Path(self._tmp_dir.name) / "uploads"
        settings.upload_dir = str(self.upload_path)

        db_path = Path(self._tmp_dir.name) / "step9_test.db"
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
                    can_create=False,
                    can_edit=False,
                    can_delete=False,
                )
            )

        self.admin = User(
            public_id="USR-200",
            email="admin@test.local",
            full_name="Club Admin",
            role_id=self.admin_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.lead = User(
            public_id="USR-201",
            email="lead@test.local",
            full_name="Lead User",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.maintainer = User(
            public_id="USR-202",
            email="maintainer@test.local",
            full_name="Maintainer User",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.contrib1 = User(
            public_id="USR-203",
            email="c1@test.local",
            full_name="Contributor One",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.contrib2 = User(
            public_id="USR-204",
            email="c2@test.local",
            full_name="Contributor Two",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.outsider = User(
            public_id="USR-205",
            email="outsider@test.local",
            full_name="Plain Member",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.db.add_all(
            [self.admin, self.lead, self.maintainer, self.contrib1, self.contrib2, self.outsider]
        )
        self.db.flush()

        self.open_project = Project(
            key="OPEN",
            name="Open Club Project",
            visibility="club_wide",
            status="active",
            lead_id=self.lead.id,
        )
        self.secret_project = Project(
            key="PRIV",
            name="Private Security Project",
            visibility="invite_only",
            status="active",
            lead_id=self.lead.id,
        )
        self.draft_project = Project(
            key="DRFT",
            name="Draft Project",
            visibility="club_wide",
            status="draft",
            lead_id=self.lead.id,
        )
        self.db.add_all([self.open_project, self.secret_project, self.draft_project])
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
                    user_id=self.contrib1.id,
                    project_role="contributor",
                ),
                ProjectMember(
                    project_id=self.open_project.id,
                    user_id=self.contrib2.id,
                    project_role="contributor",
                ),
                ProjectMember(
                    project_id=self.secret_project.id,
                    user_id=self.lead.id,
                    project_role="project_lead",
                ),
                ProjectMember(
                    project_id=self.secret_project.id,
                    user_id=self.contrib1.id,
                    project_role="contributor",
                ),
            ]
        )
        self.db.commit()

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()
        settings.upload_dir = self._orig_upload_dir

    def _csrf_req(self) -> SimpleNamespace:
        return SimpleNamespace(
            headers={"x-csrf-token": "ok"},
            cookies={"foss_csrf": "ok"},
            client=SimpleNamespace(host="127.0.0.1"),
        )

    def _upload(self, task_id: int, raw: bytes, filename: str, user: User) -> dict:
        uf = UploadFile(filename=filename, file=io.BytesIO(raw))
        return asyncio.run(upload_task_attachment(task_id, self._csrf_req(), uf, user=user, db=self.db))

    def test_upload_dir_never_inside_frontend_web_folder(self) -> None:
        orig = settings.upload_dir
        try:
            settings.upload_dir = str(ROOT_DIR / "frontend" / "public" / "uploads")
            with self.assertRaises(RuntimeError):
                get_upload_root()
        finally:
            settings.upload_dir = orig

    def test_oversized_file_rejected_with_413(self) -> None:
        task_id = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Attachment size cap"),
            self._csrf_req(),
            user=self.contrib1,
            db=self.db,
        )["task"]["id"]

        oversized = b"A" * (MAX_ATTACHMENT_BYTES + 1)
        with self.assertRaises(HTTPException) as ctx:
            self._upload(task_id, oversized, "too_big.txt", self.contrib1)
        self.assertEqual(ctx.exception.status_code, 413)

        # Empty upload also rejected
        with self.assertRaises(HTTPException) as ctx_empty:
            self._upload(task_id, b"", "empty.txt", self.contrib1)
        self.assertEqual(ctx_empty.exception.status_code, 400)

    def test_content_sniffing_allows_approved_and_rejects_html_svg_executables(self) -> None:
        task_id = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Sniffing check"),
            self._csrf_req(),
            user=self.contrib1,
            db=self.db,
        )["task"]["id"]

        # Disguised payloads MUST be rejected regardless of filename extension
        disallowed_samples = [
            ("innocent.png", b"<!DOCTYPE html><html><script>alert(1)</script></html>"),
            ("notes.txt", b"Hello\n<html lang='en'><body>xss</body></html>"),
            ("diagram.png", b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'),
            ("logo.jpg", b'<?xml version="1.0"?><svg><circle r="10"/></svg>'),
            ("readme.txt", b"MZ\x90\x00\x03\x00\x00\x00PE_HEADER"),
            ("doc.pdf", b"\x7fELF\x02\x01\x01\x00binary_elf"),
            ("img.webp", b"\xcf\xfa\xed\xfemach_o_binary"),
            ("trace.log", b"#!/bin/sh\necho pwned\n"),
            ("corrupt.zip", b"PK\x03\x04not_actually_a_valid_zip_archive"),
        ]
        for fname, payload in disallowed_samples:
            with self.subTest(filename=fname):
                with self.assertRaises(HTTPException) as ctx:
                    self._upload(task_id, payload, fname, self.contrib1)
                self.assertEqual(ctx.exception.status_code, 400)

        # Valid content (even with odd casing/weird names) MUST succeed
        valid_samples = [
            ("../../secret\\evil\"shot.PNG", b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR", "image/png"),
            ("photo.jpg", b"\xff\xd8\xff\xe0\x00\x10JFIF", "image/jpeg"),
            ("anim.gif", b"GIF89a\x01\x00\x01\x00", "image/gif"),
            ("pic.webp", b"RIFF\x24\x00\x00\x00WEBP", "image/webp"),
            ("spec.pdf", b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "application/pdf"),
            ("trace.log", b"2026-12-16 INFO check x < y passed\n", "text/plain"),
            ("bundle.zip", _make_zip_bytes(), "application/zip"),
        ]
        for fname, payload, expected_mime in valid_samples:
            res = self._upload(task_id, payload, fname, self.contrib1)
            att = res["attachment"]
            self.assertEqual(att["mime_type"], expected_mime)
            row = self.db.get(Attachment, att["id"])
            self.assertNotIn("..", row.storage_key)
            self.assertNotIn("/", row.storage_key)
            self.assertEqual(len(row.storage_key), 32)  # random UUID hex on disk
            self.assertTrue((self.upload_path / row.storage_key).is_file())

        # Verify filename sanitization removed traversal/quotes/backslashes
        detail = get_task_detail(task_id, user=self.contrib1, _perm=self.contrib1, db=self.db)
        first_name = detail["task"]["attachments"][0]["original_filename"]
        self.assertNotIn("..", first_name)
        self.assertNotIn("/", first_name)
        self.assertNotIn("\\", first_name)
        self.assertNotIn('"', first_name)
        self.assertEqual(first_name, "evilshot.PNG")

    def test_non_member_download_returns_404_and_headers_enforced(self) -> None:
        sec_task_id = create_task(
            self.secret_project.id,
            CreateTaskRequest(title="Private key rotation"),
            self._csrf_req(),
            user=self.contrib1,
            db=self.db,
        )["task"]["id"]
        uploaded = self._upload(
            sec_task_id,
            b"%PDF-1.4\n%secret doc\n",
            "keys-guide.pdf",
            self.contrib1,
        )
        att_id = uploaded["attachment"]["id"]

        # Non-member of invite_only project MUST get 404 (not 403) on download and delete
        with self.assertRaises(HTTPException) as ctx_dl:
            download_attachment(att_id, user=self.outsider, db=self.db)
        self.assertEqual(ctx_dl.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx_del:
            delete_attachment(att_id, self._csrf_req(), user=self.outsider, db=self.db)
        self.assertEqual(ctx_del.exception.status_code, 404)

        with self.assertRaises(HTTPException) as ctx_up:
            self._upload(sec_task_id, b"hi", "probe.txt", self.outsider)
        self.assertEqual(ctx_up.exception.status_code, 404)

        # Authorized member download sets Content-Disposition: attachment & X-Content-Type-Options: nosniff
        resp = download_attachment(att_id, user=self.lead, db=self.db)
        self.assertTrue(resp.headers["content-disposition"].startswith('attachment; filename="keys-guide.pdf"'))
        self.assertEqual(resp.headers["x-content-type-options"], "nosniff")
        self.assertEqual(resp.media_type, "application/pdf")

    def test_upload_and_delete_permissions_and_disk_cleanup(self) -> None:
        task_id = create_task(
            self.open_project.id,
            CreateTaskRequest(title="Role checks for attachments"),
            self._csrf_req(),
            user=self.lead,
            db=self.db,
        )["task"]["id"]

        # Plain Member cannot upload on club_wide project (403)
        with self.assertRaises(HTTPException) as ctx_member_up:
            self._upload(task_id, b"member try", "m.txt", self.outsider)
        self.assertEqual(ctx_member_up.exception.status_code, 403)

        # Contributor 1 uploads two files
        att1_id = self._upload(task_id, b"file one", "one.txt", self.contrib1)["attachment"]["id"]
        att2_id = self._upload(task_id, b"file two", "two.txt", self.contrib1)["attachment"]["id"]
        att1_key = self.db.get(Attachment, att1_id).storage_key
        att2_key = self.db.get(Attachment, att2_id).storage_key

        # Plain Member CAN download on club_wide project, CANNOT delete (403)
        dl_member = download_attachment(att1_id, user=self.outsider, db=self.db)
        self.assertIn("attachment;", dl_member.headers["content-disposition"])
        with self.assertRaises(HTTPException) as ctx_member_del:
            delete_attachment(att1_id, self._csrf_req(), user=self.outsider, db=self.db)
        self.assertEqual(ctx_member_del.exception.status_code, 403)

        # Contributor 2 (NOT uploader) CANNOT delete Contributor 1's attachment (403)
        with self.assertRaises(HTTPException) as ctx_c2_del:
            delete_attachment(att1_id, self._csrf_req(), user=self.contrib2, db=self.db)
        self.assertEqual(ctx_c2_del.exception.status_code, 403)

        # Uploader (Contributor 1) CAN delete their own attachment, removing file from disk
        del1 = delete_attachment(att1_id, self._csrf_req(), user=self.contrib1, db=self.db)
        self.assertEqual(del1["status"], "deleted")
        self.assertIsNone(self.db.get(Attachment, att1_id))
        self.assertFalse((self.upload_path / att1_key).exists())

        # Contributor 1 uploads another, Maintainer deletes it cleanly
        att3_id = self._upload(task_id, b"file three", "three.txt", self.contrib1)["attachment"]["id"]
        att3_key = self.db.get(Attachment, att3_id).storage_key
        del3 = delete_attachment(att3_id, self._csrf_req(), user=self.maintainer, db=self.db)
        self.assertEqual(del3["status"], "deleted")
        self.assertFalse((self.upload_path / att3_key).exists())

        # Deleting parent task cleans up remaining attachment att2_id on disk & DB
        delete_task(task_id, self._csrf_req(), user=self.lead, db=self.db)
        self.assertIsNone(self.db.get(Attachment, att2_id))
        self.assertFalse((self.upload_path / att2_key).exists())

    def test_my_tasks_respects_project_access_and_filters(self) -> None:
        today = datetime.now(timezone.utc).date()
        week_start = today - timedelta(days=today.weekday())
        due_this_wk = week_start + timedelta(days=1)
        due_next_mo = today + timedelta(days=30)

        # 1. Accessible club_wide task assigned to contrib1 (due this week, high)
        t_open = create_task(
            self.open_project.id,
            CreateTaskRequest(
                title="Fix timezone bug",
                status="in_progress",
                priority="high",
                assignee_id=self.contrib1.id,
                due_date=due_this_wk,
            ),
            self._csrf_req(),
            user=self.lead,
            db=self.db,
        )["task"]["id"]
        self._upload(t_open, b"log line", "trace.txt", self.contrib1)

        # 2. Accessible invite_only task assigned to contrib1 (next month, low)
        create_task(
            self.secret_project.id,
            CreateTaskRequest(
                title="Audit secrets",
                status="todo",
                priority="low",
                assignee_id=self.contrib1.id,
                due_date=due_next_mo,
            ),
            self._csrf_req(),
            user=self.lead,
            db=self.db,
        )

        # 3. Task on another invite_only project where contrib1 is NOT a member -> MUST NOT appear
        locked_project = Project(
            key="LOCK",
            name="Locked Vault",
            visibility="invite_only",
            status="active",
            lead_id=self.admin.id,
        )
        self.db.add(locked_project)
        self.db.flush()
        self.db.add(
            Task(
                task_key="LOCK-1",
                project_id=locked_project.id,
                title="Hidden task assigned previously",
                status="todo",
                priority="high",
                assignee_id=self.contrib1.id,
            )
        )
        # 4. Task on draft project -> MUST NOT appear for non-admin
        self.db.add(
            Task(
                task_key="DRFT-1",
                project_id=self.draft_project.id,
                title="Draft task",
                status="todo",
                priority="medium",
                assignee_id=self.contrib1.id,
            )
        )
        # 5. Task assigned to someone else -> MUST NOT appear
        create_task(
            self.open_project.id,
            CreateTaskRequest(title="Not mine", assignee_id=self.contrib2.id),
            self._csrf_req(),
            user=self.lead,
            db=self.db,
        )
        self.db.commit()

        # Unfiltered My Tasks sees ONLY OPEN-1 & PRIV-1
        res_all = list_my_tasks(
            status_filter="all",
            project_id=None,
            priority="all",
            due_this_week=False,
            q=None,
            user=self.contrib1,
            _perm=self.contrib1,
            db=self.db,
        )
        keys_all = [t["task_key"] for t in res_all["tasks"]]
        self.assertEqual(set(keys_all), {"OPEN-1", "PRIV-1"})
        self.assertEqual(res_all["tasks"][0]["attachments_count"], 1)  # OPEN-1 due earlier comes first
        proj_keys = {p["key"] for p in res_all["projects"]}
        self.assertNotIn("LOCK", proj_keys)
        self.assertNotIn("DRFT", proj_keys)

        # Filters: status + due_this_week + priority + search
        res_filtered = list_my_tasks(
            status_filter="in_progress",
            project_id=self.open_project.id,
            priority="high",
            due_this_week=True,
            q="timezone",
            user=self.contrib1,
            _perm=self.contrib1,
            db=self.db,
        )
        self.assertEqual([t["task_key"] for t in res_filtered["tasks"]], ["OPEN-1"])


if __name__ == "__main__":
    unittest.main()
