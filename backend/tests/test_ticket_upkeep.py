"""Overdue reminders and auto-closing of quiet tickets."""

from datetime import timedelta
from pathlib import Path
import tempfile
from typing import Optional
import unittest

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base
from app.models import (
    AuditLog,
    ClubSettings,
    Notification,
    NotificationPreference,
    Role,
    RolePermission,
    Ticket,
    TicketActivity,
    User,
)
from app.services.auth import utcnow
from app.services.ticket_upkeep import close_inactive_tickets, run_ticket_upkeep, send_overdue_alerts


class TicketUpkeepTests(unittest.TestCase):
    def setUp(self) -> None:
        self._orig_env = settings.env
        settings.env = "development"
        self._tmp_dir = tempfile.TemporaryDirectory()
        self.engine = create_engine(f"sqlite:///{Path(self._tmp_dir.name) / 'upkeep.db'}")
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False)
        self.db = self.Session()

        role = Role(name="member", display_name="Member")
        self.db.add(role)
        self.db.flush()
        self.db.add(RolePermission(role_id=role.id, resource="tickets", can_view=True))
        self.requester, self.assignee, self.suspended = (
            User(public_id=f"USR-{n}", email=f"{n}@test.local", full_name=n, role_id=role.id, status=s)
            for n, s in (("req", "active"), ("asg", "active"), ("susp", "suspended"))
        )
        self.cfg = ClubSettings(id=1)
        self.db.add_all([self.requester, self.assignee, self.suspended, self.cfg])
        self.db.flush()
        self.db.add_all(NotificationPreference(user_id=u.id) for u in (self.requester, self.assignee))
        self.db.commit()
        self._count = 0

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()
        self._tmp_dir.cleanup()
        settings.env = self._orig_env

    def _ticket(self, *, due_in: Optional[int] = None, quiet_days: int = 0, **fields) -> Ticket:
        self._count += 1
        now = utcnow()
        values = {
            "ticket_key": f"TKT-{self._count}",
            "subject": f"SUBJECT{self._count}",
            "ticket_type": "help_request",
            "requester_id": self.requester.id,
            "assignee_id": self.assignee.id,
            "due_date": None if due_in is None else now.date() + timedelta(days=due_in),
            "last_activity_at": now - timedelta(days=quiet_days),
            **fields,
        }
        ticket = Ticket(**values)
        self.db.add(ticket)
        self.db.commit()
        return ticket

    def _titles(self, user: User) -> list[str]:
        return list(self.db.scalars(select(Notification.title).where(Notification.user_id == user.id)))

    def test_overdue_assignee_is_reminded_once(self) -> None:
        self._ticket(due_in=-1)
        private = self._ticket(due_in=-1, ticket_type="leave_absence")
        orphan = self._ticket(due_in=-1, assignee_id=self.suspended.id)
        self._ticket(due_in=0)
        self._ticket()
        self._ticket(due_in=-1, status="resolved")
        self._ticket(due_in=-1, status="closed")

        self.assertEqual(send_overdue_alerts(self.db), 2)
        self.assertCountEqual(
            self._titles(self.assignee),
            ["TKT-1 is overdue: SUBJECT1", f"Private ticket {private.ticket_key} is overdue"],
        )
        self.assertEqual(send_overdue_alerts(self.db), 0)

        # Nobody could be told about the suspended person's ticket, so its next assignee is
        orphan.assignee_id = self.assignee.id
        self.db.commit()
        self.assertEqual(send_overdue_alerts(self.db), 1)
        self.assertEqual(self._titles(self.requester), [])

    def test_overdue_alerts_respect_the_setting(self) -> None:
        self._ticket(due_in=-1)
        self.cfg.overdue_ticket_alerts = False
        self.db.commit()
        self.assertEqual(send_overdue_alerts(self.db), 0)

    def test_auto_close_is_off_by_default(self) -> None:
        ticket = self._ticket(quiet_days=400)
        self.assertIsNone(self.cfg.ticket_auto_close_days)
        self.assertEqual(close_inactive_tickets(self.db), 0)
        self.assertEqual(ticket.status, "open")

    def test_auto_close_only_closes_quiet_ordinary_tickets(self) -> None:
        self.cfg.ticket_auto_close_days = 14
        resolved_at = utcnow() - timedelta(days=20)
        quiet = self._ticket(quiet_days=15)
        resolved = self._ticket(quiet_days=20, status="resolved", closed_at=resolved_at)
        kept = [
            self._ticket(quiet_days=13),
            self._ticket(quiet_days=30, ticket_type="leave_absence"),
            self._ticket(quiet_days=30, ticket_type="access"),
        ]

        self.assertEqual(close_inactive_tickets(self.db), 2)
        self.db.expire_all()
        self.assertEqual((quiet.status, resolved.status), ("closed", "closed"))
        self.assertIsNotNone(quiet.closed_at)
        self.assertEqual(resolved.closed_at, resolved_at)  # Keeps when it was really finished
        self.assertEqual({t.status for t in kept}, {"open"})

        self.assertIn(
            "TKT-1 was closed after 14 days without activity: SUBJECT1", self._titles(self.requester)
        )
        self.assertEqual(self._titles(self.assignee), [])
        activity = self.db.scalar(select(TicketActivity).where(TicketActivity.ticket_id == quiet.id))
        self.assertEqual(activity.actor_label, "System")
        audits = self.db.scalars(select(AuditLog).where(AuditLog.action_name == "Ticket Auto-Closed")).all()
        self.assertEqual(len(audits), 2)

        # An admin reopening it counts as activity, so it stays open
        quiet.status = "open"
        self.db.commit()
        self.assertEqual(close_inactive_tickets(self.db), 0)

    def test_one_failing_job_does_not_stop_the_other(self) -> None:
        self.cfg.ticket_auto_close_days = 7
        ticket = self._ticket(quiet_days=8)
        sessions = iter([None, self.Session()])  # The first job gets no usable session
        with self.assertLogs("app.tickets", "ERROR"):
            run_ticket_upkeep(lambda: next(sessions))
        self.db.refresh(ticket)
        self.assertEqual(ticket.status, "closed")


if __name__ == "__main__":
    unittest.main()
