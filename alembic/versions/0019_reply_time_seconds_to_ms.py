"""query_logs: keep old reply times (seconds) in a legacy column, no rewrite

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-19

Pi-hole FTL reports `reply.time` in seconds. Up to 2.8.8 MyPi stored that
value unconverted in `reply_time_ms`. From 2.8.9 the collector stores real
milliseconds.

As shipped in 2.8.9 this revision converted the stored rows with one
`UPDATE` over the whole table. That was a mistake: MyPi does not start until
its migrations finish, and on a 24.5-million-row query log (5 GB of rows,
6 GB of indexes, Postgres at its default 128 MB shared_buffers) the update
was under 7 % done after 38 minutes. It was cancelled and rolled back.

2.8.10 replaces it with two catalog-only changes that take the same time on
any table size and rewrite no row:

  - the existing column, holding seconds, is renamed `reply_time_s_legacy`;
  - a new, empty `reply_time_ms` column takes the milliseconds from now on.

Readers use COALESCE(reply_time_ms, reply_time_s_legacy * 1000) (see
QueryLog.reply_ms / reply_ms_expr), so old and new rows both read correctly.
The legacy column empties out as rows pass DATA_RETENTION_DAYS.

A database that DID complete the 2.8.9 version of this revision is already
stamped 0019 and never runs this file; its `reply_time_ms` holds
milliseconds for every row. Revision 0020 gives it the (empty) legacy column
so both histories end at the same schema.
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0019"
down_revision: Union[str, None] = "0018"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE query_logs RENAME COLUMN reply_time_ms TO reply_time_s_legacy")
    op.execute("ALTER TABLE query_logs ADD COLUMN reply_time_ms DOUBLE PRECISION")


def downgrade() -> None:
    # Rows stored since the upgrade carry milliseconds in reply_time_ms and
    # nothing in the legacy column; put them back as seconds so the pre-2.8.9
    # meaning of the single column holds again. Touches only those rows.
    op.execute(
        "UPDATE query_logs SET reply_time_s_legacy = reply_time_ms / 1000 "
        "WHERE reply_time_ms IS NOT NULL AND reply_time_s_legacy IS NULL"
    )
    op.execute("ALTER TABLE query_logs DROP COLUMN reply_time_ms")
    op.execute("ALTER TABLE query_logs RENAME COLUMN reply_time_s_legacy TO reply_time_ms")
