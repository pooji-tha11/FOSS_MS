"""Phase 3 Step 10 tests: Member-side Tickets, strict visibility, state machine, XSS, attachments, audit."""

import asyncio
from datetime import datetime, timedelta, timezone
import io
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException, UploadFile
from pydantic import ValidationError
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.models import (
    AuditLog,
    Project,
    ProjectMember,
    Role,
    RolePermission,
    User,
)
from app.routers.attachments import delete_attachment, download_attachment
from app.routers.members import remove_member
from app.routers.tickets import (
    CreateTicketMessageRequest,
    CreateTicketRequest,
    UpdateTicketStatusRequest,
    add_ticket_message,
    create_ticket,
    get_ticket_detail,
    get_ticket_form_options,
    list_tickets,
    update_ticket_status,
    upload_ticket_attachment,
)
from app.services.attachments import MAX_ATTACHMENT_BYTES


class TicketsMemberTests(unittest.TestCase):
    """Verify every Step 10 Tickets (member side) rule."""

    def setUp(self) -> None:
        self._orig_upload_dir = settings.upload_dir
        self._tmp_dir = tempfile.TemporaryDirectory()
        self.upload_path = Path(self._tmp_dir.name) / "uploads"
        settings.upload_dir = str(self.upload_path)

        db_path = Path(self._tmp_dir.name) / "tickets_test.db"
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
            public_id="USR-300",
            email="admin@test.local",
            full_name="Club Admin",
            role_id=self.admin_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.requester = User(
            public_id="USR-301",
            email="req@test.local",
            full_name="Requester One",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.assignee = User(
            public_id="USR-302",
            email="assignee@test.local",
            full_name="Assignee Two",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.proj_member = User(
            public_id="USR-303",
            email="pm@test.local",
            full_name="Project Lead Member",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.outsider = User(
            public_id="USR-304",
            email="outsider@test.local",
            full_name="Unrelated Member",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.suspended = User(
            public_id="USR-305",
            email="susp@test.local",
            full_name="Suspended Member",
            role_id=self.member_role.id,
            status="suspended",
            onboarding_completed=True,
        )
        self.invited = User(
            public_id="USR-306",
            email="inv@test.local",
            full_name="Invited Member",
            role_id=self.member_role.id,
            status="invited",
            onboarding_completed=False,
        )
        self.db.add_all(
            [
                self.admin,
                self.requester,
                self.assignee,
                self.proj_member,
                self.outsider,
                self.suspended,
                self.invited,
            ]
        )
        self.db.flush()

        self.project = Project(
            key="TIM",
            name="Timetable API",
            visibility="club_wide",
            status="active",
            lead_id=self.proj_member.id,
        )
        self.secret_project = Project(
            key="SEC",
            name="Secret Security",
            visibility="invite_only",
            status="active",
            lead_id=self.admin.id,
        )
        self.db.add_all([self.project, self.secret_project])
        self.db.flush()

        self.db.add_all(
            [
                ProjectMember(
                    project_id=self.project.id, user_id=self.proj_member.id, project_role="project_lead"
                ),
                ProjectMember(
                    project_id=self.project.id, user_id=self.requester.id, project_role="contributor"
                ),
                ProjectMember(
                    project_id=self.secret_project.id, user_id=self.admin.id, project_role="project_lead"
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
            headers={"x-csrf-token": "csrf-ok"},
            cookies={"foss_csrf": "csrf-ok"},
            client=SimpleNamespace(host="127.0.0.1"),
        )

    def _upload_ticket_file(
        self, ticket_id: int, raw: bytes, filename: str, user: User, message_id=None
    ) -> dict:
        uf = UploadFile(filename=filename, file=io.BytesIO(raw))
        return asyncio.run(
            upload_ticket_attachment(
                ticket_id,
                self._csrf_req(),
                uf,
                message_id=message_id,
                user=user,
                _perm=user,
                db=self.db,
            )
        )

    def test_visibility_and_project_linked_leave_or_access_returns_404_even_to_project_members(
        self,
    ) -> None:
        req = self._csrf_req()
        # 1. Project-linked bug_report -> project member CAN view; outsider gets 404
        bug_tkt = create_ticket(
            CreateTicketRequest(
                subject="502 on schedule export",
                ticket_type="bug_report",
                priority="high",
                assignee_id=self.assignee.id,
                project_id=self.project.id,
                description_md="Stack trace attached.",
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        bug_id = bug_tkt["id"]

        pm_bug = get_ticket_detail(bug_id, user=self.proj_member, _perm=self.proj_member, db=self.db)
        self.assertEqual(pm_bug["ticket"]["ticket_key"], bug_tkt["ticket_key"])

        with self.assertRaises(HTTPException) as ctx_out_bug:
            get_ticket_detail(bug_id, user=self.outsider, _perm=self.outsider, db=self.db)
        self.assertEqual(ctx_out_bug.exception.status_code, 404)

        # 2. Project-linked leave_absence & access tickets -> Project Lead member gets 404 on ticket & attachments!
        for restricted_type in ("leave_absence", "access"):
            with self.subTest(ticket_type=restricted_type):
                tkt = create_ticket(
                    CreateTicketRequest(
                        subject=f"Private {restricted_type} request",
                        ticket_type=restricted_type,
                        priority="medium",
                        assignee_id=self.assignee.id,
                        project_id=self.project.id,
                        description_md="Confidential details.",
                    ),
                    req,
                    user=self.requester,
                    _perm=self.requester,
                    db=self.db,
                )["ticket"]
                tid = tkt["id"]

                att = self._upload_ticket_file(
                    tid, b"%PDF-1.4\nconfidential\n", "note.pdf", self.requester
                )["attachment"]
                reply = add_ticket_message(
                    tid,
                    CreateTicketMessageRequest(body_md="Adding supporting file"),
                    req,
                    user=self.requester,
                    _perm=self.requester,
                    db=self.db,
                )
                msg_att = self._upload_ticket_file(
                    tid, b"supporting plain text", "proof.txt", self.requester, message_id=reply["message_id"]
                )["attachment"]

                # Project Lead of self.project is NOT requester/assignee/admin -> 404 everywhere
                with self.assertRaises(HTTPException) as ctx_pm_view:
                    get_ticket_detail(tid, user=self.proj_member, _perm=self.proj_member, db=self.db)
                self.assertEqual(ctx_pm_view.exception.status_code, 404)

                with self.assertRaises(HTTPException) as ctx_pm_att:
                    download_attachment(att["id"], user=self.proj_member, db=self.db)
                self.assertEqual(ctx_pm_att.exception.status_code, 404)

                with self.assertRaises(HTTPException) as ctx_pm_msg_att:
                    download_attachment(msg_att["id"], user=self.proj_member, db=self.db)
                self.assertEqual(ctx_pm_msg_att.exception.status_code, 404)

                with self.assertRaises(HTTPException) as ctx_pm_reply:
                    add_ticket_message(
                        tid,
                        CreateTicketMessageRequest(body_md="Probe"),
                        req,
                        user=self.proj_member,
                        _perm=self.proj_member,
                        db=self.db,
                    )
                self.assertEqual(ctx_pm_reply.exception.status_code, 404)

                pm_list = list_tickets(
                    scope="all", user=self.proj_member, _perm=self.proj_member, db=self.db
                )
                self.assertNotIn(tid, [item["id"] for item in pm_list["items"]])

                # Requester, Assignee, and Club Admin CAN view & download
                for allowed_user in (self.requester, self.assignee, self.admin):
                    get_ticket_detail(tid, user=allowed_user, _perm=allowed_user, db=self.db)
                    dl = download_attachment(att["id"], user=allowed_user, db=self.db)
                    self.assertIn("attachment;", dl.headers["content-disposition"])
                    self.assertEqual(dl.headers["x-content-type-options"], "nosniff")

    def test_requester_can_reply_and_close_but_cannot_approve_or_reject(self) -> None:
        req = self._csrf_req()
        tkt = create_ticket(
            CreateTicketRequest(
                subject="Need GPU access",
                ticket_type="resource_request",
                priority="high",
                assignee_id=self.assignee.id,
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        tid = tkt["id"]

        # Requester CAN reply
        replied = add_ticket_message(
            tid,
            CreateTicketMessageRequest(body_md="Following up on this request"),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )
        self.assertEqual(len(replied["ticket"]["messages"]), 1)

        # Requester CANNOT approve, reject, or resolve
        for forbidden_status in ("approved", "rejected", "resolved"):
            with self.assertRaises(HTTPException) as ctx:
                update_ticket_status(
                    tid,
                    UpdateTicketStatusRequest(status=forbidden_status),
                    req,
                    user=self.requester,
                    _perm=self.requester,
                    db=self.db,
                )
            self.assertEqual(ctx.exception.status_code, 403)

        # Even self-assigned requester cannot approve/reject own ticket
        self_tkt = create_ticket(
            CreateTicketRequest(
                subject="Self ticket",
                ticket_type="help_request",
                assignee_id=self.requester.id,
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        for forbidden_status in ("approved", "rejected", "resolved"):
            with self.assertRaises(HTTPException) as ctx_self:
                update_ticket_status(
                    self_tkt["id"],
                    UpdateTicketStatusRequest(status=forbidden_status),
                    req,
                    user=self.requester,
                    _perm=self.requester,
                    db=self.db,
                )
            self.assertEqual(ctx_self.exception.status_code, 403)

        # Requester CAN close their own ticket
        closed = update_ticket_status(
            tid,
            UpdateTicketStatusRequest(status="closed"),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        self.assertEqual(closed["status"], "closed")
        self.assertIsNotNone(closed["closed_at"])

    def test_approvals_rejections_and_audit_log(self) -> None:
        req = self._csrf_req()
        # Leave ticket -> non-admin assignee CANNOT approve or reject (403); Club Admin CAN + audits
        leave = create_ticket(
            CreateTicketRequest(
                subject="Leave Dec 20-22",
                ticket_type="leave_absence",
                assignee_id=self.assignee.id,
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        for forbidden in ("approved", "rejected", "resolved"):
            with self.assertRaises(HTTPException) as ctx:
                update_ticket_status(
                    leave["id"],
                    UpdateTicketStatusRequest(status=forbidden),
                    req,
                    user=self.assignee,
                    _perm=self.assignee,
                    db=self.db,
                )
            self.assertEqual(ctx.exception.status_code, 403)

        approved = update_ticket_status(
            leave["id"],
            UpdateTicketStatusRequest(status="approved"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )["ticket"]
        self.assertEqual(approved["status"], "approved")

        # Access ticket rejected by Club Admin -> recorded in audit_logs
        acc = create_ticket(
            CreateTicketRequest(
                subject="Root prod access",
                ticket_type="access",
                assignee_id=self.assignee.id,
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        rejected = update_ticket_status(
            acc["id"],
            UpdateTicketStatusRequest(status="rejected"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )["ticket"]
        self.assertEqual(rejected["status"], "rejected")

        # Non-restricted type -> assignee CAN resolve/reject, bystander project member gets 403
        rev = create_ticket(
            CreateTicketRequest(
                subject="Review PR #42",
                ticket_type="review_request",
                assignee_id=self.assignee.id,
                project_id=self.project.id,
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        with self.assertRaises(HTTPException) as ctx_pm:
            update_ticket_status(
                rev["id"],
                UpdateTicketStatusRequest(status="resolved"),
                req,
                user=self.proj_member,
                _perm=self.proj_member,
                db=self.db,
            )
        self.assertEqual(ctx_pm.exception.status_code, 403)

        in_prog = update_ticket_status(
            rev["id"],
            UpdateTicketStatusRequest(status="in_progress"),
            req,
            user=self.assignee,
            _perm=self.assignee,
            db=self.db,
        )["ticket"]
        self.assertEqual(in_prog["status"], "in_progress")

        resolved = update_ticket_status(
            rev["id"],
            UpdateTicketStatusRequest(status="resolved"),
            req,
            user=self.assignee,
            _perm=self.assignee,
            db=self.db,
        )["ticket"]
        self.assertEqual(resolved["status"], "resolved")

        # Verify audit log recorded Ticket Approved & Ticket Rejected
        audit_names = self.db.scalars(
            select(AuditLog.action_name).where(AuditLog.action_type == "tickets")
        ).all()
        self.assertIn("Ticket Approved", audit_names)
        self.assertIn("Ticket Rejected", audit_names)
        self.assertIn("Ticket Resolved", audit_names)

    def test_status_validation_and_closed_ticket_lock(self) -> None:
        req = self._csrf_req()
        with self.assertRaises(ValidationError):
            UpdateTicketStatusRequest(status="hacked_status")

        tkt = create_ticket(
            CreateTicketRequest(
                subject="Close lock check",
                ticket_type="help_request",
                assignee_id=self.assignee.id,
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        tid = tkt["id"]
        att = self._upload_ticket_file(tid, b"log text", "log.txt", self.requester)["attachment"]

        update_ticket_status(
            tid,
            UpdateTicketStatusRequest(status="closed"),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )

        # Closed ticket blocks replies, attachment uploads, attachment deletes, and non-reopen status changes
        with self.assertRaises(HTTPException) as ctx_msg:
            add_ticket_message(
                tid,
                CreateTicketMessageRequest(body_md="Late comment"),
                req,
                user=self.requester,
                _perm=self.requester,
                db=self.db,
            )
        self.assertEqual(ctx_msg.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx_up:
            self._upload_ticket_file(tid, b"late file", "late.txt", self.requester)
        self.assertEqual(ctx_up.exception.status_code, 400)

        with self.assertRaises(HTTPException) as ctx_del:
            delete_attachment(att["id"], req, user=self.admin, db=self.db)
        self.assertEqual(ctx_del.exception.status_code, 400)

        # Requester and assignee CANNOT reopen closed ticket (403)
        for non_admin in (self.requester, self.assignee):
            with self.assertRaises(HTTPException) as ctx_reopen:
                update_ticket_status(
                    tid,
                    UpdateTicketStatusRequest(status="open"),
                    req,
                    user=non_admin,
                    _perm=non_admin,
                    db=self.db,
                )
            self.assertEqual(ctx_reopen.exception.status_code, 403)

        # Even Club Admin cannot jump directly from closed -> resolved without reopening to 'open'
        with self.assertRaises(HTTPException) as ctx_jump:
            update_ticket_status(
                tid,
                UpdateTicketStatusRequest(status="resolved"),
                req,
                user=self.admin,
                _perm=self.admin,
                db=self.db,
            )
        self.assertEqual(ctx_jump.exception.status_code, 400)

        # Club Admin CAN reopen closed -> open
        reopened = update_ticket_status(
            tid,
            UpdateTicketStatusRequest(status="open"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )["ticket"]
        self.assertEqual(reopened["status"], "open")
        self.assertIsNone(reopened["closed_at"])

        # Now reply works again
        after = add_ticket_message(
            tid,
            CreateTicketMessageRequest(body_md="Reopened for verification"),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )
        self.assertEqual(len(after["ticket"]["messages"]), 1)

    def test_recipient_must_be_active_user_and_sanitization(self) -> None:
        req = self._csrf_req()
        # Suspended, invited, and unknown recipients MUST be rejected with 400
        for bad_uid in (self.suspended.id, self.invited.id, 999999):
            with self.assertRaises(HTTPException) as ctx:
                create_ticket(
                    CreateTicketRequest(
                        subject="Bad recipient",
                        ticket_type="help_request",
                        assignee_id=bad_uid,
                    ),
                    req,
                    user=self.requester,
                    _perm=self.requester,
                    db=self.db,
                )
            self.assertEqual(ctx.exception.status_code, 400)

        opts = get_ticket_form_options(user=self.requester, _perm=self.requester, db=self.db)
        rec_ids = {r["id"] for r in opts["recipients"]}
        self.assertNotIn(self.suspended.id, rec_ids)
        self.assertNotIn(self.invited.id, rec_ids)
        self.assertIn(self.assignee.id, rec_ids)

        # XSS sanitization on ticket description and reply message + attachment rejection
        tkt = create_ticket(
            CreateTicketRequest(
                subject="Sanitize test",
                ticket_type="help_request",
                assignee_id=self.assignee.id,
                description_md='<script>alert(1)</script>Please check [link](javascript:alert(2)) and [docs](https://foss.org)',
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )["ticket"]
        self.assertIn("[link](#blocked)", tkt["description_md"])
        self.assertNotIn("javascript:", tkt["description_md"].lower())
        self.assertIn("[docs](https://foss.org)", tkt["description_md"])

        msg = add_ticket_message(
            tkt["id"],
            CreateTicketMessageRequest(body_md='<svg onload="alert(1)"></svg>Hello **team**'),
            req,
            user=self.assignee,
            _perm=self.assignee,
            db=self.db,
        )["ticket"]["messages"][0]
        self.assertEqual(msg["body_md"], '<svg onload="alert(1)"></svg>Hello **team**')

        # Oversized & disguised SVG attachment rejected via shared attachment service
        with self.assertRaises(HTTPException) as ctx_big:
            self._upload_ticket_file(
                tkt["id"], b"B" * (MAX_ATTACHMENT_BYTES + 1), "huge.txt", self.requester
            )
        self.assertEqual(ctx_big.exception.status_code, 413)

        with self.assertRaises(HTTPException) as ctx_svg:
            self._upload_ticket_file(
                tkt["id"], b'<svg xmlns="http://www.w3.org/2000/svg"></svg>', "fake.png", self.requester
            )
        self.assertEqual(ctx_svg.exception.status_code, 400)

    def test_api_timestamps_include_utc_offset(self) -> None:
        created = create_ticket(
            CreateTicketRequest(subject="Time", ticket_type="help_request", assignee_id=self.assignee.id),
            self._csrf_req(), user=self.requester, _perm=self.requester, db=self.db,
        )["ticket"]
        self.db.expire_all()  # Force a reload from SQLite, which stores no timezone
        ticket = get_ticket_detail(created["id"], user=self.requester, _perm=self.requester, db=self.db)["ticket"]
        for value in (ticket["created_at"], ticket["last_activity_at"], ticket["activities"][0]["created_at"]):
            parsed = datetime.fromisoformat(value)
            self.assertEqual(parsed.utcoffset(), timedelta(0))
            self.assertLess(abs(datetime.now(timezone.utc) - parsed), timedelta(minutes=1))

    def test_tabs_counts_and_filters(self) -> None:
        req = self._csrf_req()
        create_ticket(
            CreateTicketRequest(
                subject="Assigned to requester",
                ticket_type="help_request",
                priority="low",
                assignee_id=self.requester.id,
            ),
            req,
            user=self.assignee,
            _perm=self.assignee,
            db=self.db,
        )
        create_ticket(
            CreateTicketRequest(
                subject="Raised by requester",
                ticket_type="bug_report",
                priority="high",
                assignee_id=self.assignee.id,
                project_id=self.project.id,
            ),
            req,
            user=self.requester,
            _perm=self.requester,
            db=self.db,
        )

        assigned = list_tickets(scope="assigned", user=self.requester, _perm=self.requester, db=self.db)
        raised = list_tickets(scope="raised", user=self.requester, _perm=self.requester, db=self.db)
        all_vis = list_tickets(scope="all", priority="high", user=self.requester, _perm=self.requester, db=self.db)

        self.assertEqual(assigned["counts"]["assigned"], 1)
        self.assertEqual(assigned["counts"]["raised"], 1)
        self.assertEqual(assigned["counts"]["all"], 2)
        self.assertEqual([i["subject"] for i in assigned["items"]], ["Assigned to requester"])
        self.assertEqual([i["subject"] for i in raised["items"]], ["Raised by requester"])
        self.assertEqual([i["subject"] for i in all_vis["items"]], ["Raised by requester"])

    def test_removing_requester_keeps_ticket_and_never_leaks_attachments(self) -> None:
        req = self._csrf_req()
        old = create_ticket(
            CreateTicketRequest(subject="Private leave", ticket_type="leave_absence", assignee_id=self.admin.id),
            req, user=self.requester, _perm=self.requester, db=self.db,
        )["ticket"]
        add_ticket_message(
            old["id"], CreateTicketMessageRequest(body_md="Details inside"), req,
            user=self.requester, _perm=self.requester, db=self.db,
        )
        asyncio.run(
            upload_ticket_attachment(
                old["id"], req,
                file=UploadFile(file=io.BytesIO(b"private note"), filename="medical.txt"),
                message_id=None, user=self.requester, _perm=self.requester, db=self.db,
            )
        )

        remove_member(self.requester.id, req, admin=self.admin, _perm=self.admin, db=self.db)
        self.db.expire_all()

        kept = get_ticket_detail(old["id"], user=self.admin, _perm=self.admin, db=self.db)["ticket"]
        self.assertIsNone(kept["requester_id"])
        self.assertIsNone(kept["requester"])
        self.assertEqual([m["author_name"] for m in kept["messages"]], ["Former Member"])
        self.assertEqual([a["original_filename"] for a in kept["attachments"]], ["medical.txt"])

        # The next ticket must not inherit the removed member's id or files
        new = create_ticket(
            CreateTicketRequest(subject="Unrelated", ticket_type="help_request", assignee_id=self.admin.id),
            req, user=self.assignee, _perm=self.assignee, db=self.db,
        )["ticket"]
        self.assertNotEqual(new["id"], old["id"])
        self.assertEqual(new["attachments"], [])
        with self.assertRaises(HTTPException) as ctx:
            download_attachment(kept["attachments"][0]["id"], user=self.assignee, db=self.db)
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
