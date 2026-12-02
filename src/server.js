const express = require('express');
const fs = require('fs');
const path = require('path');
const { dataPath, IS_PERSISTENT } = require('./dataDir');
const { getConfig, updateConfig } = require('./config');
const { formatBeijing, formatInTimezone } = require('./csv');
const auth = require('./auth');
const sourceChecks = require('./sourceChecks');
const iptv = require('./iptv');
const manualChannels = require('./manualChannels');
const { buildZip } = require('./zip');
const relay = require('./relay');
const { mountRelayRoutes, relayPreviewHtml, allowAnyOrigin } = require('./relayRoutes');
const { mountHubRoutes } = require('./hubRoutes');
const { mountSourceReportRoutes } = require('./sourceReportRoutes');
const sourceHistory = require('./sourceHistory');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function requireAuth(minRole) {
  return function (req, res, next) {
    if (!auth.hasAnyAdmin()) {
      return res
        .status(503)
        .send('Dashboard disabled: set ADMIN_PASSWORD (and optionally ADMIN_USERNAME) on this service to enable it.');
    }
    const header = req.headers.authorization || '';
    const [scheme, encoded] = header.split(' ');
    if (scheme === 'Basic' && encoded) {
      const decoded = Buffer.from(encoded, 'base64').toString('utf8');
      const sep = decoded.indexOf(':');
      const username = sep === -1 ? decoded : decoded.slice(0, sep);
      const password = sep === -1 ? '' : decoded.slice(sep + 1);
      const user = auth.authenticate(username, password);
      if (auth.hasRole(user, minRole)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="iss-railway"');
    return res.status(401).send('Authentication required');
  };
}

function navLink(href, label, activePath) {
  return `<a href="${href}" class="${href === activePath ? 'active' : ''}">${label}</a>`;
}

function layout(title, body, activePath = '') {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>%E2%9A%BD</text></svg>">
<style>
  :root {
    --bg: #0f172a; --sidebar-bg: #0b1120; --surface: #1e293b; --border: #334155;
    --text: #e2e8f0; --text-muted: #94a3b8; --accent: #3b82f6; --accent-dim: #2563eb;
    --radius: 10px; --radius-sm: 6px; --shadow: 0 1px 3px rgba(0,0,0,.4);
  }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); margin: 0; }
  h1 { font-size: 1.4rem; margin-bottom: 0.25rem; }
  .topbar { display: none; align-items: center; gap: 0.75rem; padding: 0.75rem 1rem; background: var(--sidebar-bg); border-bottom: 1px solid var(--border); position: sticky; top: 0; z-index: 20; }
  .menu-btn { margin: 0; background: transparent; border: 1px solid var(--border); color: var(--text); padding: 0.35rem 0.6rem; font-size: 1rem; line-height: 1; }
  .topbar .brand { font-weight: 600; font-size: 0.95rem; }
  .shell { display: flex; min-height: 100vh; }
  .overlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,.5); z-index: 25; }
  .sidebar { width: 220px; flex-shrink: 0; background: var(--sidebar-bg); border-right: 1px solid var(--border); padding: 1.25rem 1rem; position: sticky; top: 0; height: 100vh; overflow-y: auto; }
  .sidebar .brand-full { font-weight: 700; font-size: 1rem; margin-bottom: 1.5rem; }
  .nav-group { margin-bottom: 1.25rem; }
  .nav-label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 0.4rem; padding: 0 0.5rem; }
  .sidebar a { display: block; color: var(--text-muted); text-decoration: none; font-size: 0.88rem; padding: 0.4rem 0.5rem; border-radius: var(--radius-sm); margin-bottom: 0.1rem; }
  .sidebar a:hover { background: var(--surface); color: var(--text); }
  .sidebar a.active { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: inset 2px 0 0 var(--accent); }
  main { flex: 1; min-width: 0; max-width: 1100px; margin: 0 auto; padding: 2rem; }
  .card { background: var(--surface); border-radius: var(--radius); padding: 1.25rem 1.5rem; margin-bottom: 1.25rem; box-shadow: var(--shadow); overflow-x: auto; }
  .card > strong { font-size: 1rem; }
  .section-heading { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin: 1.75rem 0 0.6rem; }
  .alert-banner { background: #7f1d1d; color: #fecaca; border: 1px solid #f87171; border-radius: var(--radius); padding: 1rem 1.25rem; margin-bottom: 1.25rem; font-weight: 600; }
  .alert-banner a { color: #fecaca; }
  .status-ok { color: #4ade80; }
  .status-warn { color: #facc15; }
  .status-err { color: #f87171; }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th, td { text-align: left; padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--text-muted); font-weight: 600; }
  label { display: block; margin: 0.75rem 0 0.25rem; font-size: 0.85rem; color: var(--text-muted); }
  input[type=text], input[type=password], select { width: 100%; box-sizing: border-box; padding: 0.5rem; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 0.9rem; }
  input:focus, select:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
  button { margin-top: 1rem; background: var(--accent-dim); color: white; border: none; padding: 0.55rem 1.1rem; border-radius: var(--radius-sm); cursor: pointer; font-size: 0.9rem; }
  button:hover { background: var(--accent); }
  button.secondary { background: var(--border); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .muted { color: var(--text-muted); font-size: 0.85rem; }
  code { background: var(--bg); padding: 0.1rem 0.35rem; border-radius: 4px; }
  .channel-list { list-style: none; margin: 0; padding: 0; }
  .channel-list li { margin-bottom: 0.15rem; }
  .channel-list a { color: #93c5fd; }
  .channel-list .no-url { color: var(--text-muted); }
  .channel-name { color: var(--text); margin-right: 0.3rem; }
  .source-list { list-style: none; margin: 0.15rem 0 0.35rem 0.9rem; padding: 0; }
  .source-list li { margin-bottom: 0.1rem; }
  .source-list a { color: #93c5fd; font-size: 0.8rem; }
  .dot { display: inline-block; width: 0.55rem; height: 0.55rem; border-radius: 50%; margin-right: 0.4rem; }
  .dot-ok { background: #4ade80; }
  .dot-stream { background: #fbbf24; }
  .dot-blocked, .dot-dead { background: #f87171; }
  .dot-nocors { background: #c084fc; }
  .dot-unchecked { background: #475569; }
  .dot-dangerous { background: #dc2626; box-shadow: 0 0 0 2px #fca5a5; }
  .rank { font-size: 0.7rem; padding: 0.05rem 0.4rem; border-radius: 999px; margin-left: 0.3rem; text-transform: uppercase; letter-spacing: 0.02em; }
  .rank-working { background: #14532d; color: #4ade80; }
  .rank-medium { background: #78350f; color: #fbbf24; }
  .rank-unauthorized { background: #581c87; color: #d8b4fe; }
  .rank-low { background: #7f1d1d; color: #f87171; }
  .rank-unverified { background: #334155; color: #94a3b8; }
  .rank-dangerous { background: #dc2626; color: #fff; font-weight: 700; }
  .thumb { height: 40px; vertical-align: middle; margin-left: 0.4rem; border-radius: 3px; border: 1px solid var(--border); }
  #search-box { margin-bottom: 1rem; }
  #row-count { font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.5rem; }
  .badge { display: inline-block; font-size: 0.7rem; padding: 0.05rem 0.4rem; border-radius: 4px; margin-left: 0.4rem; }
  .badge-manual { background: #1e3a8a; color: #93c5fd; }
  .badge-auto { background: #334155; color: #94a3b8; }
  .badge-none { background: #334155; color: #64748b; }
  .badge-approved { background: #14532d; color: #4ade80; }
  .badge-pending { background: #713f12; color: #fbbf24; }
  .badge-rejected { background: #7f1d1d; color: #f87171; }
  .badge-admin { background: #4c1d95; color: #c4b5fd; }
  .badge-viewer { background: #164e63; color: #67e8f9; }
  .inline-form { display: flex; gap: 0.4rem; align-items: center; flex-wrap: wrap; }
  .inline-form input[type=text] { width: auto; flex: 1; min-width: 120px; }
  .inline-form button { margin-top: 0; padding: 0.35rem 0.7rem; font-size: 0.8rem; }
  @media (max-width: 900px) {
    .topbar { display: flex; }
    .sidebar { position: fixed; left: -260px; top: 0; z-index: 30; transition: left 0.2s ease; box-shadow: var(--shadow); }
    body.nav-open .sidebar { left: 0; }
    body.nav-open .overlay { display: block; }
    main { padding: 1.25rem; }
    table { font-size: 0.8rem; }
  }
</style>
</head>
<body>
<div class="topbar">
  <button class="menu-btn" type="button" onclick="document.body.classList.toggle('nav-open')" aria-label="Toggle menu">&#9776;</button>
  <span class="brand">ISS Fixture Pipeline</span>
</div>
<div class="shell">
  <div class="overlay" onclick="document.body.classList.remove('nav-open')"></div>
  <nav class="sidebar">
    <div class="brand-full">ISS Fixture Pipeline</div>
    <div class="nav-group">
      <div class="nav-label">Pipeline</div>
      ${navLink('/', 'Dashboard', activePath)}
      ${navLink('/browse', 'Browse all', activePath)}
      ${navLink('/live', 'Live now', activePath)}
      ${navLink('/iptv-channels', 'iptv-org channels', activePath)}
      ${navLink('/source-report', 'Source health', activePath)}
    </div>
    <div class="nav-group">
      <div class="nav-label">Admin</div>
      ${navLink('/leagues', 'Leagues', activePath)}
      ${navLink('/manual-channels', 'Manual channels', activePath)}
      ${navLink('/translations', 'Translations', activePath)}
      ${navLink('/sites', 'WordPress sites', activePath)}
      ${navLink('/users', 'Users', activePath)}
      ${navLink('/settings', 'Settings', activePath)}
    </div>
    <div class="nav-group">
      <div class="nav-label">Exports</div>
      ${navLink('/fixtures.json', 'fixtures.json', activePath)}
      ${navLink('/fixtures.csv', 'fixtures.csv', activePath)}
      ${navLink('/live.json', 'live.json', activePath)}
      ${navLink('/live.csv', 'live.csv', activePath)}
      ${navLink('/health', 'health', activePath)}
    </div>
  </nav>
  <main>
${body}
  </main>
</div>
</body>
</html>`;
}

function channelNames(row) {
  return (row.channels || []).map((c) => c.name).join(', ') || '—';
}

function renderDashboard(state, config, getPlaylistStatus) {
  const failures = state.lastRunFailures || [];
  let statusLine;
  if (state.running) {
    statusLine = '<span class="status-warn">● running now…</span>';
  } else if (state.lastError) {
    statusLine = `<span class="status-err">● last run failed: ${escapeHtml(state.lastError)}</span>`;
  } else if (failures.length) {
    statusLine = `<span class="status-warn">● ok, but ${failures.length} league(s) failed</span>`;
  } else if (state.lastRunAt) {
    statusLine = '<span class="status-ok">● healthy</span>';
  } else {
    statusLine = '<span class="muted">● no run yet</span>';
  }

  const failureRows = failures
    .map((f) => `<tr><td>${escapeHtml(f.leagueId)}</td><td>${escapeHtml(f.message)}</td></tr>`)
    .join('');

  const rows = (state.lastRows || []).slice(0, 25);
  const fixtureRows = rows
    .map((r) => {
      const { date, time } = formatBeijing(r.matchDateUTC);
      return `<tr>
        <td>${escapeHtml(date)}</td>
        <td>${escapeHtml(time)}</td>
        <td>${escapeHtml(r.homeTeam)}${r.awayTeam ? ' v ' + escapeHtml(r.awayTeam) : ''}</td>
        <td>${escapeHtml(r.league)}</td>
        <td>${escapeHtml(channelNames(r))}</td>
        <td>${escapeHtml(r.sportType || '')}</td>
        <td>${escapeHtml(r.source === 'wheresthematch' ? 'WTM' : 'SDB')}</td>
      </tr>`;
    })
    .join('');
  const sourceCounts = (state.lastRows || []).reduce((acc, r) => {
    acc[r.source] = (acc[r.source] || 0) + 1;
    return acc;
  }, {});

  const allDates = (state.lastRows || [])
    .map((r) => formatBeijing(r.matchDateUTC).date)
    .filter(Boolean)
    .sort();
  const coverage =
    allDates.length > 0
      ? `${allDates[0]} to ${allDates[allDates.length - 1]} (${new Set(allDates).size} distinct days)`
      : '—';

  const uniqueSourceCount = new Set(
    (state.lastRows || []).flatMap((r) => (r.channels || []).flatMap((c) => c.sources || []))
  ).size;

  let checkStatusLine;
  if (state.checkRunning) {
    const p = state.checkProgress;
    checkStatusLine = `<span class="status-warn">● checking… ${p ? `${p.done}/${p.total}` : ''}</span>`;
  } else if (state.lastCheckSummary) {
    const s = state.lastCheckSummary;
    checkStatusLine = `<span class="muted">Last checked ${escapeHtml(state.lastCheckAt)} — ok: ${s.ok}, stream: ${s.stream ?? 0}, nocors: ${s.nocors ?? 0}, blocked: ${s.blocked}, dead: ${s.dead}, skipped (fresh): ${s.skipped}</span>`;
  } else {
    checkStatusLine = '<span class="muted">Never checked</span>';
  }

  let screenshotStatusLine;
  if (state.screenshotRunning) {
    const p = state.screenshotProgress;
    screenshotStatusLine = `<span class="status-warn">● capturing… ${p ? `${p.done}/${p.total}` : ''}</span>`;
  } else if (state.lastScreenshotSummary && state.lastScreenshotSummary.launchError) {
    screenshotStatusLine = `<span class="status-err">● browser failed to launch: ${escapeHtml(state.lastScreenshotSummary.launchError)}</span>`;
  } else if (state.lastScreenshotSummary) {
    const s = state.lastScreenshotSummary;
    screenshotStatusLine = `<span class="muted">Last ${s.partial ? 'retry' : 'full'} pass ${escapeHtml(state.lastScreenshotAt)} — ${s.captured} captured, ${s.failed} failed of ${s.total}${s.stoppedEarly ? ' (stopped early: time budget)' : ''}</span>`;
  } else {
    screenshotStatusLine = '<span class="muted">Never captured — a full pass runs on every 3rd scheduled source check, the checks in between retry sources with no image yet</span>';
  }

  const namesToTranslate = new Set();
  for (const r of state.lastRows || []) {
    if (r.league) namesToTranslate.add(r.league);
    if (r.homeTeam) namesToTranslate.add(r.homeTeam);
    if (r.awayTeam) namesToTranslate.add(r.awayTeam);
  }

  let translateStatusLine;
  if (state.translateRunning) {
    const p = state.translateProgress;
    translateStatusLine = `<span class="status-warn">● translating… ${p ? `${p.done}/${p.total}` : ''}</span>`;
  } else if (state.lastTranslateSummary) {
    const s = state.lastTranslateSummary;
    translateStatusLine = `<span class="muted">Last run ${escapeHtml(state.lastTranslateAt)} — translated: ${s.translated}, failed: ${s.failed}, skipped (cached): ${s.skipped}</span>`;
  } else {
    translateStatusLine = '<span class="muted">Never run</span>';
  }

  let liveStatusLine;
  if (!config.liveTvDomain) {
    liveStatusLine = '<span class="muted">Disabled — set LIVETV_DOMAIN to enable (see Settings)</span>';
  } else if (state.liveRunning) {
    const p = state.liveProgress;
    liveStatusLine = `<span class="status-warn">● fetching… sport ${p ? `${p.done}/${p.total}` : ''}</span>`;
  } else if (state.lastLiveAt) {
    const rows = state.liveRows || [];
    const liveCount = rows.filter((r) => r.status === 'live').length;
    const endedCount = rows.filter((r) => r.status === 'ended').length;
    const ytCount = rows.reduce((n, r) => n + (r.channels || []).filter((c) => c.type === 'youtube').length, 0);
    const otherCount = rows.reduce((n, r) => n + (r.channels || []).filter((c) => c.type === 'other').length, 0);
    liveStatusLine = `<span class="muted">Last fetched ${escapeHtml(state.lastLiveAt)} — ${liveCount} live, ${endedCount} recently ended, ${ytCount} YouTube links, ${otherCount} other (not shown)</span>`;
  } else {
    liveStatusLine = '<span class="muted">Never fetched</span>';
  }

  const playlistLine = (playlistUrl) => {
    const status = getPlaylistStatus && playlistUrl ? getPlaylistStatus(playlistUrl) : null;
    if (!playlistUrl) return 'Disabled (blank in Settings)';
    return status
      ? `${status.channelCount.toLocaleString()} channels (refreshed ${escapeHtml(status.fetchedAt)}, with the last pipeline run)`
      : 'Not fetched yet — runs automatically with the pipeline';
  };
  const iptvOrgPlaylistLine = playlistLine(config.playlistUrl);
  const doms9PlaylistLine = playlistLine(config.doms9PlaylistUrl);

  return layout(
    'iss-railway dashboard',
    `
    <h1>ISS Fixture Pipeline</h1>
    <p class="muted">${statusLine}</p>

    ${
      state.liveSourceDown && config.liveTvDomain
        ? `<div class="alert-banner">⚠ Live-streaming source is not responding — the last "Fetch live streams" attempt failed for every sport. Check the configured domain on <a href="/settings">Settings</a> or verify the site is reachable.</div>`
        : ''
    }

    <div class="card">
      <table>
        <tr><th>Last run</th><td>${state.lastRunAt ? escapeHtml(state.lastRunAt) : '—'}</td></tr>
        <tr><th>Fixtures written</th><td>${state.lastRunCount ?? '—'} (SportsDB: ${sourceCounts.sportsdb || 0}, wheresthematch: ${sourceCounts.wheresthematch || 0})</td></tr>
        <tr><th>Date coverage</th><td>${escapeHtml(coverage)}</td></tr>
        <tr><th>Schedule</th><td><code>${escapeHtml(config.cronExpr)}</code></td></tr>
        <tr><th>Source check schedule</th><td>${config.sourceCheckCronExpr ? `<code>${escapeHtml(config.sourceCheckCronExpr)}</code>` : '<span class="muted">none — after pipeline runs / on demand</span>'}</td></tr>
        <tr><th>Leagues configured</th><td>${config.leagueIds.length}</td></tr>
        <tr><th>wheresthematch.com lookahead</th><td>${config.wtmDays} days</td></tr>
        <tr><th>iptv-org channel list</th><td>${iptvOrgPlaylistLine}</td></tr>
        <tr><th>doms9/iptv channel list</th><td>${doms9PlaylistLine}</td></tr>
      </table>
      <form method="POST" action="/api/run">
        <button type="submit" ${state.running ? 'disabled' : ''}>Run pipeline now</button>
      </form>
    </div>

    ${
      failures.length
        ? `<div class="card">
      <strong>Sources that failed last run</strong>
      <table><tr><th>Source</th><th>Error</th></tr>${failureRows}</table>
    </div>`
        : ''
    }

    <h2 class="section-heading">Live streaming</h2>
    <div class="card">
      <strong>Live streaming (LTV)</strong> <span class="muted">— currently-live games, separate from the scheduled fixtures above</span>
      <p>${liveStatusLine}</p>
      <form method="POST" action="/api/fetch-live">
        <button type="submit" ${state.liveRunning || !config.liveTvDomain ? 'disabled' : ''}>Fetch live streams now</button>
      </form>
      <p class="muted">Every YouTube link found is shown as embeddable. Non-YouTube sources are counted but never resolved to an actual URL. See <a href="/live">Live now</a>.</p>
    </div>

    <h2 class="section-heading">Maintenance</h2>
    <div class="card">
      <strong>Source (iframe) checks</strong> <span class="muted">— ${uniqueSourceCount} unique stream URLs across all fixtures</span>
      <p>${checkStatusLine}</p>
      <form method="POST" action="/api/check-sources">
        <button type="submit" ${state.checkRunning ? 'disabled' : ''}>Check sources now</button>
        <button type="submit" name="force" value="1" class="secondary" ${state.checkRunning ? 'disabled' : ''}>Re-check all (ignore cache)</button>
      </form>
      <p><strong>Screenshots</strong> <span class="muted">— what each source actually shows, captured in a headless browser</span><br>${screenshotStatusLine}</p>
      <div class="inline-form">
        <form method="POST" action="/api/screenshots">
          <button type="submit" ${state.screenshotRunning ? 'disabled' : ''}>Capture screenshots now</button>
        </form>
        <form method="GET" action="/screenshots.zip">
          <button type="submit" class="secondary" ${state.lastScreenshotSummary ? '' : 'disabled'}>Download all screenshots (.zip)</button>
        </form>
        <a href="/screenshots.json" class="muted">index (json)</a>
      </div>
      <p class="muted">Green = HTML page, directly &lt;iframe&gt;-embeddable. Amber = live stream manifest (HLS/DASH) — reachable and CORS-open (for HLS, its first actual video segment is verified too, not just the master playlist), but needs a &lt;video&gt; player (hls.js/dash.js) on your page, not a bare iframe. Red = dead link, blocks framing (X-Frame-Options/CSP), a manifest with no CORS access, or (HLS) one whose first segment isn't reachable. See <a href="/browse">Browse all</a> for per-source status.</p>
    </div>

    <div class="card">
      <strong>Simplified Chinese translation</strong> <span class="muted">— ${namesToTranslate.size} distinct league/team names</span>
      <p>${translateStatusLine}</p>
      <form method="POST" action="/api/translate-names">
        <button type="submit" ${state.translateRunning ? 'disabled' : ''}>Translate names now</button>
      </form>
      <p class="muted">Runs automatically after every pipeline run for any newly-seen names. Manual corrections on the <a href="/translations">Translations</a> page always win and are never overwritten by auto-translation.</p>
    </div>

    <div class="card">
      <strong>First 25 fixtures</strong> <span class="muted">(preview only, earliest first, Beijing UTC+8 — see <a href="/browse">Browse all</a> for the full ${state.lastRunCount ?? 0}-row dataset with stream URLs, or fixtures.csv/fixtures.json for raw data)</span>
      ${
        rows.length
          ? `<table><tr><th>Date</th><th>Time</th><th>Match</th><th>League</th><th>Channels</th><th>Type</th><th>Src</th></tr>${fixtureRows}</table>`
          : '<p class="muted">No fixtures yet — click "Run pipeline now" above.</p>'
      }
    </div>
  `,
    '/'
  );
}

function statusDot(url, getSourceStatus) {
  const cached = getSourceStatus ? getSourceStatus(url) : null;
  const cls = cached ? `dot-${cached.status}` : 'dot-unchecked';
  let title = 'not checked yet';
  if (cached) {
    const fact = (v) => (v === true ? 'yes' : v === false ? 'no' : 'unverified');
    title = `${cached.status} — working: ${fact(cached.working)}, CORS: ${cached.cors === null || cached.cors === undefined ? 'n/a' : fact(cached.cors)} (checked ${cached.checkedAt})`;
    if (cached.resolvedUrl && cached.resolvedUrl !== url) title += ` — resolves to ${cached.resolvedUrl}`;
    if (cached.nestedUrl) {
      title += cached.nestedOk
        ? ' — first segment verified reachable'
        : ' — first segment failed reachability/CORS';
    }
    if (cached.consecutiveFailures) title += ` — ${cached.consecutiveFailures} check(s) dead in a row`;
  }
  return `<span class="dot ${cls}" title="${escapeHtml(title)}"></span>`;
}

const RANK_LABEL = {
  working: 'working',
  medium: 'medium',
  unauthorized: 'unauthorized',
  low: 'low',
  unverified: 'unverified',
  dangerous: 'dangerous',
};

function rankBadge(url, getSourceStatus, getScreenshot) {
  const rank = sourceChecks.rankFor(getSourceStatus ? getSourceStatus(url) : null, getScreenshot ? getScreenshot(url) : null);
  return ` <span class="rank rank-${rank}" title="internal ranking: ${escapeHtml(rank)}">${RANK_LABEL[rank]}</span>`;
}

function screenshotThumb(url, getScreenshot) {
  const shot = getScreenshot ? getScreenshot(url) : null;
  if (!shot) return '';
  if (!shot.ok || !shot.file) {
    if (shot.relayThumbFile) {
      const relaySrc = `/screenshots/${encodeURIComponent(shot.relayThumbFile)}`;
      return ` <a href="${relaySrc}" target="_blank" rel="noopener"><img class="thumb" src="${relaySrc}" alt="" title="relay thumbnail ${escapeHtml(shot.relayThumbAt || '')}"></a>`;
    }
    return ` <span class="no-url" title="${escapeHtml(shot.error || '')} (${escapeHtml(shot.capturedAt || '')})">(no frame)</span>`;
  }
  const src = `/screenshots/${encodeURIComponent(shot.file)}`;
  const still = `<a href="${src}" target="_blank" rel="noopener"><img class="thumb" src="${src}" alt="" title="captured ${escapeHtml(shot.capturedAt || '')}"></a>`;
  // Grouped right next to the still, its own link — a still can be a stale
  // frame someone jumped past, the gif is what actually shows it's live.
  if (!shot.gifOk || !shot.gifFile) return still;
  const gifSrc = `/screenshots/${encodeURIComponent(shot.gifFile)}`;
  return `${still} <a href="${gifSrc}" target="_blank" rel="noopener" class="muted" title="few-second animated capture">(gif)</a>`;
}

function renderBrowse(state, getSourceStatus, tz = 'beijing', getScreenshot = null, isRelayable = () => false) {
  const rows = state.lastRows || [];

  const tableRows = rows
    .map((r) => {
      const { date, time } = formatInTimezone(r.matchDateUTC, tz);
      const channels = r.channels || [];
      const channelItems = channels.length
        ? channels
            .map((ch) => {
              const sources = ch.sources || [];
              const sourceItems = sources
                .map(
                  (url) =>
                    `<li>${statusDot(url, getSourceStatus)}<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(url)}</a>${rankBadge(url, getSourceStatus, getScreenshot)}${screenshotThumb(url, getScreenshot)}${isRelayable(url) && /.m3u8$/i.test(new URL(url).pathname) ? relayPreviewHtml(url) : ''}</li>`
                )
                .join('');
              return `<li><span class="channel-name">${escapeHtml(ch.name)}</span>${(ch.manualUrls || []).length ? ' <span class="badge badge-manual">manual</span>' : ''}${sources.length ? '' : '<span class="no-url">(no stream match)</span>'}
                ${sources.length ? `<ul class="source-list">${sourceItems}</ul>` : ''}
              </li>`;
            })
            .join('')
        : '<li class="no-url">—</li>';
      const matchZH =
        r.homeTeamZH && (!r.awayTeam || r.awayTeamZH)
          ? `${r.homeTeamZH}${r.awayTeamZH ? ' v ' + r.awayTeamZH : ''}`
          : '';
      return `<tr>
        <td>${escapeHtml(date)}</td>
        <td>${escapeHtml(time)}</td>
        <td>${escapeHtml(r.homeTeam)}${r.awayTeam ? ' v ' + escapeHtml(r.awayTeam) : ''}</td>
        <td>${escapeHtml(matchZH) || '<span class="no-url">—</span>'}</td>
        <td>${escapeHtml(r.league)}</td>
        <td>${escapeHtml(r.leagueZH || '') || '<span class="no-url">—</span>'}</td>
        <td>${escapeHtml(r.sportType || '')}</td>
        <td>${escapeHtml(r.source === 'wheresthematch' ? 'WTM' : 'SDB')}</td>
        <td><ul class="channel-list">${channelItems}</ul></td>
      </tr>`;
    })
    .join('');

  return layout(
    'iss-railway browse',
    `
    <h1>All fixtures</h1>
    <p class="muted">Every row from the last run. Each channel can have multiple candidate sources; the dot shows the last check (<span class="dot dot-ok"></span> ok — iframe-ready, <span class="dot dot-stream"></span> stream — works and CORS-open, plays in a browser with a video player (hls.js), not a bare iframe, <span class="dot dot-nocors"></span> nocors — works, but no CORS header so a browser can't fetch it directly (native players only), <span class="dot dot-blocked"></span> blocked/dead — iframe-blocked, unreachable, or its video segments are broken, <span class="dot dot-dangerous"></span> dangerous — looks like an executable/installer, /go refuses to redirect to it, <span class="dot dot-unchecked"></span> not checked — run "Check sources" on the <a href="/">dashboard</a>). Hover a dot for the working / CORS detail; fixtures.csv carries the same as Source_N_Working and Source_N_Cors columns.</p>
    <p class="muted">The badge next to each link is the internal ranking (<span class="rank rank-working">working</span> proven — has both a real still and a real gif, <span class="rank rank-medium">medium</span> reachable but no good capture yet, <span class="rank rank-unauthorized">unauthorized</span> confirmed 401/403 — an access gate to fix, not a dead link, <span class="rank rank-low">low</span> confirmed dead across several checks in a row, not just one bad probe, <span class="rank rank-unverified">unverified</span> not enough data yet, <span class="rank rank-dangerous">dangerous</span> looks like an executable/installer — blocked outright, overrides every other rank). Same value as Source_N_Rank in fixtures.csv.</p>
    <p class="muted">Times shown: <a href="/browse?tz=beijing" ${tz === 'beijing' ? 'style="color:#e2e8f0;font-weight:600"' : ''}>Beijing (UTC+8)</a> · <a href="/browse?tz=jerusalem" ${tz === 'jerusalem' ? 'style="color:#e2e8f0;font-weight:600"' : ''}>Jerusalem</a> — exports (fixtures.csv/fixtures.json) are always Beijing time regardless of this toggle. Chinese columns are blank until "Translate names" has run — see the <a href="/">dashboard</a>.</p>
    <input type="text" id="search-box" placeholder="Filter by team, league, channel..." oninput="filterRows()">
    <p id="row-count"></p>
    <div class="card">
      <table id="fixtures-table">
        <thead><tr><th>Date</th><th>Time</th><th>Match</th><th>Match (中文)</th><th>League</th><th>League (中文)</th><th>Type</th><th>Src</th><th>Channels</th></tr></thead>
        <tbody>${tableRows}</tbody>
      </table>
    </div>
    <script>
      function filterRows() {
        const q = document.getElementById('search-box').value.toLowerCase();
        const rows = document.querySelectorAll('#fixtures-table tbody tr');
        let visible = 0;
        rows.forEach((row) => {
          const match = row.textContent.toLowerCase().includes(q);
          row.style.display = match ? '' : 'none';
          if (match) visible++;
        });
        document.getElementById('row-count').textContent = visible + ' of ' + rows.length + ' rows shown';
      }
      filterRows();
    </script>
  `,
    '/browse'
  );
}

function renderChannels(taggedPlaylist, sources) {
  const rows = taggedPlaylist
    .map(
      (c) => `<tr>
        <td>${escapeHtml(c.source)}</td>
        <td>${escapeHtml(c.name)}</td>
        <td><a href="${escapeHtml(c.url)}" target="_blank" rel="noopener">${escapeHtml(c.url)}</a></td>
      </tr>`
    )
    .join('');

  const sourceList = sources
    .map((s) => `<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.label)}</a>`)
    .join(', ');

  return layout(
    'iss-railway iptv channels',
    `
    <h1>iptv channel list</h1>
    <p class="muted">Every channel currently in the free public playlists — ${sourceList} — fetched fresh right now, bypassing the pipeline's cache, so this is exactly what's really there this second. This is the same combined list "Run pipeline now" and channel matching search against (doms9 prioritized over iptv-org when a channel is in both) — if a channel you expect isn't findable here, it genuinely isn't in either free list right now, not a matching bug.</p>
    <input type="text" id="search-box" placeholder="Filter by channel name..." oninput="filterRows()">
    <p id="row-count"></p>
    <div class="card">
      <table id="channels-table">
        <thead><tr><th>Source</th><th>Channel name</th><th>Stream URL</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <script>
      function filterRows() {
        const q = document.getElementById('search-box').value.toLowerCase();
        const rows = document.querySelectorAll('#channels-table tbody tr');
        let visible = 0;
        rows.forEach((row) => {
          const match = row.textContent.toLowerCase().includes(q);
          row.style.display = match ? '' : 'none';
          if (match) visible++;
        });
        document.getElementById('row-count').textContent = visible + ' of ' + rows.length + ' channels shown';
      }
      filterRows();
    </script>
  `,
    '/iptv-channels'
  );
}

function liveStatusBadge(row) {
  if (row.status === 'ended') {
    return `<span class="dot dot-dead" title="Ended ${escapeHtml(row.endedAt || '')}"></span>Ended`;
  }
  return `<span class="dot dot-ok" title="Live since ${escapeHtml(row.firstSeenAt || '')}"></span>Live`;
}

function renderLive(state) {
  const rows = state.liveRows || [];

  const tableRows = rows
    .map((r) => {
      const { date, time } = formatBeijing(r.matchDateUTC);
      const channelItems = (r.channels || [])
        .map((ch) => {
          if (ch.type === 'other') {
            return `<li><span class="badge badge-none">other source (not shown)</span></li>`;
          }
          const link = `<a href="${escapeHtml(ch.url)}" target="_blank" rel="noopener">${escapeHtml(ch.channelName)}</a>`;
          return `<li>${link}<br><span class="muted">${escapeHtml(ch.title || '')}</span></li>`;
        })
        .join('');
      return `<tr>
        <td>${escapeHtml(date)}</td>
        <td>${escapeHtml(time)}</td>
        <td>${escapeHtml(r.matchName)}</td>
        <td>${escapeHtml(r.league)}</td>
        <td>${escapeHtml(r.sportType || '')}</td>
        <td>${liveStatusBadge(r)}</td>
        <td><ul class="channel-list">${channelItems || '<li class="no-url">—</li>'}</ul></td>
      </tr>`;
    })
    .join('');

  return layout(
    'iss-railway live now',
    `
    <h1>Live now</h1>
    <p class="muted">Currently-live games from the configured live-streaming source, refreshed on demand from the <a href="/">dashboard</a>. This is "what's live right now," separate from the scheduled fixtures on <a href="/browse">Browse all</a>. A game stays visible marked "Ended" for a few hours after it drops off the source's live list, then disappears — also exported at <a href="/live.csv">live.csv</a> / <a href="/live.json">live.json</a>, same column format as fixtures.csv.</p>
    <p class="muted">Every YouTube link found is shown as embeddable. Non-YouTube sources are counted but intentionally never resolved to a URL.</p>
    <div class="card">
      ${
        rows.length
          ? `<table><tr><th>Date</th><th>Time</th><th>Match</th><th>League</th><th>Type</th><th>Status</th><th>Sources</th></tr>${tableRows}</table>`
          : '<p class="muted">No live games fetched yet — click "Fetch live streams now" on the dashboard.</p>'
      }
    </div>
  `,
    '/live'
  );
}

function renderUsers(getAllUsers, flash) {
  const users = (getAllUsers ? getAllUsers() : []).slice().sort((a, b) => a.username.localeCompare(b.username));
  const rows = users
    .map(
      (u) => `<tr>
    <td>${escapeHtml(u.username)}</td>
    <td><span class="badge badge-${u.role}">${escapeHtml(u.role)}</span></td>
    <td class="muted">${escapeHtml(u.updatedAt || u.createdAt || '')}</td>
    <td>
      <form class="inline-form" method="POST" action="/api/users/delete" onsubmit="return confirm('Delete ${escapeHtml(u.username)}?');">
        <input type="hidden" name="username" value="${escapeHtml(u.username)}">
        <button type="submit" class="secondary">Delete</button>
      </form>
    </td>
  </tr>`
    )
    .join('');

  return layout(
    'iss-railway users',
    `
    <h1>Users</h1>
    ${flash === 'saved' ? '<p class="status-ok">Saved.</p>' : ''}
    ${flash === 'deleted' ? '<p class="status-ok">Deleted.</p>' : ''}
    ${flash && flash.startsWith('error:') ? `<p class="status-err">${escapeHtml(flash.slice(6))}</p>` : ''}
    <div class="card">
      ${
        users.length
          ? `<table><tr><th>Username</th><th>Role</th><th>Updated</th><th></th></tr>${rows}</table>`
          : '<p class="muted">No accounts yet.</p>'
      }
    </div>
    <div class="card">
      <strong>Add account / change password</strong>
      <p class="muted">To change the admin username: add a new admin account with the new username below, confirm you can log in with it, then delete the old one. Submitting an existing username here replaces its password (and role, if changed) instead of creating a duplicate — leave password blank to keep it unchanged.</p>
      <form method="POST" action="/api/users">
        <label for="username">Username</label>
        <input type="text" id="username" name="username" required>
        <label for="password">Password (leave blank to keep existing, when editing)</label>
        <input type="password" id="password" name="password">
        <label for="role">Role</label>
        <select id="role" name="role">
          <option value="viewer">viewer — /browse only</option>
          <option value="admin">admin — full access</option>
        </select>
        <button type="submit">Save account</button>
      </form>
    </div>
  `,
    '/users'
  );
}

function renderYouTubeChannels(getAllYouTubeChannels) {
  const channels = getAllYouTubeChannels ? getAllYouTubeChannels() : {};
  const entries = Object.entries(channels).sort((a, b) => (a[1].channelName || '').localeCompare(b[1].channelName || ''));

  const rows = entries
    .map(([url, info]) => {
      const badgeClass = `badge-${info.status || 'pending'}`;
      return `<tr>
        <td><a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(info.channelName || url)}</a></td>
        <td><span class="badge ${badgeClass}">${escapeHtml(info.status || 'pending')}</span></td>
        <td class="muted">${escapeHtml(info.exampleTitle || '')}</td>
        <td>
          <form class="inline-form" method="POST" action="/api/youtube-channel">
            <input type="hidden" name="channelUrl" value="${escapeHtml(url)}">
            <button type="submit" name="status" value="approved">Approve</button>
            <button type="submit" name="status" value="rejected" class="secondary">Reject</button>
          </form>
        </td>
      </tr>`;
    })
    .join('');

  return layout(
    'iss-railway youtube channels',
    `
    <h1>YouTube channels</h1>
    <p class="muted">Every YouTube channel the live-streaming source has surfaced a video from. Approve/reject here is informational only — it doesn't gate what shows up in live.csv/live.json, every discovered video is included as soon as it's found. Verified live via <a href="https://www.youtube.com/oembed" target="_blank" rel="noopener">YouTube's own oEmbed endpoint</a> — this confirms who uploaded a video, never whether they're authorized to broadcast the content.</p>
    <div class="card">
      ${
        entries.length
          ? `<table><tr><th>Channel</th><th>Status</th><th>Example video seen</th><th>Action</th></tr>${rows}</table>`
          : '<p class="muted">No channels seen yet — fetch live streams from the dashboard first.</p>'
      }
    </div>
  `,
    '/youtube-channels'
  );
}

function renderLeagues(state, getLeagueOverrides) {
  const overrides = getLeagueOverrides ? getLeagueOverrides() : {};
  const rawNames = new Set();
  for (const r of state.lastRows || []) {
    if (r.rawLeague) rawNames.add(r.rawLeague);
  }

  const rows = [...rawNames]
    .sort()
    .map((raw) => {
      const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
      const current = overrides[key];
      // Find what it currently resolves to by checking a live row (covers the seed-table case too)
      const example = (state.lastRows || []).find((r) => r.rawLeague === raw);
      const resolvesTo = example ? example.league : raw;
      return `<tr>
        <td>${escapeHtml(raw)}</td>
        <td>${escapeHtml(resolvesTo)}${current ? ' <span class="badge badge-manual">override</span>' : ''}</td>
        <td>
          <form class="inline-form" method="POST" action="/api/league-alias">
            <input type="hidden" name="rawName" value="${escapeHtml(raw)}">
            <input type="text" name="canonicalName" value="${escapeHtml(resolvesTo)}" placeholder="Canonical name">
            <button type="submit">Save</button>
          </form>
        </td>
      </tr>`;
    })
    .join('');

  return layout(
    'iss-railway leagues',
    `
    <h1>League grouping</h1>
    <p class="muted">Different sources word the same league differently (e.g. SportsDB's "English Premier League" vs wheresthematch's "Premier League"). Set the canonical name each raw name should resolve to — it applies immediately to the current dataset and persists for future runs.</p>
    <div class="card">
      ${
        rows.length
          ? `<table><tr><th>Raw league name</th><th>Currently resolves to</th><th>Set canonical name</th></tr>${rows}</table>`
          : '<p class="muted">No fixtures yet — run the pipeline first.</p>'
      }
    </div>
  `,
    '/leagues'
  );
}

function renderManualChannels(state, getManualChannelsAllFn, playlistsApi = {}, message = '') {
  const rows = state.lastRows || [];
  const store = getManualChannelsAllFn ? getManualChannelsAllFn() : {};
  const playlists = playlistsApi.getPlaylists ? playlistsApi.getPlaylists() : [];
  const playlistStatus = playlistsApi.getUserPlaylistStatus || (() => null);
  const rules = playlistsApi.getRules ? playlistsApi.getRules() : [];
  const sportNames = [...new Set(rows.map((r) => r.sportType).filter(Boolean))].sort();

  // Stream = the sites' video player plays it (HLS etc.); Embed = a web page the sites show in an
  // iframe. Auto: a pasted <iframe> tag is an embed, anything else a stream.
  const typeSelect =
    '<select name="type" title="Stream: played by the video player. Embed: a web page shown in an iframe."><option value="">Auto</option><option value="stream">Stream</option><option value="embed">Embed (iframe)</option></select>';
  const urlPlaceholder = 'Stream URL (.m3u8 etc.), embed page URL, or pasted &lt;iframe&gt; code';

  // Distinct channel names that no playlist matched, with how many games
  // list them — a channel used by 40 games is worth fixing before one used
  // by 1. Names that already have a manual entry have sources by now, so
  // they naturally fall out of this list.
  const unmatched = new Map();
  for (const r of rows) {
    for (const ch of r.channels || []) {
      if ((ch.sources || []).length) continue;
      const key = manualChannels.channelKey(ch.name);
      if (!key) continue;
      const entry = unmatched.get(key) || { name: ch.name, games: 0 };
      entry.games += 1;
      unmatched.set(key, entry);
    }
  }

  const unmatchedRows = [...unmatched.values()]
    .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name))
    .map(
      (c) => `<tr>
        <td>${escapeHtml(c.name)}</td>
        <td>${c.games}</td>
        <td>
          <form class="inline-form" method="POST" action="/api/manual-channel">
            <input type="hidden" name="name" value="${escapeHtml(c.name)}">
            <input type="text" name="url" placeholder="${urlPlaceholder}" required>
            ${typeSelect}
            <button type="submit">Add</button>
          </form>
        </td>
      </tr>`
    )
    .join('');

  const manualRows = Object.values(store)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => {
      const urlItems = entry.urls
        .map((url, index) => {
          const embed = (entry.embed || []).includes(url);
          return `<li>
            <span class="badge ${embed ? 'badge-manual' : 'badge-auto'}">${embed ? 'embed' : 'stream'}</span>
            <a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(url)}</a>
            <form class="inline-form" method="POST" action="/api/manual-channel/remove" style="display:inline">
              <input type="hidden" name="name" value="${escapeHtml(entry.name)}">
              <input type="hidden" name="index" value="${index}">
              <button type="submit" class="secondary">Remove</button>
            </form>
          </li>`;
        })
        .join('');
      return `<tr>
        <td>${escapeHtml(entry.name)}</td>
        <td><ul class="source-list" style="margin-left:0">${urlItems}</ul></td>
        <td>
          <form class="inline-form" method="POST" action="/api/manual-channel">
            <input type="hidden" name="name" value="${escapeHtml(entry.name)}">
            <input type="text" name="url" placeholder="Add another source" required>
            ${typeSelect}
            <button type="submit">Add</button>
          </form>
        </td>
      </tr>`;
    })
    .join('');

  const playlistRows = playlists
    .map((p) => {
      const st = playlistStatus(p.url);
      const state = st
        ? st.error
          ? `<span style="color:#fca5a5">${escapeHtml(st.error)}</span>${st.at ? ` (last good read ${escapeHtml(st.at.slice(0, 16).replace('T', ' '))} UTC)` : ''}`
          : `${st.count} channels, read ${escapeHtml(st.at.slice(0, 16).replace('T', ' '))} UTC`
        : '<span class="muted">not read yet</span>';
      return `<tr>
        <td>${p.label ? `<strong>${escapeHtml(p.label)}</strong><br>` : ''}${p.file ? '<span class="badge badge-auto">file</span>' : `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">${escapeHtml(p.url)}</a>`}</td>
        <td>${state}</td>
        <td>
          <form class="inline-form" method="POST" action="/api/manual-playlist/remove">
            <input type="hidden" name="url" value="${escapeHtml(p.url)}">
            <button type="submit" class="secondary">Remove</button>
          </form>
        </td>
      </tr>`;
    })
    .join('');

  const playlistOptions = playlists.map((p) => `<option value="${escapeHtml(p.url)}">${escapeHtml(p.label || p.url)}</option>`).join('');
  const ruleRows = rules
    .map((r) => {
      const when = [r.when.league && `league contains “${r.when.league}”`, r.when.sport && `sport is ${r.when.sport}`, r.when.text && `game name contains “${r.when.text}”`].filter(Boolean).join(' and ');
      const pl = r.playlist ? playlists.find((p) => p.url === r.playlist.ref) : null;
      const what = [
        ...r.sources.map((s) => `<span class="badge ${s.type === 'embed' ? 'badge-manual' : 'badge-auto'}">${s.type}</span> <a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.url)}</a>`),
        r.playlist ? `playlist <strong>${escapeHtml(pl ? pl.label || pl.url : r.playlist.ref)}</strong>${r.playlist.filter ? ` (only entries with “${escapeHtml(r.playlist.filter)}”)` : ''}, up to ${r.playlist.limit} per game` : '',
      ].filter(Boolean).join('<br>');
      return `<tr>
        <td><strong>${escapeHtml(r.channel)}</strong></td>
        <td>${escapeHtml(when)}</td>
        <td>${what}</td>
        <td>
          <form class="inline-form" method="POST" action="/api/manual-rule/remove">
            <input type="hidden" name="id" value="${escapeHtml(r.id)}">
            <button type="submit" class="secondary">Remove</button>
          </form>
        </td>
      </tr>`;
    })
    .join('');

  return layout(
    'iss-railway manual channels',
    `
    <h1>Manual channels</h1>
    <p class="muted">Channels you define yourself: a channel name plus where its picture comes from. A channel applies to every game listing that name — now and in future runs — and its sources go first. A source is a <strong>stream</strong> (a video link such as .m3u8, played by the sites' video player), an <strong>embed</strong> (a web page the sites show in an iframe; the feed takes its screenshot), or — in a <strong>remote playlist</strong> — every channel of an M3U/M3U8 file. All of it can also be sent as JSON (bottom of this page).</p>
    ${message ? `<div class="card" style="border-left:4px solid var(--accent)">${escapeHtml(message)}</div>` : ''}
    <div class="card">
      <strong>Add a channel</strong>
      <p class="muted">The name must be the one the games list (see the first table below), or any name you want to add ahead of time.</p>
      <form class="inline-form" method="POST" action="/api/manual-channel">
        <input type="text" name="name" placeholder="Channel name (e.g. WST Play)" required>
        <input type="text" name="url" placeholder="${urlPlaceholder}" required>
        ${typeSelect}
        <button type="submit">Add</button>
      </form>
    </div>
    <div class="card">
      <strong>Channels with no IPTV match</strong>
      ${
        unmatchedRows
          ? `<table><tr><th>Channel</th><th>Games</th><th>Add a source</th></tr>${unmatchedRows}</table>`
          : '<p class="muted">None right now — every reported channel has at least one stream.</p>'
      }
    </div>
    <div class="card">
      <strong>Manually added channels</strong>
      ${
        manualRows
          ? `<table><tr><th>Channel</th><th>Sources</th><th></th></tr>${manualRows}</table>`
          : '<p class="muted">None added yet.</p>'
      }
    </div>
    <div class="card">
      <strong>Remote playlists (M3U / M3U8 files)</strong>
      <p class="muted">A link to a playlist file. Its entries are matched to channel names the same way iptv-org's are, and the file is read again every 30 minutes, so changing tokens and added channels follow it.</p>
      <form class="inline-form" method="POST" action="/api/manual-playlist">
        <input type="text" name="url" placeholder="https://example.com/channels.m3u8" required>
        <input type="text" name="label" placeholder="Label (optional)">
        <button type="submit">Add playlist</button>
      </form>
      <p class="muted" style="margin-top:.8rem"><strong>Or a playlist file</strong> — the file's text, in the usual format:</p>
      <pre class="muted" style="margin:.2rem 0 .6rem;font-size:.75rem;white-space:pre-wrap">#EXTINF:-1 tvg-chno="2" tvg-id="ABC.News.Live.us2" tvg-name="ABC News Live" tvg-logo="https://…/logo.png" group-title="TV",ABC News Live
https://domain.com/video.m3u8</pre>
      <form id="playlist-file-form">
        <input type="file" id="playlist-file" accept=".m3u,.m3u8,.txt,text/plain,audio/x-mpegurl,application/vnd.apple.mpegurl">
        <input type="text" id="playlist-file-label" placeholder="Label (optional)" style="margin:.3rem 0">
        <textarea id="playlist-file-text" rows="5" style="width:100%;font-family:monospace;font-size:.8rem" placeholder="Choose a file above, or paste its text here (up to 5 MB)"></textarea>
        <button type="submit">Add playlist file</button> <span id="playlist-file-note" class="muted"></span>
      </form>
      ${
        playlistRows
          ? `<table><tr><th>Playlist</th><th>Last read</th><th></th></tr>${playlistRows}</table>
             <form class="inline-form" method="POST" action="/api/manual-playlist/refresh" style="margin-top:.6rem"><button type="submit" class="secondary">Read all links again now</button></form>`
          : '<p class="muted">None added yet.</p>'
      }
    </div>
    <div class="card">
      <strong>Rules — sources for every game that fits</strong>
      <p class="muted">Not tied to a channel name: say which games (a league, a sport, or a word in the game name — all you fill in must fit), what the games should call the channel, and where its picture comes from: one link or embed, and/or a playlist added above (optionally only the entries whose name or group contains some words, separated by commas, e.g. <code>NFL, football</code>). The channel is added to every fitting game. Example: league <code>NFL</code> → channel <code>NFL Network</code> → your m3u8.</p>
      <form method="POST" action="/api/manual-rule">
        <div class="inline-form" style="margin-bottom:.4rem">
          <input type="text" name="channel" placeholder="Channel name the games show (e.g. NFL Network)" required>
          <input type="text" name="league" placeholder="League contains (e.g. NFL)">
          <input type="text" name="sport" list="rule-sports" placeholder="Sport is (e.g. American Football)">
          <input type="text" name="text" placeholder="Game name contains (e.g. Packers)">
          <datalist id="rule-sports">${sportNames.map((n) => `<option value="${escapeHtml(n)}">`).join('')}</datalist>
        </div>
        <div class="inline-form">
          <input type="text" name="url" placeholder="A link: ${urlPlaceholder}">
          ${typeSelect}
          <select name="playlist" title="Use the entries of one of the playlists above"><option value="">No playlist</option>${playlistOptions}</select>
          <input type="text" name="filter" placeholder="Only entries with… (NFL, football)">
          <input type="text" name="limit" placeholder="Entries per game (5)" style="max-width:9rem">
          <button type="submit">Add rule</button>
        </div>
      </form>
      ${ruleRows ? `<table><tr><th>Channel</th><th>Games</th><th>Sources</th><th></th></tr>${ruleRows}</table>` : '<p class="muted">No rules yet.</p>'}
    </div>
    <div class="card">
      <strong>JSON</strong>
      <p class="muted"><a href="/api/manual-channels" style="color:#93c5fd">Download the current list as JSON</a>. Paste JSON in the same shape below to add to it (tick the box to replace everything instead). Each source is a URL, a pasted &lt;iframe&gt; tag, or <code>{"url": "...", "type": "stream" | "embed"}</code>.</p>
      <form method="POST" action="/api/manual-channels/import">
        <textarea name="json" rows="9" style="width:100%;font-family:monospace;font-size:.8rem" placeholder='{
  "playlists": [ { "url": "https://example.com/channels.m3u8", "label": "My list" } ],
  "channels": [
    { "name": "WST Play", "sources": [ "https://example.com/wst.m3u8" ] },
    { "name": "Federation TV", "sources": [ { "url": "https://player.example.org/embed/1", "type": "embed" } ] }
  ]
}' required></textarea>
        <label class="muted" style="display:block;margin:.4rem 0"><input type="checkbox" name="replace" value="1"> Replace the whole list (channels, and playlists when the JSON has them)</label>
        <button type="submit">Import JSON</button>
      </form>
      <p class="muted" style="margin-top:.6rem">From a script: <code>curl -u admin:PASSWORD -X POST -H "Content-Type: application/json" --data @channels.json https://&lt;this service&gt;/api/manual-channels</code> (add <code>?replace=1</code> to replace).</p>
    </div>
    <script>
    (function () {
      var form = document.getElementById('playlist-file-form');
      var fileInput = document.getElementById('playlist-file');
      var text = document.getElementById('playlist-file-text');
      var label = document.getElementById('playlist-file-label');
      var note = document.getElementById('playlist-file-note');
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        if (f.size > 5 * 1024 * 1024) { note.textContent = 'That file is larger than 5 MB.'; return; }
        if (!label.value) label.value = f.name.replace(/[.][^.]+$/, '');
        var r = new FileReader();
        r.onload = function () { text.value = String(r.result || ''); note.textContent = f.name + ' read (' + Math.round(f.size / 1024) + ' KB). Click Add playlist file.'; };
        r.readAsText(f);
      });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!text.value.trim()) { note.textContent = 'Choose a file or paste its text first.'; return; }
        note.textContent = 'Adding...';
        fetch('/api/manual-playlist/file', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: label.value, content: text.value }) })
          .then(function (res) { return res.json().then(function (j) { return { ok: res.ok, j: j }; }); })
          .then(function (r) {
            if (!r.ok) { note.textContent = 'Not added: ' + (r.j.error || 'error'); return; }
            try { sessionStorage.setItem('mcMsg', 'Playlist file added - ' + r.j.count + ' channels read'); } catch (e) {}
            location.reload();
          })
          .catch(function (err) { note.textContent = 'Not added: ' + err.message; });
      });
      try { var m = sessionStorage.getItem('mcMsg'); if (m) { sessionStorage.removeItem('mcMsg'); note.textContent = m; } } catch (e) {}
    })();
    </script>
  `,
    '/manual-channels'
  );
}

function translationRow(text, cache) {
  const entry = cache[text];
  const badge = entry
    ? `<span class="badge ${entry.source === 'manual' ? 'badge-manual' : 'badge-auto'}">${entry.source}</span>`
    : '<span class="badge badge-none">untranslated</span>';
  return `<tr>
    <td>${escapeHtml(text)}</td>
    <td>${badge}</td>
    <td>
      <form class="inline-form" method="POST" action="/api/translation">
        <input type="hidden" name="text" value="${escapeHtml(text)}">
        <input type="text" name="zh" value="${escapeHtml(entry ? entry.zh : '')}" placeholder="Simplified Chinese">
        <button type="submit">Save</button>
      </form>
    </td>
  </tr>`;
}

function translationCard(title, names, cache) {
  const rows = [...names].sort().map((text) => translationRow(text, cache)).join('');
  return `<div class="card">
    <strong>${escapeHtml(title)}</strong>
    ${
      names.size
        ? `<table><tr><th>Original</th><th>Source</th><th>Simplified Chinese</th></tr>${rows}</table>`
        : '<p class="muted">No fixtures yet — run the pipeline first.</p>'
    }
  </div>`;
}

function renderTranslations(state, getAllTranslations) {
  const cache = getAllTranslations ? getAllTranslations() : {};
  const leagueNames = new Set();
  const teamNames = new Set();
  for (const r of state.lastRows || []) {
    if (r.league) leagueNames.add(r.league);
    if (r.homeTeam) teamNames.add(r.homeTeam);
    if (r.awayTeam) teamNames.add(r.awayTeam);
  }

  return layout(
    'iss-railway translations',
    `
    <h1>Translations</h1>
    <p class="muted">League and team names, Simplified Chinese. New names are translated automatically after every pipeline run; saving here sets a manual override that always wins and is never overwritten by auto-translation.</p>
    ${translationCard('Leagues', leagueNames, cache)}
    ${translationCard('Teams', teamNames, cache)}
  `,
    '/translations'
  );
}

function renderSettings(config, saved, relayFlash = '') {
  const relayOn = config.relayEnabled;
  const relayReady = relay.isRelayConfigured();
  const relayMsg = {
    on: '<p class="status-ok">Relay turned on.</p>',
    off: '<p class="status-ok">Relay turned off.</p>',
    missing: '<p class="status-err">Cannot turn the relay on: RELAY_SECRET and RELAY_INTERNAL_URL/RELAY_URL must be set on this service first.</p>',
  }[relayFlash] || '';
  return layout(
    'iss-railway settings',
    `
    <h1>Settings</h1>
    ${saved ? '<p class="status-ok">Saved. Changes apply immediately; next scheduled run (or "Run now") will use them.</p>' : ''}
    ${relayMsg}
    <div class="card">
      <form method="POST" action="/settings/relay">
        <strong>Relay proxy:</strong> ${relayOn ? '<span class="status-ok">ON</span>' : '<span class="status-err">OFF</span>'}
        <span class="muted">— stream playback and thumbnails on /browse through the Relay service. Off = /api/relay/* answer 503, no previews or players are shown, and the app starts without RELAY_SECRET.${relayReady ? '' : ' RELAY_SECRET / relay URL not set on this service yet.'}</span>
        <input type="hidden" name="enabled" value="${relayOn ? 'false' : 'true'}">
        <button type="submit">${relayOn ? 'Turn relay off' : 'Turn relay on'}</button>
      </form>
    </div>
    <div class="card">
      <form method="POST" action="/settings">
        <label for="apiKey">TheSportsDB API key</label>
        <input type="text" id="apiKey" name="apiKey" value="${escapeHtml(config.apiKey)}">

        <label for="leagueIds">League IDs (comma-separated)</label>
        <input type="text" id="leagueIds" name="leagueIds" value="${escapeHtml(config.leagueIds.join(','))}">

        <label for="playlistUrl">iptv-org playlist URL</label>
        <input type="text" id="playlistUrl" name="playlistUrl" value="${escapeHtml(config.playlistUrl)}">

        <label for="doms9PlaylistUrl">doms9/iptv playlist URL (prioritized over iptv-org, blank = disabled)</label>
        <input type="text" id="doms9PlaylistUrl" name="doms9PlaylistUrl" value="${escapeHtml(config.doms9PlaylistUrl)}">

        <label for="cronExpr">Cron schedule</label>
        <input type="text" id="cronExpr" name="cronExpr" value="${escapeHtml(config.cronExpr)}">

        <label for="sourceCheckCronExpr">Source check schedule (cron, blank = only after pipeline runs / on demand)</label>
        <input type="text" id="sourceCheckCronExpr" name="sourceCheckCronExpr" value="${escapeHtml(config.sourceCheckCronExpr || '')}" placeholder="*/3 * * * *">

        <label for="wtmDays">wheresthematch.com lookahead (days)</label>
        <input type="text" id="wtmDays" name="wtmDays" value="${escapeHtml(config.wtmDays)}">

        <label for="livesportsontvLeagues">livesportsontv.com leagues (comma-separated slugs, blank = disabled)</label>
        <input type="text" id="livesportsontvLeagues" name="livesportsontvLeagues" value="${escapeHtml((config.livesportsontvLeagues || []).join(','))}" placeholder="e.g. nfl,nba,mlb,nhl,mls">

        <label for="liveTvDomain">Live streaming source domain (blank = feature disabled)</label>
        <input type="text" id="liveTvDomain" name="liveTvDomain" value="${escapeHtml(config.liveTvDomain || '')}" placeholder="e.g. http://example.com">

        <button type="submit">Save settings</button>
      </form>
    </div>
    <p class="muted">Settings saved here apply immediately and persist in the data dir (across redeploys when a
    volume is attached). A field left at its environment-variable value keeps following that variable.</p>
  `,
    '/settings'
  );
}

function createServer({
  getState,
  runOnce,
  rescheduleCron,
  runSourceCheck,
  getSourceStatus,
  runTranslate,
  getAllTranslations,
  setManualTranslation,
  getLeagueOverrides,
  setLeagueAlias,
  getManualChannelsAll,
  addManualChannel,
  removeManualChannel,
  // JSON import/export and remote playlists of /manual-channels; plain defaults for tests
  importManualChannels = async (input, opts) => manualChannels.importManualChannels(input, opts),
  exportManualChannels = () => manualChannels.exportManualChannels(),
  getPlaylists = () => [],
  getUserPlaylistStatus = () => null,
  addPlaylist = async () => ({ error: 'playlists are not available' }),
  removePlaylist = () => false,
  refreshPlaylists = async () => false,
  addPlaylistFile = async () => ({ error: 'playlists are not available' }),
  getRules = () => [],
  addRule = () => ({ error: 'rules are not available' }),
  removeRule = () => false,
  runScreenshots,
  getScreenshot,
  getAllScreenshots,
  runLiveTvFetch,
  getAllYouTubeChannels,
  setChannelStatus,
  getPlaylistStatus,
  // url => true for sources that must never go through the relay.
  isRelayExcluded = () => false,
  // Daily source health report (sourceReport.js); inert defaults for tests.
  sourceReport = { getReports: () => [], getSchedule: () => ({}), isRunning: () => false, runReport: async () => {} },
}) {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  // Public like fixtures.json/fixtures.csv — the exports link here.
  app.use('/screenshots', express.static(dataPath('screenshots'), { maxAge: '1m' }));
  // Team and competition crests: bundled with the app (assets/crests), public and cacheable. The
  // plugins fetch each one once and serve their own copy.
  app.use('/crests', express.static(require('./crests').DIR, { maxAge: '7d', index: false }));

  // Every source URL currently in play, from BOTH raw (never-enriched)
  // states — /go's allowlist, so it can't be used to redirect somewhere
  // this app never actually matched.
  function knownSourceUrls(state) {
    const urls = new Set();
    for (const rows of [state.lastRows, state.liveRowsNormalized]) {
      for (const r of rows || []) {
        for (const ch of r.channels || []) {
          for (const url of ch.sources || []) urls.add(url);
        }
      }
    }
    return urls;
  }

  // Screenshot links are always absolute — configured public URL, else
  // the address this request came in on — so they're pullable as-is.
  const enrichExport = (rows, req) => {
    const full = sourceChecks.enrichRowsWithSourceStatus(rows, getSourceStatus, {
      getScreenshot,
      publicBaseUrl: getConfig().publicBaseUrl || `${req.protocol}://${req.get('host')}`,
    });
    return req.query.lite ? liteRows(full) : full;
  };

  // ?lite=1: what a schedule site's table needs and nothing else - each channel keeps its name,
  // its links and which of them work; screenshots, GIFs and the per-source check details (over half
  // of the feed) are left out. Schedule sites are handed this address by the hub, so the download
  // from a slow or far-away server is less than half the size.
  function liteRows(rows) {
    return rows.map((r) => ({
      ...r,
      channels: (r.channels || []).map((c) => ({ name: c.name, sources: c.sources, sourceWorking: c.sourceWorking, sourceEmbed: c.sourceEmbed })),
    }));
  }

  // Relay: { ok, ffmpeg } only — never its URL or secret.
  app.get('/health', async (req, res) =>
    res.json({
      ok: true,
      persistentData: IS_PERSISTENT,
      relay: getConfig().relayEnabled ? { enabled: true, ...(await relay.relayHealth()) } : { enabled: false },
    })
  );

  // A source may go through the relay only if this app actually matched it
  // and it isn't excluded (see index.js).
  const isRelayEnabled = () => getConfig().relayEnabled;
  async function shouldRelay(target, resolvedUrl) {
    if (!isRelayEnabled() || !relay.isRelayConfigured() || isRelayExcluded(target)) return false;
    if (!relay.validateTarget(resolvedUrl)) return false;
    return (await relay.relayHealth()).ok;
  }
  const isRelayable = (url) => {
    if (!isRelayEnabled() || !relay.validateTarget(url) || isRelayExcluded(url)) return false;
    return knownSourceUrls(getState()).has(url);
  };
  mountRelayRoutes(app, { requireAuth, isRelayable, isEnabled: isRelayEnabled });
  // WordPress sites running the Zhibo Streaming Table plugin: settings, check-ins, updates
  mountHubRoutes(app, { requireAuth, layout, escapeHtml, getConfig });
  mountSourceReportRoutes(app, { requireAuth, layout, escapeHtml, ...sourceReport });

  // Live, click-time redirect to wherever a source URL currently points.
  // Exports embed THIS link instead of a raw CDN URL — periodic source
  // checks are still only ever as fresh as the last check (every 3 min by
  // default), so a per-session CDN token can rotate in the gap between a
  // check and whenever someone actually opens the link. This resolves the
  // redirect chain fresh at the moment it's clicked, closing that gap
  // entirely instead of just shrinking it. `u` must be a source URL this
  // app actually knows about (current fixtures/live rows) — otherwise this
  // would be an open redirect to anywhere. CORS-open (allowAnyOrigin) so
  // hls.js on other sites can follow it.
  app.get('/go', allowAnyOrigin, async (req, res) => {
    // A URL handed out in the current rows, or recently (cached feeds, open
    // pages) — followed to whatever replaced it (doms9 token swaps). Never
    // a URL this app didn't hand out itself: no open redirect.
    const target = sourceHistory.resolve(req.query.u, knownSourceUrls(getState()));
    if (!target) return res.status(404).send('Unknown source URL');
    const result = await sourceChecks.resolveNow(target);
    if (result.dangerous) return res.status(403).send('Blocked: this source looks like an executable/installer, not a stream or page.');
    if (!result.ok) return res.status(502).send('Source is currently unreachable');
    // Through the relay when possible: wrap the FRESHLY resolved address
    // (tokens expire, the stored one may be stale) in this app's own
    // proxy, signed, so the browser never sees the relay or its secret.
    // No login: these are the links public sites (WordPress via
    // fixtures.json) hand their visitors. Anything else — relay off or
    // failing health, an excluded (doms9) source, a resolved address that
    // isn't a relay-supported type — keeps the plain redirect.
    if (await shouldRelay(target, result.url)) {
      return res.redirect(302, relay.localStreamPath(result.url));
    }
    res.redirect(302, result.url);
  });

  app.get('/', requireAuth('admin'), (req, res) => {
    res.send(renderDashboard(getState(), getConfig(), getPlaylistStatus));
  });

  app.get('/browse', requireAuth('viewer'), (req, res) => {
    const tz = req.query.tz === 'jerusalem' ? 'jerusalem' : 'beijing';
    res.send(renderBrowse(getState(), getSourceStatus, tz, getScreenshot, isRelayable));
  });

  app.post('/api/screenshots', requireAuth('admin'), (req, res) => {
    runScreenshots().catch((err) => console.error('[screenshots]', err.message));
    res.redirect('/');
  });

  // Source URL -> { image, gif, capturedAt, ok, error, gifError } for
  // everything in the latest pass. Public like the exports (they already
  // link the images).
  app.get('/screenshots.json', (req, res) => {
    const base = getConfig().publicBaseUrl || `${req.protocol}://${req.get('host')}`;
    const index = getAllScreenshots ? getAllScreenshots() : {};
    const out = {};
    for (const [url, s] of Object.entries(index)) {
      out[url] = {
        image: s.ok && s.file ? `${base}/screenshots/${s.file}` : null,
        gif: s.gifOk && s.gifFile ? `${base}/screenshots/${s.gifFile}` : null,
        relayThumb: s.relayThumbFile ? `${base}/screenshots/${s.relayThumbFile}` : null,
        capturedAt: s.capturedAt,
        ok: s.ok,
        error: s.error || null,
        gifError: s.gifError || null,
      };
    }
    res.json(out);
  });

  // Every current capture in one archive, plus the index, for pulling
  // them off the server in one click.
  app.get('/screenshots.zip', requireAuth('admin'), (req, res) => {
    const dir = dataPath('screenshots');
    const index = getAllScreenshots ? getAllScreenshots() : {};
    const files = [];
    for (const [url, s] of Object.entries(index)) {
      if (s.ok && s.file && fs.existsSync(path.join(dir, s.file))) {
        files.push({ name: s.file, data: fs.readFileSync(path.join(dir, s.file)), mtime: new Date(s.capturedAt) });
      }
      if (s.gifOk && s.gifFile && fs.existsSync(path.join(dir, s.gifFile))) {
        files.push({ name: s.gifFile, data: fs.readFileSync(path.join(dir, s.gifFile)), mtime: new Date(s.capturedAt) });
      }
    }
    files.push({ name: 'index.json', data: Buffer.from(JSON.stringify(index, null, 2)), mtime: new Date() });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="screenshots-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.zip"`);
    res.send(buildZip(files));
  });

  app.get('/iptv-channels', requireAuth('admin'), async (req, res) => {
    const { playlistUrl, doms9PlaylistUrl } = getConfig();
    const sources = [
      doms9PlaylistUrl ? { label: 'doms9/iptv', url: doms9PlaylistUrl } : null,
      { label: 'iptv-org', url: playlistUrl },
    ].filter(Boolean);
    try {
      const playlists = await Promise.all(
        sources.map(async (s) => ({ source: s.label, channels: await iptv.getPlaylist(s.url, { force: true }) }))
      );
      const taggedPlaylist = playlists.flatMap((p) => p.channels.map((c) => ({ ...c, source: p.source })));
      res.send(renderChannels(taggedPlaylist, sources));
    } catch (err) {
      res.status(502).send(`Failed to fetch the live playlist: ${escapeHtml(err.message)}`);
    }
  });

  app.post('/api/check-sources', requireAuth('admin'), (req, res) => {
    // Fire-and-forget: the check can take minutes for hundreds of URLs, so
    // don't block the response on it. Progress shows up on the dashboard.
    runSourceCheck(req.body.force === '1').catch((err) => console.error('[sourceChecks]', err.message));
    res.redirect('/');
  });

  app.post('/api/translate-names', requireAuth('admin'), (req, res) => {
    runTranslate().catch((err) => console.error('[translate]', err.message));
    res.redirect('/');
  });

  app.get('/leagues', requireAuth('admin'), (req, res) => {
    res.send(renderLeagues(getState(), getLeagueOverrides));
  });

  app.post('/api/league-alias', requireAuth('admin'), (req, res) => {
    const { rawName, canonicalName } = req.body;
    setLeagueAlias(rawName, canonicalName);
    res.redirect('/leagues');
  });

  app.get('/manual-channels', requireAuth('admin'), (req, res) => {
    res.send(renderManualChannels(getState(), getManualChannelsAll, manualUi()));
  });

  // What the manual channels page needs besides the channels: playlists (and how each was read) and rules
  const manualUi = () => ({ getPlaylists, getUserPlaylistStatus, getRules });

  // A refused entry (bad link, embed over http...) is shown on the page instead of vanishing
  app.post('/api/manual-channel', requireAuth('admin'), (req, res) => {
    const { name, url, type } = req.body;
    const result = addManualChannel(name, url, { type });
    if (result && result.error) return res.status(400).send(renderManualChannels(getState(), getManualChannelsAll, manualUi(), `Not added: ${result.error}`));
    res.redirect('/manual-channels');
  });

  app.post('/api/manual-channel/remove', requireAuth('admin'), (req, res) => {
    const { name, index } = req.body;
    removeManualChannel(name, Number(index));
    res.redirect('/manual-channels');
  });

  // JSON: the whole manual list (channels + remote playlists) out, and in - the same shape both ways.
  // Scripts use Basic auth: curl -u admin:password
  app.get('/api/manual-channels', requireAuth('admin'), (req, res) => {
    res.set('Content-Disposition', 'attachment; filename="manual-channels.json"').json(exportManualChannels());
  });

  app.post('/api/manual-channels', requireAuth('admin'), express.json({ limit: '7mb' }), async (req, res) => {
    const result = await importManualChannels(req.body, { replace: req.query.replace === '1' || req.query.replace === 'true' });
    res.status(result.error ? 400 : 200).json(result);
  });

  // The same from the page: a pasted JSON text (or a .json file's contents)
  app.post('/api/manual-channels/import', requireAuth('admin'), async (req, res) => {
    const result = await importManualChannels(String(req.body.json || ''), { replace: req.body.replace === '1' });
    const skipped = (result.skipped || []).slice(0, 20).map((s) => `${s.channel || '?'} ${s.url || ''}: ${s.reason}`);
    const message = result.error
      ? `Import failed: ${result.error}${skipped.length ? ' - ' + skipped.join('; ') : ''}`
      : `Imported ${result.added} source(s)${result.playlistsAdded ? ` and ${result.playlistsAdded} playlist(s)` : ''}${skipped.length ? `; skipped ${result.skipped.length}: ${skipped.join('; ')}` : ''}`;
    res.status(result.error ? 400 : 200).send(renderManualChannels(getState(), getManualChannelsAll, manualUi(), message));
  });

  app.post('/api/manual-playlist', requireAuth('admin'), async (req, res) => {
    const result = await addPlaylist(req.body.url, req.body.label);
    const status = result.ok ? getUserPlaylistStatus(result.url) : null;
    const message = result.error
      ? `Playlist not added: ${result.error}`
      : status && status.error
        ? `Playlist added, but it could not be read: ${status.error}`
        : `Playlist added${status && status.count ? ` - ${status.count} channels read` : ''}`;
    res.status(result.error ? 400 : 200).send(renderManualChannels(getState(), getManualChannelsAll, manualUi(), message));
  });

  app.post('/api/manual-playlist/remove', requireAuth('admin'), (req, res) => {
    removePlaylist(String(req.body.url || ''));
    res.redirect('/manual-channels');
  });

  // An M3U file (its text): pasted, or read from a chosen file by the page's script. Sent as JSON
  // because a playlist can be several MB; only an admin gets that far (the body is read after the login).
  app.post('/api/manual-playlist/file', requireAuth('admin'), express.json({ limit: '7mb' }), async (req, res) => {
    const result = await addPlaylistFile(req.body && req.body.label, req.body && req.body.content);
    res.status(result.error ? 400 : 200).json(result);
  });

  // A rule: sources for every game that fits (league / sport / a word in the game name)
  app.post('/api/manual-rule', requireAuth('admin'), async (req, res) => {
    const b = req.body || {};
    const url = String(b.url || '').trim();
    const input = {
      channel: b.channel,
      when: { league: b.league, sport: b.sport, text: b.text },
      sources: url ? [{ url, type: b.type }] : [],
      playlist: b.playlist ? { ref: b.playlist, filter: b.filter, limit: b.limit } : undefined,
    };
    const result = await addRule(input);
    if (result.error) return res.status(400).send(renderManualChannels(getState(), getManualChannelsAll, manualUi(), `Rule not added: ${result.error}`));
    res.send(renderManualChannels(getState(), getManualChannelsAll, manualUi(), `Rule added: ${result.rule.channel}`));
  });

  app.post('/api/manual-rule/remove', requireAuth('admin'), async (req, res) => {
    await removeRule(String(req.body.id || ''));
    res.redirect('/manual-channels');
  });

  app.post('/api/manual-playlist/refresh', requireAuth('admin'), async (req, res) => {
    await refreshPlaylists();
    res.redirect('/manual-channels');
  });

  app.get('/live', requireAuth('admin'), (req, res) => {
    res.send(renderLive(getState()));
  });

  app.post('/api/fetch-live', requireAuth('admin'), (req, res) => {
    runLiveTvFetch().catch((err) => console.error('[liveTv]', err.message));
    res.redirect('/');
  });

  app.get('/youtube-channels', requireAuth('admin'), (req, res) => {
    res.send(renderYouTubeChannels(getAllYouTubeChannels));
  });

  app.post('/api/youtube-channel', requireAuth('admin'), (req, res) => {
    const { channelUrl, status } = req.body;
    setChannelStatus(channelUrl, status);
    res.redirect('/youtube-channels');
  });

  app.get('/translations', requireAuth('admin'), (req, res) => {
    res.send(renderTranslations(getState(), getAllTranslations));
  });

  app.post('/api/translation', requireAuth('admin'), (req, res) => {
    const { text, zh } = req.body;
    setManualTranslation(text, zh);
    res.redirect('/translations');
  });

  app.get('/settings', requireAuth('admin'), (req, res) => {
    res.send(renderSettings(getConfig(), req.query.saved === '1', req.query.relay));
  });

  // Relay on/off switch. Turning it ON requires the relay variables, so
  // the switch can never leave the next boot failing its startup check.
  app.post('/settings/relay', requireAuth('admin'), (req, res) => {
    const enable = req.body.enabled === 'true';
    if (enable && !relay.isRelayConfigured()) return res.redirect('/settings?relay=missing');
    updateConfig({ relayEnabled: enable });
    console.log(`[relay] turned ${enable ? 'on' : 'off'} from Settings`);
    if (enable) {
      relay.checkRelayAuth().then((r) =>
        console.log(`[relay] check: reachable=${r.ok} auth=${r.auth} ffmpeg=${r.ffmpeg}`)
      );
    }
    res.redirect(`/settings?relay=${enable ? 'on' : 'off'}`);
  });

  app.post('/settings', requireAuth('admin'), (req, res) => {
    const { apiKey, leagueIds, playlistUrl, doms9PlaylistUrl, cronExpr, sourceCheckCronExpr, wtmDays, liveTvDomain, livesportsontvLeagues } =
      req.body;
    updateConfig({
      apiKey,
      leagueIds,
      playlistUrl,
      doms9PlaylistUrl,
      cronExpr,
      sourceCheckCronExpr: (sourceCheckCronExpr || '').trim(),
      wtmDays,
      liveTvDomain,
      livesportsontvLeagues,
    });
    rescheduleCron();
    res.redirect('/settings?saved=1');
  });

  app.post('/api/run', requireAuth('admin'), async (req, res) => {
    await runOnce();
    res.redirect('/');
  });

  app.get('/users', requireAuth('admin'), (req, res) => {
    res.send(renderUsers(auth.getAllUsers, req.query.flash));
  });

  app.post('/api/users', requireAuth('admin'), (req, res) => {
    try {
      auth.upsert({ username: req.body.username, password: req.body.password, role: req.body.role });
      res.redirect('/users?flash=saved');
    } catch (err) {
      res.redirect(`/users?flash=${encodeURIComponent('error:' + err.message)}`);
    }
  });

  app.post('/api/users/delete', requireAuth('admin'), (req, res) => {
    const { error } = auth.remove(req.body.username);
    res.redirect(error ? `/users?flash=${encodeURIComponent('error:' + error)}` : '/users?flash=deleted');
  });

  app.get('/fixtures.csv', (req, res) => {
    const { outputCsvPath } = getConfig();
    if (!fs.existsSync(outputCsvPath)) {
      return res.status(404).send('No CSV generated yet — pipeline has not completed a run.');
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fixtures.csv"');
    fs.createReadStream(outputCsvPath).pipe(res);
  });

  app.get('/fixtures.json', (req, res) => {
    const rows = getState().lastRows;
    if (!rows) return res.status(404).json({ error: 'No data yet — pipeline has not completed a run.' });
    res.json(enrichExport(rows, req));
  });

  app.get('/live.csv', (req, res) => {
    const { outputLiveCsvPath } = getConfig();
    if (!fs.existsSync(outputLiveCsvPath)) {
      return res.status(404).send('No live CSV generated yet — fetch live streams has not completed a run.');
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="live.csv"');
    fs.createReadStream(outputLiveCsvPath).pipe(res);
  });

  app.get('/live.json', (req, res) => {
    const rows = getState().liveRowsNormalized;
    if (!rows) return res.status(404).json({ error: 'No data yet — fetch live streams has not completed a run.' });
    res.json(enrichExport(rows, req));
  });

  return app;
}

module.exports = { createServer, renderLive };
