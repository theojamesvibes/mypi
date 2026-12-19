"""Reply time across the 2.8.10 column split.

Rows stored before 2.8.10 carry Pi-hole's raw value, in seconds, in
`reply_time_s_legacy`; rows stored since carry milliseconds in
`reply_time_ms`. The API must hand out milliseconds for both and sort them as
one series - without any stored row having been rewritten.
"""
from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest


@pytest.fixture(autouse=True)
def _ensure_fernet_key():
    from cryptography.fernet import Fernet

    import app.models.pihole as pihole_models
    from app.config import settings

    if not settings.encryption_key:
        settings.encryption_key = Fernet.generate_key().decode()
        pihole_models._fernet = None
    yield


@pytest.fixture
async def mixed_rows(db_session):
    from app.models.pihole import PiholeInstance, QueryLog
    from app.models.site import Site

    site = Site(name="Main", slug="main", is_main=True, is_active=True, sort_order=0)
    db_session.add(site)
    await db_session.commit()
    await db_session.refresh(site)
    inst = PiholeInstance(site_id=site.id, name="p1", url="http://p1",
                          api_password="pw", is_active=True)
    db_session.add(inst)
    await db_session.commit()
    await db_session.refresh(inst)

    now = datetime.now(UTC)

    def row(i: int, domain: str, **reply) -> QueryLog:
        return QueryLog(instance_id=inst.id, timestamp=now - timedelta(minutes=i),
                        domain=domain, client_ip="10.0.0.1", client_name="host1",
                        status="OK", query_type="A", reply_type="IP", **reply)

    db_session.add_all([
        row(1, "old-19ms.example", reply_time_s_legacy=0.019),   # stored by <= 2.8.8
        row(2, "old-250ms.example", reply_time_s_legacy=0.25),
        row(3, "new-5ms.example", reply_time_ms=5.0),            # stored by >= 2.8.9
        row(4, "new-40ms.example", reply_time_ms=40.0),
        row(5, "none.example"),                                  # no reply time at all
    ])
    await db_session.commit()
    return site, inst


async def test_legacy_seconds_and_new_ms_both_read_as_ms(authed_client, mixed_rows):
    resp = await authed_client.get("/api/queries?page_size=50")
    assert resp.status_code == 200
    by_domain = {i["domain"]: i["reply_time_ms"] for i in resp.json()["items"]}
    assert by_domain["old-19ms.example"] == pytest.approx(19.0)
    assert by_domain["old-250ms.example"] == pytest.approx(250.0)
    assert by_domain["new-5ms.example"] == pytest.approx(5.0)
    assert by_domain["new-40ms.example"] == pytest.approx(40.0)
    assert by_domain["none.example"] is None


async def test_sort_by_reply_time_orders_old_and_new_rows_together(authed_client, mixed_rows):
    resp = await authed_client.get(
        "/api/queries?page_size=50&sort_by=reply_time_ms&sort_dir=asc"
    )
    assert resp.status_code == 200
    domains = [i["domain"] for i in resp.json()["items"] if i["reply_time_ms"] is not None]
    assert domains == [
        "new-5ms.example", "old-19ms.example", "new-40ms.example", "old-250ms.example",
    ]


def test_reply_ms_prefers_the_new_column():
    from app.models.pihole import QueryLog

    assert QueryLog(reply_time_ms=7.0, reply_time_s_legacy=0.5).reply_ms == 7.0
    assert QueryLog(reply_time_ms=0.0, reply_time_s_legacy=0.5).reply_ms == 0.0
    assert QueryLog(reply_time_s_legacy=0.5).reply_ms == pytest.approx(500.0)
    assert QueryLog().reply_ms is None
