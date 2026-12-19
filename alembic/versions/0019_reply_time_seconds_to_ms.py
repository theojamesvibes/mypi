"""query_logs.reply_time_ms: convert stored seconds to milliseconds

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-19

Pi-hole FTL reports `reply.time` in seconds. Up to 2.8.8 MyPi stored that
value unconverted in `reply_time_ms`, so a 19 ms reply was saved as 0.019 and
the "Reply (ms)" column read 0.0. From 2.8.9 the collector multiplies by 1000
on ingest; this migration brings the rows already stored into the same unit so
sorting and display are consistent across the upgrade.

This rewrites every row of the largest table that has a non-zero reply time,
once. On a big query log the first start after the upgrade can take a minute
or two before the web UI answers.
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0019"
down_revision: Union[str, None] = "0018"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        "UPDATE query_logs SET reply_time_ms = reply_time_ms * 1000 "
        "WHERE reply_time_ms IS NOT NULL AND reply_time_ms <> 0"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE query_logs SET reply_time_ms = reply_time_ms / 1000 "
        "WHERE reply_time_ms IS NOT NULL AND reply_time_ms <> 0"
    )
