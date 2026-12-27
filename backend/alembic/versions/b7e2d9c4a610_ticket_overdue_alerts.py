"""ticket_overdue_alerts

Revision ID: b7e2d9c4a610
Revises: a4f1c7d20b9e
Create Date: 2026-12-27 18:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7e2d9c4a610'
down_revision: Union[str, Sequence[str], None] = 'a4f1c7d20b9e'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Track overdue reminders, and turn auto-close off until an admin chooses it.

    Auto-close used to do nothing, so a saved value is not a decision to close old tickets.
    """
    op.add_column('tickets', sa.Column('overdue_alert_sent_at', sa.DateTime(timezone=True), nullable=True))
    op.execute("UPDATE club_settings SET ticket_auto_close_days = NULL")


def downgrade() -> None:
    """Drop the reminder marker (the previous auto-close value is not restored)."""
    op.drop_column('tickets', 'overdue_alert_sent_at')
