# MyPi
[![build](https://img.shields.io/github/actions/workflow/status/theojamesvibes/mypi/docker-publish.yml?style=flat-square)](https://github.com/theojamesvibes/mypi/actions)
[![tests](https://img.shields.io/github/actions/workflow/status/theojamesvibes/mypi/test.yml?style=flat-square&label=tests)](https://github.com/theojamesvibes/mypi/actions/workflows/test.yml)
[![ui-tests](https://img.shields.io/github/actions/workflow/status/theojamesvibes/mypi/ui-tests.yml?style=flat-square&label=ui-tests)](https://github.com/theojamesvibes/mypi/actions/workflows/ui-tests.yml)
[![version](https://img.shields.io/badge/version-2.8.11-blue?style=flat-square)](https://github.com/theojamesvibes/mypi)
[![platform](https://img.shields.io/badge/platform-linux%2Famd64%20|%20linux%2Farm64-teal?style=flat-square)](https://github.com/theojamesvibes/mypi/pkgs/container/mypi)

> **⚠️ Vibe Code Disclosure**
> This project was generated almost entirely through AI-assisted development (Claude Code / Anthropic). The code has been reviewed and iterated on collaboratively, but it has not been audited for production use. Deploy on trusted local networks only, review the code before relying on it, and proceed with the usual amount of healthy scepticism you'd apply to any AI-generated codebase.
>
> **Independent reviews.** Two LLM-based audits have been applied as part of the `hardening-review` branch — by **Google Gemini** (adversarial security review) and **Grok** (full architecture + security review). Both are documented in [Independent reviews](#independent-reviews) below, along with what was verified as already-correct and what was changed in response. These reviews are not a substitute for a professional audit.

A self-hosted dashboard that consolidates up to 10 locally running [Pi-hole](https://pi-hole.net/) v6 instances into a single screen, paired with a REST API designed for iOS app consumption.

---

## Screenshots

<img width="3837" height="1963" alt="mypi 1 1 2 mainscreen" src="https://github.com/user-attachments/assets/8d9716ab-a1b0-43cd-9777-788d4ef76c3f" />
<img width="3832" height="1958" alt="mypi 1 1 2 settings" src="https://github.com/user-attachments/assets/a1701726-dd90-4f99-8b39-bb002fe28d51" />


---

## Features

### Dashboard
- **Unified stat cards** — Total queries, blocked count, % blocked, and domains on blocklist aggregated across all instances; blocklist card turns red if instances disagree
- **Stat card footer links** — each card has a Pi-hole–style footer: unique client count (→ Unique Clients view), List blocked queries, List all queries, Manage lists (→ master Pi-hole admin in new tab)
- **Time range selector** — Last 15 minutes, Last 1 hour, Today, Last 24 hours (default), 48 hours, 7 days, 30 days; chart bucket granularity scales automatically with the window
- **DNS Queries over Time chart** — configurable bucket size per time range, from actual query log data (not cumulative counters)
- **Query type breakdown** — Doughnut chart (Forwarded / Cached / Blocked / Other)
- **Per-system panel** — Each Pi-hole shown individually with its own stats and online/offline badge
- **Top Permitted Domains, Top Blocked Domains, Top Clients** — Clickable rows open a drill-down modal with all matching queries for that domain or client
- **Blocked by List** — ranks the window's blocks by the source blocklist that caught them; lists in a designated Pi-hole *security* group (for dedicated malware/phishing feeds like HaGeZi TIF or URLhaus) are flagged with a red "threat" badge, so security blocks stand out from ad/tracker noise. Configurable via `SECURITY_GROUP_NAME`. Attribution is resolved live via Pi-hole's `/api/search` (Pi-hole's per-query `list_id` doesn't attribute gravity blocks), and cached per scope.
- **Which-list drill-down** — click any blocked domain (in the query log or the Top Blocked table) to see exactly which adlist(s) block it: list name, source URL, security flag, and how often it was blocked in the window. The manage-domain (shield) modal shows the same attribution next to its allow/deny controls.
- **Clickable MyPi logo** in the sidebar — navigates to the dashboard from any other page; on the dashboard itself it refreshes the data in place without a full page reload
- **Site name in page titles** — on multi-site deployments, per-slug pages show the current site name in both the browser tab title and the in-page heading (e.g. `Dashboard: WTR`)

#### How blocklist attribution works

Pi-hole v6's query API does **not** record which adlist caught a gravity block — the per-query `list_id` is null (or a negative sentinel) for gravity blocks, so it can't be joined back to a list. MyPi therefore resolves attribution **on demand**: it calls the relevant Pi-hole master's live `GET /api/search/{domain}`, which looks the domain up against gravity plus the exact/regex domainlist and returns the matching adlist(s).

- **List names come from each adlist's Pi-hole `comment`.** Set a short name on your lists in the Pi-hole admin UI (*Lists → comment*, e.g. `HaGeZi Pro`, `StevenBlack`) and MyPi uses it everywhere a list is shown. A list with no comment falls back to a label derived from its source URL.
- **Where attribution appears:** the which-list drill-down (click a blocked domain), the **Blocked by List** dashboard card (attributes the window's busiest blocked domains via `/api/search` and sums by list — cached per scope so a left-open dashboard doesn't hammer the master), and the **manage-domain modal**.
- **Security flag:** an adlist assigned to the Pi-hole group named by `SECURITY_GROUP_NAME` is badged as a threat feed.
- **Scope:** on a per-site page the search runs against that site's master; on the all-sites pages it uses any active master (gravity lists are typically identical across a household). No extra columns or backfill are stored — attribution is always live and current.

### Combined Information (multi-site)
- Shown only when **≥2 active sites** are configured. Aggregates every active Pi-hole instance across every active site into a single screen.
- Same four headline stat cards summed across sites; single aggregate **DNS Queries over Time** chart; Query Types pie.
- **Pi-hole Systems** table lists every instance across all sites with a colored site pill, so you can see which instance belongs to which site at a glance.
- **Top Permitted / Top Blocked** panels — merged by domain across sites (Top Clients is intentionally omitted because IP collisions between sites refer to different physical machines).
- **Live Activity ticker** — the 15 most recent queries across all sites, color-tagged by site, new rows animated in every ~3 seconds.
- Read-only: actions (sync, instance enable/disable, etc.) remain on the per-site pages.

### Query Log
- Consolidated query log across all instances with instance badge per row
- Column sorting (click any header), pagination, and a **Live View** toggle that refreshes every 2 seconds
- Filter by instance, domain, client, blocked/permitted status, and time range
- **Block / Unblock domains** — every row has an inline button: blocked-status queries show **Unblock**, all others show **Block**. One click adds or removes the domain from the master Pi-hole's exact deny list and triggers a gravity sync to all replicas in the background. The button toggles in-place without a page reload.
- **Unique Clients view** — Show dropdown option that switches to a per-client aggregate table (total queries, blocked count, % blocked, last seen); accessible directly from the dashboard stat card
- Deep-link URL params: `/queries?blocked=true`, `/queries?blocked=false`, `/queries?show=clients` pre-set the Show filter automatically
- Last-updated timestamp shown in the topbar after each refresh

### Pi-hole Sync
- Push full configuration from a designated **master** Pi-hole to all replicas via the Pi-hole v6 teleporter API
- Sync order: master runs gravity first (fetches fresh blocklists) → exports teleporter zip → replicas import → replicas run gravity
- **Per-key exclusions** — pin settings each replica keeps as its own (local DNS records, CNAMEs, upstreams, DHCP range …) so a config sync can't replace them with the master's
- Selectable import options: configuration settings, gravity (adlists/blocklists/domains/clients), DHCP leases
- Configurable automatic sync interval: 15 min / 30 min / 1 hr / 6 hr / 24 hr, or manual-only
- **Auto-sync on gravity change** — detects when the master's blocklist count changes and triggers an immediate sync
- Schedule and last sync result persist across container restarts (stored in PostgreSQL)
- Dashboard shows **"Pi synced: \<time\>"** whenever a sync has run; time turns red if last sync was more than 24 hours ago

### Pushover Notifications
- Push alerts to any device via [Pushover](https://pushover.net) (iOS, Android, desktop)
- Configurable alerts: sync failure, instance offline/back online, high block rate, VIP transfer
- **Stalled-state alerts** — fires when a Pi-hole's admin API still answers but its query log has stopped advancing (the "split-state" failure that can follow a Pi-hole upgrade where FTL comes back half-up). Suggests `systemctl restart pihole-FTL` in the alert body. Suppressed for instances marked `vip_master` / `vip_replica` (idle is normal on a standby) — replaced by a single group-level alert that fires only if every node in the cluster goes flat at once.
- **VIP transfer alerts** — when the active node in a `vip_master` / `vip_replica` cluster shifts, MyPi fires a "now serving from X (was Y)" notification. Off by default; opt in under Settings → Pushover.
- **High block rate** alert requires ≥7 days of data to establish a baseline before firing
- No-logs and block-rate thresholds are configurable in Settings
- Credentials (App Token + User Key) stored encrypted in PostgreSQL, survive restarts
- Validate credentials and send a test notification directly from the Settings page

### Settings
- **Appearance** — Light / Dark / System theme selector; preference stored in the browser and applied before first paint (no theme flash); Dark mode covers all UI surfaces including charts
- API key management (create / revoke) for iOS app authentication
- Instance list showing all active Pi-hole instances with online/offline badge, master indicator, and clickable URL links (open Pi-hole web UI in new tab)
- **Orphaned instance cleanup** — when an instance is renamed or removed from `pihole_instances.yml`, the old record is detected and shown with an option to permanently remove it along with all associated stats and query log data, individually or in bulk
- **Software versions** — Pi-hole (core), FTL, and web interface versions shown as columns in the instances table; fetched on each stats poll and persisted to the database so they survive restarts; color-coded green (up to date) or red (update available)
- Sync panel: import options, per-key keep-local exclusions, schedule configuration, live sync result with per-replica status
- Session Timeout panel: configure how long the web UI session stays active
- Pushover panel: credentials, master enable toggle, per-alert toggles, thresholds
- **Version Check panel** — shows running vs latest version, last check time; version badge in topbar turns green/red; checks GitHub once per hour (can be disabled)

### API & Auth
- Full REST API under `/api/` with auto-generated OpenAPI docs (Swagger UI at `/docs`, ReDoc at `/redoc` — opt-in via `ENABLE_API_DOCS=true`)
- Username/password login for the web UI (JWT session cookie)
- API key auth (`X-API-Key` header) for mobile clients and automation
- **Read-only API keys** — mark a key read-only on creation; the `require_mutation` dependency rejects it from every mutation endpoint with `403`. Session cookies and bearer JWTs are always full-access
- Version badge in topbar is green (up to date) or red (update available), links to GitHub releases

### Security & Hardening
- **Security headers on every response** — `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, a Content-Security-Policy with no `'unsafe-inline'` for scripts *or* styles (same-origin + jsdelivr only; `/docs`/`/redoc` relax style-src for Swagger UI/ReDoc), and `Strict-Transport-Security` when `SECURE_COOKIES=true`
- **Rate limits on mutation endpoints** — `/api/sync` (10/min), `/api/domains/{deny,allow}` (30/min each), `/api/notifications/test` (5/min), `/api/notifications/validate` (10/min), `/api/auth/change-password` (5/min)
- **Audit logging on mutations** — every mutation handler logs `user=<username>` plus the action and target, so the application log doubles as an audit trail
- **Encrypted secrets at rest** — Pi-hole API passwords and Pushover credentials are Fernet-encrypted in PostgreSQL using `ENCRYPTION_KEY`. **Honest threat model:** when `ENCRYPTION_KEY` is unset, the auto-generated key is stored in the same database (`app_settings`) as the ciphertext, so a database dump or backup contains both — the encryption then defends against nothing beyond casual observation. It only protects against DB/backup exposure once the key lives outside the data store: run `docker compose exec app python scripts/rotate_encryption_key.py` to generate a fresh key, re-encrypt stored secrets, remove the DB copy, and get the value to pin in `.env`. Treat pre-rotation backups as containing plaintext passwords.
- **Optional split secrets** — `JWT_SECRET_KEY` and `API_KEY_SALT` let you rotate JWT signing keys without invalidating API keys (or vice versa); both fall back to `SECRET_KEY` when unset
- **Per-instance circuit breaker** — a flap-prone Pi-hole is absorbed locally: after N consecutive connection failures, polling for that instance is suspended for a cooldown window, then one probe either closes the breaker or re-arms it. Defaults: 3 failures, 300 s cooldown, 2 s dedup (stats+queries share one connection). Tunable via `CIRCUIT_FAIL_THRESHOLD` / `CIRCUIT_COOLDOWN_SECONDS` / `CIRCUIT_DEDUP_SECONDS`
- **Container runs as non-root** (UID 1000, no shell); image ships with a `HEALTHCHECK` against `/api/health`
- **Dependabot** on a weekly schedule covers `pip`, `github-actions`, and `docker` ecosystems

---

## Architecture

```
┌─────────────────────────────────────────────────┐
│  Pi-hole 1   Pi-hole 2   …   Pi-hole N          │
│  (Pi-hole v6, local network)                    │
└────────────────┬────────────────────────────────┘
                 │  HTTP or HTTPS (Pi-hole v6 REST API)
                 ▼
┌────────────────────────────────────────────────────────┐
│                    MyPi (Docker)                       │
│                                                        │
│  ┌─────────────┐   ┌────────────────────────────────┐ │
│  │  APScheduler│   │  FastAPI                       │ │
│  │  poll stats │──▶│  • Web UI (Jinja2 / Bootstrap) │ │
│  │  poll queries    │  • REST API (/api/*)           │ │
│  │  sync service    └──────────────┬────────────────┘ │
│  └─────────────┘                  │                   │
│                    ┌──────────────▼──────────────┐    │
│                    │  PostgreSQL 18               │    │
│                    │  stats · queries · users     │    │
│                    │  settings · sync schedule    │    │
│                    └─────────────────────────────┘    │
└────────────────────────────────────────────────────────┘
                 │  REST API (JWT / API key)
                 ▼
           iOS App (coming soon)
```

### Tech Stack

| Layer | Technology |
|---|---|
| Web / API framework | **FastAPI** + Uvicorn |
| Database | **PostgreSQL 18** |
| ORM / migrations | **SQLAlchemy 2.0 async** + Alembic |
| Background polling | **APScheduler** (in-process) |
| HTTP client | **httpx** (async) |
| Auth | **python-jose** (JWT) + **passlib** (bcrypt) |
| Frontend | **Jinja2** + **Bootstrap 5** + **Chart.js** |
| Config | **PyYAML** + **pydantic-settings** |

---

## Getting Started

### Prerequisites

- Docker + Docker Compose
- Pi-hole v6 instances running on your local network

No need to clone the repository. The app is published as a pre-built image on the GitHub Container Registry.

### 1. Download the config files

```bash
mkdir mypi && cd mypi

# Docker Compose
curl -fsSL https://raw.githubusercontent.com/theojamesvibes/mypi/main/docker-compose.yml -o docker-compose.yml

# Environment variables template
curl -fsSL https://raw.githubusercontent.com/theojamesvibes/mypi/main/.env.example -o .env

# Pi-hole instances template
curl -fsSL https://raw.githubusercontent.com/theojamesvibes/mypi/main/pihole_instances.yml.example -o pihole_instances.yml
```

### 2. Configure

Edit `.env` — at minimum set these two values:

```bash
POSTGRES_PASSWORD=change-me
SECRET_KEY=$(python3 -c "import secrets; print(secrets.token_hex(32))")
```

Edit `pihole_instances.yml` with your Pi-hole URLs and passwords (see [Configuration](#configuration) below). Instances with no password set are supported — leave `password` empty or omit it.

### 3. Run

```bash
docker compose up -d
```

> **Important — stop timeouts:** The provided `docker-compose.yml` sets `stop_grace_period` on both services (`60s` for Postgres, `30s` for the app). Do not remove these. Without them Docker sends `SIGKILL` after only 10 seconds, which can interrupt a Postgres checkpoint mid-write and corrupt the database — requiring a table rebuild to recover.

> **Important — passing environment variables to the container:** Compose's `.env` file is used for `${VAR}` substitution inside `docker-compose.yml`, **not** automatically injected into the container. The security-relevant vars (`SECURE_COOKIES`, `VERIFY_PIHOLE_SSL`, `ENABLE_API_DOCS`, `JWT_SECRET_KEY`, `API_KEY_SALT`, `ENCRYPTION_KEY`) must either be listed explicitly under `environment:` **or** passed through with `env_file:`. If you customise the compose file, the safest pattern is:
>
> ```yaml
>   app:
>     image: ghcr.io/theojamesvibes/mypi:latest
>     env_file:
>       - .env                    # pass every var from .env into the container
>     environment:
>       # keep only values that need compose-level substitution or validation
>       DATABASE_URL: postgresql+asyncpg://${POSTGRES_USER:-mypi}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB:-mypi}
>       SECRET_KEY: ${SECRET_KEY:?SECRET_KEY is required}
>       PIHOLE_CONFIG_PATH: /app/pihole_instances.yml
> ```
>
> Without `env_file:`, setting `SECURE_COOKIES=true` in `.env` has no effect — cookies will be issued without the `Secure` flag and HSTS will not be sent, even behind a TLS reverse proxy.

Docker pulls the pre-built image automatically. The dashboard is available at **http://localhost:8080** (or whichever `APP_PORT` you set in `.env`).

Log in with username `admin` (or `INITIAL_ADMIN_USER` if overridden). On first startup MyPi generates a **random** password for the admin account and prints it **once** to the container logs — retrieve it with:

```bash
docker compose logs app | grep -A2 "generated password"
```

You will be required to set a new password immediately before accessing the dashboard. To pin a known password instead of using the generated one, set `INITIAL_ADMIN_PASSWORD` in `.env` **before** the first startup (a password change is still forced on first login).

---

### Building from source

```bash
git clone https://github.com/theojamesvibes/mypi.git && cd mypi
cp .env.example .env && cp pihole_instances.yml.example pihole_instances.yml
# edit both files, then:
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

---

## Configuration

### Environment variables (`.env`)

| Variable | Default | Description |
|---|---|---|
| `POSTGRES_PASSWORD` | *(required)* | PostgreSQL password |
| `SECRET_KEY` | *(required)* | JWT signing secret — generate with `secrets.token_hex(32)` |
| `INITIAL_ADMIN_USER` | `admin` | Username for the first admin account (created only on first startup, when no users exist yet) |
| `INITIAL_ADMIN_PASSWORD` | *(random, logged once)* | Password for the first admin account. Leave unset to have MyPi generate a random password and log it once at startup; set it to pin a known password. Either way, a password change is forced on first login. |
| `APP_PORT` | `8080` | Port to expose the dashboard on |
| `STATS_POLL_INTERVAL` | `60` | Seconds between stats polls |
| `QUERIES_POLL_INTERVAL` | `10` | Seconds between query log polls |
| `DATA_RETENTION_DAYS` | `30` | Days of history to retain |
| `SECURITY_GROUP_NAME` | `security` | Pi-hole group whose adlists are treated as security/threat feeds in the "Blocked by list" breakdown (matched case-insensitively). Blank disables the threat flag. |
| `LIST_SYNC_INTERVAL_MINUTES` | `15` | How often to mirror each instance's `/api/lists` into the `pihole_lists` table |
| `SECURE_COOKIES` | `false` | Adds the `Secure` flag to session cookies and turns on HSTS. Enable when MyPi is behind a TLS-terminating reverse proxy. |
| `VERIFY_PIHOLE_SSL` | `false` | Verify TLS certificates when connecting to Pi-hole instances. Leave `false` for self-signed certs on a trusted LAN. |
| `ENABLE_API_DOCS` | `false` | Expose Swagger UI at `/docs`, ReDoc at `/redoc`, and the OpenAPI schema at `/openapi.json`. Default flipped to `false` in 1.8.0 — fail-closed posture. Set to `true` when you actively need the docs (local development, regenerating an iOS OpenAPI client, etc.). |
| `JWT_SECRET_KEY` | *(falls back to `SECRET_KEY`)* | Separate signing key for session JWTs. Set alongside `API_KEY_SALT` if you want to rotate one without invalidating the other. |
| `API_KEY_SALT` | *(falls back to `SECRET_KEY`)* | Separate HMAC salt for stored API keys. |
| `ENCRYPTION_KEY` | *(auto-generated on first boot)* | Fernet key used to encrypt Pi-hole API passwords and Pushover credentials at rest. Auto-generated and persisted to the database if unset — but a key stored next to its ciphertext protects nothing against DB/backup exposure (the app warns on every startup while this is the case). Use `scripts/rotate_encryption_key.py` to rotate the key out of the database and pin it here. |
| `CIRCUIT_FAIL_THRESHOLD` | `3` | Consecutive connection failures against one Pi-hole before the per-instance circuit breaker trips. |
| `CIRCUIT_COOLDOWN_SECONDS` | `300` | How long polling is suspended for a tripped instance before the next probe. |
| `CIRCUIT_DEDUP_SECONDS` | `2.0` | Window in which a stats+queries failure on the shared connection counts as one event. |
| `AUTH_BACKOFF_SECONDS` | `300` | How long to pause `/api/auth` attempts after a `429 Too Many Requests` from a Pi-hole. Lower it if your fleet has a higher `webserver.api.max_sessions` and a 5-minute blackout is too long. |

#### Circuit-breaker tuning profiles

The breaker defaults (`3 / 300 / 2.0`) are tuned for a stable home/lab fleet. If your environment is lossier or more sensitive, the three knobs compose into these rough profiles:

| Profile | `CIRCUIT_FAIL_THRESHOLD` | `CIRCUIT_COOLDOWN_SECONDS` | `CIRCUIT_DEDUP_SECONDS` | When to pick it |
|---|---|---|---|---|
| **Aggressive** | `2` | `120` | `2.0` | You want a flappy Pi-hole isolated quickly and probed back in sooner. Expect more transition-alert noise. |
| **Stable** *(default)* | `3` | `300` | `2.0` | Three independent failure events before isolation; 5-minute cooldown. Balanced for most fleets. |
| **Lenient** | `5` | `600` | `3.0` | Tolerates more transient blips before isolating; useful on a noisy LAN or WAN-reachable Pi-holes. Slower to surface a real outage. |

These scale **independently** of `STATS_POLL_INTERVAL` / `QUERIES_POLL_INTERVAL` — transport instability isn't proportional to how often you check for it, so the breaker values are deliberately not auto-scaled with the poll cadence.

### Pi-hole instances (`pihole_instances.yml`)

```yaml
instances:
  - name: "Living Room"
    url: "http://192.168.1.100"
    password: "your-pihole-password"
    color: "#00a65a"   # shown in charts
    master: true       # sync source — exactly one instance should be master

  - name: "Office"
    url: "http://192.168.1.101"
    password: "your-pihole-password"
    color: "#3c8dbc"

  - name: "Bedroom"
    url: "http://192.168.1.102"
    password: "your-pihole-password"
    color: "#f39c12"

  # Pi-hole with no password set — omit the field or leave it empty:
  - name: "Garage"
    url: "http://192.168.1.103"
    password: ""
    color: "#9b59b6"

  # HTTPS with a self-signed certificate — just use https:// in the URL:
  - name: "Secure Pi"
    url: "https://192.168.1.104"
    password: "your-pihole-password"
    color: "#e74c3c"
```

- Up to **10 instances** supported
- Instances are loaded at startup and synced to the database; restart the container to pick up changes
- `password` is the Pi-hole web interface password (Pi-hole v6 API). Leave empty (`""`) or omit entirely for instances with no password configured — MyPi detects the passwordless state automatically and connects without authentication. **Note:** passwordless mode only works for plain-`http://` Pi-holes. With TLS enabled, Pi-hole v6's `/api/auth` rejects empty-password requests with 401 even when the web UI has no password set, so any `https://` instance must have a password configured
- `color` is used in charts to distinguish each instance visually
- `master: true` designates the sync source for the Pi-hole Sync feature — exactly one instance should be marked master

#### HTTP vs HTTPS

Both `http://` and `https://` URLs are supported. If your Pi-hole is configured with HTTPS (including a self-signed certificate), simply use `https://` in the `url` field — MyPi accepts self-signed certificates without any additional configuration. Using HTTPS is recommended when your Pi-hole is reachable over a network segment you don't fully control.

#### Flapping on a Raspberry Pi 3

Pi-hole v6 running on a Raspberry Pi 3B/3B+ can intermittently wedge its embedded webserver (CivetWeb, bundled into `pihole-FTL`) at the TLS handshake stage. An A/B on identical MyPi / Pi-hole v6 setups (RPi3 vs RPi5, same LAN, same FTL build) caught the RPi3 dropping into 5-minute sustained TLS-handshake timeouts while the RPi5 stayed clean. Fingerprint from the MyPi side: bursts of `ConnectError` / `ConnectTimeout: _ssl.c:993: The handshake operation timed out` on the polls, and `nc -z <pi>:443` from another LAN host *passes* during the same window (the kernel still completes the three-way handshake into the listen backlog; FTL just never picks up the socket).

MyPi absorbs short bursts — the collector evicts the persistent httpx client on `ssl.SSLError` / `httpx.ConnectError` / `httpx.RemoteProtocolError`, the sync path retries the teleporter POST once on the same error classes, and a 3-strike per-instance circuit breaker (`CIRCUIT_FAIL_THRESHOLD` / `CIRCUIT_COOLDOWN_SECONDS`) keeps a single blip from tripping Pushover. Multi-minute wedges are outside what any client-side hardening can fix; only `sudo systemctl restart pihole-FTL` on the affected Pi clears them. If this is persistent on a specific Pi, migrating it to a Pi 4 or Pi 5 is the durable fix.

> **Note on `max_keepalive_connections=2`.** The HTTP client is deliberately configured with keepalive enabled (`max_keepalive_connections=2` in `app/services/pihole_client.py::open`) rather than forced-close. The 1.7.6 release briefly ran `max_keepalive_connections=0`, which traded slightly fewer half-opens for **two TLS handshakes per minute per instance** — a known amplifier of the RPi3 wedge above. Re-enabling keepalive in dev.10 reduced but did not eliminate it. Do not disable keepalive without re-reading the `hardening-review` CHANGELOG first.

---

## Pi-hole Sync

MyPi can push the full Pi-hole configuration from a master instance to all replicas using the Pi-hole v6 teleporter API (the same mechanism as Pi-hole's built-in backup/restore).

**Sync order:**
1. Master runs `gravity update` — pulls the latest blocklists
2. Master exports a teleporter ZIP (contains gravity database, config, adlists, etc.)
3. All replicas import the ZIP in parallel
4. Replicas run `gravity update` to finalize

**Configure in Settings → Pi-hole Sync:**
- Choose what to include: configuration, gravity, DHCP leases
- Pin per-replica settings to keep (see below)
- Set an automatic interval or leave as manual-only
- Enable auto-sync on gravity change to react immediately when the master's blocklist is updated

### Keeping a replica's own settings (per-key exclusions)

A config import replaces the **whole** of a replica's `pihole.toml`, so anything host-specific on that Pi — its local DNS records, CNAMEs, upstreams, DHCP range — takes the master's copy unless you pin it. Settings → Pi-hole Sync has a **"Keep each replica's own copy of:"** list under *Configuration settings*:

| Preset | `pihole.toml` key |
|---|---|
| Local DNS records | `dns.hosts` |
| Local CNAME records | `dns.cnameRecords` |
| Upstream DNS servers | `dns.upstreams` |
| Conditional forwarding | `dns.revServers` |
| Interface & listening mode | `dns.interface`, `dns.listeningMode` |
| DHCP server settings | `dhcp` |

Any other dotted key can be added in the free-text field (comma-separated); a whole section like `dhcp` pins everything under it.

Ticks are stored only when you press **Save sync settings** (beside *Sync Now*); the card shows "Unsaved changes" until then, and *Sync Now* offers to save first. A pinned key keeps whatever value is **on the replica when the sync starts** — if an earlier sync already replaced it, put the replica's own value back in Pi-hole before syncing.

Pi-hole's teleporter API has no partial-config import, so MyPi does two things. First it **rewrites the master's archive** for the replicas: the pinned keys are cut out of its `pihole.toml`. FTL applies an imported `pihole.toml` over the replica's live config item by item and leaves every item the archive does not mention alone, so a key the archive no longer carries keeps the replica's own value at the moment of import. Second, as a safety net, it **brackets the import**: it snapshots the pinned keys off each replica with `GET /api/config`, imports, writes them back with `PATCH /api/config` (which touches only the keys it is given), then reads back to verify they stuck. Consequences worth knowing:

- Cutting the keys out of the archive is what keeps a **host-only key quiet** — `webserver.port`, or anything forced with an `FTLCONF_` variable. FTL refuses the archive's value for those and files a *"The imported Teleporter archive contained a value for webserver.port, which was not applied"* message on the replica for every import that carries one; once the key is pinned the archive no longer carries it (since 2.8.5).
- If the archive cannot be rewritten (no `etc/pihole/pihole.toml` member, TOML that does not parse) MyPi logs a warning and sends it as exported. The write-back then does the whole job, and the pinned keys are the master's for the few seconds between the import and the write-back, with one more FTL restart to apply it.
- If a replica's config can't be read beforehand, **that replica's import is skipped** — the import is the point of no return, and a key MyPi failed to capture would be gone for good. The replica is reported as an error; the others still sync.
- If the replica is unreachable when the write-back fires — FTL still restarting from the import — MyPi retries for about a minute before giving up.
- The snapshot is saved to the database **before** the import and cleared only once the read-back verifies. If a write-back fails outright, the next sync restores the saved values wherever the replica is still serving the master's copy (a key you have since edited by hand is left alone), instead of mistaking the master's values for the replica's own.
- Only the keys you pin are kept. A replica whose resolver listens on a different port (say unbound on `127.0.0.1#5335` against the master's `#5353`) needs **Upstream DNS servers** pinned — *Local DNS records* alone does not cover it.
- If FTL rejects the batch write (one read-only or `FTLCONF_`-forced item is enough), MyPi retries key by key so a single bad key can't cost the rest.
- Each replica's row in the sync result shows how many keys it kept.

Pinning nothing leaves the old behaviour exactly as it was. Unticking *Configuration settings* altogether is still the way to sync gravity only — it leaves every replica's `pihole.toml` untouched, but then no config setting propagates either.

The sync schedule (including the pinned keys) and last sync result are stored in the database and survive container restarts. The dashboard displays the last sync time; it turns red if more than 24 hours have elapsed since the last successful sync.

Before broadcasting, MyPi validates the master's exported ZIP (CRC, non-empty members, size floor) so a corrupt export can't fan out to every replica, and it warns in the logs if a replica's Pi-hole FTL **minor version** differs from the master's (the teleporter archive is FTL-versioned, so cross-series imports can be rejected).

**Troubleshooting — teleporter export returns `HTTP 403` (Pi-hole FTL 6.8 and later):** since FTL 6.8 the **master** refuses `GET /api/teleporter` to a session opened with an **application password** unless it has `webserver.api.app_sudo` enabled, because the archive contains the password hashes and the TOTP secret. A master that synced fine before can start failing right after its Pi-hole update; MyPi reports *Teleporter export forbidden* and logs the remedy. The fix is the same as for replicas below: enable `webserver.api.app_sudo` on that Pi-hole, or give MyPi its main web password. In short: with application passwords, **every** Pi-hole in a sync group needs `app_sudo` — the master to export, the replicas to import.

**Troubleshooting — teleporter import returns `HTTP 403`:** Pi-hole v6 forbids `POST /api/teleporter` when the session was opened with an **application password** unless the replica has `webserver.api.app_sudo` enabled. Auth still succeeds, so the symptom is a 403 only on import. Fix it on the affected replica via *Settings → All settings → `webserver.api.app_sudo`* (or `pihole-FTL --config webserver.api.app_sudo true`), or authenticate MyPi with that Pi-hole's main web password instead.

> **Protocol reference.** MyPi's sync is derived from [lovelaze/nebula-sync](https://github.com/lovelaze/nebula-sync), which pioneered driving the Pi-hole v6 teleporter API for primary→replica replication. We periodically re-check its releases and issue tracker for protocol changes; the ZIP validation, SID reuse, version-drift warning, and the `app_sudo` 403 guidance above came out of those reviews.

---

## REST API

The full API is available under `/api/`. Interactive documentation is at **`/docs`** (Swagger UI) and **`/redoc`** when `ENABLE_API_DOCS=true` is set in `.env` (default is `false` since 1.8.0-dev.7).

### Authentication

| Method | Header | Use case |
|---|---|---|
| JWT Bearer | `Authorization: Bearer <token>` | After `/api/auth/login` |
| API Key | `X-API-Key: <key>` | iOS app / automation |

### Key endpoints

```
# Auth
POST    /api/auth/login                  # { "username": "...", "password": "..." } → JWT token
POST    /api/auth/logout                 # Clear session cookie
GET     /api/auth/me                     # Current user info
POST    /api/auth/api-key                # Create API key (requires JWT)
GET     /api/auth/api-keys               # List active API keys
DELETE  /api/auth/api-key/{id}           # Revoke an API key

# Stats
GET     /api/stats/summary               # Aggregated + per-instance stats
GET     /api/stats/history               # Over-time query data (?hours=24)
GET     /api/stats/top                   # Top domains and clients (?hours=24&limit=10)
GET     /api/stats/blocked-by-list       # Gravity blocks grouped by source adlist (?hours=24&limit=15)

# Query log
GET     /api/queries                     # Paginated, filterable, sortable query log
                                         # ?page, page_size, instance_id, domain, client,
                                         #  blocked, hours, sort_by, sort_dir

# Domain blocking
GET     /api/domains/status/{domain}     # Deny/allow-list status of a domain on the master
POST    /api/domains/deny                # { "domain": "example.com" } — add to master exact deny list + sync
DELETE  /api/domains/deny/{domain}       # Remove domain from master exact deny list + sync
POST    /api/domains/allow               # { "domain": "example.com" } — add to master exact allow list + sync
DELETE  /api/domains/allow/{domain}      # Remove domain from master exact allow list + sync

# Instances
GET     /api/instances                   # Active instance list with latest stats, status, and software versions
GET     /api/instances/stale             # Orphaned instances (removed from YAML, not yet deleted)
DELETE  /api/instances/{id}              # Permanently delete an orphaned instance and its data

# Sync
GET     /api/sync/status                 # Last sync state (idle / running / success / error);
                                         #  each replica row carries preserved_keys
POST    /api/sync                        # Trigger a sync (runs in background). Body may set
                                         #  config_exclusions to override the saved keep-local keys
GET     /api/sync/schedule               # Get sync schedule settings, incl. config_exclusions
PUT     /api/sync/schedule               # Update sync schedule settings. Omit config_exclusions
                                         #  to keep the saved list; send [] to clear it

# Notifications
GET     /api/notifications/settings      # Get Pushover settings (credentials masked)
PUT     /api/notifications/settings      # Save Pushover settings
POST    /api/notifications/test          # Send a test Pushover notification
POST    /api/notifications/validate      # Validate App Token + User Key with Pushover API
```

---

## Database Schema

```
users              — dashboard login accounts
api_keys           — iOS app / API client keys
pihole_instances   — Pi-hole instance registry (from YAML); is_master flag
stats_snapshots    — Periodic stats snapshots (one per instance per poll)
query_logs         — Consolidated DNS query log entries (30-day retention)
app_settings       — Key/value store for persisted app config:
                       sync_schedule        sync interval + import options
                       sync_last_result     last sync outcome + per-replica status
                       pushover_settings    Pushover credentials + alert toggles + thresholds
```

---

## Project Structure

```
mypi/
├── docker-compose.yml
├── Dockerfile
├── VERSION                        # Single source of truth for version number
├── requirements.txt
├── .env.example
├── pihole_instances.yml.example
├── alembic.ini
├── alembic/
│   └── versions/
│       ├── 0001_initial_schema.py
│       ├── 0002_add_session_sid.py
│       ├── 0003_add_is_master.py
│       └── 0004_app_settings.py
├── app/
│   ├── main.py               # FastAPI app entry point + scheduler lifecycle
│   ├── config.py             # Settings (pydantic-settings + YAML loader)
│   ├── database.py           # Async SQLAlchemy engine
│   ├── auth.py               # JWT + API key auth helpers
│   ├── models/               # SQLAlchemy ORM models
│   ├── schemas/              # Pydantic request/response schemas
│   ├── api/                  # FastAPI route handlers
│   │   ├── auth.py
│   │   ├── domains.py        # Block/unblock domain endpoints
│   │   ├── instances.py
│   │   ├── notifications.py  # Pushover settings + test/validate endpoints
│   │   ├── queries.py
│   │   ├── stats.py
│   │   └── sync.py
│   ├── services/
│   │   ├── pihole_client.py  # Pi-hole v6 REST API client (teleporter support)
│   │   ├── client_manager.py # Shared persistent client registry (one session per instance)
│   │   ├── collector.py      # APScheduler background jobs + offline alerts
│   │   ├── config_loader.py  # YAML → DB sync
│   │   ├── pushover.py       # Pushover notification service
│   │   └── sync_service.py   # Pi-hole config sync (master → replicas)
│   ├── static/               # CSS + JS
│   └── templates/            # Jinja2 HTML templates
├── tests/                    # pytest suite (unit + integration + e2e + UI)
│   ├── unit/                 # pure-function tests, no DB / no httpx
│   ├── services/             # service-layer tests with respx mocks
│   ├── integration/          # FastAPI + Postgres testcontainer
│   ├── playwright/           # browser-driven UI tests (Chromium)
│   └── e2e/smoke.sh          # bash smoke against a deployed instance
├── requirements.txt          # runtime deps
├── requirements-dev.txt      # test-suite deps (testcontainers, respx, pytest-cov)
└── scripts/test.sh           # local pytest runner
```

---

## Pi-hole Compatibility

MyPi targets **Pi-hole v6** which introduced a new REST API. It uses the following endpoints:

- `POST /api/auth` — password authentication
- `GET /api/stats/summary` — aggregated stats
- `GET /api/stats/history` — over-time data
- `GET /api/stats/top_domains` — top domains
- `GET /api/stats/top_clients` — top clients
- `GET /api/queries` — paginated query log
- `GET /api/info/version` — installed + latest-available version info (core / FTL / web)
- `GET /api/teleporter` — export configuration ZIP (sync)
- `POST /api/teleporter` — import configuration ZIP (sync)
- `POST /api/action/gravity` — trigger gravity update (sync)
- `POST /api/domains/deny/exact` — add a domain to the exact deny list (block)
- `DELETE /api/domains/deny/exact/{domain}` — remove a domain from the exact deny list (unblock)

Pi-hole v5 (the `api.php` interface) is **not** supported.

---

## Development

```bash
# Run locally without Docker (requires a running PostgreSQL instance)
pip install -r requirements.txt

export DATABASE_URL="postgresql+asyncpg://mypi:mypi@localhost:5432/mypi"
export SECRET_KEY="dev-secret-key"

alembic upgrade head
uvicorn app.main:app --reload --port 8080
```

---

## Testing

MyPi ships with a pytest suite of ~430 cases (unit + integration + migration + UI) plus a bash smoke for live deployments. The suite runs on every push and PR to `main` via [`.github/workflows/test.yml`](.github/workflows/test.yml) and gates an **80% coverage floor** (current actual: ~86%) — a PR that drops coverage below the floor fails the build. The same workflow runs a lint job: `ruff check .` and `mypy` (config in [`pyproject.toml`](pyproject.toml)); run both locally before pushing.

```bash
# Local — pytest in a venv on demand
pip install -r requirements-dev.txt
./scripts/test.sh                          # full default suite, ~60 s
./scripts/test.sh tests/unit               # unit suite only

# E2E smoke against a running container
./tests/e2e/smoke.sh https://mypi.example  # unauthenticated checks
MYPI_USER=admin MYPI_PASSWORD=… \
  ./tests/e2e/smoke.sh https://mypi.example  # full login → /me → logout flow
```

**Layout:**

- `tests/unit/` — pure-function tests for `auth`, `config`, `query_stream`, sync ZIP validator. No DB, no network.
- `tests/services/` — service-layer tests for `pihole_client` (respx-mocked HTTP) and the `collector` state machines (circuit breaker, VIP transfer detection, stall detection).
- `tests/integration/` — FastAPI ASGI transport + Postgres testcontainer. Covers login/logout/JTI revocation, API-key flow incl. legacy SHA-256 auto-upgrade, change-password, middleware, sites/sync/notifications APIs, sync_service orchestration, Pushover encrypt/decrypt, version_check.
- `tests/playwright/` — Chromium-driven UI tests against a live uvicorn process. Covers login + forced password change, dashboard data binding (with seeded site/instance/stats/queries), navigation between dashboard/queries/settings/docs, logout. Runs in its own [`.github/workflows/ui-tests.yml`](.github/workflows/ui-tests.yml) workflow with a Postgres 18 service container; traces + uvicorn log are uploaded as artifacts on failure. Excluded from the default `pytest` run via the `playwright` marker — invoke with `pytest tests/playwright -m playwright`.
- `tests/e2e/smoke.sh` — bash smoke against a live deployment.

**Regression guards** are explicit for every security/connection-management hardening that's shipped: bcrypt 72-byte truncation behaviour, login timing-equalisation, JWT algorithm allowlist (rejects forged `alg=none`), API-key `last_used_at` write-coalescing, SSE subscriber cap, body-size 413, YAML loud-fail with line/column, VIP transfer 5-poll confirmation, group-stall every-node-online requirement, Pi-hole client 401-retry, FTL-restart chunked-read swallow, Pushover credentials never leak via the API.

The container image does **not** include the test suite (only `app/` is COPY'd in `Dockerfile`); `requirements-dev.txt` is dev-only.

---

## Roadmap

- [x] Web dashboard (Pi-hole look-alike)
- [x] Per-system stats panel
- [x] Consolidated query log with sorting, filtering, and live view
- [x] REST API with OpenAPI docs
- [x] JWT + API key authentication
- [x] Traefik reverse-proxy integration
- [x] Pi-hole config sync (master → replicas via teleporter API)
- [x] Configurable auto-sync schedule and gravity-change detection
- [x] Drill-down modals on top blocked domains and top clients
- [x] Pushover push notifications (sync failure, offline, high block rate)
- [x] Topbar sync status badge (green/yellow/red) on every page
- [x] Dark / Light / System theme with no flash on load
- [x] Block / Unblock domains from the query log (master deny list + replica sync)
- [ ] iOS app

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for the full version history.

---

## Independent reviews

MyPi has been reviewed by two external LLM-based audits as part of the `hardening-review` branch. Each review was triaged by Claude Code against the live source: items already correct were recorded as verified, items with real gaps were fixed. Neither review is a substitute for a professional audit.

### Google Gemini — adversarial security review (2026-04-19)

Focused on four areas. Outcome:

| Gemini ask | Outcome |
|---|---|
| **Teleporter atomic operations** — does a mid-broadcast failure leave a replica broken? | Pi-hole v6's `/api/teleporter` is a single commit point with no server-side staging, so upload-then-swap is not possible on the Pi-hole side. Addressed on the MyPi side: the master's ZIP export is now validated client-side (min size, valid archive, per-member CRC, non-empty members) before any replica receives it — see `sync_service._validate_teleporter_zip`. |
| **Error isolation in polling** — does one slow Pi-hole block the others? | Verified correct. `collector.poll_stats` / `poll_queries` / `fetch_all_instance_versions` all `asyncio.gather(*[...])` over per-instance coroutines, each wrapped in `try/except Exception`. |
| **Sensitive data exposure** — can a token leak to logs, API responses, or the frontend? | Verified correct. `PiholeInstance.api_password` uses Fernet encryption at rest (`EncryptedString`, migration `0006`). No API response schema exposes passwords. Every log call uses `self.base_url` or `instance.name`, never the password. |
| **Dependency / Docker hardening** — pinning and non-root runtime. | `requirements.txt` was already fully pinned with `==`. Container now runs as a non-root user (UID 1000) and has a `HEALTHCHECK` against `/api/health`. |

### Grok — full architecture and security review (2026-04-19)

Verified ~11 items as already correct (JWT cookie flags `HttpOnly` + `Secure`-when-TLS + `SameSite=Lax`; `SECRET_KEY` required at boot; bcrypt; rate limiting on mutation endpoints; encrypted Pushover creds; query-log indexes; etc.). Three meaningful gaps led to additional hardening in `1.8.0-dev.5`:

| Grok finding | Change |
|---|---|
| **`/openapi.json` exposed unauthenticated.** | Gated behind `ENABLE_API_DOCS`; default flipped to `false` in 1.8.0-dev.7 (fail-closed). Setting `ENABLE_API_DOCS=true` re-enables `/docs`, `/redoc`, and `/openapi.json` together. |
| **No Content-Security-Policy header.** | Added to the security-headers middleware on every response. Allows `cdn.jsdelivr.net` for Bootstrap / Chart.js / Swagger UI, `'unsafe-inline'` for the theme pre-paint script, and denies framing / arbitrary external script origins. |
| **No Dependabot configuration.** | Added `.github/dependabot.yml` on a weekly schedule covering `pip`, `github-actions`, and `docker`. |

---

## License

MIT

---

## Credits

- **[Pi-hole](https://pi-hole.net/)** — the network-wide ad blocker that makes all of this possible. MyPi is a companion dashboard for Pi-hole v6 and would not exist without the Pi-hole project and its community. If you find Pi-hole useful, consider [donating to the project](https://pi-hole.net/donate/).

- **[Nebula Sync](https://github.com/lovelaze/nebula-sync)** — inspired the Pi-hole sync design. Nebula Sync is a purpose-built tool for keeping multiple Pi-hole v6 instances in sync; MyPi's sync feature draws on the same approach of using the Pi-hole v6 teleporter API to push configuration from a master to replicas.

---

> **Vibe coded with [Claude Code](https://claude.ai/code) by Anthropic.**
> Use at your own risk. Review before trusting.
