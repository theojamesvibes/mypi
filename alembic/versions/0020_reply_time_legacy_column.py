"""query_logs.reply_time_s_legacy: make sure the column exists

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-19

Revision 0019 exists in two forms (see its docstring). A database that ran
the 2.8.9 form has `reply_time_ms` in milliseconds for every row and no
legacy column; one that ran the 2.8.10 form already has it. `ADD COLUMN IF
NOT EXISTS` brings both to the same schema. Catalog-only: a nullable column
without a default is added without rewriting the table.
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0020"
down_revision: Union[str, None] = "0019"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE query_logs ADD COLUMN IF NOT EXISTS reply_time_s_legacy DOUBLE PRECISION"
    )


def downgrade() -> None:
    # Nothing to undo: the 0019 downgrade needs the column to exist.
    pass
