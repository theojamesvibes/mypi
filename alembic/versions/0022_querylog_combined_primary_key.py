"""query_logs: one index - primary key (instance_id, timestamp, id)

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-19

After 0021 the table still carried two indexes: the primary key on `id` (a
random uuid nothing ever looked a row up by) and ix_querylog_instance_ts
(instance_id, timestamp), which serves every read. On a 60-day query log
(5.5 GB of rows, 24.8 million) they came to 3.1 GB. One index on
(instance_id, timestamp, id) does both jobs - it is unique because `id` is,
and it leads with the columns every reader filters on - and measured 1.4 GB.

What this revision does, in order:

  1. Nothing, if the primary key already has the three columns.
  2. Makes sure a unique index on (instance_id, timestamp, id) exists, named
     ix_querylog_pk_build. If a valid one is already there (built ahead of
     the upgrade, see below) it is used as it is. Otherwise it is built here.
  3. Swaps the primary key constraint over to that index and drops
     ix_querylog_instance_ts. Catalog changes only.

Step 2 is the only part whose duration depends on the table: it reads every
row and writes the index, and built here it blocks MyPi's start (and writes
to the table) until it is done. On a small query log that is not noticeable.
On a large one build the index BEFORE the upgrade, while MyPi runs:

    CREATE UNIQUE INDEX CONCURRENTLY ix_querylog_pk_build
        ON query_logs (instance_id, "timestamp", id);

Measured on the 24.8-million-row table (Postgres 18, 64 MB
maintenance_work_mem, 2 parallel workers, a slow shared disk): 41 seconds,
3.3 GB written, MyPi collecting throughout. The swap then took milliseconds.

2.8.11 runs unchanged on the new schema, so going back one version needs no
downgrade. The downgrade below rebuilds both old indexes (two full reads of
the table).
"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: Union[str, None] = "0021"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_KEY_COLUMNS = ["instance_id", "timestamp", "id"]
_BUILD_INDEX = "ix_querylog_pk_build"

# Column names of an index (or of the primary key's index), in key order.
_INDEX_COLUMNS = sa.text(
    """
    SELECT a.attname
    FROM pg_index i
    JOIN unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
    WHERE i.indexrelid = :index_oid
    ORDER BY k.ord
    """
)


def _columns(conn: sa.Connection, index_oid: int) -> list[str]:
    return [row[0] for row in conn.execute(_INDEX_COLUMNS, {"index_oid": index_oid})]


def upgrade() -> None:
    conn = op.get_bind()

    pk = conn.execute(sa.text(
        "SELECT conname, conindid FROM pg_constraint "
        "WHERE conrelid = 'query_logs'::regclass AND contype = 'p'"
    )).first()
    if pk is not None and _columns(conn, pk.conindid) == _KEY_COLUMNS:
        return

    built = conn.execute(sa.text(
        "SELECT i.indexrelid, i.indisvalid, i.indisunique "
        "FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid "
        "WHERE i.indrelid = 'query_logs'::regclass AND c.relname = :name"
    ), {"name": _BUILD_INDEX}).first()
    usable = (
        built is not None
        and built.indisvalid
        and built.indisunique
        and _columns(conn, built.indexrelid) == _KEY_COLUMNS
    )
    if not usable:
        # Missing, or left invalid by an interrupted CONCURRENTLY build, or
        # not the index we need: build it here (blocking, see the docstring).
        op.execute(f"DROP INDEX IF EXISTS {_BUILD_INDEX}")
        op.execute(
            f'CREATE UNIQUE INDEX {_BUILD_INDEX} ON query_logs (instance_id, "timestamp", id)'
        )

    if pk is not None:
        op.execute(f'ALTER TABLE query_logs DROP CONSTRAINT "{pk.conname}"')
    op.execute(
        f"ALTER TABLE query_logs ADD CONSTRAINT query_logs_pkey PRIMARY KEY USING INDEX {_BUILD_INDEX}"
    )
    op.execute("DROP INDEX IF EXISTS ix_querylog_instance_ts")


def downgrade() -> None:
    op.execute(
        'CREATE INDEX IF NOT EXISTS ix_querylog_instance_ts ON query_logs (instance_id, "timestamp")'
    )
    op.execute("ALTER TABLE query_logs DROP CONSTRAINT query_logs_pkey")
    op.execute("ALTER TABLE query_logs ADD CONSTRAINT query_logs_pkey PRIMARY KEY (id)")
