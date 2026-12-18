"""Phase 3 Step 11 tests: All Tickets (Admin) KPIs, filters, 403 guard, reassign, bulk close guard, audit."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.dependencies.auth import require_club_admin
from app.models import AuditLog, Role, RolePermission, Ticket, User
from app.routers.tickets import (
    BulkTicketActionRequest,
    CreateTicketRequest,
    ReassignTicketRequest,
    UpdateTicketStatusRequest,
    admin_bulk_tickets,
    admin_close_ticket,
    admin_list_tickets,
    admin_reassign_ticket,
    admin_router,
    create_ticket,
    update_ticket_status,
)


class AllTicketsAdminTests(unittest.TestCase):
    """Verify Step 11 All Tickets (Admin) rules."""

    def setUp(self) -> None:
        self._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(self._tmp_dir.name) / "tickets_admin_test.db"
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
            public_id="USR-400",
            email="admin@test.local",
            full_name="Club Admin",
            role_id=self.admin_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.member1 = User(
            public_id="USR-401",
            email="m1@test.local",
            full_name="Active Member One",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.member2 = User(
            public_id="USR-402",
            email="m2@test.local",
            full_name="Active Member Two",
            role_id=self.member_role.id,
            status="active",
            onboarding_completed=True,
        )
        self.suspended = User(
            public_id="USR-403",
            email="susp@test.local",
            full_name="Suspended Member",
            role_id=self.member_role.id,
            status="suspended",
            onboarding_completed=True,
        )
        self.invited = User(
            public_id="USR-404",
            email="inv@test.local",
            full_name="Invited Member",
            role_id=self.member_role.id,
            status="invited",
            onboarding_completed=False,
        )
        self.db.add_all([self.admin, self.member1, self.member2, self.suspended, self.invited])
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

    def test_member_gets_403_on_all_admin_ticket_endpoints(self) -> None:
        self.assertGreaterEqual(len(admin_router.routes), 4)
        for route in admin_router.routes:
            dep_calls = [d.call for d in route.dependant.dependencies]
            self.assertIn(require_club_admin, dep_calls, f"Missing require_club_admin on {route.path}")

        with self.assertRaises(HTTPException) as ctx:
            require_club_admin(self.member1)
        self.assertEqual(ctx.exception.status_code, 403)

    def test_kpis_and_filters(self) -> None:
        req = self._csrf_req()
        today = datetime.now(timezone.utc).date()
        yesterday = today - timedelta(days=1)
        tomorrow = today + timedelta(days=1)
        old_ts = datetime.now(timezone.utc) - timedelta(days=20)

        t_open = create_ticket(
            CreateTicketRequest(
                subject="Open infra alert",
                ticket_type="infra",
                priority="high",
                assignee_id=self.member1.id,
                due_date=tomorrow,
            ),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )["ticket"]["id"]

        t_inprog_overdue = create_ticket(
            CreateTicketRequest(
                subject="Overdue access item",
                ticket_type="access",
                priority="medium",
                assignee_id=self.member2.id,
                due_date=yesterday,
            ),
            req,
            user=self.member1,
            _perm=self.member1,
            db=self.db,
        )["ticket"]["id"]
        update_ticket_status(
            t_inprog_overdue,
            UpdateTicketStatusRequest(status="in_progress"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )

        t_res = create_ticket(
            CreateTicketRequest(
                subject="Resolved this week",
                ticket_type="bug_report",
                priority="low",
                assignee_id=self.member2.id,
            ),
            req,
            user=self.member1,
            _perm=self.member1,
            db=self.db,
        )["ticket"]["id"]
        update_ticket_status(
            t_res,
            UpdateTicketStatusRequest(status="resolved"),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )

        t_app = create_ticket(
            CreateTicketRequest(
                subject="Approved leave",
                ticket_type="leave_absence",
                priority="low",
                assignee_id=self.admin.id,
            ),
            req,
            user=self.member1,
            _perm=self.member1,
            db=self.db,
        )["ticket"]["id"]
        update_ticket_status(
            t_app,
            UpdateTicketStatusRequest(status="approved"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )

        # Old resolved ticket (should NOT count toward Resolved this week)
        old_tkt = Ticket(
            ticket_key="TKT-900",
            subject="Old resolved",
            description_md="",
            ticket_type="help_request",
            priority="low",
            status="resolved",
            requester_id=self.member1.id,
            assignee_id=self.member2.id,
            due_date=yesterday,
            created_at=old_ts,
            updated_at=old_ts,
            last_activity_at=old_ts,
        )
        # Closed overdue ticket from earlier (should NOT count as overdue or resolved this week)
        closed_past = Ticket(
            ticket_key="TKT-901",
            subject="Closed past due",
            description_md="",
            ticket_type="bug_report",
            priority="low",
            status="closed",
            requester_id=self.member1.id,
            assignee_id=self.member2.id,
            due_date=yesterday,
            closed_at=old_ts,
        )
        self.db.add_all([old_tkt, closed_past])
        self.db.commit()
        # Preserve explicit old_ts on old_tkt without onupdate override
        self.assertEqual(t_open, 1)

        all_res = admin_list_tickets(admin=self.admin, _perm=self.admin, db=self.db)
        self.assertEqual(all_res["kpis"]["open"], 1)
        self.assertEqual(all_res["kpis"]["in_progress"], 1)
        self.assertEqual(all_res["kpis"]["resolved_this_week"], 2)
        self.assertEqual(all_res["kpis"]["overdue"], 1)

        overdue_only = admin_list_tickets(
            status_filter="overdue", admin=self.admin, _perm=self.admin, db=self.db
        )
        self.assertEqual([i["id"] for i in overdue_only["items"]], [t_inprog_overdue])
        self.assertTrue(overdue_only["items"][0]["is_overdue"])

        by_type_and_assignee = admin_list_tickets(
            ticket_type="infra",
            priority="high",
            assignee_id=str(self.member1.id),
            q="infra",
            admin=self.admin,
            _perm=self.admin,
            db=self.db,
        )
        self.assertEqual([i["id"] for i in by_type_and_assignee["items"]], [t_open])

    def test_single_and_bulk_reassign_active_users_only_and_audit_logged(self) -> None:
        req = self._csrf_req()
        t1 = create_ticket(
            CreateTicketRequest(
                subject="Ticket 1", ticket_type="help_request", assignee_id=self.member1.id
            ),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )["ticket"]["id"]
        t2 = create_ticket(
            CreateTicketRequest(
                subject="Ticket 2", ticket_type="bug_report", assignee_id=self.member1.id
            ),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )["ticket"]["id"]

        # Reassigning to suspended, invited, or missing user fails (400)
        for bad_uid in (self.suspended.id, self.invited.id, 999999):
            with self.assertRaises(HTTPException) as ctx:
                admin_reassign_ticket(
                    t1,
                    ReassignTicketRequest(assignee_id=bad_uid),
                    req,
                    admin=self.admin,
                    _perm=self.admin,
                    db=self.db,
                )
            self.assertEqual(ctx.exception.status_code, 400)

            with self.assertRaises(HTTPException) as ctx_bulk:
                admin_bulk_tickets(
                    BulkTicketActionRequest(
                        ticket_ids=[t1, t2], action="reassign", assignee_id=bad_uid
                    ),
                    req,
                    admin=self.admin,
                    _perm=self.admin,
                    db=self.db,
                )
            self.assertEqual(ctx_bulk.exception.status_code, 400)

        # Single reassign to active user succeeds and writes audit log
        reassigned = admin_reassign_ticket(
            t1,
            ReassignTicketRequest(assignee_id=self.member2.id),
            req,
            admin=self.admin,
            _perm=self.admin,
            db=self.db,
        )["ticket"]
        self.assertEqual(reassigned["assignee_id"], self.member2.id)

        # Bulk reassign to admin succeeds and writes audit logs for each
        bulk_res = admin_bulk_tickets(
            BulkTicketActionRequest(
                ticket_ids=[t1, t2], action="reassign", assignee_id=self.admin.id
            ),
            req,
            admin=self.admin,
            _perm=self.admin,
            db=self.db,
        )
        self.assertEqual(bulk_res["updated_count"], 2)
        self.assertEqual(self.db.get(Ticket, t1).assignee_id, self.admin.id)
        self.assertEqual(self.db.get(Ticket, t2).assignee_id, self.admin.id)

        reassign_audits = self.db.scalars(
            select(AuditLog).where(AuditLog.action_name == "Ticket Reassigned")
        ).all()
        self.assertEqual(len(reassign_audits), 3)  # 1 single + 2 bulk

    def test_bulk_close_blocks_pending_leave_and_access_while_closing_decided_and_other_types(
        self,
    ) -> None:
        req = self._csrf_req()
        t_bug = create_ticket(
            CreateTicketRequest(
                subject="Regular bug", ticket_type="bug_report", assignee_id=self.member1.id
            ),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )["ticket"]["id"]
        t_leave = create_ticket(
            CreateTicketRequest(
                subject="Pending leave", ticket_type="leave_absence", assignee_id=self.admin.id
            ),
            req,
            user=self.member1,
            _perm=self.member1,
            db=self.db,
        )["ticket"]["id"]
        t_access = create_ticket(
            CreateTicketRequest(
                subject="Pending access", ticket_type="access", assignee_id=self.admin.id
            ),
            req,
            user=self.member1,
            _perm=self.member1,
            db=self.db,
        )["ticket"]["id"]
        update_ticket_status(
            t_access,
            UpdateTicketStatusRequest(status="pending"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )

        # Bulk close MUST NOT bypass approval on pending leave_absence or access
        with self.assertRaises(HTTPException) as ctx_leave:
            admin_bulk_tickets(
                BulkTicketActionRequest(ticket_ids=[t_bug, t_leave], action="close"),
                req,
                admin=self.admin,
                _perm=self.admin,
                db=self.db,
            )
        self.assertEqual(ctx_leave.exception.status_code, 400)
        # Verify atomic rollback/no-op: neither bug nor leave was closed
        self.assertEqual(self.db.get(Ticket, t_bug).status, "open")
        self.assertEqual(self.db.get(Ticket, t_leave).status, "open")

        with self.assertRaises(HTTPException) as ctx_access:
            admin_bulk_tickets(
                BulkTicketActionRequest(ticket_ids=[t_access], action="close"),
                req,
                admin=self.admin,
                _perm=self.admin,
                db=self.db,
            )
        self.assertEqual(ctx_access.exception.status_code, 400)
        self.assertEqual(self.db.get(Ticket, t_access).status, "pending")

        # Once leave and access are individually approved/rejected, Bulk Close works & audit-logs all
        update_ticket_status(
            t_leave,
            UpdateTicketStatusRequest(status="approved"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )
        update_ticket_status(
            t_access,
            UpdateTicketStatusRequest(status="rejected"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )

        closed_bulk = admin_bulk_tickets(
            BulkTicketActionRequest(ticket_ids=[t_bug, t_leave, t_access], action="close"),
            req,
            admin=self.admin,
            _perm=self.admin,
            db=self.db,
        )
        self.assertEqual(closed_bulk["updated_count"], 3)
        for tid in (t_bug, t_leave, t_access):
            self.assertEqual(self.db.get(Ticket, tid).status, "closed")

        # Single close also works and audit-logs
        t_help = create_ticket(
            CreateTicketRequest(
                subject="Quick question", ticket_type="help_request", assignee_id=self.member2.id
            ),
            req,
            user=self.member1,
            _perm=self.member1,
            db=self.db,
        )["ticket"]["id"]
        single_closed = admin_close_ticket(
            t_help, req, admin=self.admin, _perm=self.admin, db=self.db
        )["ticket"]
        self.assertEqual(single_closed["status"], "closed")

        # Reassigning a closed ticket fails (400)
        with self.assertRaises(HTTPException) as ctx_closed_reassign:
            admin_reassign_ticket(
                t_help,
                ReassignTicketRequest(assignee_id=self.member1.id),
                req,
                admin=self.admin,
                _perm=self.admin,
                db=self.db,
            )
        self.assertEqual(ctx_closed_reassign.exception.status_code, 400)

        close_audits = self.db.scalars(
            select(AuditLog).where(AuditLog.action_name == "Ticket Closed")
        ).all()
        self.assertEqual(len(close_audits), 4)

    def test_resolved_this_week_all_statuses_and_last_week(self) -> None:
        """Resolved this week counts resolved/approved/closed from Mon-Sun; excludes rejected & last week."""
        req = self._csrf_req()
        now_dt = datetime.now(timezone.utc)
        today = now_dt.date()
        week_start = today - timedelta(days=today.weekday())
        last_sunday_dt = datetime(
            week_start.year, week_start.month, week_start.day, tzinfo=timezone.utc
        ) - timedelta(hours=2)

        def _make(subj: str, ttype: str = "help_request") -> int:
            return create_ticket(
                CreateTicketRequest(subject=subj, ticket_type=ttype, assignee_id=self.member2.id),
                req,
                user=self.member1,
                _perm=self.member1,
                db=self.db,
            )["ticket"]["id"]

        # 1. open
        id_open = _make("One open")
        self.assertIsNone(self.db.get(Ticket, id_open).closed_at)

        # 2. in_progress
        id_inprog = _make("Two in_progress")
        update_ticket_status(
            id_inprog,
            UpdateTicketStatusRequest(status="in_progress"),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )
        self.assertIsNone(self.db.get(Ticket, id_inprog).closed_at)

        # 3. pending
        id_pending = _make("Three pending")
        update_ticket_status(
            id_pending,
            UpdateTicketStatusRequest(status="pending"),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )
        self.assertIsNone(self.db.get(Ticket, id_pending).closed_at)

        # 4. resolved (must set closed_at and count toward KPI)
        id_resolved = _make("Four resolved")
        res_out = update_ticket_status(
            id_resolved,
            UpdateTicketStatusRequest(status="resolved"),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )["ticket"]
        self.assertIsNotNone(res_out["closed_at"])
        self.assertIsNotNone(self.db.get(Ticket, id_resolved).closed_at)

        # 5. approved (must set closed_at and count toward KPI)
        id_approved = _make("Five approved", ttype="leave_absence")
        app_out = update_ticket_status(
            id_approved,
            UpdateTicketStatusRequest(status="approved"),
            req,
            user=self.admin,
            _perm=self.admin,
            db=self.db,
        )["ticket"]
        self.assertIsNotNone(app_out["closed_at"])
        self.assertIsNotNone(self.db.get(Ticket, id_approved).closed_at)

        # 6. rejected (must NOT set closed_at and must NOT count toward KPI)
        id_rejected = _make("Six rejected")
        rej_out = update_ticket_status(
            id_rejected,
            UpdateTicketStatusRequest(status="rejected"),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )["ticket"]
        self.assertIsNone(rej_out["closed_at"])

        # 7. closed (must set closed_at and count toward KPI)
        id_closed = _make("Seven closed")
        cls_out = update_ticket_status(
            id_closed,
            UpdateTicketStatusRequest(status="closed"),
            req,
            user=self.member1,
            _perm=self.member1,
            db=self.db,
        )["ticket"]
        self.assertIsNotNone(cls_out["closed_at"])

        # 8. completed last week (last Sunday — must NOT count toward this week's KPI)
        id_last_week = _make("Eight completed last week")
        update_ticket_status(
            id_last_week,
            UpdateTicketStatusRequest(status="resolved"),
            req,
            user=self.member2,
            _perm=self.member2,
            db=self.db,
        )
        old_ticket = self.db.get(Ticket, id_last_week)
        old_ticket.closed_at = last_sunday_dt
        old_ticket.updated_at = last_sunday_dt
        self.db.commit()

        res = admin_list_tickets(admin=self.admin, _perm=self.admin, db=self.db)
        self.assertEqual(res["kpis"]["open"], 1)
        self.assertEqual(res["kpis"]["in_progress"], 1)
        self.assertEqual(res["kpis"]["resolved_this_week"], 3)


if __name__ == "__main__":
    unittest.main()
