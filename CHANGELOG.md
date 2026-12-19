# Changelog

All notable changes to MyPi are documented here.

---

## [Unreleased]

---

## [2.8.12] — 2026-12-19

### Changed

- **The query log has a single index: its primary key, now
  `(instance_id, timestamp, id)`.** After 2.8.11 two were left, the primary
  key on `id` (a random uuid nothing ever looked a row up by) and
  `ix_querylog_instance_ts`, which serves every read. One index on Pi-hole,
  time and id does both jobs. Measured on a 60-day query log (24.8 million
  rows, 5.5 GB): 3.1 GB of indexes became 1.4 GB, and with 2.8.11 the table
  went from 6.2 GB of indexes to 1.4 GB. A stored query now writes to one
  index, next to the previous query of the same Pi-hole, instead of also to
  a random place in a second one.
  The `id` column and the API are unchanged.

### Upgrade notes

- Migration `0022` swaps the key. The swap is a catalog change; the part
  that takes time is building the new index, which reads every row.
  - **Small query log:** nothing to do, the migration builds the index at
    start-up.
  - **Large query log:** build it before the upgrade, while MyPi runs, and
    the migration only swaps:
    `CREATE UNIQUE INDEX CONCURRENTLY ix_querylog_pk_build ON query_logs (instance_id, "timestamp", id);`
    Measured on the table above (Postgres 18 at default settings, a slow
    shared disk): 41 seconds, 3.3 GB written, MyPi collecting throughout;
    the swap then took 0.3 seconds.
  - A database where the key has already been swapped is left as it is.
- 2.8.11 runs unchanged on the new schema: going back one version needs no
  downgrade. `alembic downgrade 0021` rebuilds both old indexes.

---

## [2.8.11] — 2026-12-19

### Changed

- **The query log carries one index instead of four** (plus its primary
  key). On a 60-day query log of 5.5 GB the indexes came to 6.2 GB, more
  than the rows. Migration `0021` drops three of them:
  - `ix_querylog_domain` (387 MB there) and `ix_querylog_client` (359 MB),
    used 1 and 58 times in the life of that database: the domain and client
    searches are "contains" matches, which this kind of index cannot serve.
  - `ix_querylog_pihole_id` (2.3 GB), which only served the collector's "is
    this query already stored?" check. That check now reads the time span of
    the batch through `ix_querylog_instance_ts`, the index every reader uses
    anyway. Measured on that database for a 500-row batch: 0.17 ms and 24
    page reads, against 1.2 ms and 2,500 page reads before.

  Together 3.1 GB less on that database, and three index writes fewer for
  every stored query.

### Upgrade notes

- `0021` only drops indexes: no row is read or rewritten, so its duration
  does not depend on the size of the query log. It needs a brief exclusive
  lock on `query_logs`; no long statement on that table may be running when
  MyPi starts.
- **Going back to 2.8.10 or older needs `alembic downgrade 0020` first.**
  Older versions look queries up by Pi-hole id and would read every row of a
  Pi-hole at each poll without the index. The downgrade rebuilds the three
  indexes, which reads the whole table three times: on a large query log
  that is long and heavy on the disk, so time it before relying on it.
- The remaining indexes are not rebuilt; space inside them is reused as old
  rows pass `DATA_RETENTION_DAYS`.

---

## [2.8.10] — 2026-12-19

Replaces 2.8.9, which was withdrawn the day it was released.

### Fixed

- **The 2.8.9 upgrade could keep MyPi down for hours.** 2.8.9 converted the
  stored reply times with one `UPDATE` over the whole query log, inside the
  start-up migration, so MyPi did not start (and collected nothing) until it
  finished. On a 24.5-million-row query log (5 GB of rows, 6 GB of indexes,
  Postgres at its default 128 MB `shared_buffers`) it was under 7 % done
  after 38 minutes and was cancelled; nothing was lost, the update rolls
  back as a whole.
  2.8.10 rewrites no stored row. Migration `0019` now renames the old
  column, which holds seconds, to `reply_time_s_legacy` and adds an empty
  `reply_time_ms` for the milliseconds stored from now on; both are
  catalog-only changes whose duration does not depend on the table size.
  The API reads `COALESCE(reply_time_ms, reply_time_s_legacy * 1000)`, so old
  and new rows show and sort correctly together. The legacy column empties
  out as rows pass `DATA_RETENTION_DAYS`.
- A database that did complete the 2.8.9 migration is handled too: it is
  already converted, skips the new `0019`, and `0020` only adds the (empty)
  legacy column.

### Upgrade notes

- Measured before release on a copy-sized test database - see the release
  notes for the figures.
- Anything that reads the `query_logs` table directly (not through MyPi's
  API) must read reply time as
  `COALESCE(reply_time_ms, reply_time_s_legacy * 1000)`.
- Going back to 2.8.8 or older after this upgrade needs
  `alembic downgrade 0018` first.

---

## [2.8.9] — 2026-12-19 — withdrawn

**Withdrawn: do not deploy. Use 2.8.10**, which contains everything below
with a different migration (see above). The release, its tag and its image
were removed.

Review against Pi-hole **FTL 6.9 / Core 6.6 / Web 6.6.1** (and FTL 6.8,
Core 6.5 before them), plus a batched dependency sweep.

### Fixed

- **Reply time was shown in the wrong unit.** Pi-hole reports `reply.time`
  in seconds (its API spec said "ms" until it was corrected for FTL 6.8; the
  value never changed). MyPi stored it unconverted in `reply_time_ms`, so the
  "Reply (ms)" column of the query log, and the reply time in the iOS app,
  read `0.0` for a 19 ms reply. The collector now converts to milliseconds
  on ingest. (2.8.9 also converted the rows already stored, in a start-up
  migration that proved far too slow on a large query log - the reason this
  version was withdrawn; 2.8.10 handles old rows without rewriting them.)
- **Deny-list blocks were counted as permitted.** The list of statuses
  MyPi treats as blocked still used Pi-hole v5 names (`BLACKLIST`,
  `BLACKLIST_CNAME`, `EXTERNAL_BLOCKED_NXDOMAIN`) that FTL v6 never sends.
  Queries blocked by an exact deny-list entry (`DENYLIST`, `DENYLIST_CNAME`
  — including domains blocked with MyPi's own Block button), by an upstream
  (`EXTERNAL_BLOCKED_NXRA`, `EXTERNAL_BLOCKED_EDE15`), and `SPECIAL_DOMAIN` /
  `DBBUSY` replies were therefore shown without the blocked pill, missed by
  the "blocked only" filter and filed under top *permitted* domains. The set
  now matches FTL's own `is_blocked()`. No migration: the status text is
  stored as received, so existing rows are classified correctly at once.
- **Teleporter export `HTTP 403` now names the cause.** Since FTL 6.8 the
  sync master refuses the export to an application-password session unless
  `webserver.api.app_sudo` is true (the archive holds password hashes).
  Previously only replicas needed `app_sudo`, for the import. MyPi used to
  report a bare "403 Forbidden"; the sync result and the log now say to
  enable `app_sudo` on the master. README troubleshooting covers both cases.
- **Gravity "already running" is no longer logged as a failure.** FTL 6.8
  answers `POST /api/action/gravity` with `409` while a run is in progress;
  MyPi logs that at info level and carries on instead of warning that
  gravity failed.

### Changed

- Batched dependency sweep (9 Dependabot PRs): fastapi 0.162.0 → 0.165.0
  (#167), sqlalchemy 2.1.1 → 2.1.9 (#166), pydantic 2.14.3 → 2.14.4 (#170),
  python-multipart 0.0.32 → 0.0.34 (#168); dev/test: pytest 9.1.1 → 9.2.0
  (#164), pytest-asyncio 1.4.0 → 1.5.0 (#160), coverage 7.16.2 → 7.17.3
  (#161), psycopg 3.3.8 → 3.3.9 (#165), ruff 0.17.4 → 0.17.6 (#169).

### Compatibility

- Checked against the FTL 6.7.1 → 6.9 API changes; nothing else affects
  MyPi: the nullable `/api/queries` cursor and the new `OTHER`/`TYPEnnn`
  type filter are unused, `/api/search` keeps its response shape, the
  Teleporter import reply key rename (`processed` → `files`) is ignored, and
  the new 403 on listing or ending *other* API sessions does not apply
  (MyPi only ends its own session).
- Recommended on the Pi-holes: FTL ≥ 6.9, Core ≥ 6.6, Web ≥ 6.6.1 (several
  High advisories fixed). Keep the master and replicas of a site on the same
  versions — Core 6.5 migrates the gravity database schema and FTL 6.9
  changes how some regex filters match.

---

## [2.8.8] — 2026-11-12

### Changed

- **Runtime moved to Python 3.15** (`python:3.14-slim` → `python:3.15-slim`,
  #147), with **asyncpg 0.31.0 → 0.32.0** alongside it. This was held back
  in 2.8.6 and 2.8.7 because asyncpg and pydantic-core had no cp315 wheels
  and the slim image has no compiler. asyncpg 0.32.0 and pydantic-core
  2.50.4 (pulled in by pydantic 2.14.3 since 2.8.7) now ship them. PyYAML
  6.0.3 still has no cp315 wheel and installs from its sdist as the
  pure-Python build, which is all `yaml.safe_load` of
  `pihole_instances.yml` needs. CI (`tests`, `ui-tests`) and mypy's
  `python_version` now target 3.15 as well. No app code changed.

---

## [2.8.7] — 2026-11-12

### Changed

- **Batched Dependabot sweep** (10 PRs, #148–#157): FastAPI 0.141.1 →
  0.162.0 (#155), pydantic 2.13.5 → 2.14.3 (#157), pydantic-settings 2.15.0
  → 2.16.2 (#154), starlette floor ≥1.7.0 → ≥1.10.0 (#152), alembic 1.20.1
  (#149); dev: ruff 0.17.4 (#150), mypy 2.4.1 (#151), psycopg 3.3.8 (#156),
  pytest-playwright 0.10.0 (#153); actions: docker/login-action 4.8.0
  (#148). No app code changed. **Still not taken: `python:3.15-slim`
  (#147)** — the pinned asyncpg 0.31.0 has no cp315 wheel (0.32.0 does), so
  the base-image move needs an asyncpg bump alongside it and is being
  validated separately.

---

## [2.8.6] — 2026-11-03

### Security

- **PyJWT 2.13.0 → 2.15.1** (#145). Clears all 14 open Dependabot alerts on
  `main` (1 critical, 6 high, 7 moderate — GHSA-ffc3-869f-jxw9 asymmetric-PEM
  detection bypass, empty-HMAC-key acceptance via JWK, JWKS redirect
  following, BOM bypass, non-canonical signature segments, RecursionError
  DoS, …). MyPi signs and verifies with a symmetric secret and never loads
  JWKs, so none of the JWK/JWKS paths were reachable here, but the
  `is_pem_format` ReDoS and the RecursionError on a deeply nested header sit
  on the decode path every request takes.

### Changed

- **Batched Dependabot sweep** (14 PRs, #125–#146): uvicorn 0.54.0
  (#142), SQLAlchemy 2.0.52 → 2.1.1 (#139), alembic 1.20.0 (#132),
  cryptography 50.0.2 (#141), starlette floor ≥1.7.0 (#136); dev: ruff
  0.16.10 (#144), mypy 2.4.0 (#140), coverage 7.16.2 (#143), psycopg 3.3.6
  (#137); actions: docker/login-action 4.7.0 (#146), setup-buildx-action
  4.4.1 (#129), build-push-action 7.4.0 (#128), setup-qemu-action 4.4.0
  (#125). **Not taken: `python:3.15-slim` (#147)** — asyncpg and
  pydantic-core have no cp315 wheels yet, and the slim image has no
  compiler, so the image build fails (`gcc` / `cc` not found). Revisit once
  those wheels are published. One app-code touch: SQLAlchemy 2.1 types a
  selected nullable column as `str | None`, so the collector's
  already-stored-query lookup now skips NULL ids explicitly (mypy; no
  behaviour change — a NULL id could never match).

### Fixed

- **`ui-tests` workflow green again.** It had failed on every branch since
  2026-10-05 (last green on `main` was 2.8.4 on 2026-09-20) with
  `test_block_domain_via_query_modal` seeing *"Operation failed on all
  instances"*: the Pi-hole emulator answered its `DELETE` routes (and
  `DELETE /api/auth`) with `JSONResponse(status_code=204, content=None)`,
  which renders a 4-byte `null` body on a 204. Starlette now raises
  *"Response content longer than Content-Length"* for that, the emulator's
  connection died mid-response, and the app's next request on the kept-alive
  socket failed with an empty error. The emulator now returns a bare
  `Response(status_code=204)`. Test infrastructure only; no app code
  changed.

---

## [2.8.5] — 2026-11-03

### Fixed

- **Keep-local keys are now cut out of the teleporter archive before it is
  sent to the replicas, instead of only being written back afterwards.**
  Seen on MNAve after an emergency Pi-hole with a custom `webserver.port`
  was added: the port was pinned under *Keep each replica's own copy of*,
  MyPi's snapshot → import → write-back kept the replica's value and
  verified it, yet every sync left *"The imported Teleporter archive
  contained a value for webserver.port, which was not applied"* on the
  replica's dashboard. FTL treats `webserver.port` (and anything forced via
  `FTLCONF_`) as host-only: it refuses the archive's value and files that
  message whenever an imported `pihole.toml` carries a different one — and
  the archive still carried the master's. FTL imports an archive's
  `pihole.toml` over a copy of the replica's live config item by item,
  leaving unmentioned items alone, so MyPi now removes the pinned keys from
  the archive's `pihole.toml` (every other member is copied through
  byte for byte). The replica keeps those keys *at import time*: no window
  where the master's value is live, nothing for FTL to refuse. The
  snapshot / write-back / read-back bracket still runs as the safety net
  and is the only net when the archive cannot be rewritten (missing or
  unparseable `pihole.toml` — logged, archive sent as exported). New
  dependency `tomli-w` (the stdlib reads TOML but cannot write it).

---

## [2.8.4] — 2026-09-20

### Changed

- **One explicit "Save sync settings" button for the whole sync card, with
  an unsaved-changes warning.** The only save control was "Save schedule",
  tucked under the *Automatic sync* column, so it did not read as the thing
  that stores the *What to sync* / keep-local ticks — but it was. Seen on
  MNAve: "Upstream DNS servers" was ticked and Sync Now pressed; that run
  used the unsaved tick (`keep_local=dns.upstreams`, preserved and verified).
  The page was then reloaded, which silently reverted the card to the stored
  `dns.hosts`; "Save schedule" stored that, and the next sync ran
  `keep_local=dns.hosts` and replaced `mnpihole2`'s upstreams with the
  master's. The button now sits beside Sync Now, turns amber alongside an
  "Unsaved changes" note whenever the card differs from what the server
  holds, and Sync Now offers to save first instead of running from settings
  that would not survive a reload or apply to scheduled runs.
- **Save stays disabled until the stored sync settings have loaded.** A
  click before the loader finished would have written the form's defaults
  (no keep-local keys, schedule off) over the real settings.

### Note

- Keep-local preserves whatever value is **on the replica when the sync
  starts**. If an earlier sync already overwrote it, set the replica's value
  again in Pi-hole first, then save the tick and sync.

---

## [2.8.3] — 2026-09-20

### Fixed

- **Ticked keep-local keys ignored after an upgrade (stale cached JS).**
  `/static` is served without `Cache-Control`, and the asset URLs never
  changed between releases, so browsers kept running the previous release's
  `dashboard.js` without revalidating. Seen in production on the MNAve site:
  "Upstream DNS servers" was ticked, yet every sync logged
  `keep_local=dns.hosts` and `mnpihole2`'s upstreams were overwritten — the
  settings page was loaded three times without `dashboard.js` being requested
  once. A pre-2.8.0 copy of the script sends no `config_exclusions` at all,
  and the server (correctly) falls back to the site's saved list. Every local
  JS/CSS URL in the templates now carries `?v=<version>`, so each release
  fetches fresh assets.

---

## [2.8.2] — 2026-09-20

### Fixed

- **Keep-local keys lost when FTL was still restarting after the import.**
  The write-back fired once, a fixed 5 s after the teleporter import. Twice in
  production (`pihole2`, 2026-09-19 16:48Z and 2026-09-20 02:50Z) FTL was still
  down at that moment, the PATCH got "All connection attempts failed", the
  key-by-key fallback failed in the same millisecond, and the sync reported
  "Keys marked keep-local were overwritten by the import and could not be
  restored". Connection-level failures are now retried for about a minute
  (5 + 10 + 15 + 30 s, evicting the dead keepalive client between attempts).
  HTTP rejections are still raised at once so the key-by-key fallback keeps
  its meaning; an unreachable replica no longer falls through to it, which
  would only repeat the same wait once per key.
- **A failed write-back became permanent on the next sync.** The pre-import
  snapshot lived only in memory, so after a failure the following sync
  snapshotted whatever the replica then held — the master's copy — and
  faithfully "preserved" that from then on. The snapshot is now persisted to
  `site_settings` (`sync_pending_restore:<instance id>`) before the import and
  cleared only after the read-back verifies. A later sync that finds one
  restores the saved value for every still-pinned key where the replica's live
  value equals the master's (the signature of an import that was never
  undone); a key whose live value matches neither is treated as a hand edit
  and left alone.
- **Every scheduled sync triggered a second sync a minute later.** `run_sync`
  re-runs gravity on the master, which shifts its blocklist count by a few
  domains; with auto-gravity on, the next stats poll read that as a change and
  fired another full sync (36 times in 30 h across both sites). That second
  import landing on a replica still restarting from the first is what set up
  the 16:48Z failure above. The blocklist watermark is now dropped when a sync
  finishes, so the next poll re-baselines instead of re-triggering.

### Notes

- The report that prompted this — `mnpihole2`'s unbound upstream flipping from
  `127.0.0.1#5335` to the master's `#5353` — was not a code defect: that value
  lives in `dns.upstreams`, and only `dns.hosts` was pinned for the site. Tick
  **Upstream DNS servers** under *Keep each replica's own copy of*. README now
  says so explicitly.

---

## [2.8.1] — 2026-09-19

### Changed

- **Dependency sweep (10 Dependabot PRs, batched):** all patch-level except
  pytest-playwright. Runtime: uvicorn 0.52.3 → 0.52.4, alembic 1.19.1 → 1.19.2,
  pydantic 2.13.4 → 2.13.5, cryptography 50.0.0 → 50.0.1. Dev/test: psycopg
  3.3.4 → 3.3.5, coverage 7.15.4 → 7.16.0, ruff 0.16.3 → 0.16.7, mypy
  2.3.0 → 2.3.1, pytest-playwright 0.8.0 → 0.9.0; GitHub Actions:
  docker/setup-qemu-action v4.2.0 → v4.3.0. No application code changed — this
  keeps the published image on current upstream fixes. (#114–#118, #120–#124)

---

## [2.8.0] — 2026-09-19

### Added

- **Per-key sync exclusions — keep a replica's own local DNS through a config
  sync.** A teleporter import with *Configuration settings* ticked replaces the
  whole of a replica's `pihole.toml`, so anything host-specific on that Pi — its
  local DNS records, its CNAMEs, its upstreams, its DHCP range — was silently
  replaced by the master's copy. Until now the only way to protect them was to
  untick *Configuration settings* entirely, which also stopped every other
  setting syncing. Settings → Pi-hole Sync now has a **"Keep each replica's own
  copy of:"** list under that checkbox, with presets for local DNS records
  (`dns.hosts`), local CNAME records (`dns.cnameRecords`), upstream DNS servers
  (`dns.upstreams`), conditional forwarding (`dns.revServers`), interface and
  listening mode, and DHCP server settings — plus a free-text field for any
  other dotted `pihole.toml` key.

  Pi-hole's teleporter API is all-or-nothing on config, so MyPi brackets the
  import: it snapshots the pinned keys off each replica via `GET /api/config`
  *before* importing, then writes them back with `PATCH /api/config`, which
  only touches the keys it is given. A read-back then verifies the values
  actually stuck. If the snapshot can't be read, that replica's import is
  skipped rather than run blind — the import is the point of no return, and a
  key we failed to capture would be gone for good. If FTL rejects the batch
  write (one read-only or `FTLCONF_`-forced item is enough), the restore falls
  back to one key at a time so a single bad key can't cost the rest. Each
  replica's sync-result row reports how many keys it kept.

  Stored per site in `app_settings` alongside the rest of the sync schedule,
  and exposed as `config_exclusions` on `POST /api/sync` and
  `PUT /api/sync/schedule` (and their `/api/sites/{slug}/...` variants).
  Omitting the field means "use the site's saved list", so an older client or
  the iOS app can't silently unpin a replica's keys; an explicit `[]` clears
  them.

---

## [2.7.2] — 2026-08-31

### Security

- **Dependency sweep (14 Dependabot PRs, batched):** fastapi 0.139.2 → 0.141.1,
  starlette floor >=1.3.1 → >=1.6.0 (picks up the 1.5.1 `FileResponse` Range
  hardening — inverted single-byte ranges rejected, 100-range cap), uvicorn
  0.51.0 → 0.52.3, sqlalchemy 2.0.51 → 2.0.52, alembic 1.18.5 → 1.19.1,
  pydantic-settings 2.14.2 → 2.15.0, cryptography 49.0.0 → 50.0.0,
  testcontainers 4.14.2 → 4.15.0, coverage 7.15.2 → 7.15.4, ruff
  0.15.22 → 0.16.3; GitHub Actions: checkout v7.0.0 → v7.0.1, setup-python
  v6 → v7, docker/login-action v4.4.0 → v4.6.0, docker/setup-buildx-action
  v4.2.0 → v4.3.0. (#92, #93, #96, #99, #100, #104, #106–#113)
- **Rate-limited the live-search endpoints** (`/api/stats/blocked-by-list` and
  `/api/domains/blocklists/{domain}`, global + per-site) at 30/minute. Both fan
  requests out to the master Pi-hole's `/api/search` (blocked-by-list up to 30
  concurrently on a cache miss, and an arbitrary `since` value mints a fresh
  cache key per request), so an authenticated client could previously hammer
  the master without bound. Post-2.6.0-review hardening; mutations were already
  limited.

### Fixed

- **Adlist mirror: overlong Pi-hole comment aborted the whole sync.** Pi-hole
  doesn't bound the adlist `comment` field, but our `pihole_lists.comment`
  column is 512 chars — a longer comment raised on insert and killed that
  instance's entire list sync. Now truncated like `address` already was.
- **Adlist mirror: a DB write failure in one instance no longer escapes the
  scheduler job.** The per-instance error isolation only covered the Pi-hole
  API calls, not the database write — contradicting the collector's own
  isolation rule. DB errors are now caught and logged per instance too.

---

## [2.7.1] — 2026-07-21

### Changed

- **List names now come from the Pi-hole adlist *comment*** (the short name you
  set in the list config) everywhere they're shown — the which-list drill-down,
  the "Blocked by list" card, and the new "Blocked by adlist" line in the manage
  modal — falling back to a URL-derived label when a list has no comment.
- **Manage-domain modal now names the blocking adlist(s).** Opening the shield
  modal fetches the live `/api/search` attribution alongside the deny/allow
  status, so a gravity-blocked domain shows *which* list caught it (with a
  security-feed badge), not just "blocked by an adlist".
- **Which-list drill-down card is wider and no longer truncates list names** —
  full names and source URLs wrap instead of being clipped.

---

## [2.7.0] — 2026-07-21

### Fixed

- **Manage-domain shield button returned HTTP 500 on every click (multi-site).**
  The domain-status endpoint resolved "the master" with `scalar_one_or_none()`
  over `is_master AND is_active`; with a master per site that returns several
  rows → `MultipleResultsFound` → unhandled 500. Domain management is now
  **site-scoped** (`/api/sites/{slug}/domains/...`), and the retained global
  routes aggregate the status read across all masters instead of crashing.

### Added

- **"Which list blocked this?" drill-down.** Click a blocked domain — in the
  query log or the Top Blocked table (new list icon) — to see the adlist(s) that
  block it: real list name, source URL, security-feed flag, and the in-window
  block count. Attribution is resolved **live** via Pi-hole's `/api/search`,
  because Pi-hole's per-query `list_id` does not attribute gravity blocks (it is
  null/negative for them), so the previous `list_id` join could never resolve a
  name.
- **Per-site domain management.** Block/allow now applies to the site you're
  viewing; the confirmation reminds you that other sites are unaffected and links
  to them. The all-sites pages keep fleet-wide behavior.

### Changed

- **"Blocked by list" card now shows real list names and counts.** Reworked to
  attribute the busiest blocked domains through the same live `/api/search`
  instead of the broken per-query `list_id` join, so it no longer collapses into
  a single "Other / unclassified" bucket. Results are cached per scope to bound
  the number of searches sent to the master (the dashboard refreshes every 60 s).

---

## [2.6.0] — 2026-07-21

### Added

- **"Blocked by list" dashboard breakdown.** A new card on the dashboard ranks
  the window's gravity blocks by the source adlist that caught them, so you can
  see *which* blocklist is doing the work — and, crucially, tell malware/phishing
  blocks apart from ad/tracker noise. Lists in a designated **security group**
  are flagged with a red "threat" badge.
  - **Why a group, not per-list tagging:** common blocklists (HaGeZi Pro,
    StevenBlack) are *combined* ad+malware lists, so a whole list can't be
    cleanly labelled "security". Instead, create a Pi-hole group (default name
    `security`) and assign dedicated threat feeds (e.g. HaGeZi TIF, URLhaus) to
    it; a block attributed to any list in that group is shown as a threat.
  - **New data:** `query_logs.list_id` captures Pi-hole v6's per-query `list_id`
    (the adlist for gravity blocks); a new `pihole_lists` table mirrors each
    instance's `/api/lists` (block-type adlists), with `is_security` computed
    from group membership by a slow background sync job
    (`list_sync_interval_minutes`, default 15). No backfill — the breakdown
    fills forward as new queries are polled.
  - **New endpoint:** `GET /api/stats/blocked-by-list` (and the per-site
    `/api/sites/{slug}/stats/blocked-by-list`). Additive only — existing
    responses are unchanged, so the iOS app is unaffected.
  - **New setting:** `SECURITY_GROUP_NAME` (default `security`, matched
    case-insensitively; blank disables the threat flag).

---

## [2.5.3] — 2026-07-17

### Documentation

- **Readability & comment sweep across the whole `app/` package.** A structured review pass judged the codebase for a non-specialist reader (an IT generalist, not a career programmer) and filled the gaps in explanatory comments and docstrings. No runtime behaviour changed — every edit is a comment or docstring except one pure rename (see below). Highlights:
  - **VIP flapping algorithm (`collector/vip.py`)** now opens with a plain-English preamble defining what a VIP is, what "flapping" was, and the v2.5.2 fix (traffic *share* vs. did-it-serve), plus inline explanations of the dominance arithmetic and the three-part transfer-confirm gate.
  - **Jargon defined once at first use:** `SID` (Pi-hole session token), `jti` (JWT id used for logout revocation), `slug` (URL-safe short name), and `watermark` (timestamp of the newest query already stored).
  - **Database models** (`models/pihole.py`, `site.py`, `settings.py`, `user.py`) gained class docstrings describing what one row of each table represents in business terms.
  - **Module and route docstrings** added across `main.py`, `auth.py`, `config.py`, `database.py`, the `api/` routers (notably the dense `count(case(...))` stats aggregation and the query-log pagination), the service layer, and the `schemas/` response models.
  - Also corrected the README version badge, which had been left at 2.5.1 through the 2.5.2 release.

### Changed

- `auth.require_mutation` now names its dependency parameter `user` instead of `_` (it is returned, so the throwaway-underscore convention was misleading). Pure rename — no behaviour change; all call sites use `Depends(require_mutation)` and are unaffected.

---

## [2.5.2] — 2026-07-14

### Fixed

- **Phantom VIP transfer flapping.** The per-site VIP detector (`collector/vip.py`) decided the active node from a *binary* "did this node's query counter advance at all this poll?" signal, gated by a streak of consecutive advancing polls. That assumed the standby sits idle while the master holds the VIP — but in deployments where a standby's real IP is configured as a client's secondary resolver (or it just answers its own OS lookups), the standby advances every poll too. Both nodes then carried permanent advance streaks, so a **single** idle poll on the real VIP holder (a TLS blip, a circuit-breaker skip, a quiet 60-second window) instantly handed the "active" label to the chattering standby, and it bounced back a poll later — producing a stream of `VIP transfer … pihole1 → pihole3` / `pihole3 → pihole1` alerts while keepalived never actually moved the VIP. Observed at the WTR site: `pihole1` steadily served ~5–10× the traffic of `pihole3` (which held the VIP the whole time), yet the two nodes' active label ping-ponged.

  The active node is now determined by **query-volume dominance**: each poll the detector attributes per-node query deltas (`dns_queries_today`) and finds which node served the majority share (`_VIP_DOMINANCE_SHARE`, 55%) of the cluster's traffic. A transfer is confirmed only once a *different* node holds that majority for `_VIP_TRANSFER_CONFIRM_POLLS` (5) consecutive polls, so an incumbent blip momentarily hands the lead to a standby but the streak resets the instant the incumbent serves the majority again — it never reaches the gate. A genuine keepalived failover (master drops to ~0, standby takes over the traffic) still fires correctly. The group-stall detector (whole VIP dead) is unchanged.

### Tests

- New regression test `test_vip_no_flap_when_standby_carries_residual_traffic` reproduces the residual-standby-traffic + incumbent-blip case and asserts the active node never leaves the real VIP holder. The two existing transfer tests now drive real query volumes rather than the binary advance flag.

---

## [2.5.1] — 2026-07-13

### Post-audit hardening sweep (2026-07-13 external review follow-ups)

Six small security items from the July 2026 external (Grok) review pass, plus the week's Dependabot batch. Nothing here is a response to an actual vulnerability report — all are defense-in-depth or hygiene.

**Security:**
- **Subresource Integrity on every CDN asset.** All jsDelivr `<script>`/`<link>` tags (Bootstrap 5.3.3, Bootstrap Icons 1.11.3, Chart.js 4.4.4, Swagger UI) now carry `integrity="sha384-…" crossorigin="anonymous"`, so a compromised CDN or package can no longer execute in the app — previously the CSP whitelisted the whole `cdn.jsdelivr.net` origin with nothing pinning the content. Swagger UI pinned from the floating `@5` tag to `@5.32.8` (a floating tag can't carry a stable SRI hash). Self-hosting the assets remains the stretch goal that would drop the CDN origin from the CSP entirely.
- **python-jose → PyJWT 2.13.0.** Only HMAC-family encode/decode was ever used; PyJWT is the actively-maintained standard for that. Drops a semi-maintained dependency (and its bundled ECDSA/JWE surface) from the tree. Same HS256/384/512 allow-list on both encode and decode; `alg=none` and wrong-signature tokens still rejected (covered by existing tests).
- **`/logout` is now POST-only.** It revokes the session JTI, and `SameSite=Lax` cookies accompany cross-site *top-level GET navigations* — so as a GET route, any page could forcibly log a user out via a plain link. The sidebar logout link became a form button (`#logout-btn`). GET `/logout` now returns 405.
- **Body-size cap now covers chunked uploads.** The 1 MiB limit only inspected `Content-Length`, which a `Transfer-Encoding: chunked` request simply doesn't send. The middleware was rewritten as pure ASGI (BaseHTTPMiddleware wraps downstream `receive()` in an anyio task group, which mangles the 413 into a generic 400) and now counts streamed bytes, cutting the request off with a clean 413 once the cap is crossed.
- **Lockout timing oracle closed.** The locked-account branch on both login paths returned before any bcrypt call, answering measurably faster than a wrong password — confirming to a prober that a username exists and is locked. Both branches now burn a dummy bcrypt verify (`equalize_login_timing()`) before rejecting.
- **Encryption-at-rest honesty.** When `ENCRYPTION_KEY` is unset, the auto-generated Fernet key is stored in `app_settings` — the same database (and every backup) as the ciphertext it protects, so a DB dump contains both. New `scripts/rotate_encryption_key.py` generates a fresh key, re-encrypts Pi-hole passwords + Pushover creds in one transaction, deletes the DB copy of the key, and prints the value to pin in `.env`. The app now warns on **every** startup while the key is DB-sourced (was: one INFO line), and the README documents the threat model plainly.

**Dependencies (Dependabot batch):**
- uvicorn 0.50.0 → 0.51.0 (#86)
- coverage 7.15.0 → 7.15.1 (#85)

**Tests:**
- New: chunked-body 413 (`test_middleware.py`), GET-`/logout`-returns-405 (`test_web_ui.py`), rotation-script round-trip incl. legacy-plaintext Pushover fields and undecryptable-password blanking (`test_encryption_key.py`), `equalize_login_timing` smoke (`test_auth.py`).
- Playwright logout flow drives the new `#logout-btn` form instead of navigating to the URL.

---

## [2.5.0] — 2026-07-12

### CSP hardening, part 2: no more `'unsafe-inline'` styles

Closes the style-src half deferred from #84 (v2.4.0 dropped it for scripts). App pages now ship `style-src 'self' https://cdn.jsdelivr.net` — an injected `style` attribute or `<style>` block no longer applies, closing off CSS-based exfiltration/UI-redress tricks on pages that render untrusted DNS data (domain names, client hostnames).

**Changed:**
- **All 29 `style=""` attributes across the 7 templates** replaced with Bootstrap utilities (`d-none`, `w-auto`, `text-decoration-none`) or new value-named utility classes in `dashboard.css` (`fs-65`…`fs-75`, `minw-11`/`minw-13`, `auth-icon`, `chart-holder`, `reserve-line`, `chart-canvas-capped`).
- **All 25 `style=""` occurrences in dashboard.js HTML strings** replaced the same way (`cell-w-200/220`, `badge-instance`, `chart-legend-swatch-*`, `inst-dot`, `site-badge-link`). Dynamic per-instance colors can't become static classes, so emitters now set `data-bg="…"` and a new `applyDataBg()` helper applies it after render via the CSSOM (`el.style.background`), which style-src doesn't govern.
- **Initially-hidden elements** (`#nav-combined-item`, `#site-picker`, `#sync-status-badge`, `#live-icon`) switched from `style="display:none"` to the `d-none` class, and their JS toggles from `el.style.display` to `classList` — CSSOM `display` can't override the class's `!important`.
- **`/docs` and `/redoc` keep `'unsafe-inline'` for styles only** — Swagger UI and ReDoc render themselves with inline styles (long-standing upstream limitation, no nonce hook). Both pages only display our own OpenAPI schema and are off by default (`ENABLE_API_DOCS=false`); `script-src` stays strict there too.
- settings.html: dropped a duplicate `class` attribute on the two version-check `form-check` boxes (the second attribute — `check-highlight` — was dead; browsers honor only the first). Rendered appearance is unchanged.

**Tests:**
- Header regression test now pins `style-src` exactly (no `'unsafe-inline'`) and covers the `/docs`+`/redoc` exception (`tests/integration/test_middleware.py`).
- New Playwright suite `tests/playwright/test_csp.py`: drives `/`, `/queries`, `/settings`, `/combined`, `/login` in a real browser and asserts zero "Content Security Policy" console violations, plus verifies the `data-bg` CSSOM path actually paints the instance color dot. Listener sensitivity was proven with a deliberate violation before trusting the zero.
- Full verification: 399 non-Playwright tests, ruff + mypy clean, all three Playwright suites green (21 + 7 + 1, plus the 3 new CSP tests).

Remaining stretch goal from #84: self-hosting the jsdelivr assets so `script-src`/`style-src` could drop the CDN origin entirely.

---

## [2.4.1] — 2026-07-11

### Collector split: `collector.py` → `app/services/collector/` package (#83)

Closes the last deferred item from the 2026-07-02 audit. Pure structure — no behavior change; every job body, comment, and log message moved verbatim.

**Changed:**
- **`app/services/collector.py` (1054 lines, 6 scheduler jobs) is now a package** with one module per concern: `state.py` (shared per-instance/per-site dicts, `_spawn`, circuit breaker), `instances.py` (DB lookup helpers), `stats.py` (stats poll + offline alerts + stall detection), `vip.py` (VIP transfer/group-stall state machine), `queries.py` (query poll + backfill + `_store_queries`), `versions.py`, `maintenance.py` (retention cleanup, state pruning, shutdown), `scheduling.py` (per-site job registration).
- **`app.services.collector` re-exports the full previous surface**, so `app/main.py` and all existing imports work unchanged. State dicts are re-exported by reference — mutation through the package façade still hits the real state. The façade docstring documents the one rule: `monkeypatch.setattr` must target the owning submodule (`collector.queries._QUERY_POLL_PAGE_SIZE`, `collector.state._spawn`), since rebinding a re-export on the package doesn't reach the implementation.
- Modules that fire notifications call `state._spawn(...)` via attribute lookup (not a from-import) so a patched `_spawn` takes effect everywhere.

**Tests:**
- The 9 `monkeypatch.setattr(collector, ...)` sites migrated to the owning submodules (`collector.queries` for the pagination constants, `collector.state` for `_spawn`); the other ~80 state references work unchanged through the re-exports and were left as-is.
- Full verification: 398 non-Playwright tests, coverage 86.22% (gate 80%), all three Playwright suites (21 + 7 + 1) including the collector E2E suite that drives the real scheduler jobs against the Pi-hole emulator.

---

## [2.4.0] — 2026-07-11

### CSP hardening: no more `'unsafe-inline'` scripts (#84)

Closes the second of the two structure items deferred from the 2026-07-02 audit. The Content-Security-Policy's `script-src` is now `'self' https://cdn.jsdelivr.net` — an injected `<script>` tag or `onclick=` attribute no longer executes anywhere in the app, closing off the classic stored/reflected-XSS execution channel.

**Security:**
- **Dropped `'unsafe-inline'` from `script-src`.** Every inline script and inline handler is gone:
  - ~360 lines of inline `<script>` across 7 templates extracted to static files: `boot.js` (theme pre-paint + multi-site helpers, parser-blocking in `<head>`), `base.js` (sidebar, site picker, sync/version badges), and per-page `pages/{dashboard,combined,queries,settings,docs}.js`.
  - Server data (the current site slug) now reaches the JS via a `<script type="application/json">` island — data the CSP never executes — instead of a Jinja-templated inline script.
  - All 27 inline handler attributes (`onclick=`/`onchange=`/`onsubmit=`/`onkeydown=`) replaced with `addEventListener` wiring in the page scripts; buttons that had no ids got them (`#sync-schedule-save-btn`, `#po-save-btn`, `#session-timeout-save-btn`, …).
  - The 17 `onclick=` strings inside `dashboard.js`-generated markup (query/drill pagination, domain-modal actions, API-key revoke, orphan instance/site removal) now dispatch through delegated document-level listeners keyed on `data-*` attributes — same pattern the drill-row and domain-shield buttons already used.
- `style-src` deliberately keeps `'unsafe-inline'` for now: Bootstrap utility patterns and the templates' style attributes need their own pass. Self-hosting the jsdelivr assets (dropping the CDN from the policy entirely) is the remaining stretch goal.

**Fixed:**
- **Partial-sync badge no longer crashes.** `renderSyncBadge` referenced an undefined `data` variable in the some-replicas-failed branch (`data.master` → `status.master`), so a partial sync threw a `ReferenceError` and left the top-bar badge stale instead of showing "⚠ Synced n/m".

**Tests:**
- New CSP regression assertion: `script-src` must be exactly `'self' https://cdn.jsdelivr.net` — a reintroduced `'unsafe-inline'` fails the integration suite, not a manual review.
- Three Playwright locators updated from `[onclick=...]` selectors to the new button ids.
- Verified with all three Playwright suites (21 + 7 + 1 passing) plus an automated every-page console sweep (login, forced password change, dashboard, query log, settings, combined, docs, and the generated-markup click paths): zero CSP violations, zero page errors.

---

## [2.3.0] — 2026-07-11

### Collector + client correctness fixes and the audit's test-debt paydown

Closes out the 2026-07-02 audit backlog: two real data-loss/reliability bugs fixed, the remaining flagged test gaps covered, and one CI flake root-caused. The two pure-structure items (splitting `collector.py`, dropping CSP `'unsafe-inline'`) are deliberately deferred with concrete plans — tracked as #83 and #84.

**Fixed:**
- **Query polls no longer silently drop rows on bursts over 500/interval.** Pi-hole's `/api/queries` returns newest-first and truncates at `length` — so a burst bigger than one page lost its *oldest* rows, and the watermark advance then skipped them forever. `_poll_queries_for` now paginates backwards through full pages by stepping `until` down to each page's oldest timestamp until the window drains, bounded at 10 pages/tick (5,000 rows) with a loud warning when the cap is hit (a backfill can recover the gap; nothing is dropped silently anymore). Guards against a page-size clump of identical timestamps looping forever. The poll's inlined copy of the storage/dedup logic is gone — it now shares `_store_queries` with the backfill path.
- **Concurrent 401s no longer clobber each other's re-auth.** Stats and queries polls share one `PiholeClient`; when both hit the same session expiry, the race loser reset `self._sid = None` *after* the winner had stored a fresh SID — forcing a second login that burned another slot in Pi-hole's bounded session table and, repeated, walked flap-prone instances into the 429 auth cooldown (a polling blackout). All eight 401-retry sites now go through a compare-and-swap `_reauthenticate(sid_used)` that only invalidates the SID the failed request actually sent; the loser reuses the winner's session. Regression-tested with two racing requests: exactly one `/api/auth` POST.

**Tests (audit test-debt, +33 cases → ~430 total, coverage 84% → ~86%):**
- **Lifespan encryption-key path** (`_ensure_encryption_key`) — explicit-key validation (including the startup-abort on a bad Fernet key), DB restore, and first-boot generate-and-persist. Previously zero coverage on the path that guards every stored Pi-hole password.
- **SSE live-query stream route** — real streaming tests via a direct-ASGI harness (httpx's test transport buffers infinite responses, so the route was untestable the obvious way — the harness drives `app(scope, receive, send)` and still exercises routing/middleware/auth): open+tick frames, per-site isolation, keepalive comments, subscriber-cap error frame, and disconnect cleanup.
- **`run_sync` partial failure** — one replica down doesn't abort the healthy broadcast: overall state `error` with per-instance success/error results, and the Pushover sync-failure alert fires with the failing replica named. Also: a failed master export never fans out to replicas.
- **Query-filter tests de-vacuoused** — the old assertions passed even with filters ignored (shape/`>=1` checks). Now: exact seeded counts per filter, complement checks (`blocked=false` → the other 33), sort tests that require multiple distinct values, and a second seeded site proving per-site endpoints exclude foreign rows.
- **Version-check re-entrancy + unparseable-version guards** (rounding out the 2.1.3 work; `version_check.py` and `pihole_version_check.compute_update_available` both at 100%).

**CI:**
- **Root-caused the twice-flaked `test_sync_schedule_save_persists` ui-test** (2026-06-27, 2026-07-02): the settings page's async schedule loader could resolve *after* the test had filled the form, reverting it to defaults before save — the save then "succeeded" with the wrong payload. The test now waits for the schedule GET to resolve before touching the form, and asserts on the PUT response instead of a 2-second CSS-class window.

**Deferred (tracked):**
- #83 — split `collector.py` (1,054 lines, 6 jobs) into a package. Structure-only, ~90 test references to module state; wrong to bundle with behavior changes.
- #84 — drop CSP `'unsafe-inline'` for `script-src`: ~360 inline script lines + ~44 inline handlers (including JS-generated markup) need extraction to static files with event delegation; needs the full Playwright matrix for confidence.

---

## [2.2.0] — 2026-07-11

### Multi-arch image, lint/type tooling, CI ergonomics — the 2026-07-02 audit's tooling batch

**Added:**
- **The Docker image now builds for linux/arm64 as well as linux/amd64.** The README has advertised arm64 since 2.0 but the publish workflow only ever built amd64 — on a Raspberry Pi (the natural home for a Pi-hole companion), `docker pull` either failed or ran amd64 under emulation. `docker-publish.yml` now sets up QEMU and passes `platforms: linux/amd64,linux/arm64`. The arm64 image was built and smoke-tested locally (app imports, all wheels resolve — no source compiles).
- **ruff + mypy, wired into CI.** New `pyproject.toml` with a moderate ruff profile (defaults + import-sorting, bugbear, pyupgrade, simplify; B008 ignored — FastAPI's `Depends()` idiom) and a lenient-baseline mypy (`check_untyped_defs`, no blanket strictness). A new `lint` job in `test.yml` runs both on every push/PR. Both are pinned in `requirements-dev.txt` (ruff 0.15.21, mypy 2.2.0). `.python-version` (3.14) added for uv/pyenv.
- The initial lint/type sweep that makes both pass clean: ~250 mechanical fixes (import sorting, `X | Y` unions, `datetime.UTC`, unused imports) plus a few real ones — 9 API handlers now chain `raise ... from exc` so internal tracebacks keep their cause; SQLAlchemy forward-refs in models resolved under `TYPE_CHECKING`; two intentionally-typed `# type: ignore`s (pydantic-settings' env-driven `Settings()`, slowapi's handler signature), each with a justification comment.

**Fixed:**
- **Pi-hole "update available" flags now compare versions numerically, not as strings.** `compute_update_available` treated any difference as an available update, so an instance running *newer* than the cached latest (stale cache mid-release, beta builds) was flagged, and orderings like `6.9` vs `6.10` were wrong in the string domain. Now parses to numeric tuples (`v`-prefix and pre-release suffixes stripped), flags only `installed < latest`, and falls back to plain inequality for unparseable `vDev` builds. The old test that enshrined string comparison is replaced with numeric-ordering, newer-than-latest, and vDev-fallback cases.
- `tests/playwright_sync` invoked the bare `alembic` binary (same portability bug fixed for `tests/migration` in 2.1.2) — now `sys.executable -m alembic`.

**Removed:**
- **Dead "Global Search" UI** (~163 lines): a search modal in `base.html` and its `openSearch`/`runSearch`/pagination JS in `dashboard.js` that nothing ever invoked — no button, no shortcut, no route. Verified reference-free before removal; the Query Log page is the real search surface.

**CI:**
- Workflows gained pip caching (`setup-python` `cache: pip`), `timeout-minutes` on every job (10 lint / 20 pytest / 30 playwright / 45 publish — the arm64 leg runs under QEMU), and concurrency groups: test/ui runs are superseded by newer pushes to the same branch; publishes queue instead of cancelling so a half-pushed multi-arch manifest can't be aborted.

---

## [2.1.3] — 2026-07-11

### Dependency sweep (#74–#82) + coverage-floor raise to 80%

Routine Dependabot sweep — all nine open PRs reviewed (release notes + CI green on each) and landed together. No advisories against any of the pinned versions this round. Alongside it, the 2.1.2 audit's "raise the coverage floor" follow-up ships: new tests for the per-site sync API and version-check persistence, and the CI gate moves 75% → 80%.

**Runtime (`requirements.txt`):**
- fastapi 0.138.1 → 0.139.0 (#80) — adds `app.frontend()` dependency support; nothing MyPi uses changes.
- uvicorn 0.49.0 → 0.50.0 (#82) — startup failures now exit with a dedicated code 3 instead of a mix of 0/1/3, which makes the container restart policy fire reliably on a bad boot. The `--ws auto` default changed to `websockets-sansio`, but MyPi has no WebSocket endpoints. `ProxyHeadersMiddleware` (we run `--proxy-headers`) now memoizes trusted-host checks — behavior verified by the middleware tests.
- apscheduler 3.11.2 → 3.11.3 (#74) — fixes sub-minute interval jobs stalling across a DST spring-forward gap; directly relevant to our poll loops (queries every 10 s).
- alembic 1.18.4 → 1.18.5 (#75) — bugfix release (merge `--splice`, autogenerate rendering).

**Dev (`requirements-dev.txt`):**
- coverage 7.14.3 → 7.15.0 (#81) — LCOV/excluded-function fix; one flaky playwright run on the PR passed on re-run.

**CI (GitHub Actions, `docker-publish.yml`):**
- docker/setup-buildx-action 4.1.0 → 4.2.0 (#76)
- docker/build-push-action 7.2.0 → 7.3.0 (#77)
- docker/metadata-action 6.1.0 → 6.2.0 (#78)
- docker/login-action 4.2.0 → 4.4.0 (#79)

**Tests / coverage (audit follow-up):**
- **Per-site sync API now has coverage.** The entire `/api/sites/{slug}/sync/*` router (status, schedule round-trip, trigger) plus the legacy `POST /api/sync` happy path were untested. New tests cover: trigger passes the right toggles and `site_id` to `run_sync`, the 409 "already running" guard is scoped per site (Main mid-sync doesn't block Cabin), schedule persistence failure returns 500, read-only API keys are rejected on the per-site mutation routes, and unknown slugs 404.
- **`version_check.load_settings` (restart persistence) now tested** — restores enabled/latest/checked-at from the DB row, tolerates a missing row and malformed JSON, plus the `check_now` re-entrancy guard and unparseable-version handling. `version_check.py` is now at 100%.
- **CI coverage floor raised 75% → 80%** (`test.yml`); suite is now 379 non-playwright cases at ~84%.
- README refreshed to match (version badge, suite size, floor).

---

## [2.1.2] — 2026-07-02

### Correctness + security patch from a full-repo audit

A four-track audit (services, API/auth, test suite, infra/docs) surfaced two high-severity issues and several smaller ones; this release fixes the confirmed-and-verified batch. Larger items (lint/type tooling, multi-arch image, test-debt paydown) are queued for 2.2.0.

**Fixed:**
- **Removing a site from `pihole_instances.yml` no longer crashes startup.** The orphan-site deactivation path lazy-loaded `Site.instances` inside the async session, raising `sqlalchemy.exc.MissingGreenlet` before the commit — since config sync runs in the FastAPI lifespan, the container failed to boot until the site was restored to the YAML. The orphan query now eager-loads instances (`selectinload`). Reproduced with a live Postgres test before the fix; that repro ships as a regression test (`test_removed_site_deactivates_site_and_instances`).
- **Web `POST /change-password` form now carries the same guards as its JSON twin** (`/api/auth/change-password`): a `5/minute` rate limit and a read-only API-key rejection (403). Previously a read-only key could change the account password through the form route, and `current_password` guesses were unthrottled.
- **A single failed iteration no longer silently kills a site's scheduled sync.** `_scheduled_loop` had no exception guard and was spawned without done-callback logging, so e.g. losing the "sync already in progress" race to a user-triggered sync killed the loop task with zero log output until restart. Iterations are now wrapped in `try/except` with `logger.exception`, and the loop retries at the next interval. Cancellation (schedule reconfigure) still propagates.
- **Config-sync completion log** counted active sites wrong (`len(yaml_sites) - len(db_orphans)` over disjoint sets); now reports the true count.

**Docs / examples:**
- `.env.example` set `QUERIES_POLL_INTERVAL=300` while the documented and shipped default is `10` — copying the example silently slowed query polling 30×. Now `10`.
- README: version badge un-stuck (2.1.0 → current); the documented `POST/DELETE /api/domains/block` endpoints never existed — replaced with the real routes (`/api/domains/{status,deny,allow}`); stale test-count/coverage figures refreshed (suite is ~390 cases at ~83% coverage, not 337 at 76.41%).
- CHANGELOG now keeps an `[Unreleased]` section (Keep a Changelog convention).

**Tests:**
- Migration-suite portability: `tests/migration` invoked the bare `alembic` binary and failed on any runner without the venv on PATH; now `sys.executable -m alembic`.
- New regression test for whole-site removal (the startup-crash path had zero coverage — existing orphan tests only covered removed instances).

---

## [2.1.1] — 2026-06-27

### Security-focused dependency sweep (#68–#73) + Pi-hole/CVE re-review

Routine Dependabot sweep, landed alongside a fresh review of (a) CVEs against every pinned dependency and (b) Pi-hole v6 releases newer than our last-verified baseline. One real advisory fix and one defensive pin.

**Security:**
- **pydantic-settings 2.14.1 → 2.14.2 (#72)** — fixes GHSA-4xgf-cpjx-pc3j: `NestedSecretsSettingsSource` with `secrets_nested_subdir=True` followed symlinks out of `secrets_dir` (out-of-tree read + size-cap bypass). Low exposure for MyPi (we don't use nested secrets) but it's the patch, so it's in.
- **Pinned an explicit `starlette>=1.3.1` floor** — starlette is only a transitive dep of fastapi (`>=0.46.0`, no ceiling), so a resolve could previously land on a version exposed to CVE-2026-54283 (urlencoded form-size limits silently ignored → DoS) or the earlier multipart/Range DoS issues. A fresh install already resolves clean; the pin makes that guaranteed.

**Runtime (`requirements.txt`):**
- fastapi 0.137.0 → 0.138.1 (#71 — Dependabot rebased to 0.138.1, the current latest)
- sqlalchemy 2.0.50 → 2.0.51 (#69)
- pydantic-settings 2.14.1 → 2.14.2 (#72, see above)

**Dev (`requirements-dev.txt`):**
- pytest 9.1.0 → 9.1.1 (#73)
- coverage 7.14.1 → 7.14.3 (#70 — Dependabot rebased to 7.14.3)

**CI (GitHub Actions):**
- actions/checkout 6.0.3 → 7.0.0 (#68)

**Pi-hole compatibility (no code change):** re-reviewed against the current stack — **Core v6.4.2 / Web v6.5.1 / FTL v6.6.2**. The v6 HTTP API auth/session flow and response schemas MyPi depends on are unchanged. FTL v6.6.1 fixed a High-severity unauthenticated session-hijack race (CVE-2026-44693) and a `dns.interface` newline-injection RCE (CVE-2026-39849); both are server-side, but reinforce recommending FTL ≥ 6.6.2 on target instances — which our existing version-drift guard already nudges operators toward.

---

## [2.1.0] — 2026-06-15

### Sync hardening (nebula-sync re-review) + dependency sweep

Re-checked [lovelaze/nebula-sync](https://github.com/lovelaze/nebula-sync) — the project our Pi-hole v6 teleporter sync is derived from — against its latest releases and open issues, and pulled in two protocol improvements.

**Sync:**
- **`app_sudo` 403 guidance** — when a replica returns `HTTP 403` on `POST /api/teleporter`, MyPi now logs the exact remedy (enable `webserver.api.app_sudo`, or use the main web password) and surfaces a clear error in the sync-result UI instead of an opaque httpx status. Pi-hole v6 forbids teleporter import for sessions opened with an *application* password unless `app_sudo` is set. (Mirrors nebula-sync #253.)
- **FTL version-drift warning** — before broadcasting, MyPi compares each replica's FTL `major.minor` series against the master's (using the already-collected version data, no extra round-trips) and warns in the logs when they differ, since the teleporter archive is FTL-versioned and cross-series imports can be rejected. Non-fatal: a one-patch lag during a rolling upgrade does not block the sync. (nebula-sync #223 blocks outright; we warn and proceed.)

**Runtime (`requirements.txt`):**
- fastapi 0.136.3 → 0.137.0 (#66)
- cryptography 48.0.0 → 49.0.0 (#65)
- slowapi 0.1.9 → 0.1.10 (#67)

**Dev (`requirements-dev.txt`):**
- pytest 9.0.3 → 9.1.0 (#64)

**Docs:**
- README Pi-hole Sync section documents the `app_sudo` 403 fix, the ZIP-validation/version-drift safeguards, and credits nebula-sync as the protocol reference.

---

## [2.0.12] — 2026-06-12

### Dependency bumps + admin-login doc fix

Routine Dependabot sweep merged after 2.0.11 (#61–#63), plus a docs correction.

**Runtime (`requirements.txt`):**
- uvicorn 0.48.0 → 0.49.0
- python-multipart 0.0.30 → 0.0.32

**CI (GitHub Actions):**
- actions/checkout 6.0.2 → 6.0.3

**Docs:**
- Corrected the initial-admin-login instructions: the first-run admin password has been randomly generated since 2.0.4, not the literal `changeme`.

---

## [2.0.11] — 2026-06-03

### Dependency bumps + license-holder update

Routine Dependabot sweep merged after 2.0.10 (#57–#60), plus a license update.

**Runtime (`requirements.txt`):**
- python-multipart 0.0.29 → 0.0.30

**Dev (`requirements-dev.txt`):**
- coverage 7.14.0 → 7.14.1
- pytest-asyncio 1.3.0 → 1.4.0

**CI (GitHub Actions):**
- docker/build-push-action 7.1.0 → 7.2.0

**Other:**
- `LICENSE` copyright holder → **TIA Partners, LLC** (was "Theo James"), aligning the repo with the legal entity that owns MyPi.

---

## [2.0.10] — 2026-05-25

### Dependency wave — runtime, dev, and CI all brought to current

Cleared the backlog of 15 open Dependabot PRs (#41–#52, #54–#56) and pushed
every dependency to the latest stable release — in several cases past the
version Dependabot had proposed, since newer patches/minors shipped after its
last run on 2026-05-11.

**Runtime (`requirements.txt`):**
- fastapi 0.136.1 → 0.136.3
- uvicorn 0.46.0 → 0.48.0
- sqlalchemy 2.0.49 → 2.0.50
- pydantic 2.13.3 → 2.13.4
- pydantic-settings 2.14.0 → 2.14.1
- python-multipart 0.0.27 → 0.0.29 (Dependabot #51 only reached 0.0.28)
- cryptography 47.0.0 → 48.0.0

**Dev (`requirements-dev.txt`):**
- pytest 8.4.0 → 9.0.3 (major)
- pytest-asyncio 0.26.0 → 1.3.0 (major; pytest.ini already declares
  `asyncio_mode = auto` plus both loop-scope settings the 1.x line requires,
  so no config change was needed)
- testcontainers 4.7.2 → 4.14.2
- psycopg 3.2.13 → 3.3.4
- respx 0.22.0 → 0.23.1
- pytest-cov 6.0.0 → 7.1.0
- coverage 7.6.10 → 7.14.0
- pytest-playwright 0.7.2 → 0.8.0

**CI (GitHub Actions):**
- docker/login-action v4.1.0 → v4.2.0
- docker/metadata-action v6.0.0 → v6.1.0
- docker/setup-buildx-action v4.0.0 → v4.1.0
- actions/setup-python v5 → v6
- actions/upload-artifact v4 → v7

Validated locally before release: the full non-playwright suite (352 tests)
passes against the upgraded stack in a `python:3.14-slim` container with a real
`postgres:18-alpine` testcontainer. The playwright UI suites are validated by
the `ui-tests` workflow in CI. No app behaviour change, no DB migration, no
config change.

Also closes the stale tracking issue #53 ("Dependabot wave 2: deferred —
1.11.0 not yet cut"); that wave was already absorbed into the 2.0.x line, and
this release supersedes the remaining open PRs it referenced.

---

## [2.0.9] — 2026-05-09

### Restore Query Types doughnut, this time sized to fill the panel

The 2.0.8 stacked-bar replacement read poorly per user feedback — restored the doughnut. Root cause of the original 2.0.8 problem (tiny chart) was the canvas's hardcoded `max-height:220px` plus Chart.js's default `maintainAspectRatio: true`, which clamped the doughnut to a 220px square inside a ~360px-tall card.

Fix: wrap the canvas in a flex-grow container with `position: relative` and `min-height: 280px`, set `maintainAspectRatio: false` on the Chart.js options so the doughnut fills the container in both dimensions. Result is a much larger, slightly oval-when-narrow doughnut that scales fluidly across desktop and mobile widths. Also added a percentage to the tooltip (e.g. "Forwarded: 45,231 (52.4%)") since the bigger chart begs for richer hover detail. Cutout reduced from 65% → 60% for a slightly chunkier ring at the new size.

No DB migration, no config change.

---

## [2.0.8] — 2026-05-09

### Replace tiny Query Types doughnut with stacked bar + count list

The Query Types panel on the dashboard rendered a doughnut capped at `max-height:220px`, which Chart.js rendered as a 220×220 square inside a ~360px-tall card — leaving roughly 75% of the panel as empty halo. Hardcoded canvas height + Chart.js's default square aspect for doughnuts meant the chart couldn't grow to use the available space.

Replaced the doughnut with a 100%-stacked horizontal bar plus a per-category count + percent list (Forwarded / Cached / Blocked / Other). Pure HTML + CSS — no Chart.js for this panel, which scales fluidly across desktop and mobile widths and reads cleanly at small sizes. Magnitudes are still visible at a glance from the bar, while exact counts are surfaced in the list beneath. Hover tooltips on each bar segment show count + percent. Empty-state (zero queries today) renders an empty bar and a "0 / 0%" list rather than a broken chart.

`renderTypeChart` is a no-op when neither `#typeBar` nor `#typeList` exists, mirroring the previous canvas-existence guard. Removed the unused `typeChart` global and the per-render `Chart.destroy()` cycle.

No DB migration, no config change, no API change.

---

## [2.0.7] — 2026-05-09

### Surface Pi-hole's response body on teleporter-import 400s

When `POST /api/teleporter` to a replica returns 4xx, `resp.raise_for_status()` only logs the URL and status code — Pi-hole's JSON error body (which names the actual reason: locked gravity DB, schema mismatch, missing field, bad zip, etc.) was discarded. Diagnosing recurring 400s on a single replica required SSH'ing to the box and tailing `FTL.log`.

`post_teleporter` now logs Pi-hole's response body at ERROR before raising on any 4xx/5xx (after the 401 re-auth retry, so transient auth misses don't spam the log). Body is truncated to 1000 chars, with `<empty body>` when Pi-hole returns nothing. Failure is still raised — this is logging only, no behavior change to the sync flow.

No DB migration, no config change.

---

## [2.0.6] — 2026-05-06

### Brute-force lockout + iOS-prep `/api/auth/me` scope flag

Closes the brute-force item from Grok's v2.0.5 review (the only remaining medium-priority security gap from that pass) and adds the small iOS-side affordance the SwiftUI client will need at first launch.

- **Per-user login lockout.** After `LOGIN_LOCKOUT_THRESHOLD` consecutive failed logins for a given username (default 5), the account is locked for `LOGIN_LOCKOUT_MINUTES` (default 15). The lockout response is byte-identical to a wrong-password response, so an attacker can't tell whether they've successfully locked an account vs. just guessed wrong. A successful login resets the counter and clears any pending lockout. SlowAPI's per-IP rate limit is fine on a LAN but trivial to sidestep behind NAT or any reverse proxy that aggregates clients into one source IP — this lockout closes that gap. Set the threshold to 0 to disable.
- **`/api/auth/me` now returns `is_read_only`.** The flag is `True` iff the request was authenticated with a read-only API key (and `False` for password / cookie / JWT auth). Lets iOS / automation clients render mutation actions appropriately at first launch instead of discovering their scope via 403 responses on every Block / Sync click.
- **DB migration 0017** adds `failed_login_count INT NOT NULL DEFAULT 0` and `failed_login_lockout_until TIMESTAMPTZ NULL` to the `users` table. Backfills on existing installs with sensible defaults; downgrade drops both columns.
- **Test coverage.**
  - `tests/integration/test_login_lockout.py` — six tests covering: counter increments on failure, threshold-trip stamps lockout, locked account rejects correct password, lockout response doesn't leak state, success mid-streak resets the counter, expired lockout window auto-clears, unknown-username attempts don't pollute other users' counters.
  - `tests/integration/test_api_key.py` — extended to assert `/api/auth/me` returns `is_read_only=True` for read-only keys, `False` for full keys, `False` for password auth.
  - New Playwright suite `tests/playwright/test_settings_mutations.py` covering sync schedule save+reload, session timeout save+reload, API key create (with raw-key authentication round-trip), API key revoke (table updates + revoked key stops authenticating), poll interval save+reload.
  - Truncate `api_keys` + `revoked_tokens` in the seeded-DB suite's `db_reset_data` fixture so duplicate-name creates don't fail across the new API-key tests.

No config change required for existing installs (defaults applied automatically).

---

## [2.0.5] — 2026-05-04

### Security & connection-management hardening — wave 3 of 3
Closes the remaining items from the 2.0.2 review plus the YAML-perms note from Grok's pass.

- **SSE subscriber cap.** `query_stream._MAX_SUBSCRIBERS = 50`. Once reached, `subscribe()` raises `SubscriberLimitReached` and the SSE route emits an `event: error` so clients fall back to polling instead of leaking file descriptors and asyncio task slots.
- **Body-size limit middleware.** Requests with `Content-Length > 1 MiB` are rejected with HTTP 413. Inbound bodies in MyPi are all small JSON forms; teleporter ZIPs are master→replica (outbound). Defense-in-depth even when no reverse proxy caps body size.
- **Right-sized DB pool.** `pool_size=10, max_overflow=5` (was 20+10). For an in-process app polling ~10 instances, peak in-flight sessions stay in single digits — 30 connections per worker was needlessly burning Postgres slots.
- **Skip redundant `save_sid` round-trips.** `client_manager` caches the last-persisted SID per instance; `save_sid()` short-circuits when it matches, eliminating a SELECT per successful poll. Cuts roughly N×60 SELECTs/hour where N is the active-instance count.
- **Cleaner scheduler shutdown.** Lifespan now `scheduler.pause()` → `await asyncio.sleep(2)` → `scheduler.shutdown(wait=False)` so in-flight scheduler jobs get a small grace window before client + engine teardown. Avoids the race where a poll mid-flight errored against a disposed engine on container restart.
- **YAML-perms warning.** `load_site_configs` warns when `pihole_instances.yml` has any group/other read or write bits set. The file holds plaintext Pi-hole admin passwords; the warning prompts operators to `chmod 600` it.
- **Loud-fail on YAML parse error (closes #24).** A `yaml.YAMLError` during `load_site_configs` now logs the line + column from `problem_mark` at ERROR and raises `RuntimeError`, aborting lifespan startup. Previously the parse failure was a single buried WARN and the container came up with stale DB state — silently — so a typo in `pihole_instances.yml` would leave the dashboard running on the previous config with no signal. An empty / genuinely-blank YAML still starts cleanly; only parse exceptions abort. OSError (file unreadable) keeps the soft-fail path so first-boot bind-mount races don't wedge the container.

No DB migration, no config change required.

---

## [2.0.4] — 2026-05-04

### Security hardening — wave 2 of 3
Closes the medium-priority items from the 2.0.2 review.

- **Default admin password no longer exploitable in the deploy gap.** `INITIAL_ADMIN_PASSWORD` default changed from `"changeme"` to `""`. When unset, `_bootstrap()` generates a `secrets.token_urlsafe(16)` random password, logs it once at WARN, and forces a password change on first login. Closes the window where a fresh deployment exposed before the operator's first login could be hijacked by an attacker logging in as `admin/changeme` and changing the password themselves. Operators who explicitly set `INITIAL_ADMIN_PASSWORD` in their `.env` keep the old behaviour.
- **JWT algorithm locked to HMAC family.** `app/auth.py` adds `_VALID_JWT_ALGORITHMS = {HS256, HS384, HS512}`. Both encode and decode now route through `_jwt_algorithm()`, which falls back to HS256 with a warning when `settings.algorithm` is outside the allow-list. Closes the operator-footgun path where setting `ALGORITHM=none` in `.env` would let python-jose accept unsigned tokens.

No DB migration, no config change required. Existing deployments with users already in the DB skip the bootstrap path entirely.

---

## [2.0.3] — 2026-05-04

### Security hardening — wave 1 of 3
Closes the highest-priority items from the 2.0.2 security and connection-management review.

- **Rate limiter now sees real client IPs.** `Dockerfile` adds `--proxy-headers --forwarded-allow-ips=*` to the uvicorn invocation. Behind Traefik/nginx the limiter was previously rate-limiting the proxy peer IP — meaning every external request shared one bucket and a single attacker could either burn the bucket to DoS legitimate users or effectively disable the limiter for distributed attempts. With proxy headers honored, slowapi keys per real client.
- **Login no longer leaks usernames via timing.** `app/auth.py` adds `verify_user_password(plain, user)` that runs bcrypt against a fixed dummy hash when `user is None`, equalising response time between "username not found" and "wrong password". Both `/api/auth/login` (JSON) and the web `/login` form now use it. Existing user-authenticated paths (change-password, etc.) keep the direct `verify_password` since the user is already resolved by the auth dependency — no enumeration vector there.
- **API-key `last_used_at` writes coalesced.** `get_current_user` no longer commits a write transaction on every API request. The column now updates at most once per minute per key (configurable via `_API_KEY_LAST_USED_COALESCE_SECONDS`), preserving "when was this key last used" UX without the write amplification an iOS client polling every 30s would otherwise produce. Legacy SHA-256 → HMAC hash auto-upgrade still commits unconditionally (one-shot, must persist).

Operators upgrading from 2.0.x get all three fixes automatically; no DB migration, no config change required.

---

## [2.0.2] — 2026-05-04

### Starlette signature compat (caught during 2.0.1 soak)
Newer Starlette (pulled in by fastapi 0.136) dropped support for the legacy `TemplateResponse(name, context)` form — it now requires `TemplateResponse(request, name, context)`. The old form silently passes the context dict where `name` is expected, which then becomes a Jinja2 cache key and raises `TypeError: cannot use 'tuple' as a dict key (unhashable type: 'dict')`.

All 13 call sites in `app/main.py` updated to the new signature; `request` removed from the per-call context dicts since Starlette injects it via `request_context_processor`.

---

## [2.0.1] — 2026-05-04

### Dependabot wave 2/3 — supersedes #11, #13, #26, #27, #28
- **fastapi 0.115.6 → 0.136.1**
- **uvicorn[standard] 0.32.1 → 0.46.0**
- **bcrypt 4.3.0 → 5.0.0**
- **python-multipart 0.0.26 → 0.0.27**
- **Docker base image python:3.12-slim → python:3.14-slim**

### bcrypt 5.0 compatibility — no end-user action required
bcrypt 5.0 changed `hashpw` to raise `ValueError` for passwords longer than 72 bytes (4.x silently truncated). To preserve the prior behaviour and avoid forcing any user with a long password to reset, `hash_password` and `verify_password` in `app/auth.py` now truncate the input to 72 bytes before delegating to bcrypt. Existing stored `$2b$` hashes verify identically — the on-disk hash format is unchanged between 4.x and 5.0.

API keys (HMAC-SHA256) and JWT signing keys are untouched by this change.

---

## [2.0.0] — 2026-05-03

First major release. Cuts the `multisite` development line (dev.0–dev.22) to a stable tag after a clean soak on the production cluster.

### Headline
- **Multi-site.** A single MyPi instance now aggregates multiple independent Pi-hole *sites* (each a master + optional replicas), with per-site polling, sync, query history, settings, and an API surface scoped by site slug. Single-site deployments are unaffected — `default_site` in `pihole_instances.yml` keeps the old layout working.
- **VIP / hot-spare cluster awareness.** `vip_master` / `vip_replica` YAML flags suppress per-instance stall alerts on standbys; group-stall fires only when every configured VIP node is observed online and flat; transfer alerts confirm over a 5-poll window before firing.
- **Live queries over SSE.** `/queries` Live view now subscribes to `/api/queries/stream` (and the per-site variant) and only refetches when the collector commits new rows. Falls back to polling automatically if SSE is buffered by a proxy.
- **Combined view.** New `/combined` page rolls per-site dashboards into a single screen with site-name page titles and a clickable logo.

### Why a 2.0
The DB schema gained four migrations (`0013_multisite` → `0016_add_vip_role`), the API grew a `/api/sites/{slug}/...` namespace, settings moved from `app_settings` to per-site `site_settings`, and the collector / sync / pushover services were rewritten to be site-aware. None of that breaks the single-site path, but the storage and API shape changed enough that a major bump is the honest signal.

### Notes for upgraders
- Run migrations on first boot (Alembic auto-runs in `lifespan`). 0015 moves existing global settings into the default site's `site_settings` row.
- Existing `pihole_instances.yml` files keep working; opt into multi-site by adding a `sites:` block (see `pihole_instances.yml.example`).
- Wave-1 dependency bumps (apscheduler 3.11.2, cryptography 47.0.0) are included; wave-2/3 (fastapi, uvicorn, bcrypt, python 3.14 base image) remain deferred.

### Per-step history
The full dev.0–dev.22 changelog entries below this section document each phase of the multisite rollout, the VIP work, the SSE transport, the Top Clients fixes, and the wave-1 dependency bumps. They are kept verbatim for traceability.

---

## [1.11.0-dev.22] — 2026-05-01

Dependabot wave 1: low-risk dependency bumps.

### Changed
- **`apscheduler` 3.10.4 → 3.11.2** (`requirements.txt`). Routine bump on a stable scheduler; `AsyncIOScheduler` + `add_job` surface unchanged.
- **`cryptography` 44.0.0 → 47.0.0** (`requirements.txt`). Pulled in transitively via `python-jose[cryptography]`; we don't import `cryptography` directly. Brings security fixes and current OpenSSL bindings.

### Why
Both bumps are low-blast-radius and safe to land during the 1.11.0 soak. Supersedes Dependabot PRs #23 and #25 (closed in favour of this multisite commit so the bumps soak alongside dev.21). Higher-risk bumps (fastapi, uvicorn, bcrypt, python 3.14 base image) are deferred to post-1.11.0 per the wave-2/3 plan.

---

## [1.11.0-dev.21] — 2026-05-01

VIP transfer alert: longer confirm window.

### Changed
- **Raised `_VIP_TRANSFER_CONFIRM_POLLS` from 2 to 5** in `app/services/collector.py`. A VIP transfer is now declared only after the standby has been advancing its query watermark for 5 consecutive site-polls (~5 min at the 60s poll cadence) while the current active is idle — up from 2 polls (~2 min).

### Why
At 2 polls a longer-lived master blip (TLS handshake stall, brief FTL wedge, a gravity run that briefly stops counting) could overlap with a small burst of traffic the standby legitimately answered, producing a phantom transfer alert that immediately self-reverted. 5 polls of sustained advance is a much stronger signal that traffic has actually shifted, while still catching a real failover well within the alerting tolerance for this dashboard. The "candidate must be advancing" requirement is unchanged — a standby that briefly answers a single query and then goes quiet again still won't trip the gate.

---

## [1.11.0-dev.20] — 2026-04-26

Soak-window false-positive fix.

### Fixed
- **VIP "cluster stalled" alert no longer fires on a single transient TLS blip on the master.** Overnight the WTR site fired `VIP cluster stalled in site 'WTR' — every node (pihole3) has been flat for >= 5 polls` after pihole1 had a one-poll `SSLError: [SSL] record layer failure` and recovered on the very next poll. Root cause: `_check_vip_state` filtered offline snapshots out of `vip_outcomes` before evaluating the all-flat condition, so when the master blipped offline the check ran on just the standby — which is naturally flat for hours at a time because the VIP isn't on it — and tripped immediately.
- `app/services/collector.py::_check_vip_state` now takes a `configured_vip_count` argument and only evaluates the group-stall condition when *every* configured VIP node was observed online this poll (`len(vip_outcomes) == configured_vip_count`). One offline or missing node defers the decision rather than firing — real outages are still caught by the per-instance offline alert path. `poll_stats_for_site` computes the count from `instances` (pre-gather, so a raised poll task can't make the count look smaller than it is).

### Why
A hot-spare cluster's standby is flat by design. The previous logic only required the *online subset* of VIP nodes to be flat, which meant any transient master failure would unmask the standby's natural quietness as a "whole VIP dead" condition. The fix preserves the original alert's intent (every node simultaneously dead) while requiring positive observation rather than absence-of-signal.

---

## [1.11.0-dev.19] — 2026-04-25

Last queue item before the 1.11.0 soak-and-merge.

### Added
- **SSE transport for the /queries Live view.** The Live toggle on `/queries` (and `/queries/<slug>`) now subscribes to a server-sent events stream and only refetches when the collector actually commits new rows, instead of polling `/api/queries` every 2 s regardless of whether anything changed. Net effect: idle dashboards stop hammering the API; the perceived latency on a busy network is the same or better because ticks fire as soon as the collector commits, not on the next 2 s tick boundary.
- **`/api/queries/stream` and `/api/sites/{slug}/queries/stream`** — SSE endpoints that emit `event: tick` for each batch of new rows committed for a matching site (or any site, on the global path). 25 s heartbeat keeps the channel warm through idle proxies. Cookie-auth same as the rest of the API; no new auth path.
- **`app/services/query_stream.py`** — in-process pub/sub with bounded per-subscriber queues (maxsize=4). Slow consumers drop ticks rather than backpressuring the collector, since "did anything happen" is all the consumer needs and the next tick that fits still triggers a refetch.

### Changed
- `app/services/collector.py` — both insert paths (`_poll_queries_for` and `_store_queries`, used by the live poll and the backfill path respectively) now call `query_stream.publish(instance_id, site_id, count)` after the commit. publish is sync and exception-swallowing — a publish failure can never break the collector's commit path.
- `app/static/js/dashboard.js::toggleLiveView` — now opens an EventSource against the per-site `/queries/stream` endpoint when toggled on; the existing 2 s poll is retained as a fallback that turns on automatically if SSE errors out (e.g. behind a proxy that buffers SSE) and turns off again when SSE reconnects. Closing the toggle tears down both. New helpers `_startLivePollFallback` and `_stopLiveSubscriptions` keep the on/off paths symmetric.

### Why SSE not WebSockets
This deferred discussion goes back to 2026-04-19. SSE fits the channel better than WebSockets because the traffic is unidirectional (server → client tick), it works over plain HTTP/1.1 with no upgrade handshake, and EventSource sends same-origin cookies automatically — so authentication works through the existing JWT/session cookie path with zero additional plumbing. WebSockets would have required a separate auth flow and an upgrade-aware reverse-proxy config.

### Migration notes
- No DB schema changes.
- No new settings / no opt-in. The Live toggle Just Works™ — uses SSE if the browser supports it, falls back to the existing 2 s poll otherwise. Older browsers (basically just IE) automatically get the original behaviour.
- This is the last 1.11.0-dev item before the soak. Plan: leave dev.19 running for a long soak, then merge `multisite` → `main` and cut 1.11.0.

---

## [1.11.0-dev.18] — 2026-04-25

Bug fix on top of dev.17.

### Fixed
- **Top Clients showed no local clients** after dev.17. Two compounding mistakes in the new self-traffic filter:
  1. **NULL-handling bug.** The WHERE clause `NOT (client_ip IN (...) OR client_name IN (...))` silently dropped every row whose `client_name` is NULL because of SQL three-valued logic: `NULL IN (...)` is NULL, `FALSE OR NULL = NULL`, and `NOT NULL = NULL` fails the WHERE. Most LAN devices don't have PTR records, so their query rows have NULL `client_name` — the filter was hiding all of them. Each branch is now NULL-guarded with `client_name IS NOT NULL` / `client_ip IS NOT NULL` so a NULL field never poisons the comparison.
  2. **Over-broad exclusion list.** dev.17 also excluded the configured Pi-hole instances' LAN IPs (extracted from each instance's URL). That's redundant — Pi-hole already logs its own self-traffic with `client_name = "pi.hole"` or `client_ip = 127.0.0.1`, so the LAN-IP exclusion didn't add coverage but did risk hiding the Pi-hole host itself when it acted as a normal DNS client (e.g. unbound, recursors). Filter is now name-aliases (`pi.hole`, `localhost`) + loopback IPs (`127.0.0.1`, `::1`) only. No DB-driven instance lookup, no per-site scoping needed for the exclusion content.

### Changed
- `app/api/stats.py` — removed `_self_exclusions` helper (no longer needed since the exclusion list is constants). `_top_body` now takes a single `hide_self: bool` parameter instead of `excluded_clients: set[str] | None`. Both `get_top` and `get_top_for_site` simplified.
- `_SELF_IP_ALIASES = frozenset({"127.0.0.1", "::1"})` added next to the existing `_SELF_NAME_ALIASES`.

---

## [1.11.0-dev.17] — 2026-04-25

Two queue items off the list.

### Added
- **Hide Pi-hole self-traffic in Top Clients (default on, toggleable).** `pi.hole`, `localhost`, and any `client_ip` / `client_name` matching one of MyPi's configured Pi-hole instance hostnames are now excluded from the Top Clients aggregation. Mirrors Pi-hole's own admin UI behaviour — the Top Clients table now reflects real LAN clients instead of being dominated by Pi-hole's own internal traffic (hourly client-name PTR refresh, gravity URL resolution, version checks, DNSSEC validation chains; on WTR alone the noise was ~44k entries/day). Site-scoped: per-site Top Clients excludes only that site's instance hostnames; the global endpoint excludes every active instance. Filter applies only to the Top Clients aggregation in `stats.py::_top_body`; the raw query log is unaffected, so users can still inspect self-traffic when they want it. Toggleable under Settings → Display.
- **`hide_pihole_self_in_top_clients` setting** (JSON boolean, default true). Stored in `site_settings` under Main; reads from any site fall back to Main via the established inheritance pattern, so the toggle behaves as a single global switch.
- **`/api/display-settings` GET/PUT** — new flat endpoint pair for user-facing display preferences. New display toggles will be added here rather than spawning more single-field endpoints.
- **Settings → Display panel** with the toggle and a save button.

### Changed
- `app/api/stats.py` — added `_self_exclusions` (host-set builder; reads PiholeInstance.url and combines with `pi.hole` / `localhost`) and `_should_hide_pihole_self` (resolves the toggle with main-fallback). `_top_body` accepts `excluded_clients: set[str] | None` and applies `WHERE NOT (client_ip IN ... OR client_name IN ...)` to the client query only. Both the global `get_top` and per-site `get_top_for_site` opt in.
- `app/api/display.py` — new file.
- `app/main.py` — wires the new router.
- `app/templates/settings.html` — Display panel + load/save JS.
- `app/templates/combined.html` and `app/static/js/dashboard.js::loadCombined` — removed the Manage Lists footer from the Combined dashboard's Domains-on-Blocklist card. The footer pointed at one master, which is meaningless across sites with their own masters. Per-site dashboards keep the footer.

### Migration notes
- No DB schema changes; new key lives in the existing `site_settings` table.
- Toggle defaults to true on first read, so existing deployments get the filter applied immediately. To restore the old behaviour, untick "Hide Pi-hole self-traffic in Top Clients" under Settings → Display.

---

## [1.11.0-dev.16] — 2026-04-25

### Added
- **`vip-master` / `vip-replica` pills** on the Pi-hole systems table (per-site dashboard, Combined view, and the Settings instances panel) and on the Sync result rows. Renders next to the existing `master` badge (sync master) so an instance that's both sync-master and vip_master shows two pills side-by-side. `vip-master` uses Bootstrap's `bg-info` (teal) and `vip-replica` uses `bg-secondary` to stay visually distinct from the primary `master` badge.

### Changed
- `app/schemas/instance.py::InstanceStatus` and `app/api/instances.py::_build_status` — surface `vip_role`.
- `app/api/stats.py::_summary_body` — adds `vip_role` to each per-instance dict (powers the Combined view + per-site systems table).
- `app/services/sync_service.py` — `InstanceSyncResult` gains `vip_role`, `SyncState` gains `master_vip_role`. Both are persisted in the `sync_last_result` JSON and restored on startup.
- `app/api/sync.py::InstanceResult` and `SyncStatusResponse` — surface the new fields.
- `app/static/js/dashboard.js` — new `vipPill(role)` helper, slotted into the four render sites.

---

## [1.11.0-dev.15] — 2026-04-25

### Added
- **VIP cluster summary in startup log.** When `pihole_instances.yml` has any `vip_master` / `vip_replica` flags, `config_loader.sync_sites_and_instances` now emits one INFO line per site at startup naming the master and the replica list — operators can confirm at a glance that the YAML flags were picked up without having to query the DB. Sites with no VIP-flagged instances stay quiet.

### Changed
- `app/services/config_loader.py` — added the per-site VIP summary loop just before the existing "Config sync complete" line.

---

## [1.11.0-dev.14] — 2026-04-25

The dev.13 stalled-state detector was firing all night against a Pi-hole sitting behind a VIP as a hot standby — by design that node sees no DNS traffic until failover, so its `dns_queries_today` counter and query watermark are flat indefinitely, and the new detector couldn't tell "wedged" from "idle by role." This release re-introduces explicit cluster-membership flags so the detector knows when "no traffic" is normal, and adds a transfer-detection signal as a side benefit.

### Added
- **`vip_master` / `vip_replica` YAML flags** on instances. Both optional; absence preserves the previous behaviour. At most one `vip_master` per site (extras are demoted with a warning); many `vip_replica` allowed. Flags are independent of `master:` (the sync master). New nullable `vip_role` column on `pihole_instances` (migration 0016) backs the flag.
- **VIP-aware stall detection.** Per-instance stall alerts are skipped for any node in a VIP cluster. A new group-level alert (`notify_vip_group_stalled`) fires only if *every* node in the cluster has been flat for ≥ 5 polls (~5 minutes) AND the cluster has historically seen at least one advance — so a fresh install with no traffic doesn't false-positive. Truly-dead instances are still caught by the existing offline check.
- **VIP transfer alert.** When the active node in a VIP cluster shifts (master → replica or back), a `notify_vip_transfer` Pushover alert fires, gated by a new opt-in toggle on Settings → Pushover (default off). Detection waits for the candidate node to advance for `_VIP_TRANSFER_CONFIRM_POLLS = 2` consecutive polls before declaring the transfer, so a single transient on the master doesn't bounce the active label.

### Changed
- `app/services/collector.py` — `_check_stalled` split: a new `_instance_advanced` helper centralises the "did it advance this poll?" check and returns the boolean. Per-instance stall now early-returns for any instance with `vip_role is not None`. New `_check_vip_state` runs once per `poll_stats_for_site` and handles transfer detection + group-level stall. New site-keyed dicts (`_vip_active_node`, `_vip_group_stall_alerted`, `_site_poll_seq`) and instance-keyed dicts (`_vip_last_advance_seq`, `_vip_advance_streak`) tracked + pruned alongside the existing state.
- `poll_stats_for_site` now collects `(snapshot, advanced)` tuples from each per-instance poll and passes them into the VIP check after `asyncio.gather` completes. Switched to `return_exceptions=True` so a single instance crashing the poll doesn't take VIP bookkeeping offline for the rest of the cluster.
- `app/services/pushover.py` — added `_alert_on_vip_transfer` setting (default false), persisted in the `pushover_settings` site_settings JSON. Three new alert helpers: `notify_vip_transfer`, `notify_vip_group_stalled`, `notify_vip_group_recovered`. Group stall reuses the offline alert toggle; transfer has its own dedicated toggle.
- `app/api/notifications.py` — `PushoverSettingsRequest` gains `alert_on_vip_transfer`.
- `app/templates/settings.html` + `app/static/js/dashboard.js` — added "VIP transfer" alert checkbox under the existing alert events column.
- `app/services/config_loader.py` — passes `vip_role` through on insert/update.
- `app/config.py` — `_parse_instance` reads `vip_master` / `vip_replica` (mutually exclusive); `_parse_site` enforces "one vip_master per site."

### Migration notes
- Migration 0016 adds a nullable `vip_role` VARCHAR(16) on `pihole_instances`. Existing rows get NULL and behave exactly as before.
- To opt a cluster in, set `vip_master: true` on the active node and `vip_replica: true` on each standby in the same site, then restart.
- The transfer alert is opt-in via Settings → Pushover. The group-stall alert reuses the existing instance-offline toggle so users who've muted offline alerts don't get woken up twice.

---

## [1.11.0-dev.13] — 2026-04-25

Two fixes that came out of the same incident: the Pi-hole upgrade earlier this evening left pihole1's FTL in a "split-state" (admin API responsive, query logging frozen) for ~4.5 hours, and while diagnosing it we found that Top Clients drill-downs return zero rows for any client whose traffic is mostly permitted.

### Fixed
- **Top Clients drill-down on the per-site dashboard.** Clicking a client (e.g. `wtranon.myssdomain.net`, `pi.hole`, or any LAN host with no blocked traffic) used to open the drill modal with a stale `blocked=true` filter copied from the Top *Blocked* panel, so any client whose queries were all permitted appeared empty. Filter dropped — the drill now shows every matching query, blocked or not. Top *Blocked* still legitimately filters to blocked-only.

### Added
- **Top Permitted drill-down on the per-site dashboard.** Previously you could drill into Top Blocked and Top Clients but not Top Permitted; now all three top-N panels are drillable.
- **Stalled-state detection in the collector.** After each successful stats poll, MyPi compares Pi-hole's `dns_queries_today` counter and our internal `/api/queries` watermark to their values from the previous poll. If both are flat for 5 consecutive polls (~5 minutes) and the admin API is still responsive, the instance is flagged as stalled and a Pushover notification fires (reuses the existing instance-offline alert toggle). On recovery — either signal advancing — a "recovered" notification fires. Midnight counter rollover is treated as a natural reset, never as evidence of stall. Catches the failure mode pihole1 hit tonight: after the FTL upgrade restart, port 53 / query logging stopped while the admin API kept answering, so the existing online check passed and no alert was raised. Detection is in-memory only; state clears on container restart and on instance deactivation.

### Changed
- `app/services/collector.py` — added `_check_stalled` plus the four supporting state dicts (`_prev_dns_queries_today`, `_prev_watermark_for_stall`, `_stall_count`, `_stall_alerted`), wired into `_poll_stats_for` and pruned alongside the existing per-instance state in `prune_inactive_state` and `shutdown`.
- `app/services/pushover.py` — added `notify_instance_stalled` and `notify_instance_recovered_from_stall`, mirroring the offline/back-online pattern. Wording calls out the likely fix (`systemctl restart pihole-FTL`).

### Migration notes
- No DB changes.
- Existing offline alert config governs stalled alerts too; nothing to opt into. If you have offline alerts disabled, you also won't see stalled alerts (this matches user expectation — both are "your Pi-hole isn't really working" alerts).
- Threshold (5 polls) is hardcoded for now. If 5 minutes turns out to be too aggressive or too slow for any deployment, we'll surface it as a Settings field next release.

---

## [1.11.0-dev.12] — 2026-04-24

Cross-site dashboard plus two small quality-of-life changes for the multi-site UX.

### Added
- **Combined Information page** at `/combined` — aggregate dashboard covering every active instance across every active site. Included widgets: the four headline stat cards (summed across sites), DNS Queries over Time (single aggregate line), Query Types pie, a Pi-hole Systems table with a **Site** column, and Top Permitted / Top Blocked (merged by domain across sites — Top Clients is omitted because IP collisions between sites refer to different machines). A live-activity ticker at the top shows the 15 most recent queries across all sites, color-tagged by site, with new rows animated in every ~3s. Nav item appears only when ≥2 active sites are configured; hidden on single-site deployments. Read-only — actions (sync, enable/disable, etc.) stay on per-site pages. Backend reuses the existing `/api/stats/*` global endpoints, which already aggregate across every active instance; `_summary_body` now populates `site_id` / `site_name` / `site_slug` on each per-instance payload so the Combined view can attribute instances back to their site.
- **`combined` added to `RESERVED_SLUGS`** in `app/config.py`. Any site slug resolving to `combined` is rejected at YAML parse with the existing reserved-slug error. Belt-and-suspenders: the nav item is also hidden whenever only one site is configured.
- **Site name in per-screen titles** — on per-slug pages (`/dashboard/<slug>`, `/queries/<slug>`, `/settings/<slug>`) the tab title and in-page heading now append `: <SiteName>` so you can tell at a glance which site you're viewing. Driven client-side by the existing `/api/sites` fetch in `base.html`; legacy `/`, `/queries`, `/settings` URLs and `/combined` are unchanged.
- **Clickable MyPi logo** in the sidebar. Clicking it navigates to the dashboard (for the currently-selected site on multi-site deployments). When already on the dashboard, it calls `loadDashboard()` for an in-place refresh instead of a full page reload, so filter state and chart range are preserved. Middle-click / ctrl-click still open in a new tab.

### Changed
- `app/api/stats.py::_summary_body` joins `PiholeInstance → Site` and returns the site id/name/slug on each per-instance dict. Optional fields; existing clients ignoring them are unaffected.

### Migration notes
- No DB migration.
- No action needed on upgrade: the Combined nav item simply appears when a deployment has ≥2 active sites. Single-site deployments are visually unchanged apart from the clickable logo (which was a no-op affordance before).

---

## [1.11.0-dev.11] — 2026-04-24

Multi-site YAML ergonomics — friendlier field name for the Main flag, optional slugs are now documented up-front, and renaming the default site through YAML is supported in-place (no orphans, no data loss).

### Added
- **`default_site: true`** in `sites:` YAML — friendly alias for `main: true`. Either (or both) flips the Main flag. `main:` stays as a silent back-compat alias so existing configs keep working.
- **Main-site rename detection** in `config_loader.sync_sites_and_instances()`. When the YAML's `default_site` entry names a slug that doesn't exist in the DB **and** the DB's current Main has a slug that isn't referenced anywhere in the new YAML, MyPi recognizes this as a rename: the existing site row is updated in place (name + slug), the old slug is written to `site_slug_history` so bookmarks keep working via 301, and all historical stats, query logs, sync schedule, and Pushover settings stay attached. No orphan Default hanging around. Runs before the normal upsert-by-slug loop so the upsert sees the slug match and treats it as an update, not a new insert.

### Changed
- **`pihole_instances.yml.example`** — multi-site block now uses `default_site: true` as the primary form, documents the rename-in-place flow, and the "Advanced" notes explain when `slug:` is worth setting explicitly. `main: true` is mentioned only as a back-compat alias.

### Migration notes
- Pulling dev.11 without changing your YAML is a no-op. All existing configs keep working.
- When you're ready to rename the Default site, edit `pihole_instances.yml` to the `sites:` format with your preferred name on the `default_site: true` entry (e.g. `name: "WTR"`), then restart the container. A log line `Main-site rename detected in YAML: 'Default' (slug=default) → 'WTR' (slug=wtr). Preserving data in place.` confirms the rename ran.
- Bookmarks to `/dashboard/default`, `/api/sites/default/...`, etc. continue working after the rename via the existing slug-history 301 path in `resolve_site`.

---

## [1.11.0-dev.10] — 2026-04-24

Bugfix — dashboard / settings / query-log pages rendered empty even though the backend was healthy. `window.siteApiUrl` was defined in a trailing `<script>` at the bottom of `base.html`, but each template's `extra_js` block runs *before* that (extra_js is injected via Jinja block, the trailing script follows it). `settings.html::extra_js` calls `loadSettingsInstances()`, `loadSyncStatus()`, etc., which reference `window.siteApiUrl(...)`. With the helper still undefined, each loader threw `TypeError: siteApiUrl is not a function` in the browser console, aborted silently, and left the UI looking like instances + sync settings were gone.

Fix: moved `window.currentSiteSlug`, `window.siteApiUrl`, and `window.currentSection` into the existing early `<script>` in `<head>` (the theme-preference block). They're now guaranteed defined before `dashboard.js` loads and before any `extra_js` runs. The trailing script at the bottom of `base.html` now only contains the site-picker population code, which legitimately needs the DOM to be ready.

Nothing else changed — the underlying site-picker logic, API routes, collector, and sync_service are all untouched. This is purely a JS load-order fix.

---

## [1.11.0-dev.9] — 2026-04-24

Bugfix — app startup failed with `AssertionError: Status code 204 must not have a response body` because `DELETE /api/sites/{slug}` was declared with both `status_code=204` *and* an explicit `-> None` return annotation. FastAPI's post-0.115 route builder interprets any return annotation (including `None`) as a response-model hint, which contradicts 204's "no body" semantics. The existing `DELETE /api/instances/{id}` handler works because it has no return annotation at all — matched that pattern.

Dropped the `-> None` annotation from `delete_orphan_site`. Migration 0013–0015 had already completed cleanly in dev.8, so the DB is in the correct multisite state — only the app import was blocked.

---

## [1.11.0-dev.8] — 2026-04-24

Bugfix — migration `0013_multisite` failed on asyncpg with `DatatypeMismatchError: column "id" is of type uuid but expression is of type character varying`. asyncpg is strict about parameter types: a Python `str` bound to a `uuid` column is rejected, unlike psycopg2 which performs an implicit cast. Two bind sites in the migration (the `INSERT INTO sites` and the `UPDATE pihole_instances` backfill) both pass a stringified UUID, so both were failing.

Fix: wrap the two bind params in explicit SQL casts — `CAST(:id AS uuid)` and `CAST(:sid AS uuid)`. Works uniformly under asyncpg, psycopg2, and psycopg3.

### Migration notes
- The failing migration ran inside a transaction that rolled back cleanly on each failure, so any DB that tried to upgrade to dev.7 is still at revision 0012 with no stale state. Pulling dev.8 and restarting the container will run 0013 → 0014 → 0015 cleanly this time.
- No schema or logic change beyond the cast. Every other behavior of migration 0013 is identical to what dev.0/dev.1 intended.

---

## [1.11.0-dev.7] — 2026-04-24

Multi-site Phase 6 — Web UI. A site picker in the topbar, bookmarkable per-site URLs (`/dashboard/{slug}`, `/queries/{slug}`, `/settings/{slug}`), dashboard JS routes site-scoped fetches through a `window.siteApiUrl()` helper, and a new Orphaned Sites cleanup section in the settings page. The picker is hidden for single-site deployments so nothing about the UI changes in that case.

### Added
- **Site picker** in `app/templates/base.html` topbar — `<select id="site-picker">` populated from `GET /api/sites` on every page load. Hidden when ≤1 active site. Changing the selection navigates to `/{currentSection}/{slug}` preserving the section (dashboard / queries / settings). Sidebar links get rewritten so clicking Dashboard/Queries/Settings preserves the selected site.
- **`window.currentSiteSlug`** (from server-side `site_slug` template var) and **`window.siteApiUrl(path)`** helper: returns `/api${path}` when no slug is set, `/api/sites/{slug}${path}` otherwise. Legacy deployments see no behavior change.
- **Web routes** `/dashboard/{slug}`, `/queries/{slug}`, `/settings/{slug}` in `app/main.py` — render the same three templates with `site_slug` in the context. Existing un-prefixed routes still work and pass `site_slug=""`.
- **Orphaned Sites** card in the settings page. Hidden unless `GET /api/sites/inactive` returns at least one row. Each row shows name, slug, instance count, and a "Remove site + data" button that calls `DELETE /api/sites/{slug}` after a confirm that spells out the cascade (instances + stats + queries + settings). Matches the existing orphan-instances pattern.
- **`loadStaleSites()`** + **`deleteOrphanSite()`** in `dashboard.js` — parallel to `loadStaleInstances` / `deleteStaleInstance` with the site-specific cascade warning.

### Changed
- **`dashboard.js`** — the 15 fetches that are site-scoped by nature (stats summary/history/top, queries list + clients, instances list, sync status/schedule/trigger) now go through `window.siteApiUrl()`. On legacy URLs this is a no-op. On per-site URLs (`/dashboard/home`, etc.) these hit the per-site API variants shipped in dev.6. Domain management, API keys, version-check, session timeout, notifications, and stale-instance management continue to use legacy routes — they're not per-site scoped in v1.
- **`base.html` sidebar links** — Dashboard/Queries/Settings get per-site href rewrites only when a site picker is visible. Single-site users keep the plain `/`, `/queries`, `/settings` URLs.
- **Sync-status badge polling** (in `base.html`) now uses `window.siteApiUrl('/sync/status')` so it reflects the selected site.

### Unchanged
- The Pushover / sync-schedule / poll-interval settings UI stays Main-only for v1. Per-site configuration works at the API layer (dev.6) but the settings form still writes to Main's `site_settings` row via the existing `/api/notifications/settings` and `/api/sync/schedule` handlers. A "Use Main's settings" checkbox / per-site form expansion can ship when real multi-site deployments ask for it.
- All legacy web URLs work verbatim. `/`, `/queries`, `/settings` are unchanged.
- dashboard.js's API-key management, version-check, domain on/off, and session-timeout fetches all stay on legacy routes. These concerns are not site-scoped in the v1 design.

### Migration notes
- No DB migration. Python + templates + JS only.
- Restart into dev.7 on a single-site deployment → pixel-identical UI. The picker renders empty and immediately hides on `GET /api/sites` returning 1.
- Multi-site deployments will see the picker, per-site bookmarkable URLs, and the orphan-sites section if any orphans exist.

---

## [1.11.0-dev.6] — 2026-04-24

Multi-site Phase 5 — per-site API surface. Every legacy un-prefixed route (`/api/stats/summary`, `/api/queries`, `/api/sync/status`, …) is unchanged and still resolves the active Main site by default. Alongside them, a parallel set of routes under `/api/sites/{slug}/…` scopes every read/action to one site. A new `/api/sites` namespace exposes site management (list, inactive, detail, rename, delete). Single-site deployments see zero API behavior change.

### Added
- **`app/api/sites.py`** — site management. `GET /api/sites` (list), `GET /api/sites/inactive` (orphans), `GET /api/sites/{slug}` (detail), `PATCH /api/sites/{slug}` (rename or slug-change; the old slug is moved to `site_slug_history` so bookmarks keep working via a 301), `DELETE /api/sites/{slug}` (orphan-only; cascades to the site's instances, stats, queries, settings). Active sites can't be deleted — must be removed from `pihole_instances.yml` first, matching the orphan-instance pattern.
- **`app/api/_site_dep.py`** — `resolve_site` FastAPI dependency. Active-slug match returns the `Site`; `site_slug_history` match returns HTTP 301 with the `Location` header pointing at the current slug; no match returns 404.
- **Per-site route variants** wired under `/api/sites/{slug}/…`:
  - Sync: `GET /status`, `GET/PUT /schedule`, `POST /` (trigger).
  - Instances: `GET /instances`, `GET /instances/stale`.
  - Stats: `GET /stats/summary`, `GET /stats/history`, `GET /stats/top`.
  - Queries: `GET /queries`, `GET /queries/clients`.
- **`app/services/pushover.py::_resolve_site_config(site_id)`** — resolves a site's effective Pushover config (credentials + alert toggles) from `site_settings` with Main-fallback inheritance.
- **`send(..., site_id=None)`** / **`notify_sync_failure(..., site_id=None)`** / **`notify_instance_offline(..., site_id=None)`** / **`notify_instance_back_online(..., site_id=None)`** — when `site_id` is given, the site's credentials + alert toggles (resolved with Main-fallback) are used; otherwise Main's in-memory config is used as before.

### Changed
- **`app/services/sync_service.py`** — `run_sync` threads the resolved `site_id` into its Pushover notify calls so per-site syncs deliver notifications via the site's credentials when configured.
- **`app/services/collector.py`** — instance-offline / back-online notify calls now pass `site_id=instance.site_id` so multi-site deployments that configure per-site Pushover credentials see the right account fire. Single-site deployments: Main's config is still used (same delivery target as before).
- **`app/api/stats.py`** — `get_summary`, `get_history`, `get_top` handler bodies factored into `_summary_body`, `_history_body`, `_top_body` helpers that accept an optional `site_id` / `site_instance_ids`. Legacy routes call with no site scope; per-site routes pass the site's active instance-id list so `QueryLog` aggregates are constrained to that site.
- **`app/api/queries.py`** — per-site `/queries` and `/queries/clients` reuse the legacy body pattern with an `instance_id IN (site's instances)` filter.
- **`app/main.py`** — registers the new `sites_router` (site management), plus the per-site sub-routers exposed by `sync`, `instances`, `stats`, `queries`. Five `include_router` lines added.

### Unchanged
- Every existing route. The legacy paths continue to serve Main by default for single-site deployments; multi-site users keep the option to target legacy URL = Main.
- Pushover in-memory Main state (`_app_token`, `_user_key`, alert toggles). Phase 5 adds per-site *resolution* for notifications but leaves the legacy Main-only settings page + API intact. Per-site Pushover settings API lands alongside the UI work in Phase 6.
- `get_offline_alert_retries` / `get_offline_alert_max_count` stay sync and Main-only — collector polls them on every tick, and threading per-site async lookups would add 2× N DB hits per poll cycle. Remaining Main-only until per-site alert tuning is a real user-facing feature.

### Migration notes
- No DB migration. All changes are Python-only.
- Single-site deployments see identical behavior: legacy routes hit Main, site CRUD is available but returns a list of one.
- Multi-site deployments now get per-site stats/queries/sync accessible via `/api/sites/{slug}/…`. Each site's sync reads/writes its own `sync_schedule` and `sync_last_result` in `site_settings` (Phase 4b wired that). Inherited Pushover credentials resolve automatically.

---

## [1.11.0-dev.5] — 2026-04-24

Multi-site Phase 4b — `sync_service` is now truly per-site. Every piece of sync state (locks, in-flight `_state`, schedule config, schedule task, blocklist-delta watermark) is keyed by `str(site_id)` in a dict. A site's `run_sync` picks its master and replicas from only that site's active instances, so two sites' syncs can run concurrently without contending on shared state. Existing single-site deployments keep working verbatim because every public function takes `site_id: uuid.UUID | None = None` and defaults to the active Main site when omitted.

### Added
- **Per-site state in `app/services/sync_service.py`** — `_state_by_site`, `_lock_by_site`, `_schedule_task_by_site`, `_last_blocklist_by_site`, `_schedule_by_site`. The old module globals (`_state`, `_lock`, `_schedule_minutes`, `_auto_gravity`, `_schedule_task`, `_last_blocklist_count`, `_sync_opts`) are gone.
- **`_resolve_site_id(site_id)`** — None-to-Main helper used by every public entry point.
- **`_lookup_site_name(site_id)`** — returns the site's name for logs and alerts.
- **Site-labeled Pushover notifications.** `notify_sync_failure(error, site_name=…)` / `notify_instance_offline(name, site_name=…)` / `notify_instance_back_online(name, site_name=…)` append a `(SiteName)` suffix so multi-site users can tell which site fired. `site_name=""` (default) yields the pre-4b message verbatim.

### Changed
- **`run_sync(..., site_id=None)`** — scopes `SELECT … FROM pihole_instances` to the target site. Master-not-configured / no-replicas errors now name the site. Per-site locks mean two sites' syncs are independent.
- **`set_schedule(..., site_id=None)`** — cancels only the target site's interval task and re-arms it under the site's new cadence. Other sites' schedules are untouched.
- **`notify_blocklist_count(site_id, count)`** — signature changed: `site_id` is now required-positional (no default). Collector's caller already threads `instance.site_id` through, so the Phase-3 `is_main_site` guard is dropped. Each site's master maintains its own watermark; auto-sync fires per-site.
- **`load_schedule()`** — iterates every active site via `Site` table, calls `_load_site_schedule(site.id, site.name)` for each. Re-arms the interval task per site.
- **`get_state()` / `get_schedule()`** — now `async` (need to resolve Main on demand). `api/sync.py` handlers now `await` them.
- **`app/services/collector.py`** — `_poll_stats_for` takes `site_name: str = ""` instead of `is_main_site: bool`. `poll_stats_for_site` looks up the site name once via `_get_site_name(site_id)` and threads it through. The Phase-3 `_is_main_site` helper is replaced by `_get_site_name`. Pushover notify calls pass `site_name=site_name`.
- **`app/services/pushover.py`** — notify helpers accept optional `site_name` and append `(site_name)` to the body via a small `_with_site` helper.
- **`app/api/sync.py`** — four call sites updated to `await` the now-async `sync_service.get_state` / `get_schedule`.

### Not yet in this release (coming in Phase 5 + 6)
- Per-site API routes (`/api/sites/{slug}/sync/...`). The existing un-prefixed routes still resolve Main by default.
- Per-site UI site picker and settings pages.
- Per-site Pushover credentials (still one global-for-Main config; messages are site-labeled but the delivery target is Main's Pushover account).

### Migration notes
- No new Alembic migration — schema is unchanged from dev.4. Behavior changes are in Python only.
- Existing deployments restarting into dev.5 see the exact same single-site behavior: `load_schedule()` restores Main's schedule, `run_sync()` (no site_id arg) syncs Main's instances. Multi-site YAML users see per-site schedules restored independently and per-site `Sync started: site=<name> master=…` log lines.

---

## [1.11.0-dev.4] — 2026-04-24

Multi-site Phase 4a — storage-layer reader migration. The three app settings backed by per-site-natured data (Pushover, poll interval, sync schedule + last result) now read and write from `site_settings` under the active Main site instead of the flat `app_settings` table. No user-visible behavior change: everything is still resolved through Main because the surrounding service logic (sync_service's single-master state, the global UI) is still single-site. The functional per-site rewrite of `sync_service` lands next in dev.5 as Phase 4b.

Phase 4 as originally planned was one commit containing the reader migration, the Alembic data move, and the `sync_service` per-site functional rewrite. That produced a ~1200-line diff across four+ files with heavy coupling; splitting into **4a (storage)** and **4b (functional)** lets each half ship against a stable base and keeps reviews tractable. Plan doc updated.

### Added
- **`alembic/versions/0015_move_settings_to_site_settings.py`** — moves four keys from `app_settings` to `site_settings` under Main: `sync_schedule`, `sync_last_result`, `pushover_settings`, `queries_poll_interval`. Uses `INSERT … SELECT … ON CONFLICT DO NOTHING` + `DELETE` to preserve any hand-written destination rows while collapsing to a single source of truth. Fresh installs see a no-op. Downgrade copies Main's values back to `app_settings` (lossy for non-Main overrides, documented).

### Changed
- **`app/services/pushover.py`** — `load_settings()` / `save_settings()` now resolve the active Main site id via `site_settings.get_main_site_id()` and read/write through `site_settings.get_setting()` / `set_setting()`. Dropped the manual `pg_insert … ON CONFLICT DO UPDATE` + fresh-session verify block in favor of the site_settings module's built-in verification. Import surface dropped `AppSetting` and `pg_insert`. Public API (function signatures, module-global readers like `get_offline_alert_retries()`) is unchanged — every existing caller works verbatim.
- **`app/services/poll_settings.py`** — same pattern. `load_settings()` / `save_settings(interval_seconds)` now go through Main's `site_settings` row. Public API unchanged.
- **`app/services/sync_service.py`** — `_db_upsert(key, value)` now writes to Main's `site_settings` row instead of `app_settings`. `load_schedule()` reads both `sync_schedule` and `sync_last_result` from Main's `site_settings`. Dropped `AppSetting` / `pg_insert` imports. `_persist_schedule()` and `_persist_sync_state()` paths unchanged in surface — they still call `_db_upsert`. `run_sync()` behavior and signature unchanged — per-site rewrite is Phase 4b.

### Migration notes
- `alembic upgrade head` runs `0015_move_settings_to_site_settings`. It's idempotent against existing data — re-running (e.g. after a manual backout) behaves correctly.
- If a user hand-wrote `site_settings` rows for Main before upgrading (unlikely but supported), those rows are preserved and the matching `app_settings` rows are deleted anyway.
- dev.4 containers restarting against a dev.3 DB perform the move on first boot. Settings persistence survives the migration untouched.

---

## [1.11.0-dev.3] — 2026-04-24

Multi-site Phase 3 — per-site polling. The collector's two global APScheduler jobs (`poll_stats`, `poll_queries`) are replaced by a pair of jobs per active site (`poll_stats_site_<id>`, `poll_queries_site_<id>`). Each site's polls iterate only that site's instances, so a hang on one site's poll tick can't delay another. Poll intervals are still globally configured for now; Phase 4 adds per-site overrides via `site_settings` when the reader migration lands.

### Added
- **`app/services/collector.py::poll_stats_for_site(site_id)`** / **`poll_queries_for_site(site_id)`** — replace the old global `poll_stats` / `poll_queries`. Each polls only the instances belonging to one site.
- **`schedule_site(scheduler, site_id, stats_interval, queries_interval)`** / **`unschedule_site(scheduler, site_id)`** / **`reschedule_all_queries_jobs(scheduler, interval)`** — scheduler-management helpers. Job ids follow the convention `poll_{kind}_site_{uuid}` so dynamic add/remove/reschedule targets the right pair without touching others.
- **`get_active_site_ids()`** — used by startup to enumerate sites needing a poll pair registered.
- **`prune_inactive_state()`** — dedicated APScheduler job running every 5 minutes. Drops per-instance module state dicts (`_last_seen_ts`, `_prev_status`, circuit breaker, offline-alert counters) for instances that have been deactivated, and evicts any leftover `client_manager` clients. The old in-poll prune logic lived inside `poll_queries` and would have been redundantly run N times per tick in a multi-site world.
- **`_is_main_site(site_id)`** helper — the collector uses it to gate the master-blocklist-delta auto-sync notification so only the Main site's master triggers a sync. `sync_service` still has global single-master state in Phase 3; allowing multiple sites' masters to notify would thrash `_last_blocklist_count`. Phase 4 rewrites sync state per-site and this guard drops.

### Changed
- **`app/main.py`** — scheduler setup iterates active sites and calls `schedule_site` for each instead of registering two fixed jobs. The `poll_settings_service` reschedule callback now re-targets every registered queries-poll job via `reschedule_all_queries_jobs`. A new 5-minute `prune_inactive_state` job replaces the old in-poll prune. Startup log message now reports site count.
- **`_poll_stats_for(instance, is_main_site=True)`** — new keyword arg guards the `sync_service.notify_blocklist_count` call. Defaults `True` for back-compat with any ad-hoc callers.

### Unchanged
- `client_manager` — clients are keyed by `instance_id`, agnostic to site. Shared between a site's stats and queries polls exactly as before.
- Circuit breaker, eviction, dedup, offline-retry/alert-count state — all still per-instance.
- Backfill and version-fetch startup tasks — still iterate all active instances globally; one-shot at startup, no per-site scheduler change needed.

### Migration notes
- No DB migration in this release.
- Deployments that restart into dev.3 will see the logger message `Scheduler started: 1 site(s), stats=60s, queries=10s, prune=5min.` (or whatever their intervals are). Polling cadence and circuit-breaker behavior are unchanged for single-site users.
- Users adopting a multi-site `sites:` YAML will see one `Polling queries for <instance>` line per site per tick in logs — one per tick per site is expected. Log volume scales linearly with site count.

---

## [1.11.0-dev.2] — 2026-04-24

Multi-site Phase 2 — YAML loading, config sync, and the `site_settings` inheritance service. No behavior change for existing deployments: the collector, sync service, APIs, and web UI still run exactly as they did in dev.0/dev.1 because the readers (pushover, poll_settings, sync_service) haven't been migrated onto `site_settings` yet — Phase 4 ships that reader rewrite plus the app_settings→site_settings data move together.

### Added
- **`sites:` YAML format** in `pihole_instances.yml` — up to 10 sites per deployment, each with up to 10 Pi-hole instances, its own master, and its own `main:` flag for inheritance. Legacy flat `instances:` YAML continues to work unchanged and is transparently wrapped into an implicit `Default` site.
- **`app/config.py::SiteConfig`** + **`slugify()`** + **`validate_slug()`** + **`load_site_configs()`** — parse both YAML shapes, derive slugs from names, enforce reserved-slug list (`sites`, `inactive`, `admin`, `main`), resolve Main designation (first `main: true` wins; if none flagged, first site becomes Main). `max_sites` setting added (default 10, per-site `max_pihole_instances` stays 10).
- **`app/services/config_loader.py::sync_sites_and_instances()`** (replaces `sync_instances`) — upserts sites by slug and instances by `(site_id, name)`, detects orphans at both layers, handles Main reassignment with settings materialization (copies old Main's `site_settings` into new Main where new Main has NULL), evicts `client_manager` clients for deactivated instances. `sync_instances` kept as an alias for compatibility.
- **`app/services/site_settings.py`** — per-site settings service with Main-fallback inheritance. `get_setting()` resolves NULL-or-missing values against the active Main; `set_setting()` / `clear_setting()` upsert with the established `pg_insert … ON CONFLICT DO UPDATE` + read-back verification pattern. `get_json_setting` / `set_json_setting` convenience wrappers for JSON-encoded values. Module is available but unwired in Phase 2 — Phase 4 migrates the existing settings readers onto it.
- **`pihole_instances.yml.example`** — documents both formats side by side with the slug/main/inheritance semantics.

### Fixed (pre-release correction to dev.0's migration `0013_multisite.py`)
- **Dropped the per-site `app_settings` backfill from migration 0013.** The draft migration filtered on `key LIKE 'sync.%'` / `'pushover.%'` / `'poll.%'`, but the actual keys in use are flat (`sync_schedule`, `sync_last_result`, `pushover_settings`, `queries_poll_interval`), so the backfill would have matched nothing and left per-site settings in `app_settings` indefinitely. Corrected here because dev.0 was never deployed. The app_settings→site_settings data move is now explicitly scoped to Phase 4, paired with the reader rewrite — see the migration plan.

### Changed
- **`app/main.py::_bootstrap`** calls `sync_sites_and_instances` (renamed from `sync_instances`). One call-site updated.

### Migration notes
- No new Alembic migration in this release. `alembic upgrade head` is still at `0014_api_key_site_scope` from dev.1.
- Existing deployments upgrading to dev.2 see the Default site (created by migration 0013 in dev.0) get upserted by slug on startup. Zero row churn.
- Deployments that want to adopt multi-site can swap their `instances:` YAML for a `sites:` YAML on restart; MyPi will create the new sites, move instances under them where the name matches, and flag the old Default site as an orphan if it's no longer referenced. Orphans stay as `is_active=FALSE` rows for manual cleanup — data is never auto-deleted.

---

## [1.11.0-dev.1] — 2026-04-24

Phase 1 addendum — forward-compatibility hook so a future per-site API-key scoping feature won't require another breaking schema migration. No user-visible change; no existing or newly-created key's behavior changes in v1. All keys continue to have access to every site on the deployment.

### Added
- **`api_keys.allowed_site_ids`** — nullable `JSONB` column. `NULL` (the default, and the only value any key has today) means "unrestricted; all sites." A populated array will mean "scoped to these site ids only" once the scoping feature is exposed in a future release. Middleware enforcement will be a one-line null-check: if `NULL`, allow; else `site_id in allowed_site_ids or 403`.

### Migration notes
- `alembic upgrade head` runs `0014_api_key_site_scope.py` — single `ADD COLUMN` on an already-small table. Fast and trivial to roll back.
- iOS design implication: the one-key-per-MyPi-server model still holds. iOS continues to auth once per server, then calls `GET /api/sites` to discover sites and lets the user pick which backend site to view. Same API key covers every site on that server. The scoping column only comes into play when a future release exposes per-site scoped keys for limited integrations.

### Implementation plan impact
- Phase 2 (config loader + Main-reassignment) ships as `1.11.0-dev.2`, not dev.1. The phase-to-version mapping in `docs/multisite-implementation-plan.md` shifts by one; the phase order is unchanged.

---

## [1.11.0-dev.0] — 2026-04-24

Multi-site foundation (Phase 1 of 6 — schema only, no behavior change). A single MyPi deployment will eventually group its Pi-holes into up to 10 sites, each with its own master, replicas, sync cadence, Pushover config, and polling intervals. This release lays the schema; existing deployments are migrated into an auto-created `Default` site flagged as Main, legacy API surfaces and YAML still work unchanged. See `docs/multisite-design.md`, `docs/multisite-migration-plan.md`, and `docs/multisite-implementation-plan.md` for the full plan.

### Added
- **`sites` table** with `id`, `name`, `slug`, `is_main`, `is_active`, `sort_order`, `created_at`. Partial unique indexes enforce exactly one active row with a given name, exactly one active row with a given slug, and exactly one active Main.
- **`site_slug_history` table** — retired slugs stay behind as permanent aliases so changing a site's slug doesn't break bookmarks or scripts.
- **`site_settings` table** with composite PK `(site_id, key)` — the new home for all per-site app settings (`sync.*`, `pushover.*`, `poll.*`). A `NULL` value means "inherit from Main."
- **`pihole_instances.site_id`** FK → `sites.id` with `ON DELETE CASCADE`.
- **`app/models/site.py`** — `Site`, `SiteSlugHistory`, `SiteSetting` ORM models with relationships + cascade.

### Changed
- **`pihole_instances.name` uniqueness** is now scoped to `(site_id, name)` instead of globally unique. Two sites can now each have e.g. a "Living Room" instance. Global `pihole_instances_name_key` dropped, replaced by `uq_pihole_instances_site_name`.
- **`PiholeInstance` ORM model** gains a required `site_id` FK and a `site` relationship.

### Migration notes
- `alembic upgrade head` runs `0013_multisite.py` in a single transaction. A fresh `Default` site (`slug='default'`) is created and flagged Main; every existing `pihole_instance` is reassigned to it; every per-site `app_settings` row (keys beginning `sync.`, `pushover.`, or `poll.`) moves to `site_settings` under that Default site. Truly-global keys stay in `app_settings`.
- Downgrade is supported but lossy: only Main's non-null settings are copied back into `app_settings`; non-Main site settings and their pihole groupings are discarded. Downgrade is a developer escape hatch, not a routine operation.
- No behavior change in this release — the app still reads/writes exactly as before because the Default/Main site transparently wraps existing data. The collector, sync service, APIs, and web UI are unchanged. Those land in subsequent `1.11.0-dev.N` releases per the implementation plan.

---

## [1.10.0] — 2026-04-23

Removed the `hot_spare` YAML flag and its Pushover-suppression plumbing shipped in 1.9.0. That feature was built for a symptom — a "VIP standby" replica flapping through sync — that a side-by-side A/B later attributed to `pihole-FTL` on a Raspberry Pi 3 wedging at the TLS handshake rather than anything hot-spare-specific. The RPi5 replacement under identical MyPi / FTL config never exhibited the flap. Suppressing notifications for a whole class of replicas was papering over an RPi3-specific FTL bug, so the flag is gone. The general-purpose sync-path retry on transient socket errors (`ssl.SSLError` / `httpx.ConnectError` / `httpx.RemoteProtocolError`) stays — it was never hot-spare-specific.

### Removed
- **`hot_spare: true` field in `pihole_instances.yml`** and its Pushover-suppression branch in `sync_service.py`. A sync failure on any replica now always pages (subject to the existing per-instance circuit breaker and offline-alert retry count).
- **`is_hot_spare` column** on `pihole_instances` (dropped via migration `0012`). Also removed from `GET /api/instances`, `GET /api/instances/stale`, and `GET /api/sync/status.results[]`.
- **`app/services/sync_service.py::InstanceSyncResult.is_hot_spare`**, all the load / persist / pushover-filter code that referenced it, and the master-vs-hot-spare branching in `app/config.py::load_instance_configs`.

### Documentation
- **README "Low-traffic or hot-standby Pi-holes" section** rewritten as **"Flapping on a Raspberry Pi 3"**. Documents the 2026-04-23 A/B that isolated the wedge to `pihole-FTL` on RPi3 hardware (kernel accepts SYN, FTL never picks up the socket), the diagnostic fingerprint (`nc -z` passes while `curl` / `httpx` time out at TLS handshake), and the recovery (`systemctl restart pihole-FTL`; migrate to Pi 4/5 for a durable fix).
- `pihole_instances.yml.example` — removed the dormant-standby block and the `hot_spare:` field documentation.

### Migration notes
- `alembic upgrade head` runs `0012_drop_hot_spare`, which drops the `is_hot_spare` column. No data loss beyond the flag itself — the column only recorded configuration state, not observations.
- If you had `hot_spare: true` in `pihole_instances.yml`, remove it before restarting the container (leaving it won't break anything; MyPi ignores unknown YAML keys, but it's dead config).

---

## [1.9.4] — 2026-04-23

Diagnostic: the collector's poll-failure WARN logged the exception's `str()` but not its type. `httpx.ConnectError()` and similar bare exceptions produce an empty string, so operators saw `Failed to poll stats for pihole4:` with no way to distinguish `ConnectError` from `ReadError` from `SSLError` from `RemoteProtocolError`. This was blocking diagnosis of intermittent wedges on an old Raspberry Pi 3 test target whose hardware telemetry was otherwise clean (no under-voltage, no SD I/O errors, no NIC counter errors, no memory pressure).

### Changed
- **`app/services/collector.py`** — both poll-failure WARN lines now include `type(exc).__name__` alongside the exception message. Matches the diagnostic pattern established in `pihole_client._authenticate` (dev.12, 1.8.0). The next occurrence will log e.g. `Failed to poll stats for pihole4: ConnectError:` instead of the current `Failed to poll stats for pihole4:`, making the exception class visible even when `str(exc)` is empty.

### Migration notes
- None. Log-message-only change.

---

## [1.9.3] — 2026-04-21

Bugfix: the dashboard "Queries over time" chart silently hid outages. Periods with zero DNS queries for every range (`Today`, `Last 24 h`, `Last 48 h`, `Last 7 days`, `Last 30 days`, ad-hoc) were dropped from the response entirely, so Chart.js drew the series as if the outage never happened.

### Fixed
- **`/api/stats/history` now returns every bucket in the requested range, not just buckets that had queries.** The old query did `SELECT date_bin(...) AS bucket, count(*) FROM query_log WHERE timestamp >= since GROUP BY bucket` — any bucket with zero rows was simply absent from the result set. A 3-hour outage across 30-minute buckets produced 6 missing rows, and the bar chart rendered as if those three hours never existed. Rebuilt the query as a `generate_series(date_bin(...start), date_bin(...end), interval)` of every expected bucket, `LEFT JOIN`ed against the aggregated counts, with `COALESCE(..., 0)` on the query/blocked columns. Outages now render as empty bars on the x-axis — reflecting what actually happened rather than smoothing the chart to accommodate missing data. File: `app/api/stats.py`.

### Migration notes
- None. No schema change, no config change. The API response shape is unchanged — existing clients just receive additional zero-valued buckets where they previously got nothing.

---

## [1.9.2] — 2026-04-20

Bugfix: the dashboard "Queries over time" chart rendered incorrectly for every time range past 24 hours. Two issues compounded.

### Fixed
- **`/api/stats/history` bucketing silently ignored strides >60 minutes.** The old bucket expression was `date_trunc("hour", timestamp) + make_interval(mins => floor(extract('minute', timestamp) / bucket_minutes) * bucket_minutes)`. For any `bucket_minutes` between 61 and 1440, `floor(minute / bucket_minutes)` is always 0, so buckets collapsed back to hourly — 48 bars for 48 h, 168 bars for 7 d, 720 bars for 30 d. Replaced with PostgreSQL `date_bin('N minutes', timestamp, epoch)` (PG 14+, so safe on the required PG 18), which honours the full stride and produces correctly-aligned bucket boundaries. File: `app/api/stats.py`.
- **Dashboard chart bucket sizing + labels now match the selected range.** `getTimeParams` in `app/static/js/dashboard.js` now requests 2-hour buckets for `Last 48 hours` (24 bars) and 1-day buckets for `Last 7 days` / `Last 30 days` (7 / 30 bars). Added `fmtChartLabel`: daily buckets show `MMM DD`, sub-daily buckets on a multi-day window show `M/D HH:MM`, intraday buckets keep the existing `HH:MM`. Fixes the "labels wrap around with no date context" complaint on any range past 24 h.

### Migration notes
- None. No schema change, no config change. Clear browser cache or hard-refresh the dashboard after deploying so the updated `dashboard.js` loads.

---

## [1.9.1] — 2026-04-20

Follow-up to 1.9.0 after independent reviews from Gemini and Grok. Both converged on removing the dead `alert_no_logs` wiring; they diverged on proactive connection recycling, which is deliberately **not** shipped here (see note below). No behaviour change beyond the dead-UI removal and doc polish.

### Removed
- **`alert_no_logs` / `no_logs_minutes` toggle and threshold.** The UI checkbox, threshold input, request schema fields, `pushover` module state, and `load_settings` / `save_settings` plumbing all advertised an alert that was never implemented — no code path ever called `notify_no_logs`. An operator toggling it on got zero coverage. Dropped cleanly:
  - `app/templates/settings.html` — checkbox + minutes input removed
  - `app/static/js/dashboard.js` — `po-alert-no-logs` / `po-no-logs-minutes` getters/setters removed from the settings form
  - `app/api/notifications.py::PushoverSettingsRequest` — fields removed
  - `app/services/pushover.py` — module state, `load_settings`, `save_settings`, `get_settings`, `get_settings_raw` no longer reference them. Legacy persisted keys in `app_settings.pushover_settings` JSON are silently ignored on load and drop out on next save — no migration required.

### Documentation
- **README: circuit-breaker tuning profiles** — added an "Aggressive / Stable / Lenient" table under the env-var reference per Gemini's recommendation, and a note that the knobs do **not** auto-scale with poll interval (transport instability isn't proportional to how often you check).
- **README: `max_keepalive_connections=2` is load-bearing** — explicit callout under "Low-traffic or hot-standby Pi-holes" explaining why the 1.7.6 keepalive=0 path was reverted (RPi3 + civetweb + mbedTLS handshake churn wedged FTL's TLS session table). Future maintainers reading this section need the context before they're tempted to force-close keepalive again.

### Deferred
- **Proactive client-recycle** (either Gemini's inline reap-on-use or Grok's APScheduler recycle job). Both were pitched as the "cleaner" structural fix for the residual `pihole3` idle-close WARN. Held in the "next try" bucket: the sync-path flap that motivated 1.9.0 is already fixed, the remaining symptom is cosmetic (dev.12 explicit acceptance), and either form of proactive recycling increases TLS handshake count on healthy instances — measurably worse than today's keepalive-stays-warm steady state on `pihole1` / `pihole2`. If the WARN ever escalates beyond log noise, the preferred shape is last-successful-use-aged eviction in `client_manager`, not wall-clock-aged or background-scheduled.

---

## [1.9.0] — 2026-04-20

Targets the "dormant VIP secondary flap" reported under the 1.8.x soak: a Pi-hole sitting behind a shared VIP as a hot standby receives no DNS traffic while the primary holds the address. Its persistent keepalive socket to MyPi therefore sits idle between 60 s polls, and CivetWeb closes idle keepalive TCP connections on a short timeout. The stats/queries collector already self-heals that symptom by evicting the client and retrying on the next tick; **the sync path did not** — a single half-open socket during sync failed the replica outright and fired a generic Pushover.

### Added
- **`hot_spare: true` field in `pihole_instances.yml`.** Marks a replica as a dormant VIP secondary. If **all** failing replicas in a sync are hot spares, the Pushover is suppressed; the result is still recorded in `sync_last_result` and shown in the UI. If any non-hot-spare replica fails in the same sync, Pushover fires with the full list (including any hot-spare failures) so the operator sees the complete picture. The flag does **not** change the stats-poll offline alert — a hot spare is expected to be online, so a genuine outage still pages. Cannot be combined with `master: true` (logged + ignored).
- **`is_hot_spare` column** in `pihole_instances` (migration `0011`). Also surfaced on `GET /api/instances`, `GET /api/instances/stale`, and each entry of `GET /api/sync/status.results[]` so downstream UI / the iOS app can show which nodes are dormant standbys.

### Changed
- **Sync replicas now retry once on transient connection errors.** `_sync_replica` catches `ssl.SSLError` / `httpx.ConnectError` / `httpx.RemoteProtocolError` on `post_teleporter`, evicts the persistent client via `close_client`, and retries with a fresh connection — matching the self-heal the stats/queries collector already did. This removes the dominant flap source for low-traffic replicas. Other error classes (auth, HTTP 4xx/5xx, post-retry failures) still report `error` for that replica as before.
- **Sync-failure Pushover body now names the failing replicas.** Previous releases sent the generic "One or more replicas failed to sync"; the notification body now reads `pihole-spare: ConnectError(...); pihole3: RemoteProtocolError(...)` — one `{name}: {error}` per failure, semicolon-separated. Master-level failures (no teleporter exported, no master configured) still surface the top-level error message.

### Migration notes
- `alembic upgrade head` adds the `is_hot_spare` column with `server_default=false`, so existing rows are backfilled as non-hot-spare. No behaviour change until an operator sets `hot_spare: true` in `pihole_instances.yml` and restarts the container.

---

## [1.8.1] — 2026-04-20

First Dependabot sweep after activating `.github/dependabot.yml` in 1.8.0. No code changes — all bumps came in as Dependabot PRs, each CI-green before merge. Higher-risk majors (fastapi, bcrypt, cryptography, uvicorn, python 3.14) are held open as PRs for separate review.

### Changed

- **Python dependencies (`requirements.txt`):**
  - `pydantic` 2.10.3 → 2.13.3
  - `pydantic-settings` 2.7.0 → 2.14.0
  - `sqlalchemy` 2.0.36 → 2.0.49
  - `alembic` 1.14.0 → 1.18.4
  - `asyncpg` 0.30.0 → 0.31.0
  - `python-jose` 3.3.0 → 3.5.0
  - `python-multipart` 0.0.20 → 0.0.26
  - `jinja2` 3.1.4 → 3.1.6
  - `pyyaml` 6.0.2 → 6.0.3
- **GitHub Actions (`.github/workflows/docker-publish.yml`):**
  - `actions/checkout` 4.2.2 → 6.0.2
  - `docker/setup-buildx-action` 3.10.0 → 4.0.0
  - `docker/build-push-action` 6.15.0 → 7.1.0
  - `docker/login-action` 3.3.0 → 4.1.0
  - `docker/metadata-action` 5.6.1 → 6.0.0

---

## [1.8.0] — 2026-04-20

1.8.0 closes the `hardening-review` branch. The `dev.1` … `dev.16` entries below capture the full per-iteration detail; this top-level summary is what changed versus **1.7.6**.

### Added
- **Read-only API keys** — `api_keys.is_read_only` column (migration `0009`); `require_mutation` dependency rejects read-only keys from every mutation endpoint with `403`.
- **Security headers middleware** — `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, Content-Security-Policy, and `Strict-Transport-Security` (when `SECURE_COOKIES=true`).
- **Rate limits on mutation endpoints** — `/api/sync` (10/min), `/api/domains/{deny,allow}` (30/min each), `/api/notifications/test` (5/min), `/api/notifications/validate` (10/min), `/api/auth/change-password` (5/min).
- **Audit logging on every mutation handler** — `user=<username>` + action + target, across domains, auth, sync, instances, notifications, and poll settings.
- **Pushover credentials encrypted at rest** using the same Fernet key already protecting Pi-hole API passwords; legacy plaintext rows detected and transparently re-encrypted on next save.
- **Optional split secrets** — `JWT_SECRET_KEY` and `API_KEY_SALT` let operators rotate JWT signing or API key HMAC independently; both fall back to `SECRET_KEY`.
- **Teleporter ZIP validation** — master's export is CRC-checked and sanity-validated client-side before any replica receives it (Pi-hole v6 has no server-side staging — a bad export would otherwise overwrite every replica).
- **Per-instance circuit breaker** — a flap-prone Pi-hole is suspended for a cooldown after N consecutive connection failures; one probe poll closes it on success or re-arms it on failure. Stats and queries share breaker state keyed by instance id. Tunable via `CIRCUIT_FAIL_THRESHOLD` / `CIRCUIT_COOLDOWN_SECONDS` / `CIRCUIT_DEDUP_SECONDS`; `AUTH_BACKOFF_SECONDS` exposes the 429-retry cooldown.
- **Clean session logout** — `PiholeClient.close(logout=True)` now issues `DELETE /api/auth` on shutdown / instance removal so SID slots are released immediately (prevents `webserver.api.max_sessions` saturation across repeated restarts).
- **Periodic backoff-reminder WARN** once per 60 s while the auth backoff is active, so operators can see *why* an instance isn't reauthenticating.
- **API-key traffic tagged in the log** — every request authenticated via `X-API-Key` emits one INFO line naming the key; cookie/Bearer traffic is silent.
- **Dark mode on `/docs`** (Swagger UI) — follows the dashboard theme live, including system-preference changes.
- **Dependabot** on a weekly schedule covering `pip`, `github-actions`, and `docker`.
- **Dockerfile hardening** — image runs as unprivileged user `app` (UID 1000); `HEALTHCHECK` against `/api/health` via `curl`.

### Changed
- **`ENABLE_API_DOCS` default flipped to `false`** — fail-closed. Set `ENABLE_API_DOCS=true` in `.env` to re-enable `/docs`, `/redoc`, and `/openapi.json` together (e.g. for regenerating an iOS OpenAPI client).
- **HTTP keepalive re-enabled on the Pi-hole client** (`max_keepalive_connections=2`) — the 1.7.6 `keepalive=0` override was redundant with the self-healing eviction path and expensive on slow hardware (2 TLS handshakes/min/instance wedged FTL's civetweb TLS stack periodically on a Raspberry Pi 3).
- **Background tasks tracked** — every `asyncio.create_task` spawned from `main.py`, `sync_service.py`, and `collector.py` is now stashed in a module-level set so uncaught exceptions log instead of vanishing, and schedule loops can be cancelled and replaced cleanly.
- **Circuit-breaker + auth-backoff tunables exposed as environment variables** so operators can retune a flap-prone Pi-hole without rebuilding.

### Fixed
- `/openapi.json` 500 caused by `from __future__ import annotations` + slowapi wrappers in `app/api/domains.py`.
- `/api/auth/logout` Bearer-token revocation — the `Authorization` param was declared as `Cookie` instead of `Header`, so Bearer logouts never added the JTI to `revoked_tokens`.
- Collector dict leak — `_prev_status`, `_offline_retry_count`, `_offline_alert_count` now pruned alongside `_last_seen_ts` on instance deactivation.
- `_readonly_flag` ContextVar reset race in `app/auth.py::get_current_user`.
- `YAML load failures` no longer crash startup — a malformed `pihole_instances.yml` now starts the app with no instances instead of erroring before lifespan runs.
- `api_keys.user_id` FK now has `ON DELETE CASCADE` at the DB layer (migration `0010`).
- Persistent Pi-hole clients are evicted when an instance is removed from the YAML.
- Sync service no longer leaks untracked scheduled-loop or auto-sync tasks; schedule reloads cancel and replace cleanly.
- `pushover.save_settings` no longer updates in-memory state before DB verify.
- Sidebar "API Docs" link hidden when `ENABLE_API_DOCS=false` (dev.7 missed the persistent nav entry).
- `poll_settings.save_poll_settings` no longer echoes raw exceptions (schema/column leak vector).
- App lifespan now disposes the asyncpg engine on shutdown so the connection pool is released cleanly.
- Eviction-triggered `DELETE /api/auth` regression from dev.14 fixed in dev.15 — `close()` now takes a `logout` kwarg and only truly-done paths pass `logout=True`.

### Removed
- Dead code: `PiholeClient.get_top_stats`, `PiholeClient.get_history`, `PiholeTopStats`, `Settings.validate_encryption_key_at_startup`, and the `load_schedule` startup diagnostic that re-wrote `app_settings` on every boot.

### Independent reviews

1.8.0 incorporates fixes identified by two external LLM-based audits — **Google Gemini** (adversarial security review) and **Grok** (full architecture + security review). See README → *Independent reviews* for the items verified as already-correct and the items changed in response.

### Known, accepted behaviour

- **Low-traffic / hot-standby Pi-holes may occasionally flap.** Pi-hole v6's CivetWeb closes idle keepalive sockets on a short timeout that is not exposed in the Pi-hole UI or `.toml`. The circuit breaker absorbs the flap locally; if the 5-minute cooldown crosses the offline-alert threshold, raise the offline-alert retry count in Settings → Notifications. See README → *Low-traffic or hot-standby Pi-holes*.

---

## [1.8.0-dev.16] — 2026-04-20

### Changed

- **Circuit-breaker and auth-backoff tunables are now environment variables (`app/config.py`, `app/services/collector.py`, `app/services/pihole_client.py`, `.env.example`).** Previously `_CIRCUIT_FAIL_THRESHOLD` (3), `_CIRCUIT_COOLDOWN` (300 s), `_CIRCUIT_DEDUP_WINDOW` (2 s), and `AUTH_BACKOFF_SECONDS` (300 s) were module-level constants — operators had to rebuild the image to retune a flap-prone Pi-hole. They're now `CIRCUIT_FAIL_THRESHOLD`, `CIRCUIT_COOLDOWN_SECONDS`, `CIRCUIT_DEDUP_SECONDS`, and `AUTH_BACKOFF_SECONDS` on `Settings`, loaded from `.env` via pydantic-settings. Defaults are identical to the previous hard-coded values so behaviour is unchanged unless an override is set. Motivated by Grok's dev.15 audit — zero new behaviour, pure knob exposure.

---

## [1.8.0-dev.15] — 2026-04-20

### Fixed

- **Stop issuing `DELETE /api/auth` on connection-error evictions (`app/services/pihole_client.py::close`, `app/services/client_manager.py::close_client`).** dev.14 made `PiholeClient.close()` unconditionally issue `DELETE /api/auth` before tearing down httpx. That was the right fix for the shutdown path (release Pi-hole session slots immediately) but it also fired on the collector's connection-error eviction path — and eviction there fires once per minute on pihole3's flap-prone keepalive. Each eviction destroyed a SID that was still valid on Pi-hole's side, so the next poll would come back, restore the SID from DB, get a `401`, and have to re-auth. Logs at 15:26–15:28 showed the pattern clearly: eviction → DELETE → restored SID → `401` → `POST /api/auth` → `200`, every minute. `close()` now takes a keyword-only `logout` flag (default `False`). Only the shutdown (`close_all_clients`), config-loader removal (`config_loader.py`), and active-set pruning (`collector.py` watermark cleanup) paths pass `logout=True`. Connection-error evictions in `poll_stats`/`poll_queries` keep the default — drop the broken TCP connection and the stale local state, but leave the SID intact for the next poll to reuse. The logout path also now clears the persisted SID in the DB (`save_sid(..., None)`) so a later startup doesn't try a known-dead one.

---

## [1.8.0-dev.14] — 2026-04-20

### Fixed

- **Clean session logout on client shutdown (`app/services/pihole_client.py::close`).** `PiholeClient.close()` now issues `DELETE /api/auth` with the current SID before tearing down the httpx client, so the session slot is released back to FTL immediately. Previously a MyPi restart (or any `client_manager.close_client` path) walked away silently and left the SID to expire on its own inactivity timeout. Across repeated restarts this accumulated stale sessions against Pi-hole's `webserver.api.max_sessions` (default 16) and eventually saturated the limit — which is exactly how a second MyPi deployment hit a `429 Too Many Requests` from its master (`mnpihole1`) mid-sync today and then stayed stuck in the auth backoff for the next 5 minutes. The DELETE is best-effort (5 s timeout, wrapped in try/except) — if the Pi-hole is already gone we still proceed with the local teardown.

### Added

- **Periodic backoff-reminder WARN while auth is in cooldown (`app/services/pihole_client.py::_authenticate`).** When a 429 triggers the 300-second `AUTH_BACKOFF_SECONDS` window, subsequent `_authenticate` calls are silently skipped — operators joining the log mid-window only saw the generic downstream `Authentication failed` and had no visibility into *why*. Now the first skip in each 60-second slice emits a WARN naming the instance and the remaining cooldown seconds (`Auth to <url> is in cooldown — Ns remaining before next attempt`). Still rate-limited to one WARN per minute so a stuck instance doesn't flood the log. Motivated by the same mnpihole1 incident — once the 429 landed, 5 minutes of downstream failures gave no hint that the client itself was deliberately not retrying.

---

## [1.8.0-dev.13] — 2026-04-20

### Added

- **API-key traffic is now tagged in the log (`app/auth.py::get_current_user`).** Every request that authenticates via `X-API-Key` emits one INFO line naming the key — e.g. `api-key "ios-beta" → GET /api/stats/summary`. Web-UI requests (session cookie) and Bearer JWT requests produce no extra log line, so the signal is bounded to automation traffic. Motivated by the mypi-ios companion app entering beta: being able to tell iOS/automation calls apart from browser calls without grepping headers makes debugging the mobile client considerably less painful.

---

## [1.8.0-dev.12] — 2026-04-20

### Changed

- **Reverted the dev.11 channel split in `app/services/client_manager.py` — back to one `PiholeClient` per instance.** The channel-per-poll-type design fixed dev.10's breaker double-count but introduced a worse failure on slow hardware: every dev.11 eviction triggered *two* simultaneous `POST /api/auth` calls (stats + queries) against the same FTL. pihole3's Raspberry Pi 3 couldn't serve two concurrent argon2 password verifications + TLS handshakes — both auths failed, both channels stayed in an "Authentication failed" loop, and the instance flapped within ~30 minutes of a fresh RPi reboot. pihole1/pihole2 tolerated the auth storm on faster hardware; pihole3 did not. One session per instance (dev.10 structure) is what actually worked on this hardware.

### Added

- **Circuit-breaker failure dedup in `app/services/collector.py` (`_CIRCUIT_DEDUP_WINDOW = 2.0` seconds).** This is the 5-line fix for the original dev.10 problem the channel split was trying to solve. Stats and queries are scheduled concurrently and share the persistent TCP/TLS connection — when it goes bad both polls fail in the same tick. `_breaker_failure` now treats any failure within 2 s of the last counted failure as the same underlying event and doesn't increment the counter. The breaker still trips on three genuinely independent failure events, just not on the same connection dying once. Without this, pihole1 was flapping under dev.10 because a single transient idle-close counted as 2 toward the threshold of 3.

### Fixed

- **Auth failures are now logged at WARNING with the actual cause (`app/services/pihole_client.py::_authenticate`).** Previously a 4xx/5xx auth response was silently dropped and an httpx transport error (SSL handshake, timeout, connection reset during auth) was logged at DEBUG — operators only ever saw the generic downstream `ConnectionError: Authentication failed for <url>`. Now each branch logs the HTTP status + response snippet or the exception type + message, so the next time pihole3 wedges we'll see *why* auth failed instead of having to guess. This is how we would have diagnosed the dev.11 auth storm in minutes instead of an hour.

---

## [1.8.0-dev.11] — 2026-04-20

### Fixed

- **Decoupled stats and queries polling onto independent PiholeClient channels (`app/services/client_manager.py`, `app/services/collector.py`).** dev.10 re-enabled HTTP keepalive, which fixed pihole3's RPi3 wedge but coupled stats and queries onto the same TCP/TLS connection. When that single connection went bad — a civetweb/FTL idle-timeout, a brief network blip — *both* poll paths failed in the same tick, double-counting the per-instance circuit breaker (visible in the dev.10 logs as breaker trips firing at `(3 consecutive failures)` and `(4 consecutive failures)` within the same millisecond). That regression caused pihole1, which had been healthy for weeks, to start flapping.

  `client_manager.get_client` now accepts a `channel` argument and keys its registry by `(instance_id, channel)`. The collector opens separate `stats` and `queries` channels per instance; sync, domain lookups, version checks, and backfill continue to share the `default` channel. The eviction path closes only the failing channel, and the breaker per-instance counter only advances when both paths are failing — which is exactly the signal the breaker is meant to detect. Only the `default` channel restores/persists `pihole_instances.session_sid` to the DB; stats/queries channels auth fresh on first use so they don't race each other to overwrite the canonical SID.

  Net effect: a single bad connection can only take out one poll type; the other keeps polling and its success resets the breaker. Transient blips stop being logged as flaps, and the keepalive benefit from dev.10 is preserved for pihole3.

- **`client_manager.close_client(instance_id, channel=...)` now closes a single channel**; new `client_manager.close_instance(instance_id)` closes all channels for an instance (used by `config_loader` on instance removal and by the `poll_queries` deactivation-prune path).

---

## [1.8.0-dev.10] — 2026-04-20

### Fixed

- **Re-enabled HTTP keepalive on the Pi-hole client (`app/services/pihole_client.py::open`).** The 1.7.6 hardening shipped `max_keepalive_connections=0`, which forced a fresh TCP + TLS handshake on every request. That was belt-and-suspenders on top of the self-healing eviction path in `app/services/collector.py` (which already swaps a dead client on `ssl.SSLError | ConnectError | RemoteProtocolError`). On slow hardware — a Raspberry Pi 3 running Pi-hole/FTL — the resulting 2 TLS handshakes per minute per instance periodically wedged FTL's civetweb TLS stack and produced the `SSLV3_ALERT_HANDSHAKE_FAILURE` recurrence the dev.8 circuit breaker was added to absorb. Bumped the limit to `max_keepalive_connections=2` so the persistent PiholeClient reuses its TCP/TLS connection across polls; the eviction path and the dev.8 breaker remain as safety nets if a connection does go bad.

  **Why this is the right fix and not a regression:** the original 1.7.6 bug was half-open connections accumulating; the eviction-on-error path shipped in the *same* commit is what actually closes that loop. The `keepalive=0` override was redundant, and in this soak window we learned it has a real cost on slow targets.

---

## [1.8.0-dev.9] — 2026-04-20

### Fixed

- **Sidebar "API Docs" link no longer renders when `ENABLE_API_DOCS=false`.** The dev.7 gating covered the Settings page card but missed the persistent nav link in `app/templates/base.html`, so every authenticated page still showed a sidebar entry that 404'd on click. Now wrapped in `{% if enable_api_docs %}` — matches the Jinja global already wired in `app/main.py` and the existing gate in `app/templates/settings.html`.

---

## [1.8.0-dev.8] — 2026-04-20

Reliability fix for slow/flaky Pi-hole instances observed during the 1.8.0 soak.

### Added

- **Per-instance circuit breaker in `app/services/collector.py`.** After 3 consecutive SSL/connection failures against a single Pi-hole, polling for that instance is suspended for 5 minutes; the first poll after cooldown is a probe that either closes the breaker on success or re-arms it on failure. Stats and queries share the same breaker state keyed by instance id (they hit the same FTL). The breaker only gates the network call — stats still writes an `offline` `StatsSnapshot` while the breaker is open, so the UI stays truthful and the existing Pushover retry-then-alert flow continues to work unchanged.

  **Why:** the 1.7.6 self-healing eviction + `max_keepalive_connections=0` fix stops MyPi from accumulating half-open connections, but it cannot un-wedge a Pi-hole's FTL TLS session table once FTL itself gets stuck (reproduces periodically on a Raspberry Pi 3). Hammering at the normal cadence only prolongs the wedge; cooldowns give FTL room to recycle state and dramatically reduce the log-flood + online/offline flapping in the UI. Thresholds (`_CIRCUIT_FAIL_THRESHOLD = 3`, `_CIRCUIT_COOLDOWN = 5 min`) are module-level constants for now — can be promoted to env vars later if tuning proves necessary during soak.

  Wired alongside the existing client-eviction path, pruned in `poll_queries()` when an instance is deactivated, and cleared in `shutdown()`.

---

## [1.8.0-dev.7] — 2026-04-19

Pre-1.8.0 stabilisation pass. Single behaviour change ahead of the soak window.

### Changed

- **`ENABLE_API_DOCS` default flipped to `false`.** Recommended by Grok in the post-dev.6 review pass — fail-closed posture for the upcoming 1.8.0 stable. Setting `ENABLE_API_DOCS=true` in `.env` re-enables `/docs` (Swagger UI), `/redoc`, and `/openapi.json` as a unit; leaving it unset gives all three a 404. Wired in `app/config.py`, `app/main.py` (both `openapi_url=` and `redoc_url=` are now gated — previously `redoc_url` defaulted to `/redoc` and would have served a broken page once the schema endpoint was disabled), `app/templates/settings.html` (the API card hides the `/docs` and `/redoc` links and shows a hint about the env var instead), `.env.example`, and the `README.md` env-var table + REST API section.

  **Upgrade note for anyone driving the iOS OpenAPI client off this server:** add `ENABLE_API_DOCS=true` to your `.env` before pulling 1.8.0-dev.7 — the schema endpoint will otherwise 404 and client regeneration will fail.

---

## [1.8.0-dev.6] — 2026-04-19

Second pass of the Gemini adversarial review across `auth.py`, `config.py`, `main.py`, the `models/`, `services/`, and `api/` modules. Most findings were already addressed by earlier hardening work; this batch closes the 15 items that were both real and worth fixing. Items where Gemini was schema-blind, where the actual code already did more than the proposed fix, or where the suggestion was speculative future scope were rejected.

### Added

- **Optional split secrets — `JWT_SECRET_KEY` and `API_KEY_SALT`.** Both default to empty; when empty they fall back to `SECRET_KEY`, preserving current behaviour. Operators who want to rotate JWT signing keys without invalidating issued API keys (or vice versa) can now do so by setting the relevant variable. Wired in `app/config.py`, `app/auth.py` (`_jwt_key()` / `_api_key_salt()` helpers), and `.env.example`.
- **Audit logging on every mutation endpoint.** Each mutation handler now logs `user=<username>` plus the action and target so the standard application log doubles as an audit trail. Covers `app/api/domains.py` (allow/deny add+remove on all instances), `app/api/auth.py` (API key create+revoke, change-password, set session timeout), `app/api/sync.py` (manual sync trigger + schedule update), `app/api/instances.py` (delete stale instance), `app/api/notifications.py` (Pushover settings save + test send), `app/api/poll_settings.py` (poll interval set).
- **Pushover credentials encrypted at rest.** `app/services/pushover.py` now Fernet-encrypts `app_token` and `user_key` before persisting them to `app_settings`, using the same `_get_fernet()` key already used for `pihole_instances.api_password`. Legacy plaintext rows are detected via `InvalidToken` on load and transparently re-encrypted on the next save (no migration required).
- **Alembic migration `0010_api_key_user_cascade.py`.** Adds `ON DELETE CASCADE` to the `api_keys.user_id` foreign key. The ORM-side relationship already declared `cascade="all, delete-orphan"`, so the in-process behaviour is unchanged — but a direct DB-level user delete (psql, data-fix script) would previously have failed with a FK violation. Schema now matches ORM intent.

### Fixed

- **`_readonly_flag` ContextVar reset race in `app/auth.py::get_current_user`.** The flag was reset to `False` at the *top* of the function, which meant a nested resolution from `get_current_user_optional` (when both deps are wired into the same request) could stomp the parent call's value if it ran second. Now resolved exactly once, at the *end*, based on which auth method actually authenticated the principal — eliminates the cross-call interference.
- **Unmasked `ENCRYPTION_KEY` no longer logged.** When `_ensure_encryption_key` auto-generates a new key (no `ENCRYPTION_KEY` env var, no row in `app_settings`), the warning that prompts the operator to pin it in `.env` no longer includes the raw key in the log line. Operators now read the key from the `app_settings` table instead.
- **YAML load failures no longer crash startup.** `app/config.py::load_instance_configs` wraps `yaml.safe_load(f)` (and the underlying file open) in a `try/except (OSError, yaml.YAMLError)`, logs a warning, and returns an empty list. A malformed `pihole_instances.yml` now starts the app with no instances configured rather than erroring out before the lifespan even runs.
- **`api_keys.user_id` foreign key now has `ON DELETE CASCADE`** at the DB layer (model + migration `0010` above).
- **Persistent Pi-hole clients are evicted when an instance is deactivated.** `app/services/config_loader.py::sync_instances` now collects the IDs of every instance it deactivates (removed from `pihole_instances.yml`) and calls `client_manager.close_client(...)` for each after commit. Previously the client_manager would keep an open authenticated session against a Pi-hole that was no longer part of the active set.
- **`app/services/sync_service.py`: untracked startup `asyncio.create_task`.** `load_schedule()` re-armed the `_scheduled_loop(...)` after a restart but discarded the returned task. The bare task reference could be garbage-collected mid-sleep, AND a subsequent `set_schedule` user action could not cancel it (it would arm a *second* loop alongside the first). Now stashed in the module-level `_schedule_task` so `set_schedule` can cancel-and-replace it.
- **`app/services/sync_service.py`: untracked `asyncio.create_task` in `notify_blocklist_count` auto-sync.** The blocklist-changed auto-sync trigger called `asyncio.create_task(run_sync(...))` and discarded the task; any uncaught exception inside `run_sync` was therefore silently swallowed. Replaced with `_spawn(...)` so failures get logged via the existing `_done` callback.
- **`app/services/pushover.py::save_settings` updated in-memory state *before* DB verification.** If the verify-write read-back failed (DB drift, transient error, schema mismatch), the in-memory globals had already been overwritten with the incoming values while the persisted row still held the previous values — the next `load_settings()` would then silently flip the in-memory state back. The global assignment is now strictly *after* the verify block, so a verify failure raises before any in-memory drift can occur.
- **`app/api/poll_settings.py::save_poll_settings` no longer echoes the raw exception.** The 500 response previously included `f"Failed to save poll settings: {exc}"`, which can leak DB schema names, column names, or SQL fragments to the caller. Logged via `logger.exception(...)` for the operator and a generic detail returned to the client (matches the pattern already used in `app/api/sync.py` for `set_schedule`).
- **`app/main.py` lifespan shutdown leaves no DB connections dangling.** After the scheduler stops and the collector shuts down, the lifespan now waits up to 5 s for any tracked background tasks to finish, then calls `engine.dispose()` to release the asyncpg pool back to PostgreSQL instead of relying on TCP timeouts after the worker exits.
- **Optional startup loads now soft-fail instead of taking the app down.** A new `_soft_load(name, coro)` wrapper in `app/main.py` guards `pushover_service.load_settings()`, `version_check_service.load_settings()`, and `pihole_version_check_service.load_settings()` — all three are non-critical (services degrade gracefully without their persisted state), so a transient DB hiccup at boot now logs a warning and continues. Hard-required loads (`sync_service.load_schedule`, `session_settings.load_settings`, `poll_settings_service.load_settings`) deliberately stay outside the wrapper so misconfiguration is still loud.

### Audit items that did **not** require changes

- **API-key `last_used_at` commit on every authenticated request** — kept as a commit (not a flush). The audit-trail value of having `last_used_at` survive a request failure outweighs the per-request commit cost on this workload (sub-1 rps web UI + low-frequency iOS polling).
- **Legacy SHA-256 → HMAC-SHA256 transparent upgrade** — race claim was a false positive. The upgrade path is idempotent: two concurrent requests with the same legacy key would both attempt to set the same final hash and `key_hash_algo`, no conflict.
- **Backfill loop in `app/services/collector.py::backfill_queries_for`** — Gemini's "fix" was strictly less capable than the existing implementation, which already does hourly window splitting + paginated reads up to 20 × 10k pages per window with a no-progress guard. Gemini was working from a truncated paste.
- **Missing Alembic migrations / `RevokedToken` cleanup / `ON DELETE CASCADE` on `pihole_instances` / compound indexes on `query_logs` and `stats_snapshots` / TOCTOU race on `/api/sync` POST** — all already implemented (migrations 0001–0009; cleanup at `collector.py:399-401`; cascades at `models/pihole.py:94`/`:119`; compound indexes at `models/pihole.py:110`/`:135`; `asyncio.Lock` check at `sync_service.py:269-272`).

### Internal

- `VERSION` → `1.8.0-dev.6`. README badge updated to match.

---

## [1.8.0-dev.5] — 2026-04-19

Follow-up to Grok's full architecture and security review. Verified ~11 items as already correct (JWT cookie flags, `SECRET_KEY` enforcement, bcrypt, rate limiting, query-log indexes, etc.) and closed the three meaningful gaps that remained.

### Added

- **`ENABLE_API_DOCS` setting** (default `true`, preserves current behaviour). Setting `ENABLE_API_DOCS=false` returns `404` from both `/docs` (Swagger UI) and `/openapi.json`. Useful when MyPi is reachable from anything less trusted than the local LAN — both endpoints reveal the full API surface to unauthenticated callers. Wired in `app/config.py`, `app/main.py` (both the `FastAPI(openapi_url=...)` constructor arg and the `/docs` route guard), and `.env.example`.
- **Content-Security-Policy header on every response.** Added to the existing `_security_headers` middleware in `app/main.py`. Policy:
  `default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data:; font-src 'self' data: https://cdn.jsdelivr.net; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.
  `'unsafe-inline'` on `script-src` is required for the theme pre-paint script in `base.html` and `docs.html`; `cdn.jsdelivr.net` is required for Bootstrap, Chart.js, and Swagger UI. An XSS that tries to fetch from or ex-fil to an arbitrary external origin is now blocked.
- **Dependabot configuration** (`.github/dependabot.yml`) on a weekly cadence covering `pip`, `github-actions`, and `docker` ecosystems. Dependabot PRs are labelled `dependencies` plus the relevant ecosystem label.

### Changed

- **README** — new “Independent reviews” section documenting the Gemini adversarial audit and Grok architecture audit, what was verified as already-correct, and what was changed in response. Environment variable table now also lists `SECURE_COOKIES`, `VERIFY_PIHOLE_SSL`, and `ENABLE_API_DOCS`.

---

## [1.8.0-dev.4] — 2026-04-19

Follow-up to an adversarial audit review. Two items worth fixing; the rest of the audit was already addressed by earlier hardening work.

### Added

- **Teleporter ZIP validation before broadcast.** `sync_service.run_sync` now calls `_validate_teleporter_zip(data)` on the master's export before any replica receives it. The check enforces a minimum byte floor (1 KB — smaller than any realistic Pi-hole v6 teleporter), opens the archive, runs `ZipFile.testzip()` for CRC integrity on every member, and rejects archives with zero members or all-zero-length members. Pi-hole v6's `/api/teleporter` is a single commit point on each replica with no server-side staging, so a corrupt export would otherwise overwrite every replica's working config. This is the guard that keeps a bad export from fanning out.
- **Dockerfile HEALTHCHECK.** Uses the already-installed `curl` to hit `/api/health` (unauthenticated, no DB calls on the hot path). 30 s interval, 5 s timeout, 30 s start period, 3 retries.

### Changed

- **Container now runs as a non-root user.** A system user `app` (UID 1000, GID 1000, `/usr/sbin/nologin`, no home dir) is created in the image, application files are `COPY --chown=app:app`, and the image finishes with `USER app` so the Python process runs unprivileged. Pip install still happens as root so site-packages lands in `/usr/local` (standard Docker Python pattern).

### Audit items that did **not** require changes

- **Error isolation on polling** — already correct. `collector.poll_stats / poll_queries / fetch_all_instance_versions` each `asyncio.gather(...)` over per-instance coroutines whose bodies are wrapped in `try/except Exception`, so one failing Pi-hole cannot propagate and stop the others.
- **Sensitive data exposure** — already handled. `PiholeInstance.api_password` uses the `EncryptedString` (Fernet) TypeDecorator at rest (migration `0006`). No API response schema includes the password. Every log call in `pihole_client.py` uses `self.base_url` or `instance.name`, never the password. httpx exception messages do not include request bodies, so the `_authenticate` failure log is safe.
- **Dependency pinning** — already fully pinned. `requirements.txt` uses `==` on every entry.

---

## [1.8.0-dev.3] — 2026-04-19

### Added

- **Dark mode on the API docs (`/docs`) page.** The Swagger UI page now follows the user's MyPi theme (light/dark/system) via the same `localStorage['mypi-theme']` key used by the rest of the UI. A custom `docs.html` template pre-paints the theme on load (mirrors `base.html` to avoid a flash), listens for `storage` events so a theme change in the dashboard tab updates the docs tab live, and follows system preference changes when the user has the theme set to `system`. Dark overrides live in a new `app/static/css/swagger-dark.css` scoped to `[data-bs-theme="dark"]` and colour-matched to the dashboard palette (`#1a1d20` / `#212529` / `#2b2f33` / `#373b3e` / `#dee2e6`). HTTP method tints (GET/POST/PUT/DELETE) are preserved for readability.

### Changed

- `main.py` no longer uses `fastapi.openapi.docs.get_swagger_ui_html` — `/docs` now renders the new `docs.html` Jinja template so we control the `<head>` (theme script) and can load our CSS alongside the Swagger UI CDN bundle.

---

## [1.8.0-dev.2] — 2026-04-19

### Fixed

- **`/openapi.json` 500 error (and with it, the `/docs` Swagger UI page).** `app/api/domains.py` had `from __future__ import annotations` at the top. Combined with the new `@limiter.limit(...)` decorator wrapping the route handlers, FastAPI could not resolve the `DomainRequest` forward reference through slowapi's wrapper and fell back to treating the body param as a `Query`, which Pydantic then rejected during schema generation (`PydanticUserError: ... is not fully defined`). Removing the future import from this one file restores schema generation. The other API modules using `@limiter.limit` (`sync.py`, `notifications.py`, `auth.py`) never had the future import, which is why they were unaffected.

---

## [1.8.0-dev.1] — 2026-04-19

Development branch (`hardening-review`) — not a production release. A Docker image is published to `ghcr.io/theojamesvibes/mypi:hardening-review` on every push to this branch so it can be pulled and tested. The web UI shows a yellow **DEV** badge next to the version string while this build is running.

This batch applies the security + efficiency review done after the mypi-ios 0.1.0 ship:

### Added

- **Read-only API key scope.** New `is_read_only` column on `api_keys` (migration `0009`). Key creation exposes a `is_read_only: bool` field in the POST body and in the response. A new `require_mutation` dependency rejects read-only keys from every mutation endpoint with HTTP 403. Session cookies and bearer JWTs are always allowed.
- **Security headers middleware.** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` on every response. `Strict-Transport-Security` is added when `SECURE_COOKIES=true` (i.e. when MyPi is known to be behind TLS).
- **Rate limits on mutation endpoints.** `/api/sync` (10/min), `/api/domains/{deny,allow}` (30/min each), `/api/notifications/test` (5/min — protects Pushover quota), `/api/notifications/validate` (10/min), `/api/auth/change-password` (5/min — brute-force hardening).

### Changed

- ~~**`verify_pihole_ssl` now defaults to `True`.**~~ **Reverted**: the flip broke every existing self-signed Pi-hole deployment on upgrade. Default stays `False`; if the MyPi ↔ Pi-hole path is not a trusted network segment, set `VERIFY_PIHOLE_SSL=true` in `.env` explicitly. README will document the recommendation without changing the default.
- **Background tasks** spawned with `asyncio.create_task(...)` in `main.py`, `sync_service.py`, and `collector.py` now go through a `_spawn(...)` / `_track_task(...)` helper that stores a strong reference until completion and logs any uncaught exception. Previously the event loop only held weak references, so GC could drop a task mid-run and an exception could vanish silently.

### Fixed

- **`/api/auth/logout` Bearer-token revocation.** The `authorization` param was declared as `Cookie(default=None)` instead of `Header(default=None)`, so logging out via `Authorization: Bearer …` never added the JTI to `revoked_tokens`. Web-UI cookie logout was unaffected.
- **Collector dict leak.** `_prev_status`, `_offline_retry_count`, `_offline_alert_count` now pruned alongside `_last_seen_ts` when an instance is deactivated (previously only `_last_seen_ts` was cleaned; the others accumulated stale entries for removed instances).

### Removed

- Dead code: `PiholeClient.get_top_stats`, `PiholeClient.get_history`, `PiholeTopStats` dataclass (unused, and `get_history` referenced an undefined `PiholeHistoryBucket` class — would have raised `NameError` if ever called); `Settings.validate_encryption_key_at_startup` (superseded by `main.py:_ensure_encryption_key`); the STARTUP diagnostic block in `sync_service.load_schedule` that dumped `app_settings` and round-tripped a write on every boot.

---

## [1.7.6] — 2026-04-17

### Fixed
- Recurring `[SSL: SSLV3_ALERT_HANDSHAKE_FAILURE]` on Raspberry Pi 3: root cause was httpx's connection pool keeping idle connections alive for 5 seconds (default `keepalive_expiry`) while the poll interval is 10 seconds — so connections were never reused but also never cleanly closed. On a memory-constrained RPi 3, FTL's embedded web server gradually accumulated these half-open TLS connections until its thread pool was exhausted. Fixed by disabling keepalive pooling entirely (`max_keepalive_connections=0`) so every request closes the connection immediately with a proper TLS `close_notify`, giving FTL a clean teardown after each poll.
- Added self-healing recovery: if `ssl.SSLError`, `httpx.ConnectError`, or `httpx.RemoteProtocolError` is caught in either stats or query polling, the stale client is evicted from the client manager so the next poll starts a fresh connection rather than retrying on a broken one.

## [1.7.5] — 2026-04-17

### Changed
- Reverted all SSL context changes from 1.7.1–1.7.4 (SECLEVEL=0, OP_LEGACY_SERVER_CONNECT, TLS 1.2 maximum, custom AsyncHTTPTransport). Root cause of the Raspberry Pi 3 SSL errors was Pi-hole FTL having a corrupted TLS state (likely accumulated stale connections from container restarts during debugging), not a TLS configuration incompatibility. Rebooting the Pi-hole cleared the state and connections resumed normally. Connections are back to the original `verify=settings.verify_pihole_ssl` behavior — secure TLS defaults with cert verification disabled only when `VERIFY_PIHOLE_SSL=false` is explicitly set.
- **Troubleshooting note:** If you see `[SSL: SSLV3_ALERT_HANDSHAKE_FAILURE]` errors for a Pi-hole instance, run `sudo systemctl restart pihole-FTL` on that Pi-hole. This clears any stale TLS connections that have exhausted FTL's connection pool without requiring a full reboot.

## [1.7.4] — 2026-04-17

### Fixed
- SSL handshake failure on Raspberry Pi 3 (ARMv7): Pi-hole FTL on ARMv7 is statically linked against OpenSSL 1.1.x whose TLS 1.3 extension handling is incompatible with the TLS 1.3 ClientHello that Python 3.12 / OpenSSL 3.x sends. The permissive ssl context now sets `maximum_version = TLSv1_2` to avoid TLS 1.3 negotiation entirely. TLS 1.2 with `SECLEVEL=0` and `OP_LEGACY_SERVER_CONNECT` is fully compatible with all Pi-hole builds including older ARM binaries, while remaining secure for internal LAN use.

## [1.7.3] — 2026-04-17

### Fixed
- SSL handshake failure (root cause identified): `httpx 0.28.0` silently dropped support for passing `ssl.SSLContext` as the `verify=` parameter on `AsyncClient` — a truthy SSLContext object was treated as `verify=True` and the custom permissive context from 1.7.1/1.7.2 was never applied. All connections continued using Python's default `SECLEVEL=2` context, which rejects Pi-hole FTL's cipher configuration on Debian 13 ARM. Fixed by building `AsyncHTTPTransport(verify=ssl_context)` explicitly (which still supports SSLContext) and passing it as the `transport=` argument.

## [1.7.2] — 2026-04-17

### Fixed
- SSL handshake failure on Debian 13 ARM Pi-hole instances: dropped SSL security level to `SECLEVEL=0` (from 1) and added `OP_LEGACY_SERVER_CONNECT` to the permissive SSL context. OpenSSL 3.x disables legacy TLS renegotiation by default; Pi-hole's FTL web server on Debian 13 triggers this path. Both flags are only applied when `VERIFY_PIHOLE_SSL=false`.
- Version badge incorrectly showing red (update available) immediately after upgrading MyPi: `up_to_date` now uses semver `>=` comparison so a running version newer than the last cached GitHub check is correctly treated as current.

## [1.7.1] — 2026-04-17

### Fixed
- Pi-hole instances reporting SSL handshake failure (`SSLV3_ALERT_HANDSHAKE_FAILURE`) when `VERIFY_PIHOLE_SSL=false`. OpenSSL 3.x defaults to `SECLEVEL=2`, which refuses to offer weak DHE cipher suites that older Pi-hole/lighttpd TLS configurations require. When certificate verification is disabled, MyPi now builds a permissive `ssl.SSLContext` (`SECLEVEL=1`, `CERT_NONE`, `check_hostname=False`) so the TLS handshake succeeds regardless of the Pi-hole's cipher configuration.

## [1.7.0] — 2026-04-17

### Changed
- Domain block/unblock completely rewritten for correctness and clarity.
  - New shield button on each query row opens a modal that fetches the real Pi-hole status (deny list, allow list, or unmanaged) before offering any action — no more acting on stale row data.
  - Four explicit API endpoints replace the old pair: `POST/DELETE /api/domains/deny` and `POST/DELETE /api/domains/allow`.
  - Blocking adds to the deny list and removes any allow override first; allowing adds to the allow list and removes any deny entry first. Both operations run on all instances in parallel (no sync/gravity run needed — FTL reloads lists immediately).
  - Modal shows deny/allow badge indicators, last query status, a plain-English summary of the effective state (Blocked / Allowed / Gravity blocked / Unmanaged / Conflict), and context-appropriate action buttons.
  - Per-instance success/failure results are displayed after each operation.

## [1.6.0] — 2026-04-17

### Changed
- Sync panel last-sync result: master instance now shows a green checkmark and a `master` pill badge (matching the style used in the Instances panels), consistent with replica rows. The plain "Master: name" heading is removed.
- `/docs` Swagger UI now shows the MyPi logo as its favicon instead of the default FastAPI CDN icon.

## [1.5.1] — 2026-04-17

### Fixed
- Dark mode: table headers with `table-light` (instances, API keys, query log, dashboard tables) now render with the same dark background as other card headers instead of white.

## [1.5.0] — 2026-04-17

### Added
- Settings screen: configurable query poll interval (10 s / 30 s / 60 s / 2 min / 5 min). Default 60 s for new installs; existing installs migrate to 10 s via DB migration to preserve prior behavior. Change takes effect immediately without restart.

### Changed
- Query poll interval is now persisted in `app_settings` and managed via the UI rather than the `QUERIES_POLL_INTERVAL` env var (env var still accepted as startup fallback).
- Stats polling no longer fetches Pi-hole version info on every 60 s tick; version checks now run exclusively via the dedicated hourly job — saves 1 API call/min per instance.
- Parallelized `get_top_stats` Pi-hole API calls (3 sequential → concurrent with `asyncio.gather`).
- Limited httpx keepalive pool to 2 connections per Pi-hole (was unlimited default of 20), reducing idle TCP connections held open against FTL.

### Fixed
- `run_gravity()` now respects `VERIFY_PIHOLE_SSL` setting (was hardcoded `verify=False`).

## [1.4.7] — 2026-04-16

### Fixed

- **`/openapi.json` 500 error** — `from __future__ import annotations` in API router files caused Pydantic to treat request body types as unresolved forward references during OpenAPI schema generation, misclassifying them as `Query` parameters and crashing. Removed the import from the five affected files (`auth.py`, `sync.py`, `version.py`, `notifications.py`, `domains.py`); Python 3.12 handles all used type syntax natively.

---

## [1.4.6] — 2026-04-14

### Added

- **`GET /api/health` endpoint** — unauthenticated discovery endpoint used by the iOS companion app. Returns server version, `stats_poll_interval`, and `queries_poll_interval` so the client can configure its polling cadence and detect staleness before an API key is configured.

---

## [1.4.5] — 2026-04-14

### Changed

- **Pi-hole Systems panel sort order** — master instance is always listed first, remaining instances sorted alphabetically. Order is applied both in the API query and client-side sort so it's consistent regardless of call path.
- **Master badge in Systems panel** — master instance now shows the same blue "master" pill used in the Settings → Pi-hole Instances table.

---

## [1.4.4] — 2026-04-14

### Fixed

- **Pi-hole Systems panel respects time range** — the per-instance table (Total Queries, Blocked, % Blocked, Clients) now reflects the selected time window instead of always showing Pi-hole's native "today since midnight" counters. The backend computes per-instance aggregations from `query_logs` grouped by `instance_id` for the active time window, identical to how the stat cards and charts are computed. Blocklist size remains time-independent (from the latest snapshot). Also eliminates a redundant `/api/instances` HTTP call — instance metadata is now returned as part of `/api/stats/summary`.

---

## [1.4.3] — 2026-04-14

### Fixed

- **Drill-down time window mismatch** — the query detail modal now uses the same time window as the graphs above it. Previously it always defaulted to 24 hours regardless of the selected window. Two root causes fixed:
  - `/api/queries` and `/api/queries/clients` now accept an optional `since` ISO datetime parameter (overrides `hours` when provided), allowing the "today" window to be expressed exactly.
  - Dashboard JS now stores `_drillSince` alongside `_drillHours` when `loadDashboard` runs, and passes `since` (or `hours`) to the drill-down query accordingly.

---

## [1.4.2] — 2026-04-14

### Added

- **Change password in settings** — new card on the Settings page lets any logged-in user change their password without leaving the page. Requires the current password, minimum 8 characters, and confirmation match. Uses the new `POST /api/auth/change-password` JSON endpoint.

---

## [1.4.1] — 2026-04-14

### Fixed

- **Smart backfill on startup** — `backfill_all_instances` previously ran the full 24-hour window fetch on every container start, even when the database was healthy and current. Now each instance checks `MAX(timestamp)` in `query_logs` first:
  - Data less than 10 minutes old → backfill skipped entirely.
  - Gap detected (downtime, truncate, first run) → only the missing window from the last stored timestamp forward is fetched, not the full 24h.

---

## [1.4.0] — 2026-04-14

### Security

- **Rate limiting** — `POST /login` (web and API) limited to 10 attempts/minute per source IP via `slowapi`. Returns HTTP 429 on breach.
- **JWT token revocation** — logout (web and API) now inserts the token's JTI into a `revoked_tokens` table. Subsequent requests with a revoked token are rejected immediately rather than being honoured until natural expiry. Expired entries are purged nightly.
- **Domain input validation** — block/unblock/check endpoints now validate domain strings against `^[a-zA-Z0-9._*-]+$`, returning HTTP 422 on invalid input.
- **API key hashing upgrade** — new API keys are hashed with HMAC-SHA256 (keyed on `SECRET_KEY`) instead of plain SHA-256, preventing offline cracking of a database dump. Existing keys are transparently rehashed on first verified use — no re-issue required.
- **`VERIFY_PIHOLE_SSL` setting** — new boolean env var (default `false`) controls whether TLS certificates are verified when connecting to Pi-hole instances over HTTPS. Default preserves existing behaviour for self-signed certificates.

### Upgrade notes

- Alembic migration `0007` runs automatically: adds `revoked_tokens` table and `api_keys.key_hash_algo` column. No manual steps required.
- Add `VERIFY_PIHOLE_SSL=true` to `.env` if your Pi-hole instances use valid TLS certificates.

---

## [1.3.0] — 2026-04-14

### Security
- **Pi-hole API passwords encrypted at rest** — `api_password` is now stored using
  Fernet symmetric encryption (AES-128-CBC + HMAC-SHA256). `ENCRYPTION_KEY` is
  auto-generated and persisted to the database on first startup if not set — no manual
  action required. Optionally add it to `.env` for portability (the key is logged as a
  warning on first boot). Legacy plaintext rows are handled gracefully on read and
  re-encrypted by `config_loader` on first startup after upgrade.
- **DOM-based XSS eliminated** — block/unblock buttons in the query log are now built
  entirely with DOM methods (`createElement` / `addEventListener`). Domain names from
  Pi-hole can no longer inject HTML or JavaScript via `onclick` attributes.
- **Exception details removed from API error responses** — internal exception messages
  (DB errors, stack traces) are no longer returned to clients. Errors are logged
  server-side; clients receive generic messages only.
- **LIKE wildcard injection fixed** — `%` and `_` in domain/client filter parameters
  are now escaped before use in `ILIKE` queries, preventing filter bypass.
- **Password change required on first login** — the initial admin account is created
  with `password_change_required=True`. All web UI routes redirect to `/change-password`
  until a new password is set. Applies to fresh installs only; existing accounts are
  unaffected.
- **`SECURE_COOKIES` env var** — session cookies now respect a `SECURE_COOKIES=true`
  setting that adds the `Secure` flag. Default is `false` for plain-HTTP local access.
  Set to `true` when running behind Traefik or any TLS-terminating reverse proxy.

### Upgrade notes
- No manual steps required. Database migration 0006 (`password_change_required` column
  on `users`) and `ENCRYPTION_KEY` auto-generation both run automatically on first startup.

---

## [1.2.9] — 2026-04-14

### Changed
- **Backfill uses hourly windows instead of a single large page** — the previous 1.2.8
  approach fetched with `length=10000` from a 24h start timestamp, which is insufficient
  for high-volume DNS platforms. The new approach slices the 24h range into one-hour
  clock windows (00:00–01:00, 01:00–02:00, …, current_hour–now), issuing a separate
  request per window. Each window still paginates internally (up to 20 pages × 10k rows
  = 200k queries per hour) if Pi-hole returns a full page. Added `until` parameter
  support to `PiholeClient.get_queries` to bound each fetch precisely.

---

## [1.2.8] — 2026-04-14

### Added
- **24h query backfill on startup** — at startup MyPi now fetches up to 24 hours of
  historical queries from each Pi-hole instance and inserts any rows not already in the
  database. This recovers the query log automatically after a `TRUNCATE query_logs` (e.g.
  following page corruption). Backfill runs in parallel across all instances as a
  background task so it does not delay startup. Pagination handles high-volume instances
  (10k queries per page, up to 50 pages); existing rows are skipped via `pihole_query_id`
  deduplication, so running against a live table is safe.

---

## [1.2.7] — 2026-04-14

### Fixed
- **Unblock now uses the correct Pi-hole DELETE endpoint** — confirmed from Pi-hole
  FTL source (`src/api/list.c`): `DELETE /api/domains/deny/exact/{domain}` takes the
  domain name as the URI path segment, not a numeric database ID. The 1.2.4 change
  to look up a numeric `id` and DELETE by that (e.g. `/api/domains/deny/exact/5`)
  caused Pi-hole to treat `5` as an unknown domain name, return 404, and throw an
  exception that was silently swallowed — leaving the domain still blocked while
  MyPi reported success. `unblock_domain` is now a direct one-shot DELETE by domain
  name with no prior GET required.

---

## [1.2.6] — 2026-04-14

### Fixed
- **Block status check now covers all instances** — `GET /api/domains/block/{domain}`
  previously only checked the master Pi-hole. If an unblock succeeded on master but
  failed on a replica, MyPi would report the domain as unblocked while DNS queries
  to the replica still returned `DENYLIST`. The check now queries every active
  instance and returns `blocked: true` as soon as any one of them has the entry.
- **Deny-list lookup now matches both `domain` and `name` fields** — Pi-hole's
  `GET /api/domains/deny/exact` response may use a `name` key rather than `domain`
  for the domain string. Both `unblock_domain` and `is_domain_blocked` now check
  either key, preventing silent failures where the entry existed but was never found.
- **INFO-level logging added** for all deny-list operations — the number of entries
  returned by Pi-hole, the field keys in each entry, and the ID used for DELETE are
  now logged so problems can be diagnosed from `docker compose logs mypi`.

---

## [1.2.5] — 2026-04-14

### Fixed
- **Block/Unblock button now reflects actual Pi-hole deny-list state** — the
  button's initial label (Block vs Unblock) was inferred from the query log status,
  which reflects past queries and not the current blocking state. A domain blocked
  after queries were logged would still show "Block" on those old rows. Now, clicking
  the button calls `GET /api/domains/block/{domain}` to check the real current state
  on the master Pi-hole before showing the confirm dialog — so "Unblock?" is shown
  for currently-blocked domains regardless of the logged query status.

---

## [1.2.4] — 2026-04-14

### Fixed
- **Unblock domain now works correctly** — two root causes addressed:
  1. Pi-hole v6 assigns each deny-list entry a numeric database ID; the DELETE
     endpoint requires that ID, not the domain string. `unblock_domain` now GETs
     the full deny list first, finds the entry by domain name, and DELETEs by ID
     (falling back to domain-name-in-path if no `id` field is present).
  2. The post-unblock sync called `run_sync` which always runs gravity on the
     master before exporting — this re-added the domain to `gravity.db` from adlists
     and re-blocked it on every replica. Unblock now calls `unblock_domain` directly
     on every active instance instead of triggering a full sync, so no gravity runs
     and adlist-based re-adds cannot occur.
- **Block/Unblock requires two clicks** — single-click accidental blocks/unblocks
  eliminated. Clicking Block or Unblock now shows an inline confirmation prompt
  ("Block? ✓ ✗" / "Unblock? ✓ ✗"). The ✓ confirms the action; ✗ restores the
  original button without taking any action.

---

## [1.2.3] — 2026-04-14

### Fixed
- **Startup crash on FastAPI route registration** — `status_code=204` on routes
  that accept a request body triggers a FastAPI assertion (`Status code 204 must
  not have a response body`). Both domain block/unblock endpoints now return
  `Response(status_code=204)` explicitly instead of declaring it on the decorator,
  which satisfies FastAPI's validator and preserves the correct HTTP semantics.

---

## [1.2.2] — 2026-04-14

### Fixed
- **Version Check panel: Pi-hole version numbers now display in green** — the
  core / FTL / web latest-version text in the Settings Version Check panel was
  using `text-muted` instead of `text-success`, unlike the MyPi version line.

---

## [1.2.1] — 2026-04-14

### Added
- **Block/Unblock domains from the query log** — each row in the Query Log now
  shows a Block or Unblock button. Blocked-status queries show Unblock; all others
  show Block. Clicking calls `POST /api/domains/block` or
  `DELETE /api/domains/block/{domain}`, which adds or removes the domain from the
  exact deny list on the master Pi-hole then triggers a gravity sync to all
  replicas in the background. HTTPS with self-signed certs was already supported
  via `verify=False` on all Pi-hole API calls.

---

## [1.2.0] - 2026-04-13

### Added
- **Dark mode** — Settings → Appearance card lets users choose Light, Dark, or System
  (follows OS `prefers-color-scheme`). The preference is stored in `localStorage` and
  applied synchronously before first paint to eliminate any flash of wrong theme.
  Built on Bootstrap 5.3's native `data-bs-theme` attribute; custom overrides handle
  the topbar, card headers, table hover rows, and status pills which Bootstrap does not
  automatically retheme. Chart.js axes, grid lines, and tooltips update to match.

---

## [1.1.3] - 2026-04-13

### Fixed
- **Pi-hole version check DB churn** — `_refresh_instance_update_flags()` is now skipped when the fetched latest versions are unchanged from the cached values (e.g. repeated GitHub failures or no new release). Eliminates redundant writes on every hourly check when GitHub is unreachable.
- **Pi-hole installed versions fetched at startup and post-sync** — a lightweight version fetch (no stats, no query poll) now runs for all active instances immediately at startup and 15 seconds after each sync completes (to allow FTL to restart after teleporter import). This ensures the Instances table always shows current installed versions without waiting for the next 60-second stats poll.
- **Version check failure notices** — the Instances table now shows a concise warning at the bottom if the MyPi or Pi-hole GitHub version check failed (e.g. no internet access to GitHub). The notice only appears when a check was attempted and produced no result; it is hidden when checks are disabled or passing normally.

---

## [1.1.2] - 2026-04-13

### Fixed
- **Sync socket pollution (intermittent "illegal status line" error)** — `run_gravity()` now uses a dedicated throwaway HTTP connection instead of the shared persistent client. Pi-hole's gravity endpoint has inconsistent HTTP framing that can leave stale bytes in the socket; by isolating gravity to its own connection the persistent client is never contaminated. The same session SID is reused so Pi-hole's `max_sessions` limit is unaffected.
- **Teleporter export retry** — if the teleporter export from the master fails (e.g. due to residual socket data), MyPi automatically retries once after a 2-second delay before reporting the sync as failed. Most intermittent sync errors will now self-recover without user intervention.
- **Version info fetch failures now logged at WARNING** — previously a failure to retrieve Pi-hole version data was silently swallowed at DEBUG level, causing the version columns in the Instances table to remain blank with no visible indication of why. These failures are now visible in the log.

---

## [1.1.1] - 2026-04-13

### Changed
- **Pi-hole version pills** — the Pi-hole, FTL, and Web version columns in the Settings → Instances table now render as filled Bootstrap pill badges (green = up to date, red = update available, grey = not yet checked) matching the MyPi version badge style. Each pill is a clickable link to the corresponding release on GitHub (pi-hole/pi-hole, pi-hole/FTL, pi-hole/web).
- **Settings instances legend removed** — the "Up to date / Update available" legend row below the instances table has been removed; the pills are self-explanatory.

---

## [1.1.0] - 2026-04-13

### Added
- **Stat card footer links** — each of the four dashboard summary cards now has a Pi-hole–style footer strip with a clickable link: Total Queries → Query Log (Unique Clients view); Queries Blocked → Query Log (blocked only); Percent Blocked → Query Log (all queries); Domains on Blocklist → master Pi-hole's `groups-lists` page in a new tab. The client count in the Total Queries footer is populated from live summary data.
- **Unique Clients view in Query Log** — new "Unique Clients" option in the Show dropdown. Switches the table to a per-client aggregate view (client name/IP, total queries, blocked count, % blocked, last seen) backed by a new `GET /api/queries/clients` endpoint. Navigating from the dashboard card pre-selects this view automatically.
- **Query Log URL param pre-selection** — navigating to `/queries?blocked=true`, `/queries?blocked=false`, or `/queries?show=clients` now pre-sets the Show filter automatically, enabling direct deep links from the dashboard.
- **Dashboard time range expansion** — added "Last 15 minutes", "Last 1 hour", and "Today" (since local midnight) to the time range selector. Sub-hour and today windows pass an ISO `since` timestamp to the backend; chart bucket granularity scales automatically (1 min for 15 min, 5 min for 1 hr, 30 min for Today, 60 min for 7 d, etc.). Default remains 24 hours.
- **Version check** — MyPi now checks its own GitHub repository for a new release once per hour. The version badge in the top bar turns green (up to date) or red (update available) and links directly to the GitHub releases page. An initial check runs at startup. A new "Version Check" card on the Settings page shows current vs latest version, last check time, a "Check now" button, and a toggle to disable checking entirely. State (enabled flag, latest version, last checked) is persisted in the `app_settings` table.
- **Settings URL hyperlinks** — the URL column in the Pi-hole Instances table is now a clickable link that opens the Pi-hole web UI in a new tab.

### Changed
- **Settings panel order** — Pushover Notifications moved below Session Timeout (less frequently used settings lower in the page). New order: Instances → Sync → Session Timeout → Pushover → Version Check → API Keys → REST API.
- **Stats API** — all three endpoints (`/api/stats/summary`, `/api/stats/history`, `/api/stats/top`) now accept an optional `since` (ISO 8601 datetime) parameter in addition to `hours`, enabling sub-hour and calendar-day windows. `/api/stats/history` also accepts `bucket_minutes` to control chart bucket granularity.

---

## [1.0.18] - 2026-04-13

### Added
- **Retries before offline alert** — new "Retries before alert" selector (1–10) in the Pushover Notifications panel under the "Instance goes offline" toggle. Each retry waits one poll cycle (60 s) before firing the first alert; the existing "Repeat alert while offline" count takes over after that. If the instance recovers before retries are exhausted, no alert is sent and the spurious "back online" notification is also suppressed. Implemented via `_offline_alert_retries` in `pushover.py` and a per-instance `_offline_retry_count` in `collector.py`.

---

## [1.0.17] - 2026-04-13

### Changed
- **Pi-hole software versions moved into the instances table** — replaces the separate 1.0.16 versions card. Pi-hole (core), FTL, and Web interface versions are now shown as three additional columns directly in the "Pi-hole Instances" table on the Settings page. Versions are fetched from each Pi-hole's `/api/info/version` endpoint on every stats poll cycle and persisted to new columns on `pihole_instances` (migration 0005), so they survive container restarts and are always available from the database rather than requiring a live round-trip. Color coding: green = up to date, red = update available, muted = no remote comparison data yet.

### Removed
- Dedicated "Pi-hole Software Versions" card and `GET /api/instances/versions` endpoint introduced in 1.0.16 (superseded by the above).

---

## [1.0.16] - 2026-04-12

### Added
- **Pi-hole software versions table** — new "Pi-hole Software Versions" card on the Settings page, placed between the instances list and the sync card. Shows a table with Pi-hole (core), FTL, and web interface versions for every active instance. Versions are fetched concurrently from each Pi-hole's `/api/info/version` endpoint using the shared persistent clients from `client_manager`. Up-to-date versions render in green; versions where an update is available render in red with the latest version shown inline. A refresh button re-fetches on demand. Instances that are offline or unreachable show their error inline. Implemented via `PiholeVersionInfo`/`ComponentVersion` dataclasses in `pihole_client.py`, `InstanceVersionInfo`/`ComponentVersionSchema` Pydantic models in `schemas/instance.py`, and a new `GET /api/instances/versions` endpoint in `api/instances.py`.

---

## [1.0.15] - 2026-04-11

### Added
- **Configurable offline alert repeat count** — new "Repeat alert while offline" select in the Pushover notification settings, grouped under the "Instance goes offline / comes back" toggle. Options: once (transition only, default — preserves previous behaviour), up to 2–10 times, or "Always (every check)". The counter resets automatically when the instance recovers. Stored in `pushover_settings` alongside the other notification preferences. Implemented via `_offline_alert_max_count` in `pushover.py` and a per-instance counter in `collector.py`.

---

## [1.0.14] - 2026-04-11

### Fixed
- **Sync status badge showed wrong total count on partial failure** — when 1 of 3 instances (master + 2 replicas) failed, the badge showed `1/2` instead of `2/3`. The master is now counted in both the numerator and denominator when per-replica results are present (a master failure produces a global error, not individual results).

### Added
- **Configurable dashboard session timeout** — new "Session Timeout" card in Settings with options: 15 minutes, 1 hour, 8 hours (default), 1 day, 1 week, Never. Setting is persisted to the `app_settings` table and applied to both the JWT expiry and cookie `max_age` on the next login. Implemented via `app/services/session_settings.py` following the same DB persistence pattern as sync and Pushover settings.
- **Log MyPi version at startup** — INFO-level log line during lifespan startup makes the running version immediately visible in `docker logs mypi`.

---

## [1.0.13] - 2026-04-10

### Fixed
- **Dashboard stat cards did not update when switching time ranges** — the summary API endpoint always returned snapshot-based counters (Pi-hole's "today" totals), ignoring the selected time range. The endpoint now computes total queries, blocked, percent blocked, forwarded, cached, and unique clients directly from the `query_log` table filtered by the selected window, consistent with how the history and top-domains charts already work. Blocklist size remains snapshot-derived (it is time-independent).

### Changed
- "Total Queries Today" stat card label shortened to "Total Queries" since the value now reflects whichever time range is selected, not just today.
- Added **Last 30 days** (720 h) option to the dashboard time-range selector.
- Raised the `hours` upper bound from 168 to 720 on the `/api/stats/summary`, `/api/stats/history`, and `/api/stats/top` endpoints to support the 30-day range.

---

## [1.0.12] - 2026-04-08

### Fixed
- **Sync teleporter export fails with `illegal status line`** — Pi-hole's gravity endpoint has inconsistent HTTP framing that leaves response body bytes in the TCP socket regardless of whether the response is drained at the application level. When `get_teleporter()` reused the same persistent connection, httpx read the leftover gravity body as the beginning of the teleporter response status line, producing a mangled bytearray. Fixed by resetting the httpx connection pool in a `finally` block at the end of `run_gravity()` so the next request always starts on a fresh socket. The authenticated SID is preserved so no re-authentication is required.
- **Pi-hole session exhaustion** — the sync service was creating throwaway `PiholeClient` instances for every operation (up to `2 + 2N` new sessions per sync run for N replicas) and never released them server-side, causing sessions to accumulate until hitting `webserver.api.max_sessions`.

### Changed
- Extracted Pi-hole client lifecycle into a new `app/services/client_manager.py` module. Both the collector (polling) and the sync service now share one persistent authenticated client per instance. No new Pi-hole sessions are created during a sync — the existing polling session is reused, with automatic re-authentication on 401.

---

## [1.0.8] - 2026-04-08

### Fixed
- Pi-hole instances with no password set are now handled correctly. Pi-hole v6 returns `200` with `"sid": null` when authentication is not required; MyPi previously treated the null SID as an auth failure and marked the instance offline. A `_no_auth` flag is now set in this case and no `X-FTL-SID` header is sent on subsequent requests.

---

## [1.0.7] - 2026-04-08

### Fixed
- `run_gravity()` no longer raises a JSON parse error when Pi-hole returns a plaintext streaming log instead of JSON. The gravity endpoint streams progress text on instances where FTL does not restart after completion; the response body is now intentionally ignored.

---

## [1.0.6] - 2026-04-08

### Fixed
- **Sync gravity**: Replicas now run a gravity update after each teleporter import when "Gravity" sync is enabled. The teleporter carries the adlist sources but the compiled domain list must be rebuilt on each Pi. Previously, replicas received the correct adlists but their `domains_being_blocked` count stayed stale, causing the "Instances disagree" warning to persist after a successful sync.
- **Dashboard instance count**: `GET /api/instances` now filters to active instances only. Renamed or removed instances that remain soft-deleted in the database no longer appear in the dashboard or inflate the "N online" badge.

### Added
- **Orphaned Instances** section in Settings: when `pihole_instances.yml` is changed (instances renamed or removed), the old records are detected and shown in a warning card. Each can be individually removed — along with all associated stats and query logs — or wiped in bulk via "Remove all orphaned instances".
- `GET /api/instances/stale` — lists inactive (orphaned) instances.
- `DELETE /api/instances/{id}` — permanently removes an inactive instance and its data; returns 409 if the instance is still active.

---

## [1.0.5] - 2026-04-08

### Added
- Startup diagnostics in `load_schedule()`: on every container start, MyPi now logs a dump of all rows in `app_settings` (at WARNING level so it's never filtered out), runs a write/read-back round-trip test, and logs a clear PASS or FAIL — making it immediately visible in `docker logs mypi` whether settings are in the database and whether the DB is writable.

---

## [1.0.4] - 2026-04-08

### Fixed
- Settings persistence now verified: after every DB write, a fresh session immediately reads the row back and raises an error if it is missing or wrong — no more silent failures
- `PUT /api/sync/schedule` and `PUT /api/notifications/settings` now return HTTP 500 with the exact error message if the write or verification fails, instead of returning 200 regardless
- Save buttons in the UI now show a red "Save failed" state and an alert with the server error message if the API returns an error; previously they always showed "Saved"

---

## [1.0.3] - 2026-04-08

### Fixed
- Settings persistence (third time): replaced `session.merge()` with a native PostgreSQL `INSERT … ON CONFLICT DO UPDATE` in both `sync_service` and `pushover`. The ORM merge performed a hidden SELECT round-trip and silently swallowed any exception, so the UI showed "Saved" while nothing was written to the database. The native upsert is a single atomic statement with no ORM state management involved.

---

## [1.0.2] - 2026-04-07

### Fixed
- Settings persistence second attempt: replaced PostgreSQL-specific `pg_insert … ON CONFLICT DO UPDATE` upsert with SQLAlchemy's standard `session.merge()`, which is more reliable in async context and avoids any dialect-specific edge cases
- Added try/except around DB queries in `load_schedule()` and `load_settings()` so a table error on startup is caught and logged rather than silently ignored
- Added diagnostic logging on load: logs clearly whether persisted settings were found in DB or not, making it easier to diagnose persistence failures from container logs

---

## [1.0.1] - 2026-04-07

### Fixed
- Sync schedule and Pushover settings now correctly persist across container restarts. `set_schedule()` was synchronous and used a fire-and-forget `asyncio.get_event_loop().create_task()` to write to the database — in some uvicorn/Python 3.12 contexts this task would silently fail, leaving settings un-persisted. Converted to a proper `async` function with an awaited DB write so persistence is guaranteed before the response is returned. All remaining `asyncio.get_event_loop().create_task()` calls replaced with `asyncio.create_task()`.

---

## [1.0.0] - 2026-04-07 — Public release

First public release. Full feature set:

- Unified dashboard aggregating stats from up to 10 Pi-hole v6 instances
- DNS Queries over Time chart, Query Type breakdown, per-system status table
- Drill-down modals on Top Blocked Domains and Top Clients
- Consolidated query log with sorting, filtering, live view, and pagination
- Pi-hole Sync: master → replicas via teleporter API with gravity-first order
- Configurable auto-sync schedule (15 min – 24 hr) and gravity-change detection
- Sync schedule and last result persisted across container restarts
- Topbar sync badge (green / yellow / red) on every page
- Pushover push notifications: sync failure, instance offline, no logs, high block rate
- JWT session auth for web UI, API key auth for mobile/automation
- Full REST API with OpenAPI docs at `/docs` and `/redoc`
- Docker Compose setup with PostgreSQL 18 and optional Traefik integration

---

## [0.4.1] - 2026-04-07

### Fixed
- Pushover test now works regardless of the master enable toggle (uses `send_test()` which only requires saved credentials)
- Saving alert preferences no longer wipes credentials — empty token/user_key fields are ignored on PUT, preserving existing saved values
- Settings panel now shows masked saved credentials (`****xxxx`) below each field so it's clear they are stored
- Master enable toggle now visually distinct with a highlighted box and explanatory sub-label; badge shows "disabled" (yellow) instead of "configured, disabled"

---

## [0.4.0] - 2026-04-07

### Added
- **Pushover notifications** — Settings → Pushover panel with App Token / User Key, enable toggle, Validate and Test buttons
  - Alert: sync failure (any replica fails)
  - Alert: instance goes offline / comes back online (detects transition between polls)
  - Alert: no logs received for configurable time (default 30 min)
  - Alert: high block rate (configurable % above 7-day baseline; requires ≥7 days of data)
  - All settings persisted in `app_settings` DB table, restored on restart
- **Topbar sync badge** — sits between version and online count on every page; green (all replicas synced), yellow (partial), red (all failed / >24 h stale); hidden until first sync completes

### Changed
- Sync badge loads on every page via base.html inline script, not just the dashboard

---

## [0.3.8] - 2026-04-07

### Changed
- Replicas no longer run gravity after teleporter import — when gravity sync is enabled the master's gravity DB is already embedded in the teleporter zip, so a second gravity run on replicas is redundant; master still runs gravity before export
- Removed informational gravity note from Settings sync panel
- Dashboard sync indicator is now always visible (never hidden); uses a raw `fetch` call instead of `apiFetch` so any non-200 or auth redirect is handled gracefully; shows "never run", "unavailable", or the last sync time with red highlight if >24 h old

---

## [0.3.7] - 2026-04-07

### Changed
- Dashboard sync indicator now only fetches `/api/sync/status` (dropped the coupled `Promise.all` with `/api/sync/schedule` that was silently swallowing errors); shows whenever a sync has ever completed
- "Run gravity update after sync" option removed from Settings UI — gravity is always run (on master before export, on replicas after import) and is no longer configurable

---

## [0.3.6] - 2026-04-07

### Changed
- Sync now runs gravity on the **master first**, before exporting the teleporter zip, so replicas receive fresh blocklists in the import payload
- Dashboard sync indicator now shows whenever a sync has ever completed (not only when auto-sync is configured); added try/catch so errors don't silently hide it

### Fixed
- Last sync result (time, status, per-replica outcomes) now persisted to the `app_settings` table and restored on startup — the dashboard sync indicator survives container restarts

---

## [0.3.5] - 2026-04-07

### Fixed
- Sync schedule (interval, auto-gravity, import options) now persists across container restarts via a new `app_settings` DB table; previously all schedule state was in-memory and reset to "disabled" on every restart, causing the dashboard sync indicator to never appear

---

## [0.3.4] - 2026-04-07

### Changed
- Version number moved from sidebar footer to topbar (right of the collapse button) — larger, always visible
- Dashboard: "Pi synced at …" indicator appears below stat cards when automatic sync is enabled; time turns red if the last sync was more than 24 hours ago

---

## [0.3.3] - 2026-04-07

### Added
- Pi-hole sync: push configuration from a master instance to all replicas via the Pi-hole v6 teleporter API
- Sync schedule: configurable automatic sync interval (15 min / 30 min / 1 hr / 6 hr / 24 hr) or manual-only
- Auto-sync on gravity change: detects when the master's blocklist count changes and triggers an immediate sync
- Settings page: online badge now shows correct X/Y count; instances table shows master badge
- Settings page: save schedule button with visual confirmation

### Fixed
- Teleporter import connection reset (Pi-hole FTL restarts after import, closing the HTTP connection before the response completes — now treated as success)

---

## [0.3.2] - 2026-04-07

### Fixed
- Pi-hole sync: `incomplete chunked read` error after teleporter import treated as success (FTL restart is expected behaviour)

---

## [0.3.1] - 2026-04-07

### Fixed
- Pi-hole sync: increased HTTP timeout to 5 minutes for teleporter operations (Raspberry Pi hardware can take 30–90 seconds to process a large gravity database import)

---

## [0.3.0] - 2026-04-07

### Added
- Pi-hole sync feature: export teleporter zip from master, import to all replicas in parallel
- Settings page sync panel: import options (config, gravity, DHCP leases), run gravity toggle, per-replica result display with live polling
- `master: true` flag in `pihole_instances.yml` designates the sync source
- `GET /api/sync/status` and `POST /api/sync` API endpoints
- Favicon: green shield-check SVG matching the sidebar icon

---

## [0.2.3] - 2026-04-07

### Added
- SVG favicon using the Bootstrap shield-fill-check icon in green (`#00a65a`)

### Fixed
- `VERSION` file not copied into Docker image (showed `vdev`)

---

## [0.2.2] - 2026-04-07

### Added
- Top Blocked Domains and Top Clients table rows are now clickable — opens a drill-down modal showing all blocked queries for that domain or client
- Delegated click handling via `data-tbl` / `data-idx` attributes (no inline JS, XSS-safe)
- Hover highlight on drillable rows

---

## [0.2.1] - 2026-04-07

### Changed
- Removed global search button from topbar (query log page has equivalent filtering)
- Query log page topbar now shows "Updated HH:MM:SS" timestamp after each load or live refresh

---

## [0.2.0] - 2026-04-07

### Added
- Traefik integration: app served at `https://mypi.myssdomain.net` via the existing `proxy` network with Cloudflare TLS
- Version number displayed in sidebar footer, sourced from `VERSION` file
- Column sorting on query log: click any header to sort asc/desc
- Live view toggle on query log: refreshes every 2 seconds
- Online badge on query log page (was only updating on dashboard)
- Global search modal accessible from topbar search button
- `VERSION` file as single source of truth; read at startup and injected into all templates

### Fixed
- Query log data not updating: Pi-hole cursor paginates backwards through history; replaced with `from` timestamp parameter so each poll fetches only genuinely new queries
- DNS queries over time chart showing inflated numbers (millions): was summing cumulative daily totals across instances and snapshots; now counts actual `query_logs` rows per 10-minute bucket using `date_trunc`
- Browser caching of API GET responses: added `cache: 'no-store'` to all `fetch` calls
- Status filter dropdown had stale lowercase values; replaced with All / Blocked only / Permitted only using the `blocked` parameter
- Sidebar collapse only hid nav text when wrapped in `<span>`; nav labels now correctly wrapped
- Queries poll interval reduced from 300 s to 10 s for near-real-time log updates

---

## [0.1.0] - 2026-04-07

### Added
- Initial build
- Aggregated dashboard: total queries, blocked count, percent blocked, domains on blocklist across all Pi-hole instances
- Blocklist validation: turns card red if instances report different blocklist counts
- DNS queries over time chart (Chart.js bar)
- Query type breakdown (doughnut chart)
- Per-instance status table with online/offline badge
- Top permitted domains, top blocked domains, top clients panels
- Drill-down modal on top blocked domains and top clients
- Query log page: filterable, paginated, sortable
- Settings page: API key management, instance list, REST API info
- Pi-hole v6 REST API client with persistent sessions, SID persistence across restarts, rate-limit backoff (429 → 5 min pause), async lock preventing concurrent auth
- APScheduler background jobs: stats every 60 s, queries every 10 s, cleanup daily
- JWT session auth (cookie) + API key auth (`X-API-Key` header)
- Bootstrap 5 + Chart.js dashboard matching Pi-hole AdminLTE aesthetic
- Docker Compose setup with PostgreSQL 18
- Alembic migrations
- OpenAPI docs at `/docs`
