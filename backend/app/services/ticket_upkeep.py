"""Background ticket upkeep: overdue reminders and auto-closing quiet tickets.

Runs when the server starts and then hourly. Every change is claimed with a conditional
UPDATE and committed per ticket, so repeated or overlapping runs never act twice.
"""

from datetime import timedelta
import logging
import threading
from typing import Callable, Optional

from sqlalchemy import select, update
from sqlalchemy.orm import Session as DbSession

from app.database import SessionLocal
from app.models import ClubSettings, Ticket, TicketActivity
from app.services.auth import log_audit, utcnow
from app.services.notifications import (
    RESTRICTED_TICKET_TYPES,
    notify_ticket_auto_closed,
    notify_ticket_overdue,
    user_can_access_ticket,
)

logger = logging.getLogger("app.tickets")

UPKEEP_INTERVAL_SECONDS = 60 * 60
UNFINISHED_STATUSES = ("open", "in_progress", "pending")
SYSTEM_LABEL = "System"

_stop = threading.Event()
_thread: Optional[threading.Thread] = None


def send_overdue_alerts(db: DbSession) -> int:
    """Remind each overdue ticket's assignee once, returning how many were reminded."""
    cfg = db.get(ClubSettings, 1)
    if cfg is None or not cfg.overdue_ticket_alerts:
        return 0

    now = utcnow()
    still_due = (
        Ticket.due_date < now.date(),
        Ticket.status.in_(UNFINISHED_STATUSES),
        Ticket.overdue_alert_sent_at.is_(None),
    )
    sent = 0
    for ticket in db.scalars(select(Ticket).where(*still_due, Ticket.assignee_id.is_not(None))).all():
        # Left unmarked, so whoever takes over the ticket is still reminded
        if ticket.assignee is None or not user_can_access_ticket(db, ticket, ticket.assignee):
            continue
        claimed = db.execute(
            update(Ticket)
            .where(Ticket.id == ticket.id, Ticket.assignee_id == ticket.assignee_id, *still_due)
            .values(overdue_alert_sent_at=now, updated_at=Ticket.updated_at)
            .execution_options(synchronize_session=False)
        ).rowcount
        if claimed:
            notify_ticket_overdue(db, ticket=ticket)
            sent += 1
        db.commit()
    return sent


def close_inactive_tickets(db: DbSession) -> int:
    """Close tickets with no recent activity, returning how many were closed.

    Leave and access tickets are never auto-closed: they need a decision from a person.
    """
    cfg = db.get(ClubSettings, 1)
    if cfg is None or not cfg.ticket_auto_close_days:
        return 0

    days = cfg.ticket_auto_close_days
    now = utcnow()
    inactive = (
        Ticket.status != "closed",
        Ticket.ticket_type.not_in(RESTRICTED_TICKET_TYPES),
        Ticket.last_activity_at < now - timedelta(days=days),
    )
    closed = 0
    for ticket in db.scalars(select(Ticket).where(*inactive)).all():
        old_status = ticket.status
        claimed = db.execute(
            update(Ticket)
            .where(Ticket.id == ticket.id, Ticket.status == old_status, *inactive)
            .values(status="closed", closed_at=ticket.closed_at or now, last_activity_at=now)
            .execution_options(synchronize_session=False)
        ).rowcount
        if claimed:
            db.add(
                TicketActivity(
                    ticket_id=ticket.id,
                    actor_label=SYSTEM_LABEL,
                    summary=f"closed ticket after {days} days without activity",
                )
            )
            log_audit(
                db,
                actor=None,
                actor_label=SYSTEM_LABEL,
                action_type="tickets",
                action_name="Ticket Auto-Closed",
                target_ref=f"{ticket.ticket_key} · {ticket.subject}",
                summary=f"Closed {ticket.ticket_key} after {days} days without activity (was {old_status})",
            )
            notify_ticket_auto_closed(db, ticket=ticket, days=days)
            closed += 1
        db.commit()
    return closed


def run_ticket_upkeep(session_factory: Callable[[], DbSession] = SessionLocal) -> None:
    """Run both jobs, logging failures so one never stops the other or the server."""
    for job in (send_overdue_alerts, close_inactive_tickets):
        try:
            with session_factory() as db:
                job(db)
        except Exception:
            logger.exception("Ticket upkeep failed in %s", job.__name__)


def _loop() -> None:
    while not _stop.is_set():
        run_ticket_upkeep()
        _stop.wait(UPKEEP_INTERVAL_SECONDS)


def start_ticket_upkeep() -> None:
    """Start the hourly background thread."""
    global _thread
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="ticket-upkeep", daemon=True)
    _thread.start()


def stop_ticket_upkeep(timeout: float = 10) -> None:
    """Ask the thread to stop and let a run in progress finish."""
    _stop.set()
    if _thread is not None:
        _thread.join(timeout)
