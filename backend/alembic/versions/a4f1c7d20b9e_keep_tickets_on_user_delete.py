"""keep_tickets_on_user_delete

Revision ID: a4f1c7d20b9e
Revises: 25df14b9bbec
Create Date: 2026-12-27 12:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a4f1c7d20b9e'
down_revision: Union[str, Sequence[str], None] = '25df14b9bbec'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# The original foreign keys are unnamed; this lets batch mode address them by name.
NAMING = {"fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s"}
REQUESTER_FK = "fk_tickets_requester_id_users"


def _require_foreign_keys_off() -> None:
    """Batch mode drops and recreates tickets, which would cascade to replies if FKs were enforced."""
    bind = op.get_bind()
    if bind.dialect.name == "sqlite" and bind.exec_driver_sql("PRAGMA foreign_keys").scalar():
        raise RuntimeError("Run this migration with PRAGMA foreign_keys=OFF to avoid deleting ticket replies.")


def upgrade() -> None:
    """Keep a removed member's tickets by nulling requester_id instead of cascading."""
    _require_foreign_keys_off()
    with op.batch_alter_table('tickets', naming_convention=NAMING) as batch_op:
        batch_op.drop_constraint(REQUESTER_FK, type_='foreignkey')
        batch_op.alter_column('requester_id', existing_type=sa.Integer(), nullable=True)
        batch_op.create_foreign_key(REQUESTER_FK, 'users', ['requester_id'], ['id'], ondelete='SET NULL')


def downgrade() -> None:
    """Restore the cascading FK (fails if any ticket already has no requester)."""
    _require_foreign_keys_off()
    with op.batch_alter_table('tickets', naming_convention=NAMING) as batch_op:
        batch_op.drop_constraint(REQUESTER_FK, type_='foreignkey')
        batch_op.alter_column('requester_id', existing_type=sa.Integer(), nullable=False)
        batch_op.create_foreign_key(REQUESTER_FK, 'users', ['requester_id'], ['id'], ondelete='CASCADE')
