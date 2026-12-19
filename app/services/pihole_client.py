"""Async client for the Pi-hole v6 REST API."""
from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import httpx

from app.config import settings

logger = logging.getLogger(__name__)



@dataclass
class PiholeSummary:
    dns_queries_today: int = 0
    queries_blocked: int = 0
    percent_blocked: float = 0.0
    domains_on_blocklist: int = 0
    unique_clients: int = 0
    queries_cached: int = 0
    queries_forwarded: int = 0


@dataclass
class PiholeQuery:
    pihole_id: str
    timestamp: datetime
    query_type: str
    domain: str
    client_ip: str
    client_name: str
    status: str
    reply_type: str
    reply_time_ms: float
    # Pi-hole v6 reports which list caught a blocked query: the adlist id for
    # gravity blocks, else the domainlist id (NULL when the query wasn't blocked
    # by a list). Lets the dashboard attribute blocks to a specific blocklist.
    list_id: int | None = None



@dataclass
class ComponentVersion:
    current: str = ""
    latest: str = ""
    update_available: bool | None = None


@dataclass
class PiholeVersionInfo:
    core: ComponentVersion = field(default_factory=ComponentVersion)
    ftl: ComponentVersion = field(default_factory=ComponentVersion)
    web: ComponentVersion = field(default_factory=ComponentVersion)


# Sourced from Settings so the backoff can be tuned per-deployment (e.g. a
# Pi-hole fleet with a higher webserver.api.max_sessions might want a shorter
# window).  Default matches the hard-coded value that preceded 1.8.0-dev.16.
AUTH_BACKOFF_SECONDS = settings.auth_backoff_seconds


def _reply_seconds_to_ms(value: Any) -> float:
    """Convert Pi-hole's `reply.time` to milliseconds.

    FTL reports the time until the reply arrived in **seconds** (0 when not
    available; the API spec said "ms" until it was corrected for FTL 6.8, the
    value itself never changed). MyPi stores and shows milliseconds.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    if value != value or value < 0:  # NaN, or the legacy "negative if N/A"
        return 0.0
    return float(value) * 1000.0


class PiholeClient:
    """Talks to a single Pi-hole box over its v6 web API.

    One of these is created per Pi-hole and kept open (see client_manager).
    It logs in once, remembers the session token ("SID"), and automatically
    logs back in if the token expires. All the get_/add_/remove_ methods below
    are individual API calls (fetch stats, add a blocked domain, etc.).

    SID = the session token Pi-hole hands back after login; it's sent on every
    later request (in the X-FTL-SID header) to prove who we are.
    """

    def __init__(self, url: str, password: str, timeout: float = 10.0):
        self.base_url = url.rstrip("/")
        self.password = password
        self.timeout = timeout
        self._sid: str | None = None
        self._no_auth: bool = False  # True when Pi-hole has no password set
        self._client: httpx.AsyncClient | None = None
        self._auth_blocked_until: float = 0.0
        self._auth_lock: asyncio.Lock = asyncio.Lock()
        # monotonic timestamp of the last "auth in cooldown" WARN — used to
        # rate-limit the reminder to once per minute while backoff is active.
        self._last_backoff_warn: float = 0.0

    async def open(self) -> None:
        """Open the underlying HTTP client. Call once and reuse the instance.

        Connection keepalive is enabled so repeat polls reuse the same TCP/TLS
        connection.  The 1.7.6 hardening shipped with `max_keepalive_connections=0`
        to prevent half-open connection accumulation, but the self-healing
        eviction in the collector on `ssl.SSLError | ConnectError |
        RemoteProtocolError` already handles dead connections — killing
        keepalive turned out to be belt-and-suspenders that forced a fresh TLS
        handshake on every request.  On slow hardware (Raspberry Pi 3) the
        resulting handshake churn periodically wedged FTL's TLS stack, so we
        rely on the eviction path alone and let httpx reuse connections.
        """
        from app.config import settings
        self._client = httpx.AsyncClient(
            timeout=self.timeout,
            verify=settings.verify_pihole_ssl,
            limits=httpx.Limits(max_keepalive_connections=2, max_connections=2),
        )

    @property
    def sid(self) -> str | None:
        return self._sid

    @sid.setter
    def sid(self, value: str | None) -> None:
        self._sid = value

    async def close(self, *, logout: bool = False) -> None:
        # Only issue DELETE /api/auth when the caller is truly done with this
        # session (shutdown, instance removed from YAML).  Transient
        # connection-error evictions must NOT logout — the SID is still valid
        # on Pi-hole's side and the next poll can reuse it; destroying it here
        # forces an unnecessary re-auth every minute on flap-prone hardware.
        if logout and self._client and self._sid:
            try:
                await self._client.delete(
                    f"{self.base_url}/api/auth",
                    headers=self._headers(),
                    timeout=5.0,
                )
            except Exception as exc:
                logger.debug("Session logout for %s failed (non-fatal): %s", self.base_url, exc)
        if self._client:
            await self._client.aclose()
        self._client = None
        if logout:
            self._sid = None
        self._no_auth = False
        self._last_backoff_warn = 0.0

    async def __aenter__(self) -> PiholeClient:
        await self.open()
        return self

    async def __aexit__(self, *_: Any) -> None:
        await self.close()

    async def _authenticate(self) -> bool:
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        async with self._auth_lock:
            # Another coroutine may have authenticated while we waited for the lock.
            if self._sid is not None or self._no_auth:
                return True
            now = time.monotonic()
            if now < self._auth_blocked_until:
                remaining = int(self._auth_blocked_until - now)
                # The initial 429 is logged at WARN the moment backoff arms,
                # but an operator tailing the log later in the window only sees
                # the downstream generic "Authentication failed".  Surface a
                # reminder at WARN every minute while the cooldown is active
                # so the cause stays discoverable; in between, keep at DEBUG.
                if now - self._last_backoff_warn >= 60.0:
                    logger.warning(
                        "Auth to %s is in cooldown — %ds remaining before next attempt",
                        self.base_url, remaining,
                    )
                    self._last_backoff_warn = now
                else:
                    logger.debug("Auth blocked for %s — %ds remaining", self.base_url, remaining)
                return False
            try:
                resp = await self._client.post(
                    f"{self.base_url}/api/auth",
                    json={"password": self.password},
                )
                if resp.status_code == 200:
                    data = resp.json()
                    sid = data.get("session", {}).get("sid")
                    if sid:
                        self._sid = sid
                    else:
                        # Pi-hole returned 200 with no SID — password auth is disabled
                        self._no_auth = True
                        logger.debug("No auth required for %s (no password set)", self.base_url)
                    return True
                if resp.status_code == 429:
                    self._auth_blocked_until = time.monotonic() + AUTH_BACKOFF_SECONDS
                    logger.warning(
                        "Rate limited by %s — pausing auth for %ds",
                        self.base_url, AUTH_BACKOFF_SECONDS,
                    )
                else:
                    # Non-200 non-429 — surface the status and a short body snippet
                    # so operators can tell a wrong password (401) from a server
                    # error (5xx) without having to crank the log level.
                    snippet = resp.text[:200] if resp.content else ""
                    logger.warning(
                        "Pi-hole auth to %s returned HTTP %d: %s",
                        self.base_url, resp.status_code, snippet,
                    )
            except httpx.HTTPError as exc:
                # Connection-level failures during auth (SSL handshake, timeout,
                # read error) used to be hidden at DEBUG — operators only saw
                # the generic downstream "Authentication failed" ConnectionError.
                # Surface the real cause so slow/flaky hardware is diagnosable.
                logger.warning(
                    "Pi-hole auth to %s failed at transport layer: %s: %s",
                    self.base_url, type(exc).__name__, exc,
                )
            return False

    def _headers(self) -> dict[str, str]:
        return self._headers_for(self._sid)

    def _headers_for(self, sid: str | None) -> dict[str, str]:
        if sid:
            return {"X-FTL-SID": sid}
        return {}

    async def _reauthenticate(self, sid_used: str | None) -> bool:
        """Refresh the session after a 401 without clobbering a peer's SID.

        Stats and queries polls share this client; when both hit the same
        session expiry, the loser of the re-auth race used to reset
        `self._sid = None` *after* the winner had already stored a fresh
        SID — forcing a second login that burns another slot in Pi-hole's
        bounded session table (and, repeated across polls, walks it into
        the 429 auth cooldown). Only invalidate if the stored SID is still
        the one the failed request actually sent; `_authenticate` then
        returns immediately under its lock when a fresh SID is present.
        """
        if self._sid == sid_used:
            self._sid = None
        return await self._authenticate()

    async def _ensure_authed(self) -> None:
        if self._sid is None and not self._no_auth:
            ok = await self._authenticate()
            if not ok:
                raise ConnectionError(f"Authentication failed for {self.base_url}")

    # Internal HTTP helpers (_get / _post / _delete / _get_bytes). Each one
    # sends a request with the current session token; if Pi-hole replies 401
    # (token expired), it logs in again once and retries the request. The
    # `retry=False` on the second attempt prevents an infinite re-auth loop.
    async def _get(self, path: str, params: dict | None = None, retry: bool = True) -> Any:
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        if self._sid is None and not self._no_auth:
            ok = await self._authenticate()
            if not ok:
                raise ConnectionError(f"Authentication failed for {self.base_url}")

        url = f"{self.base_url}{path}"
        sid_used = self._sid
        resp = await self._client.get(url, headers=self._headers_for(sid_used), params=params)

        if resp.status_code == 401 and retry:
            ok = await self._reauthenticate(sid_used)
            if ok:
                return await self._get(path, params=params, retry=False)
            raise ConnectionError(f"Re-authentication failed for {self.base_url}")

        resp.raise_for_status()
        return resp.json()

    async def _post(self, path: str, json_data: dict | None = None, retry: bool = True) -> Any:
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        await self._ensure_authed()
        url = f"{self.base_url}{path}"
        sid_used = self._sid
        resp = await self._client.post(url, headers=self._headers_for(sid_used), json=json_data)
        if resp.status_code == 401 and retry:
            ok = await self._reauthenticate(sid_used)
            if ok:
                return await self._post(path, json_data=json_data, retry=False)
            raise ConnectionError(f"Re-authentication failed for {self.base_url}")
        resp.raise_for_status()
        return resp.json() if resp.content else None

    async def _delete(self, path: str, retry: bool = True) -> Any:
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        await self._ensure_authed()
        url = f"{self.base_url}{path}"
        sid_used = self._sid
        resp = await self._client.delete(url, headers=self._headers_for(sid_used))
        if resp.status_code == 401 and retry:
            ok = await self._reauthenticate(sid_used)
            if ok:
                return await self._delete(path, retry=False)
            raise ConnectionError(f"Re-authentication failed for {self.base_url}")
        resp.raise_for_status()
        return resp.json() if resp.content else None

    async def _patch(self, path: str, json_data: dict | None = None, retry: bool = True) -> Any:
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        await self._ensure_authed()
        url = f"{self.base_url}{path}"
        sid_used = self._sid
        resp = await self._client.patch(url, headers=self._headers_for(sid_used), json=json_data)
        if resp.status_code == 401 and retry:
            ok = await self._reauthenticate(sid_used)
            if ok:
                return await self._patch(path, json_data=json_data, retry=False)
            raise ConnectionError(f"Re-authentication failed for {self.base_url}")
        if resp.status_code >= 400:
            # FTL explains what it rejected (read-only item, value out of
            # range, item forced by an FTLCONF_ env var). Log it so a failed
            # config restore is diagnosable without SSHing to the box.
            body = (resp.text or "").strip()
            logger.error(
                "PATCH %s on %s rejected: HTTP %d - Pi-hole said: %s",
                path, self.base_url, resp.status_code, body[:500] or "<empty body>",
            )
        resp.raise_for_status()
        return resp.json() if resp.content else None

    async def _get_bytes(self, path: str, retry: bool = True) -> bytes:
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        await self._ensure_authed()
        url = f"{self.base_url}{path}"
        sid_used = self._sid
        resp = await self._client.get(url, headers=self._headers_for(sid_used))
        if resp.status_code == 401 and retry:
            ok = await self._reauthenticate(sid_used)
            if ok:
                return await self._get_bytes(path, retry=False)
            raise ConnectionError(f"Re-authentication failed for {self.base_url}")
        resp.raise_for_status()
        return resp.content

    async def get_teleporter(self) -> bytes:
        """Export full Pi-hole configuration as a zip archive."""
        try:
            return await self._get_bytes("/api/teleporter")
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 403:
                raise
            # Since FTL 6.8 the export is refused to an *application password*
            # session unless webserver.api.app_sudo is true: the archive holds
            # the password hashes and the TOTP secret. Before 6.8 only the
            # import (on replicas) needed app_sudo, so a master that synced
            # fine for months starts failing here right after its update.
            body = (exc.response.text or "").strip()
            logger.error(
                "Teleporter export from %s forbidden (HTTP 403). Pi-hole FTL 6.8 "
                "and later refuse the export to an application-password session "
                "unless webserver.api.app_sudo is true. Set it on this Pi-hole "
                "(Settings → All settings → webserver.api.app_sudo, or "
                "`pihole-FTL --config webserver.api.app_sudo true`), or give MyPi "
                "its main web password. Pi-hole said: %s",
                self.base_url, body[:1000] or "<empty body>",
            )
            raise RuntimeError(
                "Teleporter export forbidden (HTTP 403). If this Pi-hole uses an "
                "application password, set webserver.api.app_sudo=true on it "
                "(required on the sync master since Pi-hole FTL 6.8)."
            ) from exc

    async def post_teleporter(
        self,
        zip_data: bytes,
        import_config: bool = True,
        import_gravity: bool = True,
        import_dhcp_leases: bool = False,
    ) -> None:
        """Import a Pi-hole configuration zip into this instance."""
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        await self._ensure_authed()

        import json as _json
        import_payload = _json.dumps({
            "config": import_config,
            "dhcp_leases": import_dhcp_leases,
            "gravity": {
                "group": import_gravity,
                "adlist": import_gravity,
                "adlist_by_group": import_gravity,
                "domain_list": import_gravity,
                "domain_list_by_group": import_gravity,
                "client": import_gravity,
                "client_by_group": import_gravity,
            },
        })

        url = f"{self.base_url}/api/teleporter"
        files = {"file": ("backup.zip", zip_data, "application/zip")}
        data = {"import": import_payload}

        try:
            sid_used = self._sid
            resp = await self._client.post(url, headers=self._headers_for(sid_used), files=files, data=data)
            if resp.status_code == 401:
                ok = await self._reauthenticate(sid_used)
                if ok:
                    resp = await self._client.post(url, headers=self._headers(), files=files, data=data)
            if resp.status_code == 403:
                # Pi-hole v6 forbids POST /api/teleporter when the session was
                # opened with an *application* password unless the replica has
                # webserver.api.app_sudo=true.  Auth succeeds (we hold a valid
                # SID) but the import is rejected — an opaque 403 that costs an
                # SSH session to diagnose.  Surface the exact remedy.  (This is
                # the same gotcha tracked upstream in nebula-sync #253.)
                body = (resp.text or "").strip()
                logger.error(
                    "Teleporter import to %s forbidden (HTTP 403). The session is "
                    "valid but the import is not permitted. If this replica is "
                    "authenticated with an application password, set "
                    "webserver.api.app_sudo=true on it (Settings → All settings → "
                    "webserver.api.app_sudo, or `pihole-FTL --config "
                    "webserver.api.app_sudo true`). Pi-hole said: %s",
                    self.base_url, body[:1000] or "<empty body>",
                )
                raise RuntimeError(
                    "Teleporter import forbidden (HTTP 403). If this replica uses an "
                    "application password, set webserver.api.app_sudo=true on it."
                )
            elif resp.status_code >= 400:
                # Pi-hole returns a JSON error body explaining what it rejected
                # (locked gravity DB, schema mismatch, missing field, bad zip,
                # etc.).  Surfacing it here turns an opaque "400 Bad Request"
                # into a diagnosable failure without needing to SSH to the box.
                body = (resp.text or "").strip()
                logger.error(
                    "Teleporter import to %s rejected: HTTP %d — Pi-hole said: %s",
                    self.base_url, resp.status_code, body[:1000] or "<empty body>",
                )
            resp.raise_for_status()
        except httpx.RemoteProtocolError as exc:
            # Pi-hole FTL restarts itself after importing configuration, which
            # drops the HTTP connection before the response is fully sent.
            # The import succeeded — the incomplete chunked response is expected.
            if "incomplete chunked read" in str(exc).lower():
                logger.info(
                    "Teleporter import to %s: connection reset after import "
                    "(FTL restarted — this is normal, import succeeded).",
                    self.base_url,
                )
            else:
                raise

    async def get_config(self) -> dict[str, Any]:
        """Return this instance's full `pihole.toml` config tree.

        Pi-hole wraps the tree in a top-level "config" key; callers want the
        tree itself. The sync service uses this to snapshot the settings a
        replica is allowed to keep before a teleporter import overwrites them.
        """
        data = await self._get("/api/config")
        cfg = data.get("config") if isinstance(data, dict) else None
        if not isinstance(cfg, dict):
            raise RuntimeError(
                f"Unexpected /api/config response from {self.base_url}: "
                "no 'config' object in the body"
            )
        return cfg

    async def patch_config(self, partial: dict[str, Any]) -> None:
        """Apply a partial config tree, leaving every unmentioned key alone.

        This is the endpoint Pi-hole's own settings page saves through, and
        its PATCH semantics are what make per-key sync exclusions possible:
        the teleporter API can only replace `pihole.toml` wholesale, but this
        touches nothing but the keys we send. FTL may restart to apply the
        change, dropping the response mid-flight exactly as a teleporter
        import does.
        """
        if not partial:
            return
        try:
            await self._patch("/api/config", {"config": partial})
        except httpx.RemoteProtocolError as exc:
            if "incomplete chunked read" in str(exc).lower():
                logger.info(
                    "Config PATCH on %s: connection reset after apply "
                    "(FTL restarted - this is normal, the change landed).",
                    self.base_url,
                )
            else:
                raise

    async def run_gravity(self) -> None:
        """Trigger a gravity database update on this instance.

        Uses a dedicated throwaway HTTP connection so Pi-hole's inconsistent
        gravity response framing never pollutes the shared persistent client.
        The existing session SID is reused — no new Pi-hole session is created
        and Pi-hole's max_sessions limit is not affected.
        """
        await self._ensure_authed()
        url = f"{self.base_url}/api/action/gravity"

        # Long timeout: gravity can take 30-120 s on a busy instance.
        from app.config import settings
        async with httpx.AsyncClient(timeout=300, verify=settings.verify_pihole_ssl) as tmp:
            try:
                sid_used = self._sid
                resp = await tmp.post(url, headers=self._headers_for(sid_used))
                if resp.status_code == 401:
                    # SID may have expired; re-auth on the persistent client and retry.
                    if not await self._reauthenticate(sid_used):
                        raise ConnectionError(f"Re-authentication failed for {self.base_url}")
                    resp = await tmp.post(url, headers=self._headers())
                if resp.status_code == 409:
                    # FTL 6.8+: only one gravity run at a time. One is already
                    # under way (Pi-hole's own schedule, or a click in its UI),
                    # so the lists are being refreshed anyway - not a failure.
                    logger.info(
                        "Gravity on %s: a run is already in progress (HTTP 409), "
                        "not starting a second one.", self.base_url,
                    )
                    return
                if resp.status_code >= 400:
                    snippet = resp.text[:200]
                    raise RuntimeError(
                        f"Gravity request to {self.base_url} failed with HTTP {resp.status_code}: {snippet}"
                    )
                # Response body is consumed; the socket closes cleanly with the
                # async-with block, discarding any trailing bytes from Pi-hole's
                # inconsistent HTTP framing without touching self._client.
            except httpx.RemoteProtocolError as exc:
                if "incomplete chunked read" in str(exc).lower():
                    logger.info("Gravity on %s: connection reset (FTL restarted — normal).", self.base_url)
                else:
                    raise

    async def get_version_info(self) -> PiholeVersionInfo:
        """Fetch installed and latest-available versions for core, FTL, and web."""
        data = await self._get("/api/info/version")
        version_root = data.get("version", data)  # handle both wrapped and flat responses

        def _parse_component(raw: dict) -> ComponentVersion:
            # Pi-hole nests versions as {local:{version}, remote:{version}} on
            # some builds and flat on others — try the nested dict first, and
            # fall back to the top-level dict when the nesting isn't present.
            local = raw.get("local", raw) or {}
            remote = raw.get("remote", {}) or {}
            current = local.get("version") or local.get("tag") or ""
            # Strip leading 'v' for consistent display
            if current.startswith("v"):
                current = current[1:]
            latest_raw = remote.get("version") or remote.get("tag") or ""
            if latest_raw.startswith("v"):
                latest_raw = latest_raw[1:]
            update_available = raw.get("update_available")
            return ComponentVersion(
                current=current,
                latest=latest_raw,
                update_available=update_available,
            )

        return PiholeVersionInfo(
            core=_parse_component(version_root.get("core", {})),
            ftl=_parse_component(version_root.get("ftl", {})),
            web=_parse_component(version_root.get("web", {})),
        )

    async def get_summary(self) -> PiholeSummary:
        """Fetch today's totals (queries, blocked, cached, etc.) and map
        Pi-hole's raw JSON field names into our tidy PiholeSummary fields."""
        data = await self._get("/api/stats/summary")
        q = data.get("queries", {})
        return PiholeSummary(
            dns_queries_today=q.get("total", 0),
            queries_blocked=q.get("blocked", 0),
            percent_blocked=q.get("percent_blocked", 0.0),
            domains_on_blocklist=data.get("gravity", {}).get("domains_being_blocked", 0),
            unique_clients=data.get("clients", {}).get("active", 0),
            queries_cached=q.get("cached", 0),
            queries_forwarded=q.get("forwarded", 0),
        )

    async def get_queries(self, from_ts: float | None = None, until_ts: float | None = None, length: int = 500) -> list[PiholeQuery]:
        """Fetch queries in the given time window. Returns up to length results."""
        params: dict[str, Any] = {"length": length}
        if from_ts is not None:
            params["from"] = from_ts
        if until_ts is not None:
            params["until"] = until_ts

        data = await self._get("/api/queries", params=params)
        queries_raw = data.get("queries", []) or []

        queries = []
        for item in queries_raw:
            try:
                ts = datetime.fromtimestamp(item.get("time", 0), tz=UTC)
                reply = item.get("reply", {}) or {}
                client = item.get("client", {}) or {}
                queries.append(
                    PiholeQuery(
                        pihole_id=str(item.get("id", "")),
                        timestamp=ts,
                        query_type=item.get("type", ""),
                        domain=item.get("domain", ""),
                        client_ip=client.get("ip", ""),
                        client_name=client.get("name", ""),
                        status=str(item.get("status", "") or ""),
                        reply_type=reply.get("type", ""),
                        reply_time_ms=_reply_seconds_to_ms(reply.get("time")),
                        list_id=item.get("list_id"),
                    )
                )
            except Exception:
                # Skip any single malformed query row rather than failing the
                # whole batch — one bad record shouldn't lose the other 499.
                continue

        return queries

    async def get_lists(self) -> list[dict[str, Any]]:
        """Return the raw adlist/allowlist entries from GET /api/lists.

        Each entry carries `id`, `address`, `type` ("block"/"allow"), `comment`,
        `enabled`, and `groups` (a list of group ids). Used to attribute blocked
        queries (by their `list_id`) to a named list and to flag which lists
        belong to the configured security group.
        """
        data = await self._get("/api/lists")
        return list(data.get("lists", []) or [])

    async def get_groups(self) -> dict[int, str]:
        """Return a {group_id: name} map from GET /api/groups."""
        data = await self._get("/api/groups")
        return {g["id"]: g.get("name", "") for g in (data.get("groups", []) or []) if "id" in g}

    async def search_domain(self, domain: str, n: int = 20) -> dict[str, Any]:
        """Look a domain up against gravity + the exact/regex domainlist via
        GET /api/search/{domain}. This is the reliable way to answer "which
        adlist blocked this?" — Pi-hole's per-query `list_id` does not attribute
        gravity blocks to an adlist.

        Returns the raw ``search`` object:
          - ``gravity``: [{domain, type(block/allow), address, id, enabled,
                           comment, number, groups, ...}] — matching adlists.
          - ``domains``: [{domain, type(deny/allow), kind(exact/regex), ...}] —
                          matching exact/regex domainlist entries.
        """
        from urllib.parse import quote
        data = await self._get(
            f"/api/search/{quote(domain, safe='')}",
            params={"N": n, "partial": "false"},
        )
        return data.get("search", {}) or {}

    async def get_domain_list_status(self, domain: str) -> dict[str, bool]:
        """Return {in_deny, in_allow} by checking both exact lists in parallel."""
        # Explicit annotations: mypy can't infer the unpacked element types
        # from gather(..., return_exceptions=True) when the coroutines return Any.
        deny_data: Any
        allow_data: Any
        deny_data, allow_data = await asyncio.gather(
            self._get("/api/domains/deny/exact"),
            self._get("/api/domains/allow/exact"),
            return_exceptions=True,
        )

        def _present(data: Any) -> bool:
            if isinstance(data, BaseException):
                return False
            entries = data if isinstance(data, list) else (data.get("domains") or [])
            return any(e.get("domain") == domain or e.get("name") == domain for e in entries)

        return {"in_deny": _present(deny_data), "in_allow": _present(allow_data)}

    async def add_deny_exact(self, domain: str) -> None:
        """Add domain to the exact deny list. Idempotent — no-op if already present."""
        try:
            await self._post(
                "/api/domains/deny/exact",
                json_data={"domain": domain, "comment": "blocked via MyPi", "groups": [0], "enabled": True},
            )
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 409:
                return  # already in list
            raise

    async def add_allow_exact(self, domain: str) -> None:
        """Add domain to the exact allow list (overrides gravity). Idempotent."""
        try:
            await self._post(
                "/api/domains/allow/exact",
                json_data={"domain": domain, "comment": "allowed via MyPi", "groups": [0], "enabled": True},
            )
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 409:
                return  # already in list
            raise

    async def remove_deny_exact(self, domain: str) -> None:
        """Remove domain from exact deny list. Idempotent — no-op if not present."""
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        await self._ensure_authed()
        from urllib.parse import quote
        url = f"{self.base_url}/api/domains/deny/exact/{quote(domain, safe='')}"
        sid_used = self._sid
        resp = await self._client.delete(url, headers=self._headers_for(sid_used))
        if resp.status_code == 401:
            if not await self._reauthenticate(sid_used):
                raise ConnectionError(f"Re-authentication failed for {self.base_url}")
            resp = await self._client.delete(url, headers=self._headers())
        if resp.status_code not in (200, 204, 404):
            resp.raise_for_status()

    async def remove_allow_exact(self, domain: str) -> None:
        """Remove domain from exact allow list. Idempotent — no-op if not present."""
        if self._client is None:
            raise RuntimeError("PiholeClient must be used as an async context manager")
        await self._ensure_authed()
        from urllib.parse import quote
        url = f"{self.base_url}/api/domains/allow/exact/{quote(domain, safe='')}"
        sid_used = self._sid
        resp = await self._client.delete(url, headers=self._headers_for(sid_used))
        if resp.status_code == 401:
            if not await self._reauthenticate(sid_used):
                raise ConnectionError(f"Re-authentication failed for {self.base_url}")
            resp = await self._client.delete(url, headers=self._headers())
        if resp.status_code not in (200, 204, 404):
            resp.raise_for_status()
