"""query_logs: drop three indexes that cost more than they gave

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-19

Measured on a 60-day query log (5.5 GB of rows) the five indexes of
`query_logs` came to 6.2 GB, more than the rows themselves. Three go:

  - ix_querylog_domain (387 MB) and ix_querylog_client (359 MB): used 1 and
    58 times in the life of that database. The domain and client searches
    are "contains" matches (ILIKE '%x%'), which a btree index cannot serve.
  - ix_querylog_pihole_id (2.3 GB): only served the collector's "is this
    query already stored?" check. From 2.8.11 that check reads the batch's
    time span through ix_querylog_instance_ts instead (measured: 0.17 ms and
    24 page reads against 1.2 ms and 2,500 for a 500-row batch).

DROP INDEX is a catalog change: no row is read or rewritten, the duration
does not depend on the table size. It needs a brief exclusive lock on
query_logs, so no long statement on that table may be running when MyPi
starts with this revision.

Going back: 2.8.10 and older still look queries up by pihole_query_id, and
without ix_querylog_pihole_id every poll would read all rows of that
Pi-hole. Run `alembic downgrade 0020` BEFORE starting an older version. The
downgrade rebuilds all three indexes, which reads the whole table three
times - on a large query log that is long and heavy on the disk; time it
before relying on it.
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0021"
down_revision: Union[str, None] = "0020"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_querylog_domain")
    op.execute("DROP INDEX IF EXISTS ix_querylog_client")
    op.execute("DROP INDEX IF EXISTS ix_querylog_pihole_id")


def downgrade() -> None:
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_querylog_pihole_id "
        "ON query_logs (instance_id, pihole_query_id)"
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_querylog_client ON query_logs (client_ip)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_querylog_domain ON query_logs (domain)")
