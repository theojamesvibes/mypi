/* ─── MyPi Dashboard JS ──────────────────────────────────────────────────── */

'use strict';

let queriesChart = null;
let typeChart = null;
let _drillFilter = {};
let _drillPage = 1;
let _drillHours = 24;
let _drillSince = null;   // ISO string when "today" mode is active; null otherwise
let _drillModal = null;
const _topTableDrillData = {};

// Delegated click handler for drill-row entries in top tables
document.addEventListener('click', e => {
  if (e.target.closest('.blocked-domain-drill')) return; // the list-icon has its own handler
  const tr = e.target.closest('tr.drill-row');
  if (!tr) return;
  const configs = _topTableDrillData[tr.dataset.tbl];
  if (configs) openDrillDown(configs[parseInt(tr.dataset.idx)]);
});

// Delegated click handler for domain management shield buttons in query log
document.addEventListener('click', e => {
  const btn = e.target.closest('.domain-manage-btn');
  if (!btn) return;
  openDomainModal(btn.dataset.domain, btn.dataset.qstatus || '');
});

// Delegated click handler for "which list blocked this?" drill-downs —
// clicking a blocked domain name (query log) or the list icon (top-blocked).
document.addEventListener('click', e => {
  const el = e.target.closest('.blocked-domain-drill');
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  openDomainBlocklistCard(el.dataset.domain);
});

// Delegated click handlers for the remaining JS-generated buttons —
// innerHTML markup can't carry inline onclick= under the strict
// script-src CSP, so each button carries a data-* payload instead.
document.addEventListener('click', e => {
  const pageBtn = e.target.closest('button[data-qpage]');
  if (pageBtn) { loadQueries(parseInt(pageBtn.dataset.qpage)); return; }

  const drillBtn = e.target.closest('button[data-drillpage]');
  if (drillBtn) { loadDrillPage(parseInt(drillBtn.dataset.drillpage)); return; }

  const actionBtn = e.target.closest('button[data-domain-action]');
  if (actionBtn) { doDomainAction(actionBtn.dataset.domainAction); return; }

  const revokeBtn = e.target.closest('button[data-revoke-key]');
  if (revokeBtn) { revokeKey(revokeBtn.dataset.revokeKey); return; }

  const staleBtn = e.target.closest('button[data-stale-instance-id]');
  if (staleBtn) {
    deleteStaleInstance(staleBtn.dataset.staleInstanceId, staleBtn.dataset.instanceName);
    return;
  }

  const siteBtn = e.target.closest('button[data-orphan-site-slug]');
  if (siteBtn) {
    deleteOrphanSite(
      siteBtn.dataset.orphanSiteSlug,
      siteBtn.dataset.siteName,
      parseInt(siteBtn.dataset.instanceCount),
    );
  }
});

// ─── Utilities ───────────────────────────────────────────────────────────────

function fmtNum(n) {
  if (n === null || n === undefined) return '—';
  return Number(n).toLocaleString();
}

function fmtPct(n) {
  if (n === null || n === undefined) return '—';
  return Number(n).toFixed(1) + '%';
}

function fmtTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString();
}

function fmtTimeShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function fmtChartLabel(iso, bucketMinutes, spanHours) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (bucketMinutes >= 1440) {
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  if (spanHours > 24) {
    return d.toLocaleDateString([], { month: 'numeric', day: 'numeric' }) + ' ' +
           d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// Same set as BLOCKED_STATUSES in app/api/stats.py (FTL's own is_blocked()).
const BLOCKED_STATUSES = new Set([
  'GRAVITY', 'REGEX', 'DENYLIST',
  'EXTERNAL_BLOCKED_IP', 'EXTERNAL_BLOCKED_NULL', 'EXTERNAL_BLOCKED_NXRA',
  'EXTERNAL_BLOCKED_EDE15',
  'GRAVITY_CNAME', 'REGEX_CNAME', 'DENYLIST_CNAME',
  'DBBUSY', 'SPECIAL_DOMAIN',
  // Pi-hole v5 spellings, never sent by v6
  'BLACKLIST', 'BLACKLIST_CNAME', 'EXTERNAL_BLOCKED_NXDOMAIN',
]);

function statusPill(status) {
  if (!status) return '<span class="status-pill status-other">—</span>';
  if (BLOCKED_STATUSES.has(status)) return `<span class="status-pill status-blocked">${status}</span>`;
  if (status === 'FORWARDED') return `<span class="status-pill status-forwarded">FORWARDED</span>`;
  if (status === 'CACHE' || status === 'CACHE_STALE') return `<span class="status-pill status-cached">${status}</span>`;
  return `<span class="status-pill status-other">${status}</span>`;
}

function instanceDot(status) {
  const cls = status === 'online' ? 'dot-online' : status === 'offline' ? 'dot-offline' : 'dot-unknown';
  return `<span class="instance-dot ${cls}"></span>`;
}

// VIP cluster membership pill. Visually distinct from the existing primary
// "master" badge so an instance that's both sync-master AND vip_master
// renders both pills next to each other without confusion. Returns ''
// when role is null/undefined so callers can interpolate unconditionally.
function vipPill(role) {
  if (role === 'master') {
    return '<span class="badge bg-info ms-1 fs-65" title="VIP cluster: configured-active node">vip-master</span>';
  }
  if (role === 'replica') {
    return '<span class="badge bg-secondary ms-1 fs-65" title="VIP cluster: standby">vip-replica</span>';
  }
  return '';
}

// CSP style-src has no 'unsafe-inline', so HTML strings can't carry
// style="background:…" for per-instance colors. Emitters set data-bg and this
// applies it through the CSSOM (which CSP allows) after the markup lands.
function applyDataBg(root) {
  for (const el of root.querySelectorAll('[data-bg]')) {
    el.style.background = el.dataset.bg;
  }
}

async function apiFetch(url) {
  const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (res.status === 401) { window.location.href = '/login'; return null; }
  if (!res.ok) throw new Error(`API error ${res.status}`);
  return res.json();
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

// ─── Time range helpers ───────────────────────────────────────────────────────

function getTimeParams() {
  const val = document.getElementById('time-range')?.value || '24';
  let since = null, hours = null, bucketMinutes = 10, spanHours = 24;
  if (val === '15m') {
    since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    bucketMinutes = 1;
    spanHours = 0.25;
  } else if (val === '1h') {
    since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    bucketMinutes = 5;
    spanHours = 1;
  } else if (val === 'today') {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    since = d.toISOString();
    bucketMinutes = 30;
    spanHours = (Date.now() - d.getTime()) / 3600000;
  } else {
    hours = parseInt(val);
    spanHours = hours;
    if (hours >= 168) bucketMinutes = 1440;     // 7d / 30d → 1-day buckets
    else if (hours >= 48) bucketMinutes = 120;  // 48h → 2-hour buckets
    else bucketMinutes = 10;                    // ≤24h → 10-minute buckets
  }
  return { since, hours, bucketMinutes, spanHours };
}

function buildTimeQS(extra) {
  const { since, hours, bucketMinutes } = getTimeParams();
  const base = since ? `since=${encodeURIComponent(since)}` : `hours=${hours}`;
  return extra ? `${base}&${extra}` : base;
}

// ─── Dashboard ───────────────────────────────────────────────────────────────

// Master Pi-hole URL — set when instances load; used for Manage Lists footer link.
let _masterUrl = '';

async function loadDashboard() {
  const { since, hours, bucketMinutes, spanHours } = getTimeParams();
  const tp = since ? `since=${encodeURIComponent(since)}` : `hours=${hours}`;

  try {
    const [summary, history, top, byList] = await Promise.all([
      apiFetch(window.siteApiUrl(`/stats/summary?${tp}`)),
      apiFetch(window.siteApiUrl(`/stats/history?${tp}&bucket_minutes=${bucketMinutes}`)),
      apiFetch(window.siteApiUrl(`/stats/top?${tp}&limit=10`)),
      apiFetch(window.siteApiUrl(`/stats/blocked-by-list?${tp}&limit=15`)),
    ]);

    if (!summary) return;

    const instances = summary.instances || [];

    // Stat cards
    document.getElementById('total-queries').textContent = fmtNum(summary.totals.dns_queries_today);
    document.getElementById('queries-blocked').textContent = fmtNum(summary.totals.queries_blocked);
    document.getElementById('percent-blocked').textContent = fmtPct(summary.totals.percent_blocked);
    document.getElementById('blocklist-size').textContent = fmtNum(summary.totals.domains_on_blocklist);

    // Stat card footers
    const clientsFooter = document.getElementById('stat-footer-clients');
    if (clientsFooter) clientsFooter.textContent = `${fmtNum(summary.totals.unique_clients)} unique clients`;

    // Master URL for Manage Lists footer
    const master = instances.find(i => i.is_master);
    if (master && master.url) {
      _masterUrl = master.url;
      const blFooter = document.getElementById('stat-footer-blocklist');
      if (blFooter) blFooter.href = master.url.replace(/\/+$/, '') + '/admin/groups-lists';
    }

    // Blocklist validation — check if all online instances agree
    const onlineInsts = instances.filter(i => i.status === 'online' && i.domains_on_blocklist != null);
    const blocklistValues = onlineInsts.map(i => i.domains_on_blocklist);
    const allAgree = blocklistValues.length === 0 || blocklistValues.every(v => v === blocklistValues[0]);
    const cardBlocklist = document.getElementById('card-blocklist');
    const blWarning = document.getElementById('blocklist-warning');
    if (!allAgree) {
      cardBlocklist.classList.remove('stat-card-green');
      cardBlocklist.classList.add('stat-card-red');
      if (blWarning) blWarning.classList.remove('d-none');
    } else {
      cardBlocklist.classList.remove('stat-card-red');
      cardBlocklist.classList.add('stat-card-green');
      if (blWarning) blWarning.classList.add('d-none');
    }

    _drillHours = hours || 24;
    _drillSince = since || null;

    // Online count badge
    updateStatusBadge(instances);
    const lu = document.getElementById('last-updated');
    if (lu) lu.textContent = 'Updated ' + new Date().toLocaleTimeString();

    // Queries over time chart
    renderQueriesChart(history.buckets, bucketMinutes, spanHours);

    // Query type chart (from summary instances)
    renderTypeChart(summary.totals);

    // Per-instance table — uses time-windowed counts from summary
    renderInstancesTable(instances);

    // Top tables — all three are drillable. Permitted and Clients show every
    // matching query; Blocked filters to blocked-only since that's the intent
    // of the panel (the same domain may also have permitted queries that
    // would dilute the drill).
    renderTopTable('top-permitted', top.top_permitted, r => r.domain, r => fmtNum(r.count),
      r => ({ label: `Permitted: ${r.domain}`, domain: r.domain }));
    renderTopTable('top-blocked', top.top_blocked, r => r.domain, r => fmtNum(r.count),
      r => ({ label: `Blocked: ${r.domain}`, domain: r.domain, blocked: true }), r => r.domain);
    renderTopTable('top-clients', top.top_clients, r => r.client, r => fmtNum(r.count),
      r => ({ label: `Client queries: ${r.client}`, client: r.client }));

    // Blocked-by-list breakdown (security lists flagged)
    renderBlockedByList(byList && byList.lists);

  } catch (err) {
    console.error('Dashboard load error:', err);
  }
}

// Ranked breakdown of gravity blocks by source adlist. Lists in the configured
// security group get a "threat" badge so malware/phishing blocks stand out from
// ad/tracker blocks.
function renderBlockedByList(rows) {
  const tbody = document.getElementById('blocked-by-list');
  if (!tbody) return;
  if (!rows || !rows.length) {
    tbody.innerHTML = '<tr><td colspan="2" class="text-center text-muted py-2 small">No blocks in this window</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map(r => {
    const badge = r.is_security
      ? ' <span class="badge bg-danger ms-1"><i class="bi bi-shield-fill-exclamation me-1"></i>threat</span>'
      : '';
    const title = escHtml(r.address || r.name);
    return `
    <tr>
      <td class="text-truncate cell-w-200" title="${title}">${escHtml(r.name)}${badge}</td>
      <td class="text-end">${fmtNum(r.count)}</td>
    </tr>`;
  }).join('');
}

function renderQueriesChart(buckets, bucketMinutes = 10, spanHours = 24) {
  const labels = buckets.map(b => fmtChartLabel(b.timestamp, bucketMinutes, spanHours));
  const queries = buckets.map(b => b.queries);
  const blocked = buckets.map(b => b.blocked);

  const ctx = document.getElementById('queriesChart');
  if (!ctx) return;

  if (queriesChart) queriesChart.destroy();
  queriesChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Total Queries',
          data: queries,
          backgroundColor: 'rgba(60,141,188,0.5)',
          borderColor: 'rgba(60,141,188,0.8)',
          borderWidth: 1,
        },
        {
          label: 'Blocked',
          data: blocked,
          backgroundColor: 'rgba(221,75,57,0.5)',
          borderColor: 'rgba(221,75,57,0.8)',
          borderWidth: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: getChartColors().tipBg,
          titleColor: getChartColors().tipText,
          bodyColor: getChartColors().tipText,
          borderColor: getChartColors().grid,
          borderWidth: 1,
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 12, font: { size: 10 }, color: getChartColors().tick } },
        y: { beginAtZero: true, grid: { color: getChartColors().grid }, ticks: { font: { size: 10 }, color: getChartColors().tick } },
      },
    },
  });

  // Custom legend
  const legend = document.getElementById('chart-legend');
  if (legend) {
    legend.innerHTML = `
      <span><span class="chart-legend-swatch chart-legend-swatch-queries"></span>Queries</span>
      <span><span class="chart-legend-swatch chart-legend-swatch-blocked"></span>Blocked</span>
    `;
  }
}

function renderTypeChart(totals) {
  const ctx = document.getElementById('typeChart');
  if (!ctx) return;

  const forwarded = totals.queries_forwarded || 0;
  const cached = totals.queries_cached || 0;
  const blocked = totals.queries_blocked || 0;
  const other = Math.max(0, (totals.dns_queries_today || 0) - forwarded - cached - blocked);

  if (typeChart) typeChart.destroy();
  typeChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Forwarded', 'Cached', 'Blocked', 'Other'],
      datasets: [{
        data: [forwarded, cached, blocked, other],
        backgroundColor: ['#3c8dbc', '#00c0ef', '#dd4b39', '#9ea4ad'],
        borderColor: getChartColors().border,
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      // Fill the parent container (which is sized by flex + min-height)
      // instead of using the canvas's intrinsic 300x150 aspect ratio.
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: { font: { size: 11 }, padding: 12, color: getChartColors().tick },
        },
        tooltip: {
          backgroundColor: getChartColors().tipBg,
          titleColor: getChartColors().tipText,
          bodyColor: getChartColors().tipText,
          callbacks: {
            label: (item) => {
              const v = item.parsed || 0;
              const total = item.dataset.data.reduce((a, b) => a + b, 0);
              const pct = total > 0 ? (v / total) * 100 : 0;
              return ` ${item.label}: ${v.toLocaleString()} (${pct.toFixed(1)}%)`;
            },
          },
        },
      },
      cutout: '60%',
    },
  });
}

function renderInstancesTable(instances) {
  const tbody = document.getElementById('instances-tbody');
  if (!tbody) return;

  if (!instances.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-3">No instances configured.</td></tr>';
    return;
  }

  // Master first, then alphabetical by name.
  const sorted = [...instances].sort((a, b) => {
    if (a.is_master !== b.is_master) return a.is_master ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  tbody.innerHTML = sorted.map(inst => `
    <tr>
      <td>
        <span class="inst-dot" data-bg="${escHtml(inst.color)}"></span>
        <strong>${escHtml(inst.name)}</strong>
        ${inst.is_master ? '<span class="badge bg-primary ms-1 fs-65">master</span>' : ''}
        ${vipPill(inst.vip_role)}
      </td>
      <td>${instanceDot(inst.status)}${escHtml(inst.status)}</td>
      <td class="text-end">${fmtNum(inst.dns_queries_today)}</td>
      <td class="text-end">${fmtNum(inst.queries_blocked)}</td>
      <td class="text-end">${fmtPct(inst.percent_blocked)}</td>
      <td class="text-end">${fmtNum(inst.domains_on_blocklist)}</td>
      <td class="text-end">${fmtNum(inst.unique_clients)}</td>
      <td class="text-muted small">${inst.last_seen_at ? fmtTime(inst.last_seen_at) : '—'}</td>
    </tr>
  `).join('');
  applyDataBg(tbody);
}

function renderTopTable(tbodyId, rows, labelFn, countFn, drillFn, domainFn) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  if (!rows || !rows.length) {
    tbody.innerHTML = '<tr><td colspan="2" class="text-center text-muted py-2 small">No data yet</td></tr>';
    return;
  }
  if (drillFn) _topTableDrillData[tbodyId] = rows.map(r => drillFn(r));
  tbody.innerHTML = rows.map((r, i) => {
    const label = escHtml(labelFn(r));
    // domainFn (top-blocked only): a list icon that opens the "which list blocked this?" card.
    const listIcon = domainFn
      ? `<a href="#" class="blocked-domain-drill text-muted flex-shrink-0" data-domain="${escHtml(domainFn(r))}" title="Which list blocked this?"><i class="bi bi-card-list"></i></a>`
      : '';
    return `
    <tr ${drillFn ? `class="drill-row" data-tbl="${tbodyId}" data-idx="${i}"` : ''}>
      <td class="cell-w-200"><div class="d-flex align-items-center gap-2">
        <span class="text-truncate" title="${label}">${label}</span>${listIcon}
      </div></td>
      <td class="text-end">${countFn(r)}</td>
    </tr>`;
  }).join('');
}

// ─── Combined Information ────────────────────────────────────────────────────

// Map of instance_id → { site_name, site_slug, color } for the ticker to
// resolve site attribution on incoming /api/queries rows. Refilled by
// loadCombined() on each cycle.
const _combinedInstanceMap = {};

async function loadCombined() {
  const { since, hours, bucketMinutes, spanHours } = getTimeParams();
  const tp = since ? `since=${encodeURIComponent(since)}` : `hours=${hours}`;

  try {
    // Combined view always hits the global (non-per-site) endpoints — they
    // already aggregate across every active instance of every active site.
    const [summary, history, top] = await Promise.all([
      apiFetch('/api/stats/summary?' + tp),
      apiFetch('/api/stats/history?' + tp + '&bucket_minutes=' + bucketMinutes),
      apiFetch('/api/stats/top?' + tp + '&limit=10'),
    ]);

    if (!summary) return;
    const instances = summary.instances || [];

    // Refresh the id→site map used by the ticker.
    for (const inst of instances) {
      _combinedInstanceMap[inst.id] = {
        site_name: inst.site_name || '',
        site_slug: inst.site_slug || '',
        color: inst.color || '#6c757d',
      };
    }

    // Stat cards
    document.getElementById('total-queries').textContent = fmtNum(summary.totals.dns_queries_today);
    document.getElementById('queries-blocked').textContent = fmtNum(summary.totals.queries_blocked);
    document.getElementById('percent-blocked').textContent = fmtPct(summary.totals.percent_blocked);
    document.getElementById('blocklist-size').textContent = fmtNum(summary.totals.domains_on_blocklist);
    const clientsFooter = document.getElementById('stat-footer-clients');
    if (clientsFooter) clientsFooter.textContent = fmtNum(summary.totals.unique_clients) + ' unique clients';

    // No Manage Lists footer on Combined — see combined.html for rationale.

    // Blocklist agreement across all online instances (any site).
    const onlineInsts = instances.filter(i => i.status === 'online' && i.domains_on_blocklist != null);
    const blocklistValues = onlineInsts.map(i => i.domains_on_blocklist);
    const allAgree = blocklistValues.length === 0 || blocklistValues.every(v => v === blocklistValues[0]);
    const cardBlocklist = document.getElementById('card-blocklist');
    const blWarning = document.getElementById('blocklist-warning');
    if (!allAgree) {
      cardBlocklist.classList.remove('stat-card-green');
      cardBlocklist.classList.add('stat-card-red');
      if (blWarning) blWarning.classList.remove('d-none');
    } else {
      cardBlocklist.classList.remove('stat-card-red');
      cardBlocklist.classList.add('stat-card-green');
      if (blWarning) blWarning.classList.add('d-none');
    }

    _drillHours = hours || 24;
    _drillSince = since || null;
    updateStatusBadge(instances);
    const lu = document.getElementById('last-updated');
    if (lu) lu.textContent = 'Updated ' + new Date().toLocaleTimeString();

    renderQueriesChart(history.buckets, bucketMinutes, spanHours);
    renderTypeChart(summary.totals);
    renderCombinedInstancesTable(instances);

    renderTopTable('top-permitted', top.top_permitted, r => r.domain, r => fmtNum(r.count));
    renderTopTable('top-blocked', top.top_blocked, r => r.domain, r => fmtNum(r.count),
      r => ({ label: 'Blocked: ' + r.domain, domain: r.domain, blocked: true }), r => r.domain);
  } catch (err) {
    console.error('Combined load error:', err);
  }
}

function renderCombinedInstancesTable(instances) {
  const tbody = document.getElementById('instances-tbody');
  if (!tbody) return;
  if (!instances.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="text-center text-muted py-3">No instances configured.</td></tr>';
    return;
  }

  // Sort: site name asc, then master first, then instance name.
  const sorted = [...instances].sort((a, b) => {
    const sa = a.site_name || '';
    const sb = b.site_name || '';
    if (sa !== sb) return sa.localeCompare(sb);
    if (a.is_master !== b.is_master) return a.is_master ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  tbody.innerHTML = sorted.map(inst => `
    <tr>
      <td>
        ${inst.site_name
          ? `<a href="/dashboard/${encodeURIComponent(inst.site_slug || '')}" class="badge text-decoration-none site-badge-link" data-bg="${escHtml(inst.color)}">${escHtml(inst.site_name)}</a>`
          : '<span class="text-muted small">—</span>'}
      </td>
      <td>
        <span class="inst-dot" data-bg="${escHtml(inst.color)}"></span>
        <strong>${escHtml(inst.name)}</strong>
        ${inst.is_master ? '<span class="badge bg-primary ms-1 fs-65">master</span>' : ''}
        ${vipPill(inst.vip_role)}
      </td>
      <td>${instanceDot(inst.status)}${escHtml(inst.status)}</td>
      <td class="text-end">${fmtNum(inst.dns_queries_today)}</td>
      <td class="text-end">${fmtNum(inst.queries_blocked)}</td>
      <td class="text-end">${fmtPct(inst.percent_blocked)}</td>
      <td class="text-end">${fmtNum(inst.domains_on_blocklist)}</td>
      <td class="text-end">${fmtNum(inst.unique_clients)}</td>
      <td class="text-muted small">${inst.last_seen_at ? fmtTime(inst.last_seen_at) : '—'}</td>
    </tr>
  `).join('');
  applyDataBg(tbody);
}

// Ticker — polls /api/queries every 3s, animates new rows in at the top,
// resolves each row's site via _combinedInstanceMap.
let _combinedTickerInterval = null;
let _combinedTickerSeen = new Set();
const COMBINED_TICKER_MAX = 15;

function startCombinedTicker() {
  if (_combinedTickerInterval) return;
  tickCombinedTicker();
  _combinedTickerInterval = setInterval(tickCombinedTicker, 3000);
}

async function tickCombinedTicker() {
  const list = document.getElementById('combined-ticker');
  const status = document.getElementById('combined-ticker-status');
  if (!list) return;
  try {
    const data = await apiFetch('/api/queries?page=1&page_size=' + COMBINED_TICKER_MAX);
    if (!data || !data.items) return;
    const items = data.items;
    if (!items.length) {
      if (status) status.textContent = 'no queries yet';
      return;
    }

    // First paint: seed list without animation.
    const firstPaint = _combinedTickerSeen.size === 0;
    const fresh = firstPaint
      ? items
      : items.filter(q => !_combinedTickerSeen.has(q.id));

    if (firstPaint) {
      list.innerHTML = '';
    }

    // Newest first. fresh is already newest-first from the API.
    for (const q of fresh) {
      _combinedTickerSeen.add(q.id);
      const li = document.createElement('li');
      li.className = 'combined-ticker-row' + (firstPaint ? '' : ' combined-ticker-row-new');
      li.innerHTML = renderCombinedTickerRow(q);
      applyDataBg(li);
      list.insertBefore(li, list.firstChild);
    }

    // Trim excess.
    while (list.children.length > COMBINED_TICKER_MAX) {
      list.removeChild(list.lastChild);
    }

    if (status) {
      status.textContent = items.length ? items.length + ' recent' : 'idle';
    }
  } catch (err) {
    if (status) status.textContent = 'paused (network)';
  }
}

function renderCombinedTickerRow(q) {
  const info = _combinedInstanceMap[q.instance_id] || {};
  const siteName = info.site_name || q.instance_name || '';
  const color = info.color || '#6c757d';
  const blocked = BLOCKED_STATUSES.has(q.status);
  const icon = blocked
    ? '<i class="bi bi-shield-fill-x text-danger me-1"></i>'
    : '<i class="bi bi-shield-fill-check text-success me-1"></i>';
  return (
    '<span class="combined-ticker-time">' + fmtTimeShort(q.timestamp) + '</span>' +
    '<span class="combined-ticker-site" data-bg="' + escHtml(color) + '">' + escHtml(siteName) + '</span>' +
    '<span class="combined-ticker-instance text-muted small">' + escHtml(q.instance_name || '') + '</span>' +
    '<span class="combined-ticker-domain">' + icon + escHtml(q.domain || '—') + '</span>' +
    '<span class="combined-ticker-client text-muted small">' + escHtml(q.client_name || q.client_ip || '') + '</span>'
  );
}

// ─── Query Log ───────────────────────────────────────────────────────────────

let currentPage = 1;
let _sortBy = 'timestamp';
let _sortDir = 'desc';
let _liveInterval = null;

async function loadInstanceFilter() {
  const sel = document.getElementById('f-instance');
  if (!sel) return;
  const instances = await apiFetch(window.siteApiUrl('/instances'));
  if (!instances) return;
  instances.forEach(i => {
    const opt = document.createElement('option');
    opt.value = i.id;
    opt.textContent = i.name;
    sel.appendChild(opt);
  });
  updateStatusBadge(instances);
}

function updateStatusBadge(instances) {
  if (!instances) return;
  const online = instances.filter(i => i.status === 'online').length;
  const badge = document.getElementById('online-count');
  if (badge) {
    badge.textContent = `${online}/${instances.length} online`;
    badge.className = online === instances.length ? 'badge bg-success' : 'badge bg-warning text-dark';
  }
}

async function loadQueries(page) {
  currentPage = page || 1;
  const instance = document.getElementById('f-instance')?.value || '';
  const domain = document.getElementById('f-domain')?.value || '';
  const client = document.getElementById('f-client')?.value || '';
  const blocked = document.getElementById('f-blocked')?.value || '';
  const hours = document.getElementById('f-hours')?.value || 24;

  // Toggle table header based on view mode
  const theadDefault = document.getElementById('queries-thead-default');
  const theadClients = document.getElementById('queries-thead-clients');

  if (blocked === 'clients') {
    if (theadDefault) theadDefault.classList.add('d-none');
    if (theadClients) theadClients.classList.remove('d-none');
    await loadClientSummary(hours, instance);
    return;
  }

  if (theadDefault) theadDefault.classList.remove('d-none');
  if (theadClients) theadClients.classList.add('d-none');

  const params = new URLSearchParams({
    page: currentPage, page_size: 100, hours,
    sort_by: _sortBy, sort_dir: _sortDir,
  });
  if (instance) params.set('instance_id', instance);
  if (domain) params.set('domain', domain);
  if (client) params.set('client', client);
  if (blocked !== '') params.set('blocked', blocked);

  try {
    const data = await apiFetch(window.siteApiUrl(`/queries?${params}`));
    if (!data) return;

    const tbody = document.getElementById('queries-tbody');
    if (!tbody) return;

    document.getElementById('query-count').textContent =
      `${fmtNum(data.total)} results — page ${data.page} of ${Math.max(1, Math.ceil(data.total / data.page_size))}`;

    tbody.innerHTML = data.items.length
      ? data.items.map(q => {
          const d = escHtml(q.domain || '');
          const isBlocked = BLOCKED_STATUSES.has(q.status);
          return `<tr>
            <td class="text-nowrap small">${fmtTime(q.timestamp)}</td>
            <td><span class="badge rounded-pill badge-instance">${escHtml(q.instance_name)}</span></td>
            <td class="text-truncate cell-w-220" title="${d}">${
              d ? (isBlocked
                ? `<a href="#" class="blocked-domain-drill text-decoration-none" data-domain="${d}" title="Which list blocked this?">${d}</a>`
                : d)
              : '—'}</td>
            <td><code class="small">${escHtml(q.query_type || '—')}</code></td>
            <td class="small">${escHtml(q.client_name || q.client_ip || '—')}</td>
            <td>${statusPill(q.status)}</td>
            <td class="text-end small">${q.reply_time_ms != null ? Number(q.reply_time_ms).toFixed(1) : '—'}</td>
            <td class="text-end">${q.domain ? `<button class="btn btn-sm btn-outline-secondary py-0 px-1 domain-manage-btn fs-70" data-domain="${d}" data-qstatus="${escHtml(q.status || '')}" title="Manage domain"><i class="bi bi-shield"></i></button>` : ''}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="8" class="text-center text-muted py-4">No queries found.</td></tr>';

    const totalPages = Math.ceil(data.total / data.page_size);
    renderPagination('pagination-top', currentPage, totalPages);
    renderPagination('pagination-bottom', currentPage, totalPages);

    const lu = document.getElementById('last-updated');
    if (lu) lu.textContent = 'Updated ' + new Date().toLocaleTimeString();

  } catch (err) {
    console.error('Query log error:', err);
  }
}

async function loadClientSummary(hours, instanceId) {
  const params = new URLSearchParams({ hours });
  if (instanceId) params.set('instance_id', instanceId);

  try {
    const data = await apiFetch(window.siteApiUrl(`/queries/clients?${params}`));
    if (!data) return;

    const tbody = document.getElementById('queries-tbody');
    if (!tbody) return;

    document.getElementById('query-count').textContent = `${fmtNum(data.length)} unique clients`;

    tbody.innerHTML = data.length
      ? data.map(c => {
          const pct = c.total_queries > 0
            ? ((c.blocked_queries / c.total_queries) * 100).toFixed(1) + '%'
            : '0.0%';
          return `<tr>
            <td class="small">${escHtml(c.client_name || c.client_ip || '—')}</td>
            <td class="text-end small">${fmtNum(c.total_queries)}</td>
            <td class="text-end small">${fmtNum(c.blocked_queries)}</td>
            <td class="text-end small">${pct}</td>
            <td class="small text-muted">${c.last_seen ? fmtTime(c.last_seen) : '—'}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="5" class="text-center text-muted py-4">No clients found.</td></tr>';

    // Clear pagination — client summary is not paginated
    renderPagination('pagination-top', 1, 1);
    renderPagination('pagination-bottom', 1, 1);

  } catch (err) {
    console.error('Client summary error:', err);
  }
}

function setSort(col) {
  if (_sortBy === col) {
    _sortDir = _sortDir === 'desc' ? 'asc' : 'desc';
  } else {
    _sortBy = col;
    _sortDir = col === 'timestamp' ? 'desc' : 'asc';
  }
  // Update header icons
  document.querySelectorAll('.sort-icon').forEach(el => el.textContent = '');
  const icon = document.getElementById(`sort-${col}`);
  if (icon) icon.textContent = _sortDir === 'desc' ? '↓' : '↑';
  loadQueries(1);
}

// SSE handle for the Live view. Replaces the 2 s setInterval poll with
// an EventSource that ticks only when the collector commits new rows.
// Falls back to the original poll on any connection / browser failure.
let _liveEventSource = null;

function _startLivePollFallback() {
  if (_liveInterval) return;
  _liveInterval = setInterval(() => loadQueries(1), 2000);
}

function _stopLiveSubscriptions() {
  if (_liveEventSource) {
    try { _liveEventSource.close(); } catch (e) { /* ignore */ }
    _liveEventSource = null;
  }
  if (_liveInterval) {
    clearInterval(_liveInterval);
    _liveInterval = null;
  }
}

function toggleLiveView(on) {
  const icon = document.getElementById('live-icon');
  const refreshBtn = document.getElementById('refresh-btn');
  if (on) {
    if (icon) icon.style.display = '';
    if (refreshBtn) refreshBtn.disabled = true;
    _sortBy = 'timestamp';
    _sortDir = 'desc';
    document.querySelectorAll('.sort-icon').forEach(el => el.textContent = '');
    const ts = document.getElementById('sort-timestamp');
    if (ts) ts.textContent = '↓';
    loadQueries(1);

    // Prefer SSE — wakes us only when the collector actually commits new
    // rows, vs the old "refetch every 2 s regardless." Fall back to the
    // poll if EventSource is unavailable or the stream errors out (proxy
    // that buffers SSE, server unreachable, etc.).
    if (typeof EventSource === 'undefined') {
      _startLivePollFallback();
      return;
    }
    try {
      const url = window.siteApiUrl('/queries/stream');
      _liveEventSource = new EventSource(url, { withCredentials: true });
      _liveEventSource.addEventListener('tick', () => loadQueries(1));
      _liveEventSource.addEventListener('open', () => {
        // SSE is healthy; if the fallback poll was running, retire it.
        if (_liveInterval) {
          clearInterval(_liveInterval);
          _liveInterval = null;
        }
      });
      _liveEventSource.onerror = () => {
        // Connection-level error. EventSource auto-retries internally,
        // but we don't want to leave the user staring at a stale table
        // while it does, so kick the poll into life as a safety net.
        // The 'open' handler above turns the poll off again if SSE
        // reconnects successfully.
        _startLivePollFallback();
      };
    } catch (e) {
      _liveEventSource = null;
      _startLivePollFallback();
    }
  } else {
    _stopLiveSubscriptions();
    if (icon) icon.style.display = 'none';
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

// Wire up sortable column headers after DOM ready
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.sort-col').forEach(th => {
    th.style.cursor = 'pointer';
    th.addEventListener('click', () => setSort(th.dataset.col));
  });
});

function renderPagination(id, current, total) {
  const el = document.getElementById(id);
  if (!el) return;
  if (total <= 1) { el.innerHTML = ''; return; }

  let pages = [];
  if (total <= 7) {
    pages = Array.from({ length: total }, (_, i) => i + 1);
  } else {
    pages = [1];
    const start = Math.max(2, current - 2);
    const end = Math.min(total - 1, current + 2);
    if (start > 2) pages.push('…');
    for (let p = start; p <= end; p++) pages.push(p);
    if (end < total - 1) pages.push('…');
    pages.push(total);
  }

  el.innerHTML = pages.map(p => {
    if (p === '…') return `<span class="btn btn-sm btn-outline-secondary disabled">…</span>`;
    const active = p === current ? 'btn-secondary' : 'btn-outline-secondary';
    return `<button class="btn btn-sm ${active}" data-qpage="${p}">${p}</button>`;
  }).join('');
}

// ─── Domain management modal ─────────────────────────────────────────────────

let _currentDomain = null;

async function openDomainModal(domain, queryStatus) {
  _currentDomain = domain;

  const modal = document.getElementById('domainModal');
  if (!modal) return;

  document.getElementById('domain-modal-title').textContent = domain;
  document.getElementById('domain-modal-body').innerHTML =
    '<div class="text-center py-3"><span class="spinner-border spinner-border-sm me-2"></span>Checking status\u2026</div>';
  document.getElementById('domain-modal-footer').innerHTML =
    '<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>';

  bootstrap.Modal.getOrCreateInstance(modal).show();

  try {
    const { since, hours } = getTimeParams();
    const tp = since ? `since=${encodeURIComponent(since)}` : `hours=${hours}`;
    const [statusResp, listsResp] = await Promise.all([
      fetch(window.siteApiUrl(`/domains/status/${encodeURIComponent(domain)}`)),
      fetch(window.siteApiUrl(`/domains/blocklists/${encodeURIComponent(domain)}?${tp}`)),
    ]);
    if (!statusResp.ok) throw new Error(`HTTP ${statusResp.status}`);
    const lists = listsResp.ok ? await listsResp.json() : { lists: [] };
    renderDomainStatus(domain, queryStatus, await statusResp.json(), lists);
  } catch (err) {
    document.getElementById('domain-modal-body').innerHTML =
      `<div class="alert alert-danger mb-0">Failed to check status: ${escHtml(String(err))}</div>`;
  }
}

// The adlist(s) currently blocking this domain, for the management modal.
function _blockedByListHtml(lists) {
  const gravity = ((lists && lists.lists) || []).filter(l => l.kind === 'gravity');
  if (!gravity.length) return '';
  const rows = gravity.map(l =>
    `<li class="mb-1"><i class="bi bi-card-list me-1 text-danger"></i>${escHtml(l.name)}` +
    (l.is_security ? ' <span class="badge bg-danger-subtle text-danger-emphasis ms-1"><i class="bi bi-shield-fill-exclamation me-1"></i>Security</span>' : '') +
    '</li>'
  ).join('');
  return `<div class="mt-2"><div class="small text-muted mb-1">Blocked by adlist:</div>
    <ul class="list-unstyled small mb-0">${rows}</ul></div>`;
}

function renderDomainStatus(domain, queryStatus, status, lists) {
  const body = document.getElementById('domain-modal-body');
  const footer = document.getElementById('domain-modal-footer');
  const { in_deny, in_allow, effective } = status;

  const denyBadge = in_deny
    ? '<span class="badge bg-danger me-1"><i class="bi bi-shield-fill-x me-1"></i>In Deny List</span>'
    : '<span class="badge bg-secondary me-1"><i class="bi bi-shield me-1"></i>Not in Deny List</span>';
  const allowBadge = in_allow
    ? '<span class="badge bg-success me-1"><i class="bi bi-shield-fill-check me-1"></i>In Allow List</span>'
    : '<span class="badge bg-secondary me-1"><i class="bi bi-shield me-1"></i>Not in Allow List</span>';

  let summaryHtml, footerHtml;

  if (in_deny && in_allow) {
    summaryHtml = '<div class="alert alert-warning py-2 mb-0"><i class="bi bi-exclamation-triangle me-2"></i><strong>Conflict</strong> \u2014 domain is in both lists. Allow takes priority.</div>';
    footerHtml = `<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
      <button class="btn btn-outline-danger" data-domain-action="remove_allow">Remove Allow</button>
      <button class="btn btn-outline-danger" data-domain-action="remove_deny">Remove Block</button>
      <button class="btn btn-danger" data-domain-action="clear"><i class="bi bi-trash me-1"></i>Clear Both</button>`;
  } else if (effective === 'denied') {
    summaryHtml = '<div class="alert alert-danger py-2 mb-0"><i class="bi bi-slash-circle me-2"></i><strong>Blocked</strong> \u2014 domain is in the explicit deny list.</div>';
    footerHtml = `<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
      <button class="btn btn-outline-success" data-domain-action="remove_deny"><i class="bi bi-shield-check me-1"></i>Remove Block</button>
      <button class="btn btn-success" data-domain-action="allow"><i class="bi bi-shield-fill-check me-1"></i>Allow Override</button>`;
  } else if (effective === 'allowed') {
    summaryHtml = '<div class="alert alert-success py-2 mb-0"><i class="bi bi-check-circle me-2"></i><strong>Allowed</strong> \u2014 domain has an explicit allow override.</div>';
    footerHtml = `<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
      <button class="btn btn-outline-danger" data-domain-action="remove_allow"><i class="bi bi-shield-x me-1"></i>Remove Allow</button>
      <button class="btn btn-danger" data-domain-action="deny"><i class="bi bi-shield-fill-x me-1"></i>Block Instead</button>`;
  } else {
    const isGravityBlocked = BLOCKED_STATUSES.has(queryStatus);
    summaryHtml = isGravityBlocked
      ? '<div class="alert alert-warning py-2 mb-0"><i class="bi bi-shield-fill-exclamation me-2"></i><strong>Gravity blocked</strong> \u2014 blocked by an adlist. Not in any local list.</div>'
      : '<div class="alert alert-secondary py-2 mb-0"><i class="bi bi-shield me-2"></i>Not managed locally \u2014 not in any explicit allow or deny list.</div>';
    footerHtml = `<button class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
      <button class="btn btn-outline-danger" data-domain-action="deny"><i class="bi bi-shield-fill-x me-1"></i>Block</button>
      <button class="btn btn-outline-success" data-domain-action="allow"><i class="bi bi-shield-fill-check me-1"></i>Allow</button>`;
  }

  body.innerHTML = `<div class="mb-3">${denyBadge}${allowBadge}</div>
    <p class="mb-2 small text-muted">Last query status: ${statusPill(queryStatus)}</p>
    ${summaryHtml}
    ${_blockedByListHtml(lists)}`;
  footer.innerHTML = footerHtml;
}

async function doDomainAction(action) {
  const domain = _currentDomain;
  const body = document.getElementById('domain-modal-body');
  const footer = document.getElementById('domain-modal-footer');

  footer.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Working\u2026';

  try {
    let resp;
    if (action === 'deny') {
      resp = await fetch(window.siteApiUrl('/domains/deny'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain }) });
    } else if (action === 'allow') {
      resp = await fetch(window.siteApiUrl('/domains/allow'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain }) });
    } else if (action === 'remove_deny') {
      resp = await fetch(window.siteApiUrl(`/domains/deny/${encodeURIComponent(domain)}`), { method: 'DELETE' });
    } else if (action === 'remove_allow') {
      resp = await fetch(window.siteApiUrl(`/domains/allow/${encodeURIComponent(domain)}`), { method: 'DELETE' });
    } else if (action === 'clear') {
      const [r1, r2] = await Promise.all([
        fetch(window.siteApiUrl(`/domains/deny/${encodeURIComponent(domain)}`), { method: 'DELETE' }),
        fetch(window.siteApiUrl(`/domains/allow/${encodeURIComponent(domain)}`), { method: 'DELETE' }),
      ]);
      resp = r1.ok ? r2 : r1;
    }

    if (!resp || !resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.detail || `HTTP ${resp.status}`);
    }

    const data = await resp.json().catch(() => ({}));
    const results = data.results || [];
    const allOk = data.ok_count === data.total;

    let html = `<div class="alert alert-${allOk ? 'success' : 'warning'} py-2 mb-2">
      <i class="bi bi-check-circle me-1"></i>Applied to ${data.ok_count}/${data.total} instance${data.total !== 1 ? 's' : ''}</div>`;
    if (results.length > 1) {
      html += '<ul class="list-unstyled small mb-0">';
      for (const r of results) {
        html += `<li><i class="bi bi-${r.ok ? 'check text-success' : 'x text-danger'} me-1"></i>${escHtml(r.name)}`;
        if (r.error) html += `: <span class="text-danger">${escHtml(r.error)}</span>`;
        html += '</li>';
      }
      html += '</ul>';
    }
    // Multi-site reminder: a per-site change doesn't reach your other sites.
    const others = data.other_sites || [];
    if (others.length) {
      const links = others.map(s =>
        `<a href="/dashboard/${encodeURIComponent(s.slug)}" class="alert-link">${escHtml(s.name)}</a>`
      ).join(', ');
      html += `<div class="alert alert-info py-2 mt-2 mb-0 small">
        <i class="bi bi-info-circle me-1"></i>This changed <strong>${escHtml(data.site_name || 'this site')}</strong> only.
        To block it elsewhere, manage it on: ${links}.</div>`;
    }
    body.innerHTML = html;
    footer.innerHTML = '<button class="btn btn-primary" data-bs-dismiss="modal">Done</button>';

  } catch (err) {
    body.innerHTML = `<div class="alert alert-danger mb-0">Error: ${escHtml(String(err))}</div>`;
    footer.innerHTML = '<button class="btn btn-secondary" data-bs-dismiss="modal">Close</button>';
  }
}

// ─── "Which list blocked this?" drill-down card ──────────────────────────────

async function openDomainBlocklistCard(domain) {
  const modal = document.getElementById('domainBlocklistModal');
  if (!modal) return;

  document.getElementById('domain-blocklist-title').textContent = domain;
  const body = document.getElementById('domain-blocklist-body');
  body.innerHTML =
    '<div class="text-center py-3"><span class="spinner-border spinner-border-sm me-2"></span>Looking up blocklists…</div>';

  bootstrap.Modal.getOrCreateInstance(modal).show();

  const { since, hours } = getTimeParams();
  const tp = since ? `since=${encodeURIComponent(since)}` : `hours=${hours}`;

  try {
    const resp = await fetch(window.siteApiUrl(`/domains/blocklists/${encodeURIComponent(domain)}?${tp}`));
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    renderDomainBlocklistCard(data);
  } catch (err) {
    body.innerHTML = `<div class="alert alert-danger mb-0">Failed to look up blocklists: ${escHtml(String(err))}</div>`;
  }
}

function renderDomainBlocklistCard(data) {
  const body = document.getElementById('domain-blocklist-body');
  const lists = data.lists || [];

  // Reliable in-window block count (from our own query logs).
  const countLine = data.block_count
    ? `<p class="small text-muted mb-2"><i class="bi bi-slash-circle me-1"></i>Blocked <strong>${fmtNum(data.block_count)}</strong> time${data.block_count !== 1 ? 's' : ''} in this window.</p>`
    : '';

  if (!lists.length) {
    body.innerHTML = `${countLine}<div class="alert alert-secondary mb-0 py-2">
      <i class="bi bi-shield me-1"></i>Not on any adlist or local deny rule right now.
      ${data.block_count ? 'Earlier blocks may have come from a list since removed.' : ''}</div>`;
    return;
  }

  const kindLabel = { 'gravity': 'Adlist', 'deny-exact': 'Deny (exact)', 'deny-regex': 'Deny (regex)' };
  const rows = lists.map(l => {
    const detail = l.address
      ? `<div class="small text-muted text-break">${escHtml(l.address)}</div>`
      : '';
    const badges =
      `<span class="badge bg-secondary-subtle text-secondary-emphasis">${escHtml(kindLabel[l.kind] || l.kind)}</span>` +
      (l.is_security ? ' <span class="badge bg-danger-subtle text-danger-emphasis" title="Security / threat feed"><i class="bi bi-shield-fill-exclamation me-1"></i>Security</span>' : '') +
      (l.enabled === false ? ' <span class="badge bg-warning-subtle text-warning-emphasis">Disabled</span>' : '');
    return `<li class="list-group-item px-0">
      <div class="d-flex justify-content-between align-items-start gap-2">
        <div class="fw-semibold text-break">${escHtml(l.name)}</div>
        <div class="text-nowrap flex-shrink-0">${badges}</div>
      </div>
      ${detail}
    </li>`;
  }).join('');

  body.innerHTML = `${countLine}<p class="small text-muted mb-1">On ${lists.length} list${lists.length !== 1 ? 's' : ''}:</p>
    <ul class="list-group list-group-flush">${rows}</ul>`;
}

// ─── Settings ────────────────────────────────────────────────────────────────

async function loadApiKeys() {
  const tbody = document.getElementById('api-keys-tbody');
  if (!tbody) return;
  const keys = await apiFetch('/api/auth/api-keys');
  if (!keys) return;
  if (!keys.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="text-muted text-center small py-2">No API keys yet</td></tr>';
    return;
  }
  tbody.innerHTML = keys.map(k => `
    <tr>
      <td>${escHtml(k.name)}</td>
      <td class="small text-muted">${fmtTime(k.created_at)}</td>
      <td class="small text-muted">${k.last_used_at ? fmtTime(k.last_used_at) : 'Never'}</td>
      <td><button class="btn btn-sm btn-outline-danger py-0" data-revoke-key="${k.id}">Revoke</button></td>
    </tr>
  `).join('');
}

async function createApiKey(event) {
  event.preventDefault();
  const name = document.getElementById('key-name').value.trim();
  if (!name) return;
  const res = await fetch('/api/auth/api-key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ name }),
  });
  if (res.status === 401) { window.location.href = '/login'; return; }
  const data = await res.json();
  document.getElementById('new-key-value').textContent = data.raw_key;
  document.getElementById('new-key-alert').classList.remove('d-none');
  document.getElementById('key-name').value = '';
  loadApiKeys();
}

async function revokeKey(id) {
  if (!confirm('Revoke this API key?')) return;
  await fetch(`/api/auth/api-key/${id}`, { method: 'DELETE', credentials: 'include' });
  document.getElementById('new-key-alert').classList.add('d-none');
  loadApiKeys();
}

async function loadSettingsInstances() {
  const tbody = document.getElementById('settings-instances-tbody');
  if (!tbody) return;
  const instances = await apiFetch(window.siteApiUrl('/instances'));
  if (!instances) return;
  updateStatusBadge(instances);

  const _versionRepos = {
    core: 'pi-hole/pi-hole',
    ftl:  'pi-hole/FTL',
    web:  'pi-hole/web',
  };

  function versionCell(version, updateAvailable, type) {
    if (!version) return '<td class="small text-muted">—</td>';
    const repo = _versionRepos[type] || 'pi-hole/pi-hole';
    const url = `https://github.com/${repo}/releases/tag/v${encodeURIComponent(version)}`;
    if (updateAvailable === true)
      return `<td><a href="${url}" target="_blank" class="badge bg-danger text-decoration-none" title="Update available">${escHtml(version)}</a></td>`;
    if (updateAvailable === false)
      return `<td><a href="${url}" target="_blank" class="badge bg-success text-decoration-none">${escHtml(version)}</a></td>`;
    // update_available is null — no remote data yet
    return `<td><a href="${url}" target="_blank" class="badge bg-secondary text-decoration-none">${escHtml(version)}</a></td>`;
  }

  function fmtLastSeen(iso) {
    if (!iso) return '<td class="small text-muted">—</td>';
    const d = new Date(iso);
    const diffMins = Math.floor((Date.now() - d) / 60000);
    let label;
    if (diffMins < 1) label = 'just now';
    else if (diffMins < 60) label = `${diffMins}m ago`;
    else if (diffMins < 1440) label = `${Math.floor(diffMins / 60)}h ago`;
    else label = d.toLocaleDateString();
    return `<td class="small text-muted" title="${d.toLocaleString()}">${label}</td>`;
  }

  tbody.innerHTML = instances.map(i => `
    <tr>
      <td class="ps-3">
        <span class="inst-dot" data-bg="${escHtml(i.color)}"></span>
        ${escHtml(i.name)}
        ${i.is_master ? '<span class="badge bg-primary ms-1 fs-65">master</span>' : ''}
        ${vipPill(i.vip_role)}
      </td>
      <td class="small"><a href="${escHtml(i.url.replace(/\/+$/, '') + '/admin')}" target="_blank" class="text-muted">${escHtml(i.url)}</a></td>
      <td>${instanceDot(i.status)}${i.status}</td>
      ${fmtLastSeen(i.last_seen_at)}
      ${versionCell(i.version_core, i.update_available_core, 'core')}
      ${versionCell(i.version_ftl, i.update_available_ftl, 'ftl')}
      ${versionCell(i.version_web, i.update_available_web, 'web')}
    </tr>
  `).join('');
  applyDataBg(tbody);

  // Version check health notices
  const noticeDiv = document.getElementById('instances-version-notice');
  if (noticeDiv) {
    const [mypi, pihole] = await Promise.all([
      apiFetch('/api/version/status'),
      apiFetch('/api/version/pihole-status'),
    ]);
    const notices = [];
    if (mypi?.enabled && mypi?.checked_at && !mypi?.latest_version)
      notices.push('<i class="bi bi-exclamation-triangle text-warning me-1"></i>MyPi version check failed');
    if (pihole?.enabled && pihole?.checked_at && !pihole?.latest_core)
      notices.push('<i class="bi bi-exclamation-triangle text-warning me-1"></i>Pi-hole version check failed');
    noticeDiv.innerHTML = notices.length
      ? `<span class="text-muted">${notices.join('<span class="mx-2">·</span>')}</span>`
      : '';
  }
}

// ─── Stale (orphaned) instances ──────────────────────────────────────────────

async function loadStaleInstances() {
  const card = document.getElementById('stale-instances-card');
  const tbody = document.getElementById('stale-instances-tbody');
  const badge = document.getElementById('stale-count-badge');
  if (!card || !tbody) return;

  const instances = await apiFetch('/api/instances/stale');
  if (!instances || instances.length === 0) {
    card.classList.add('d-none');
    return;
  }

  card.classList.remove('d-none');
  if (badge) badge.textContent = instances.length;

  tbody.innerHTML = instances.map(i => `
    <tr>
      <td>${escHtml(i.name)}</td>
      <td class="small text-muted">${escHtml(i.url)}</td>
      <td class="small text-muted">${i.last_seen_at ? new Date(i.last_seen_at).toLocaleString() : '—'}</td>
      <td>
        <button class="btn btn-xs btn-outline-danger py-0 px-1 fs-75"
                data-stale-instance-id="${i.id}" data-instance-name="${escHtml(i.name)}">
          <i class="bi bi-trash"></i> Remove
        </button>
      </td>
    </tr>
  `).join('');
}

async function deleteStaleInstance(id, name) {
  if (!confirm(`Remove orphaned instance "${name}" and all its historical data? This cannot be undone.`)) return;
  try {
    const res = await fetch(`/api/instances/${id}`, { method: 'DELETE', credentials: 'include' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(`Failed to remove instance: ${data.detail || res.status}`);
      return;
    }
    await loadStaleInstances();
  } catch (err) {
    alert(`Error: ${err.message}`);
  }
}

async function deleteAllStale() {
  const instances = await apiFetch('/api/instances/stale');
  if (!instances || instances.length === 0) return;
  if (!confirm(`Remove all ${instances.length} orphaned instance(s) and their historical data? This cannot be undone.`)) return;
  for (const i of instances) {
    await fetch(`/api/instances/${i.id}`, { method: 'DELETE', credentials: 'include' });
  }
  await loadStaleInstances();
}

// ─── Orphaned sites ───────────────────────────────────────────────────────────
// Sites that were in pihole_instances.yml's `sites:` block and are no longer.
// Mirrors the orphan-instances pattern, but deleting a site cascades through
// instances → stats → queries → site_settings.

async function loadStaleSites() {
  const card = document.getElementById('stale-sites-card');
  const tbody = document.getElementById('stale-sites-tbody');
  const badge = document.getElementById('stale-sites-count-badge');
  if (!card || !tbody) return;

  let sites;
  try {
    sites = await apiFetch('/api/sites/inactive');
  } catch (_) {
    return;
  }
  if (!sites || sites.length === 0) {
    card.classList.add('d-none');
    return;
  }

  card.classList.remove('d-none');
  if (badge) badge.textContent = sites.length;

  tbody.innerHTML = sites.map(s => `
    <tr>
      <td>${escHtml(s.name)}</td>
      <td><code class="small">${escHtml(s.slug)}</code></td>
      <td class="small text-muted">${s.instance_count} instance(s)</td>
      <td>
        <button class="btn btn-xs btn-outline-danger py-0 px-1 fs-75"
                data-orphan-site-slug="${escHtml(s.slug)}" data-site-name="${escHtml(s.name)}" data-instance-count="${s.instance_count}">
          <i class="bi bi-trash"></i> Remove site + data
        </button>
      </td>
    </tr>
  `).join('');
}

async function deleteOrphanSite(slug, name, instanceCount) {
  if (!confirm(
    `Permanently delete orphan site "${name}"?\n\n` +
    `This cascades: ${instanceCount} instance(s) and all their stats, query logs, and settings will be removed. ` +
    `This cannot be undone.`
  )) return;
  try {
    const res = await fetch(`/api/sites/${encodeURIComponent(slug)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(`Failed to remove site: ${data.detail || res.status}`);
      return;
    }
    await loadStaleSites();
  } catch (err) {
    alert(`Error: ${err.message}`);
  }
}

// ─── Drill-down modal ─────────────────────────────────────────────────────────

function openDrillDown(filter) {
  _drillFilter = filter || {};
  _drillPage = 1;
  document.getElementById('drillModalLabel').textContent = _drillFilter.label || 'Query Detail';

  const viewAll = document.getElementById('drill-view-all');
  if (viewAll) {
    const qs = new URLSearchParams();
    if (_drillFilter.domain) qs.set('domain', _drillFilter.domain);
    if (_drillFilter.client) qs.set('client', _drillFilter.client);
    if (_drillFilter.blocked) qs.set('blocked', 'true');
    viewAll.href = `/queries${qs.size ? '?' + qs : ''}`;
  }

  if (!_drillModal) {
    _drillModal = new bootstrap.Modal(document.getElementById('drillModal'));
  }
  _drillModal.show();
  loadDrillPage(1);
}

async function loadDrillPage(page) {
  _drillPage = page;
  const params = new URLSearchParams({ page, page_size: 50 });
  if (_drillSince) params.set('since', _drillSince);
  else params.set('hours', _drillHours);
  if (_drillFilter.blocked) params.set('blocked', 'true');
  if (_drillFilter.domain) params.set('domain', _drillFilter.domain);
  if (_drillFilter.client) params.set('client', _drillFilter.client);

  document.getElementById('drill-count').textContent = 'Loading…';
  document.getElementById('drill-tbody').innerHTML =
    '<tr><td colspan="7" class="text-center text-muted py-3">Loading…</td></tr>';

  try {
    const data = await apiFetch(window.siteApiUrl(`/queries?${params}`));
    if (!data) return;

    const totalPages = Math.ceil(data.total / data.page_size);
    document.getElementById('drill-count').textContent =
      `${fmtNum(data.total)} results — page ${page} of ${totalPages}`;

    document.getElementById('drill-tbody').innerHTML = data.items.length
      ? data.items.map(q => `
          <tr>
            <td class="text-nowrap small">${fmtTime(q.timestamp)}</td>
            <td><span class="badge rounded-pill badge-instance">${escHtml(q.instance_name)}</span></td>
            <td class="text-truncate cell-w-200" title="${escHtml(q.domain || '')}">${escHtml(q.domain || '—')}</td>
            <td><code class="small">${escHtml(q.query_type || '—')}</code></td>
            <td class="small">${escHtml(q.client_name || q.client_ip || '—')}</td>
            <td>${statusPill(q.status)}</td>
            <td class="text-end small">${q.reply_time_ms != null ? Number(q.reply_time_ms).toFixed(1) : '—'}</td>
          </tr>
        `).join('')
      : '<tr><td colspan="7" class="text-center text-muted py-3">No results.</td></tr>';

    renderDrillPagination(page, totalPages);
  } catch (err) {
    console.error('Drill-down error:', err);
    document.getElementById('drill-count').textContent = 'Error loading data';
  }
}

function renderDrillPagination(current, total) {
  const el = document.getElementById('drill-pagination');
  if (!el) return;
  if (total <= 1) { el.innerHTML = ''; return; }

  let pages = [];
  if (total <= 7) {
    pages = Array.from({ length: total }, (_, i) => i + 1);
  } else {
    pages = [1];
    const start = Math.max(2, current - 2);
    const end = Math.min(total - 1, current + 2);
    if (start > 2) pages.push('…');
    for (let p = start; p <= end; p++) pages.push(p);
    if (end < total - 1) pages.push('…');
    pages.push(total);
  }

  el.innerHTML = pages.map(p => {
    if (p === '…') return `<span class="btn btn-sm btn-outline-secondary disabled">…</span>`;
    const active = p === current ? 'btn-secondary' : 'btn-outline-secondary';
    return `<button class="btn btn-sm ${active}" data-drillpage="${p}">${p}</button>`;
  }).join('');
}

// ─── Dashboard sync indicator ────────────────────────────────────────────────

async function loadSyncIndicator() {
  let status = null;
  try {
    const res = await fetch(window.siteApiUrl('/sync/status'), { credentials: 'include', cache: 'no-store' });
    if (res.ok) status = await res.json();
  } catch (_) { /* network error — leave badge hidden */ }

  renderSyncBadge(status);

  // Also update the dashboard inline element if present
  const el = document.getElementById('sync-last-synced');
  if (!el) return;

  if (!status || !status.completed_at) {
    el.innerHTML = '<i class="bi bi-arrow-repeat me-1 text-secondary"></i>Pi sync: <span class="text-muted">never run</span>';
    return;
  }

  const completedAt = new Date(status.completed_at);
  const ageHours = (Date.now() - completedAt.getTime()) / 3600000;
  const isStale = ageHours > 24;
  const timeStr = completedAt.toLocaleString();
  const timeCls = isStale ? 'text-danger fw-semibold' : '';
  const icon = status.status === 'error'
    ? '<i class="bi bi-x-circle text-danger me-1"></i>'
    : '<i class="bi bi-arrow-repeat me-1 text-success"></i>';
  const staleIcon = isStale
    ? ' <i class="bi bi-exclamation-triangle-fill text-danger ms-1" title="Last sync was over 24 hours ago"></i>'
    : '';
  el.innerHTML = `${icon}Pi synced: <span class="${timeCls}">${timeStr}</span>${staleIcon}`;
}

function renderSyncBadge(status) {
  const badge = document.getElementById('sync-status-badge');
  if (!badge) return;

  if (!status || !status.completed_at) {
    badge.classList.add('d-none');
    return;
  }

  const completedAt = new Date(status.completed_at);
  const ageHours = (Date.now() - completedAt.getTime()) / 3600000;
  const results = status.results || [];

  let label, cls;

  if (status.status === 'running') {
    label = '↻ Syncing…';
    cls = 'bg-warning text-dark';
  } else if (!results.length) {
    // No per-replica results (error before sync started)
    label = '⚠ Sync failed';
    cls = 'bg-danger';
  } else {
    const ok = results.filter(r => r.status === 'success').length;
    const total = results.length;
    const timeStr = completedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (ok === total) {
      label = `✓ Synced ${timeStr}`;
      cls = ageHours > 24 ? 'bg-danger' : 'bg-success';
    } else if (ok === 0) {
      label = `✗ Sync failed ${timeStr}`;
      cls = 'bg-danger';
    } else {
      // Include master in the count — if per-replica results exist, the master
      // export succeeded (a master failure produces a global error, not results).
      const masterCount = status.master ? 1 : 0;
      label = `⚠ Synced ${ok + masterCount}/${total + masterCount} ${timeStr}`;
      cls = 'bg-warning text-dark';
    }
  }

  badge.className = `badge ${cls}`;
  badge.textContent = label;
}

// ─── Sync ────────────────────────────────────────────────────────────────────

let _syncPollInterval = null;

// Set once /sync/schedule has populated the keep-local controls. Until
// then the checkboxes are all unticked, and sending that state would read
// as "pin nothing" — so an early Sync Now omits the field instead and lets
// the server fall back to the site's saved keys.
let _syncScheduleLoaded = false;

// ── Keep-local config keys ───────────────────────────────────────────────
// A config import replaces a replica's whole pihole.toml, so these dotted
// keys are pinned: snapshotted off each replica first and written back
// after. The preset checkboxes carry their keys in data-config-key (a
// couple cover more than one key); anything else goes in the free-text box.

function keepLocalPresets() {
  return [...document.querySelectorAll('#sync-keep-local [data-config-key]')];
}

function splitKeys(raw) {
  return (raw || '').split(',').map(k => k.trim()).filter(Boolean);
}

/** Collected keep-local keys, presets first, de-duplicated. */
function readKeepLocal() {
  const keys = [];
  const add = k => { if (k && !keys.includes(k)) keys.push(k); };
  for (const el of keepLocalPresets()) {
    if (el.checked) splitKeys(el.dataset.configKey).forEach(add);
  }
  splitKeys(document.getElementById('sync-keep-extra')?.value).forEach(add);
  return keys;
}

/** Inverse of readKeepLocal: tick the presets a saved list covers, and put
 *  whatever the presets don't account for back in the free-text box. */
function applyKeepLocal(keys) {
  const remaining = [...(keys || [])];
  for (const el of keepLocalPresets()) {
    const own = splitKeys(el.dataset.configKey);
    const covered = own.length > 0 && own.every(k => remaining.includes(k));
    el.checked = covered;
    if (covered) {
      for (const k of own) remaining.splice(remaining.indexOf(k), 1);
    }
  }
  const extra = document.getElementById('sync-keep-extra');
  if (extra) extra.value = remaining.join(', ');
}

/** Pinning keys only means anything when config itself is being synced. */
function updateKeepLocalState() {
  const on = document.getElementById('sync-config')?.checked ?? true;
  const box = document.getElementById('sync-keep-local');
  if (box) box.classList.toggle('opacity-50', !on);
  for (const el of keepLocalPresets()) el.disabled = !on;
  const extra = document.getElementById('sync-keep-extra');
  if (extra) extra.disabled = !on;
}

async function loadSyncStatus() {
  const data = await apiFetch(window.siteApiUrl('/sync/status'));
  if (!data) return;
  renderSyncStatus(data);
}

async function loadSyncSchedule() {
  const data = await apiFetch(window.siteApiUrl('/sync/schedule'));
  if (!data) return;
  const interval = document.getElementById('sync-interval');
  if (interval) interval.value = String(data.interval_minutes);
  const autoG = document.getElementById('sync-auto-gravity');
  if (autoG) autoG.checked = data.auto_gravity;
  const cfg = document.getElementById('sync-config');
  if (cfg) cfg.checked = data.import_config;
  const grav = document.getElementById('sync-gravity');
  if (grav) grav.checked = data.import_gravity;
  const dhcp = document.getElementById('sync-dhcp');
  if (dhcp) dhcp.checked = data.import_dhcp_leases;
  applyKeepLocal(data.config_exclusions);
  updateKeepLocalState();
  _syncScheduleLoaded = true;
  markSyncFormSaved();
  // Disabled in the markup until now: saving before the stored settings
  // have loaded would write the form's defaults over them.
  const saveBtn = document.getElementById('sync-schedule-save-btn');
  if (saveBtn) saveBtn.disabled = false;
}

/** Everything the sync card stores, as the PUT /sync/schedule body. */
function readSyncForm() {
  return {
    interval_minutes: parseInt(document.getElementById('sync-interval')?.value || '0'),
    auto_gravity: document.getElementById('sync-auto-gravity')?.checked ?? false,
    import_config: document.getElementById('sync-config')?.checked ?? true,
    import_gravity: document.getElementById('sync-gravity')?.checked ?? true,
    import_dhcp_leases: document.getElementById('sync-dhcp')?.checked ?? false,
    run_gravity: true,
    config_exclusions: readKeepLocal(),
  };
}

// The sync card as the server last confirmed it. Ticking a box changes
// nothing server-side until Save, and a reload silently reverts it — so the
// card shows when it has drifted from this.
let _syncSavedForm = null;

function markSyncFormSaved() {
  _syncSavedForm = JSON.stringify(readSyncForm());
  updateSyncDirty();
}

function syncFormDirty() {
  return _syncSavedForm !== null && JSON.stringify(readSyncForm()) !== _syncSavedForm;
}

function updateSyncDirty() {
  const dirty = syncFormDirty();
  document.getElementById('sync-unsaved')?.classList.toggle('d-none', !dirty);
  const btn = document.getElementById('sync-schedule-save-btn');
  // Leave the button alone while it is flashing Saved / Save failed.
  if (btn && !btn.classList.contains('btn-success') && !btn.classList.contains('btn-danger')) {
    btn.classList.toggle('btn-warning', dirty);
    btn.classList.toggle('btn-outline-secondary', !dirty);
  }
}

/** Returns true once the server has stored the card. */
async function saveSchedule() {
  const body = readSyncForm();
  const res = await fetch(window.siteApiUrl('/sync/schedule'), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  if (res.status === 401) { window.location.href = '/login'; return false; }
  const btn = document.getElementById('sync-schedule-save-btn');
  const flash = (html, cls, ms) => {
    if (!btn) return;
    const orig = btn.innerHTML;
    btn.classList.remove('btn-outline-secondary', 'btn-warning');
    btn.classList.add(cls);
    btn.innerHTML = html;
    setTimeout(() => { btn.innerHTML = orig; btn.classList.remove(cls); updateSyncDirty(); }, ms);
  };
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    flash('<i class="bi bi-x me-1"></i>Save failed', 'btn-danger', 4000);
    alert(`Sync settings save failed: ${err.detail || res.statusText}`);
    return false;
  }
  // Re-baseline from what was sent, not from the form: an edit made while
  // the PUT was in flight is still unsaved.
  _syncSavedForm = JSON.stringify(body);
  flash('<i class="bi bi-check me-1"></i>Saved', 'btn-success', 2000);
  updateSyncDirty();
  return true;
}

function renderSyncStatus(data) {
  const badge = document.getElementById('sync-badge');
  const result = document.getElementById('sync-result');
  const btn = document.getElementById('sync-btn');
  if (!badge || !result) return;

  const colours = { idle: 'secondary', running: 'warning', success: 'success', error: 'danger' };
  badge.className = `badge bg-${colours[data.status] || 'secondary'}`;
  badge.textContent = data.status;

  if (btn) btn.disabled = data.status === 'running';

  if (data.status === 'idle') {
    result.innerHTML = '<span class="text-muted">No sync has been run yet.</span>';
    return;
  }

  const started = data.started_at ? fmtTime(data.started_at) : '—';
  const finished = data.completed_at ? fmtTime(data.completed_at) : '—';

  if (data.status === 'running') {
    result.innerHTML = `<span class="text-warning"><i class="bi bi-arrow-repeat spin me-1"></i>Running… (started ${started})</span>`;
    return;
  }

  if (data.error) {
    result.innerHTML = `<div class="text-danger"><i class="bi bi-x-circle me-1"></i>${escHtml(data.error)}</div>
      <div class="text-muted mt-1">Started: ${started}</div>`;
    return;
  }

  const masterRow = data.master
    ? `<div><i class="bi bi-check-circle text-success me-1"></i><strong>${escHtml(data.master)}</strong><span class="badge bg-primary ms-1 fs-65">master</span>${vipPill(data.master_vip_role)}</div>`
    : '';

  const rows = (data.results || []).map(r => {
    const icon = r.status === 'success'
      ? '<i class="bi bi-check-circle text-success me-1"></i>'
      : '<i class="bi bi-x-circle text-danger me-1"></i>';
    const err = r.error ? ` — <span class="text-danger">${escHtml(r.error)}</span>` : '';
    const kept = (r.preserved_keys || []).length
      ? ` <span class="text-muted fs-70" title="Kept as this replica's own: ${escHtml((r.preserved_keys || []).join(', '))}">`
        + `<i class="bi bi-pin-angle me-1"></i>kept ${r.preserved_keys.length}</span>`
      : '';
    return `<div>${icon}<strong>${escHtml(r.name)}</strong>${vipPill(r.vip_role)}${kept}${err}</div>`;
  }).join('');

  result.innerHTML = `${masterRow}${rows}<div class="text-muted mt-1">Completed: ${finished}</div>`;
}

async function triggerSync() {
  const btn = document.getElementById('sync-btn');
  // A sync run from unsaved ticks used to work once and then quietly revert
  // on the next reload or scheduled run. Store them first so what ran is
  // what stays.
  if (syncFormDirty()) {
    if (!confirm('Your sync settings have unsaved changes. Save them and sync?')) return;
    if (!await saveSchedule()) return;
  }
  if (btn) btn.disabled = true;

  const body = {
    import_config: document.getElementById('sync-config')?.checked ?? true,
    import_gravity: document.getElementById('sync-gravity')?.checked ?? true,
    import_dhcp_leases: document.getElementById('sync-dhcp')?.checked ?? false,
    run_gravity: true,
  };
  if (_syncScheduleLoaded) body.config_exclusions = readKeepLocal();

  try {
    const res = await fetch(window.siteApiUrl('/sync'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    if (res.status === 401) { window.location.href = '/login'; return; }
    const data = await res.json();
    renderSyncStatus(data);
  } catch (err) {
    console.error('Sync trigger failed:', err);
    if (btn) btn.disabled = false;
    return;
  }

  // Poll for completion
  _syncPollInterval = setInterval(async () => {
    const data = await apiFetch(window.siteApiUrl('/sync/status'));
    if (!data) return;
    renderSyncStatus(data);
    if (data.status !== 'running') {
      clearInterval(_syncPollInterval);
      _syncPollInterval = null;
    }
  }, 2000);
}

// ─── Pushover settings ────────────────────────────────────────────────────────

async function loadPushoverSettings() {
  const data = await apiFetch('/api/notifications/settings');
  if (!data) return;

  const badge = document.getElementById('pushover-status-badge');
  if (badge) {
    if (data.enabled) {
      badge.className = 'badge bg-success';
      badge.textContent = 'enabled';
    } else if (data.app_token) {
      badge.className = 'badge bg-warning text-dark';
      badge.textContent = 'disabled';
    } else {
      badge.className = 'badge bg-secondary';
      badge.textContent = 'not configured';
    }
  }

  // Show masked credential values as read-only text so user can see they're saved
  const tokDisplay = document.getElementById('po-app-token-display');
  if (tokDisplay) tokDisplay.textContent = data.app_token || '—';
  const ukDisplay = document.getElementById('po-user-key-display');
  if (ukDisplay) ukDisplay.textContent = data.user_key || '—';

  const set = (id, val) => { const el = document.getElementById(id); if (el) el[el.type === 'checkbox' ? 'checked' : 'value'] = val; };
  set('po-enabled', data.enabled);
  set('po-alert-sync-failure', data.alert_sync_failure);
  set('po-alert-offline', data.alert_instance_offline);
  set('po-alert-block-rate', data.alert_high_block_rate);
  set('po-alert-vip-transfer', data.alert_on_vip_transfer);
  set('po-block-rate-pct', data.block_rate_threshold_pct);
  set('po-offline-retries', data.offline_alert_retries ?? 1);
  set('po-offline-max-count', data.offline_alert_max_count ?? 1);
}

async function savePushoverSettings() {
  const get = (id) => document.getElementById(id);
  const body = {
    app_token: get('po-app-token')?.value || '',
    user_key: get('po-user-key')?.value || '',
    enabled: get('po-enabled')?.checked ?? false,
    alert_sync_failure: get('po-alert-sync-failure')?.checked ?? true,
    alert_instance_offline: get('po-alert-offline')?.checked ?? true,
    alert_high_block_rate: get('po-alert-block-rate')?.checked ?? false,
    alert_on_vip_transfer: get('po-alert-vip-transfer')?.checked ?? false,
    block_rate_threshold_pct: parseFloat(get('po-block-rate-pct')?.value || '50'),
    offline_alert_retries: parseInt(get('po-offline-retries')?.value || '1'),
    offline_alert_max_count: parseInt(get('po-offline-max-count')?.value || '1'),
  };

  const res = await fetch('/api/notifications/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  if (res.status === 401) { window.location.href = '/login'; return; }

  const btn = document.getElementById('po-save-btn');
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    if (btn) {
      const orig = btn.innerHTML;
      btn.innerHTML = '<i class="bi bi-x me-1"></i>Save failed';
      btn.classList.replace('btn-primary', 'btn-danger');
      setTimeout(() => { btn.innerHTML = orig; btn.classList.replace('btn-danger', 'btn-primary'); }, 4000);
    }
    alert(`Settings save failed: ${err.detail || res.statusText}`);
    return;
  }
  if (btn) {
    const orig = btn.innerHTML;
    btn.innerHTML = '<i class="bi bi-check me-1"></i>Saved';
    btn.classList.replace('btn-primary', 'btn-success');
    setTimeout(() => { btn.innerHTML = orig; btn.classList.replace('btn-success', 'btn-primary'); }, 2000);
  }
  // Clear password fields and reload
  if (get('po-app-token')) get('po-app-token').value = '';
  if (get('po-user-key')) get('po-user-key').value = '';
  loadPushoverSettings();
}

async function validatePushover() {
  const result = document.getElementById('po-validate-result');
  if (!result) return;
  result.innerHTML = '<span class="text-muted">Validating…</span>';

  const body = {
    app_token: document.getElementById('po-app-token')?.value || '',
    user_key: document.getElementById('po-user-key')?.value || '',
  };
  if (!body.app_token || !body.user_key) {
    result.innerHTML = '<span class="text-danger">Enter App Token and User Key first.</span>';
    return;
  }

  const res = await fetch('/api/notifications/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  const data = await res.json();
  result.innerHTML = data.ok
    ? '<span class="text-success"><i class="bi bi-check-circle me-1"></i>Credentials valid</span>'
    : `<span class="text-danger"><i class="bi bi-x-circle me-1"></i>${escHtml(data.error || 'Invalid credentials')}</span>`;
}

async function testPushover() {
  const result = document.getElementById('po-validate-result');
  if (result) result.innerHTML = '<span class="text-muted">Sending test…</span>';
  const res = await fetch('/api/notifications/test', { method: 'POST', credentials: 'include' });
  if (result) {
    result.innerHTML = res.ok
      ? '<span class="text-success"><i class="bi bi-check-circle me-1"></i>Test notification sent</span>'
      : '<span class="text-danger"><i class="bi bi-x-circle me-1"></i>Failed — check that notifications are enabled and credentials are saved</span>';
  }
}

// ─── Session timeout settings ─────────────────────────────────────────────────

async function loadSessionTimeout() {
  const data = await apiFetch('/api/auth/session-timeout');
  if (!data) return;
  const sel = document.getElementById('session-timeout');
  if (!sel) return;
  // Select matching option, or nearest if custom value
  const minutes = String(data.timeout_minutes);
  const opt = [...sel.options].find(o => o.value === minutes);
  if (opt) {
    sel.value = minutes;
  } else {
    // Value not in list — add it as a temporary option so the UI reflects reality
    const custom = document.createElement('option');
    custom.value = minutes;
    custom.textContent = `${data.timeout_minutes} minutes`;
    sel.appendChild(custom);
    sel.value = minutes;
  }
}

async function saveSessionTimeout() {
  const sel = document.getElementById('session-timeout');
  const result = document.getElementById('session-timeout-result');
  const btn = document.getElementById('session-timeout-save-btn');
  if (!sel) return;

  const body = { timeout_minutes: parseInt(sel.value) };
  const res = await fetch('/api/auth/session-timeout', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  if (res.status === 401) { window.location.href = '/login'; return; }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    if (result) result.innerHTML = `<span class="text-danger"><i class="bi bi-x-circle me-1"></i>${escHtml(err.detail || res.statusText)}</span>`;
    return;
  }

  const label = sel.options[sel.selectedIndex]?.text || `${sel.value} min`;
  if (result) result.innerHTML = `<span class="text-success"><i class="bi bi-check-circle me-1"></i>Saved — takes effect on next login (${label})</span>`;
  if (btn) {
    const orig = btn.innerHTML;
    btn.innerHTML = '<i class="bi bi-check me-1"></i>Saved';
    btn.classList.replace('btn-outline-secondary', 'btn-success');
    setTimeout(() => { btn.innerHTML = orig; btn.classList.replace('btn-success', 'btn-outline-secondary'); }, 2000);
  }
}

// ─── Version check settings ───────────────────────────────────────────────────

function updateCheckNowState() {
  const mypiEnabled  = document.getElementById('vc-enabled')?.checked ?? true;
  const piholeEnabled = document.getElementById('vc-pihole-enabled')?.checked ?? true;
  const btn = document.getElementById('vc-check-btn');
  if (btn) btn.disabled = !mypiEnabled && !piholeEnabled;
}

async function loadVersionCheckSettings() {
  const [mypi, pihole] = await Promise.all([
    apiFetch('/api/version/status'),
    apiFetch('/api/version/pihole-status'),
  ]);

  // ── MyPi ──
  if (mypi) {
    const badge  = document.getElementById('vc-badge');
    const status = document.getElementById('vc-status');
    const cb     = document.getElementById('vc-enabled');
    if (cb) cb.checked = mypi.enabled;

    if (!mypi.enabled) {
      if (badge)  { badge.className = 'badge bg-secondary'; badge.textContent = 'MyPi disabled'; }
      if (status) status.innerHTML = '<span class="text-muted">Version checking is off.</span>';
    } else if (!mypi.latest_version) {
      if (badge)  { badge.className = 'badge bg-secondary'; badge.textContent = 'MyPi unknown'; }
      if (status) status.innerHTML = '<span class="text-muted">No check performed yet.</span>';
    } else {
      const checked = mypi.checked_at ? new Date(mypi.checked_at).toLocaleString() : '—';
      if (mypi.up_to_date) {
        if (badge)  { badge.className = 'badge bg-success'; badge.textContent = 'MyPi current'; }
        if (status) status.innerHTML =
          `<span class="text-success"><i class="bi bi-check-circle me-1"></i>v${escHtml(mypi.current_version)} is the latest</span>
           <span class="text-muted ms-2 fs-72">checked ${escHtml(checked)}</span>`;
      } else {
        if (badge)  { badge.className = 'badge bg-danger'; badge.textContent = 'MyPi update'; }
        if (status) status.innerHTML =
          `<span class="text-danger"><i class="bi bi-exclamation-circle me-1"></i>Update available: v${escHtml(mypi.latest_version)}</span>
           <a href="${escHtml(mypi.release_url)}" target="_blank" class="btn btn-xs btn-outline-danger ms-2 py-0 px-1 fs-75">View release</a>
           <span class="text-muted ms-2 fs-72">checked ${escHtml(checked)}</span>`;
      }
    }
  }

  // ── Pi-hole ──
  if (pihole) {
    const badge  = document.getElementById('vc-pihole-badge');
    const status = document.getElementById('vc-pihole-status');
    const cb     = document.getElementById('vc-pihole-enabled');
    if (cb) cb.checked = pihole.enabled;

    if (!pihole.enabled) {
      if (badge)  { badge.className = 'badge bg-secondary'; badge.textContent = 'Pi-hole disabled'; }
      if (status) status.innerHTML = '<span class="text-muted">Pi-hole version checking is off.</span>';
    } else if (!pihole.latest_core) {
      if (badge)  { badge.className = 'badge bg-secondary'; badge.textContent = 'Pi-hole unknown'; }
      if (status) status.innerHTML = '<span class="text-muted">No check performed yet.</span>';
    } else {
      const checked = pihole.checked_at ? new Date(pihole.checked_at).toLocaleString() : '—';
      if (badge)  { badge.className = 'badge bg-success'; badge.textContent = 'Pi-hole checked'; }
      if (status) status.innerHTML =
        `<span class="text-success"><i class="bi bi-check-circle me-1"></i>Latest — core: ${escHtml(pihole.latest_core)}, FTL: ${escHtml(pihole.latest_ftl)}, web: ${escHtml(pihole.latest_web)}</span>
         <span class="text-muted ms-2 fs-72">checked ${escHtml(checked)}</span>`;
    }
  }

  updateCheckNowState();
}

async function saveVersionCheckSettings() {
  const mypiEnabled   = document.getElementById('vc-enabled')?.checked ?? true;
  const piholeEnabled = document.getElementById('vc-pihole-enabled')?.checked ?? true;
  const btn = document.getElementById('vc-save-btn');

  const [res1, res2] = await Promise.all([
    fetch('/api/version/settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      credentials: 'include', body: JSON.stringify({ enabled: mypiEnabled }),
    }),
    fetch('/api/version/pihole-settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      credentials: 'include', body: JSON.stringify({ enabled: piholeEnabled }),
    }),
  ]);
  if (res1.status === 401 || res2.status === 401) { window.location.href = '/login'; return; }

  const ok = res1.ok && res2.ok;
  if (btn) {
    const orig = btn.innerHTML;
    btn.innerHTML = ok ? '<i class="bi bi-check me-1"></i>Saved' : '<i class="bi bi-x me-1"></i>Failed';
    btn.classList.replace('btn-outline-primary', ok ? 'btn-success' : 'btn-danger');
    setTimeout(() => {
      btn.innerHTML = orig;
      btn.classList.replace(ok ? 'btn-success' : 'btn-danger', 'btn-outline-primary');
    }, 2000);
  }
  if (ok) loadVersionCheckSettings();
}

async function checkVersionNow() {
  const btn = document.getElementById('vc-check-btn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="bi bi-arrow-clockwise spin me-1"></i>Checking…'; }
  try {
    const mypiEnabled   = document.getElementById('vc-enabled')?.checked ?? true;
    const piholeEnabled = document.getElementById('vc-pihole-enabled')?.checked ?? true;
    const checks = [];
    if (mypiEnabled)   checks.push(fetch('/api/version/check',        { method: 'POST', credentials: 'include' }));
    if (piholeEnabled) checks.push(fetch('/api/version/pihole-check', { method: 'POST', credentials: 'include' }));
    if (checks.length) await Promise.all(checks);
    await loadVersionCheckSettings();
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-arrow-clockwise me-1"></i>Check now'; }
    updateCheckNowState();
  }
}

// ─── Theme ───────────────────────────────────────────────────────────────────

function getChartColors() {
  const dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
  return {
    tick:    dark ? '#adb5bd' : '#666',
    grid:    dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
    tipBg:   dark ? '#2b2b2b' : '#fff',
    tipText: dark ? '#e0e0e0' : '#333',
    border:  dark ? '#212529' : '#fff',
  };
}

function applyTheme(pref) {
  const resolved = pref === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : pref;
  document.documentElement.setAttribute('data-bs-theme', resolved);
  // Trigger chart re-render if on dashboard
  if (document.getElementById('queriesChart') || document.getElementById('typeChart')) {
    if (typeof loadDashboard === 'function') loadDashboard();
  }
}

function setTheme(pref) {
  localStorage.setItem('mypi-theme', pref);
  applyTheme(pref);
  ['light', 'dark', 'system'].forEach(t => {
    const btn = document.getElementById('theme-btn-' + t);
    if (btn) btn.classList.toggle('active', t === pref);
  });
}

function initThemeButtons() {
  const pref = localStorage.getItem('mypi-theme') || 'system';
  ['light', 'dark', 'system'].forEach(t => {
    const btn = document.getElementById('theme-btn-' + t);
    if (btn) btn.classList.toggle('active', t === pref);
  });
}

// Update theme live if OS switches and preference is 'system'
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
  if ((localStorage.getItem('mypi-theme') || 'system') === 'system') applyTheme('system');
});

// ─── Security helper ──────────────────────────────────────────────────────────

function escHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
