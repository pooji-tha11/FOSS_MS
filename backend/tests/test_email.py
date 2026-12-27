"""Tests for background email delivery: after commit only, and never failing the request."""

import threading
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from app.config import settings
from app.services import email as email_service


class EmailDeliveryTests(unittest.TestCase):
    """Verify queued emails follow the outcome of the database transaction."""

    def setUp(self) -> None:
        self.engine = create_engine("sqlite://", future=True)
        self.db = Session(self.engine)
        self.db.execute(text("SELECT 1"))

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()

    def _queue(self, subject: str) -> None:
        email_service.queue_email(self.db, to_email="a@test.local", subject=subject, body="Hi")

    def _drain(self) -> None:
        """Wait until everything queued so far has been delivered."""
        email_service.finish_pending_emails(timeout=10)

    def test_sent_once_and_only_after_commit(self) -> None:
        with patch.object(email_service, "send_plain_email") as send:
            self._queue("Kept")
            with self.db.begin_nested():
                pass
            self._drain()
            send.assert_not_called()

            self.db.commit()
            self.db.execute(text("SELECT 1"))
            self.db.commit()
            self._drain()
            send.assert_called_once_with(to_email="a@test.local", subject="Kept", body="Hi")

    def test_discarded_on_rollback(self) -> None:
        with patch.object(email_service, "send_plain_email") as send:
            self._queue("Dropped")
            self.db.rollback()
            self.db.execute(text("SELECT 1"))
            self.db.commit()
            self._drain()
            send.assert_not_called()

    def test_commit_does_not_wait_for_slow_mail_server(self) -> None:
        release, started = threading.Event(), threading.Event()

        def slow_send(**_message: str) -> None:
            started.set()
            release.wait(10)

        with patch.object(email_service, "send_plain_email", side_effect=slow_send):
            try:
                self._queue("Slow")
                self.db.commit()  # Would block until release if sent inline
                self.assertTrue(started.wait(5))
                self.assertFalse(release.is_set())
            finally:
                release.set()
                self._drain()

    def test_missing_smtp_in_production_is_logged_not_raised(self) -> None:
        with patch.object(settings, "env", "production"), patch.object(settings, "smtp_host", ""):
            with self.assertLogs("app.email", level="ERROR") as logs:
                self._queue("Unsendable")
                self.db.commit()
                self._drain()
        self.assertIn("Unsendable", logs.output[0])


if __name__ == "__main__":
    unittest.main()
