"""nullable_fk_on_user_delete

Revision ID: ed6e23ef6721
Revises: dd2fdc7e9d68
Create Date: 2026-12-14 19:21:13.176024

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'ed6e23ef6721'
down_revision: Union[str, Sequence[str], None] = 'dd2fdc7e9d68'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema with named ON DELETE SET NULL foreign keys and preserved indexes."""
    meta = sa.MetaData()
    users_tbl = sa.Table('users', meta, sa.Column('id', sa.Integer(), primary_key=True))
    roles_tbl = sa.Table('roles', meta, sa.Column('id', sa.Integer(), primary_key=True))

    audit_tbl = sa.Table(
        'audit_logs',
        meta,
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('actor_id', sa.Integer(), sa.ForeignKey(users_tbl.c.id, name='fk_audit_logs_actor_id_users', ondelete='SET NULL'), nullable=True),
        sa.Column('actor_label', sa.String(length=150), nullable=False),
        sa.Column('action_type', sa.String(length=50), nullable=False),
        sa.Column('action_name', sa.String(length=100), nullable=False),
        sa.Column('target_ref', sa.String(length=200), nullable=False),
        sa.Column('summary', sa.Text(), nullable=False),
        sa.Column('metadata_json', sa.Text(), nullable=True),
        sa.Column('ip_address', sa.String(length=64), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False),
    )
    with op.batch_alter_table('audit_logs', copy_from=audit_tbl, recreate='always') as batch_op:
        batch_op.create_index('ix_audit_logs_action_type', ['action_type'], unique=False)
        batch_op.create_index('ix_audit_logs_created_at', ['created_at'], unique=False)

    inv_tbl = sa.Table(
        'invitations',
        meta,
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column('token_hash', sa.String(length=255), nullable=False, unique=True),
        sa.Column('role_id', sa.Integer(), sa.ForeignKey(roles_tbl.c.id, name='fk_invitations_role_id_roles'), nullable=False),
        sa.Column('invited_by_id', sa.Integer(), sa.ForeignKey(users_tbl.c.id, name='fk_invitations_invited_by_id_users', ondelete='SET NULL'), nullable=True),
        sa.Column('personal_message', sa.Text(), nullable=True),
        sa.Column('preset_project_ids_json', sa.Text(), nullable=True),
        sa.Column('status', sa.String(length=20), nullable=False),
        sa.Column('expires_at', sa.DateTime(), nullable=False),
        sa.Column('accepted_at', sa.DateTime(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False),
    )
    with op.batch_alter_table('invitations', copy_from=inv_tbl, recreate='always') as batch_op:
        batch_op.create_index('ix_invitations_email', ['email'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('invitations', schema=None) as batch_op:
        batch_op.drop_constraint('fk_invitations_invited_by_id_users', type_='foreignkey')
        batch_op.create_foreign_key('fk_invitations_invited_by_id_users', 'users', ['invited_by_id'], ['id'])
        batch_op.alter_column('invited_by_id', existing_type=sa.INTEGER(), nullable=False)

    with op.batch_alter_table('audit_logs', schema=None) as batch_op:
        batch_op.drop_constraint('fk_audit_logs_actor_id_users', type_='foreignkey')
        batch_op.create_foreign_key('fk_audit_logs_actor_id_users', 'users', ['actor_id'], ['id'])
