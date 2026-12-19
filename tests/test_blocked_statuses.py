"""BLOCKED_STATUSES must match what Pi-hole FTL v6 itself counts as blocked."""
from __future__ import annotations

import re
from pathlib import Path

from app.api.stats import BLOCKED_STATUSES

# FTL v6.9 src/datastructure.c is_blocked(), by the names get_query_status_str() sends.
FTL_V6_BLOCKED = {
    "GRAVITY", "REGEX", "DENYLIST",
    "EXTERNAL_BLOCKED_IP", "EXTERNAL_BLOCKED_NULL", "EXTERNAL_BLOCKED_NXRA",
    "EXTERNAL_BLOCKED_EDE15",
    "GRAVITY_CNAME", "REGEX_CNAME", "DENYLIST_CNAME",
    "DBBUSY", "SPECIAL_DOMAIN",
}
FTL_V6_PERMITTED = {
    "UNKNOWN", "FORWARDED", "CACHE", "RETRIED", "RETRIED_DNSSEC",
    "IN_PROGRESS", "CACHE_STALE",
}


def test_every_ftl_v6_blocked_status_is_blocked():
    assert FTL_V6_BLOCKED <= BLOCKED_STATUSES


def test_no_ftl_v6_permitted_status_is_blocked():
    assert not (FTL_V6_PERMITTED & BLOCKED_STATUSES)


def test_dashboard_js_uses_the_same_set():
    js = (Path(__file__).parent.parent / "app/static/js/dashboard.js").read_text()
    block = re.search(r"const BLOCKED_STATUSES = new Set\(\[(.*?)\]\);", js, re.S)
    assert block is not None
    assert set(re.findall(r"'([A-Z0-9_]+)'", block.group(1))) == set(BLOCKED_STATUSES)
