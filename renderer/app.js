'use strict';

const $ = (id) => document.getElementById(id);

let state = null;          // latest full state from main
let recvPerf = 0;          // performance.now() when `state` arrived
const expandedWs = new Set(); // run ids whose map detail is expanded (survives re-render)

// -------------------------------------------------------------- formatting
function fmtDur(ms) {
  if (ms == null || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
function fmtClock(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fmtDay(ts) {
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  if (sameDay) return fmtClock(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${fmtClock(ts)}`;
}

// --------------------------------------------------------------- rendering
function render() {
  if (!state) return;
  const snap = state.snapshot;

  // Opacity
  $('overlay').style.opacity = String(state.config.opacity ?? 0.92);

  // Auto-capture toggle (titlebar)
  const ac = state.autoCapture || {};
  const cap = $('btnAutoCap');
  if (ac.error) { cap.className = 'cap-toggle err'; cap.textContent = '✕ CAP'; cap.title = 'auto-capture error: ' + ac.error; }
  else if (ac.active) { cap.className = 'cap-toggle on'; cap.textContent = '● CAP'; cap.title = 'Auto-capture ON — Ctrl+Click captures currency. Click to turn off.'; }
  else { cap.className = 'cap-toggle off'; cap.textContent = '○ CAP'; cap.title = 'Auto-capture OFF. Click to turn on (sends Ctrl+C on Ctrl+Click).'; }

  // No log configured
  if (!state.hasLog) {
    $('statusPill').textContent = 'NO LOG';
    $('statusPill').className = 'status-pill';
    $('currentLabel').textContent = 'CLIENT.TXT NOT FOUND';
    $('currentTimer').textContent = '⚙';
    $('currentSub').innerHTML = 'Open settings → set the Client.txt path';
    $('charInfo').textContent = '';
    $('modeInfo').innerHTML = '<span class="warn">no log</span>';
    return;
  }
  if (!snap) return;

  // Status pill / current card
  const cur = snap.current;
  const card = $('currentCard');
  const pill = $('statusPill');
  if (snap.inSim && cur) {
    pill.textContent = 'IN SIM';
    pill.className = 'status-pill in';
    card.classList.add('in');
    $('currentLabel').textContent = cur.wave7 ? 'WAVE 7 — USE THE MIRROR' : 'RUN IN PROGRESS';
    $('currentTimer').textContent = fmtDur(liveActiveMs());
    const deaths = cur.deaths
      ? `<span class="death">☠ ${cur.deaths}</span> · `
      : '';
    const wave = `wave ${cur.maxWave || 0}/7 · `;
    $('currentSub').innerHTML = `${wave}${deaths}${cur.entries} trip${cur.entries === 1 ? '' : 's'}`;
  } else {
    pill.textContent = 'IDLE';
    pill.className = 'status-pill';
    card.classList.remove('in');
    $('currentLabel').textContent = 'NOT IN A SIMULACRUM';
    const last = snap.recentRuns && snap.recentRuns[0];
    $('currentTimer').textContent = last ? fmtDur(last.activeMs) : '—';
    const loc = snap.location ? snap.location.name : 'unknown';
    $('currentSub').innerHTML = last
      ? `last run · ${last.deaths ? `<span class="death">☠ ${last.deaths}</span> · ` : ''}📍 ${prettyLoc(loc)}`
      : `📍 ${prettyLoc(loc)}`;
  }

  // Loadout / pre-map reminder
  renderLoadout(state.loadout);

  // Counters
  setCounter('today', snap.today);
  setCounter('league', snap.league);
  const dph = $('divPerHour');
  if (snap.overallDivPerHour != null) { dph.textContent = fmtDiv(snap.overallDivPerHour); dph.style.color = snap.overallDivPerHour >= 0 ? 'var(--ok)' : 'var(--death)'; }
  else { dph.textContent = '—'; dph.style.color = ''; }

  // Stats (league scope)
  $('avgTime').textContent = snap.league.count ? fmtDur(snap.league.avgActiveMs) : '—';
  $('avgDeaths').textContent = snap.league.count ? snap.league.avgDeaths.toFixed(2) : '—';

  // Last-run loot breakdown (auditable)
  renderLoot(snap.lastLoot);

  // Strategy cards + recent runs
  renderStrategies(snap.strategies || []);
  renderRecent(snap.recentRuns || []);

  // Footer
  const c = snap.character ? `${snap.character}${snap.level ? ' · lvl ' + snap.level : ''}` : '(detecting…)';
  $('charInfo').textContent = c;
  $('modeInfo').innerHTML = state.mode === 'replay' ? '<span style="color:var(--gold)">REPLAY</span>' : 'live';
}

function renderLoadout(lo) {
  const card = $('loadoutCard');
  if (!lo) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  $('loIcon').textContent = lo.icon;
  // Short label — the detail block below carries the specifics (avoid duplication).
  const shortLabel = { stage: 'STAGE WAYSTONE — Ctrl+C', ready: 'READY', mapping: 'MAPPING', warn: '⚠ no-loadout', sim: 'Simulacrum' };
  $('loLabel').textContent = shortLabel[lo.phase] || lo.label;
  // Phase class drives the colour (stage=amber, ready=green, mapping=neutral, warn=red).
  card.className = 'card loadout phase-' + lo.phase;

  renderWaystoneDetail($('loWsDetail'), lo.waystoneDetail);
}

// Short labels + display shortening to keep the map detail compact.
const WS_STAT_ABBR = {
  'Waystone Drop Chance': 'Drop', 'Item Rarity': 'Rarity', 'Item Quantity': 'Qty',
  'Monster Pack Size': 'Pack', 'Monster Effectiveness': 'Mons', 'Revives Available': 'Rev', 'Quality': 'Q',
};
function shortenMod(m) {
  return m
    .replace(/^Monsters deal /, '')
    .replace(/ of Damage as /, ' ')
    .replace(/^Monster Damage Penetrates /, 'Pen ')
    .replace(/^Monsters have /, '')
    .replace(/^Players have /, '')
    .replace(/Recovery Rate of Life and Energy Shield/, 'Life/ES recovery')
    .replace(/Monster Elemental Resistances/, 'Mon Elem Res')
    .replace(/^Area has patches of /, '')
    .replace(/increased /, '+');
}

// Render a waystone ("map"): header + all top (augmented) stats. Affix mods hidden.
function renderWaystoneDetail(el, wd) {
  el.innerHTML = '';
  if (!wd) return;
  const head = document.createElement('div');
  head.className = 'ws-head';
  head.textContent = `${wd.tier != null ? 'T' + wd.tier + ' ' : ''}${wd.name || 'Waystone'}${wd.corrupted ? ' ⚠' : ''}`;
  el.appendChild(head);

  for (const s of wd.stats || []) {
    const row = document.createElement('div');
    row.className = 'ws-stat';
    row.innerHTML = `<span class="ws-k">${escapeHtml(WS_STAT_ABBR[s.label] || s.label)}</span><span class="ws-v">${escapeHtml(s.value)}</span>`;
    el.appendChild(row);
  }
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function prettyLoc(name) {
  if (!name) return 'unknown';
  if (/^Delirium_Act1Town/i.test(name)) return 'Simulacrum';
  return name.replace(/^Map/, '').replace(/_/g, ' ');
}

function setCounter(prefix, a) {
  $(prefix + 'Runs').textContent = a.count;
  $(prefix + 'Done').textContent = ''; // all shown runs are completed; no ✓/✗ anymore
  $(prefix + 'Deaths').textContent = `${a.deaths}☠`;
}

function renderRecent(runs) {
  const list = $('recentList');
  // Don't rebuild the list while the user is typing in a revenue field — the
  // 1s live-timer push would otherwise steal focus and discard the entry.
  const active = document.activeElement;
  if (active && active.classList && active.classList.contains('run-rev')) return;
  list.innerHTML = '';
  if (!runs.length) {
    list.innerHTML = '<div class="run-row" style="opacity:.5;grid-template-columns:1fr">no runs yet</div>';
    return;
  }
  for (const r of runs) {
    const row = document.createElement('div');
    row.className = 'run-row' + (r.active ? ' live' : '');

    const time = document.createElement('span');
    time.className = 'run-time';
    time.textContent = fmtDay(r.startTs);

    const dur = document.createElement('span');
    dur.className = 'run-dur';
    dur.textContent = fmtDur(r.active && r.id === (state.snapshot.current && state.snapshot.current.id) ? liveActiveMs() : r.activeMs);

    const deaths = document.createElement('span');
    deaths.className = 'run-deaths' + (r.deaths ? '' : ' none');
    deaths.textContent = `${r.deaths}☠`;

    // Manual revenue entry (divines earned this run).
    const rev = document.createElement('input');
    rev.className = 'run-rev';
    rev.type = 'number';
    rev.step = '0.1';
    rev.min = '0';
    rev.placeholder = 'div';
    rev.value = r.revenue != null ? r.revenue : '';
    if (r.revenue == null && r.capturedValue != null) rev.placeholder = '~' + (Math.round(r.capturedValue * 100) / 100);
    rev.title = r.capturedCount
      ? `auto: ${r.capturedCount} currency stack(s) Ctrl+C'd this run = ${fmtDiv(r.capturedValue)} div (type to override)`
      : 'Divines earned this run (gross)';
    rev.onchange = () => window.api.setRevenue(r.id, rev.value);
    // Don't let a stale re-render clobber what you're typing.
    rev.onfocus = () => { rev.dataset.editing = '1'; };
    rev.onblur = () => { delete rev.dataset.editing; };

    const net = document.createElement('span');
    const e = r.econ || {};
    if (e.net == null) {
      net.className = 'run-net unknown';
      net.textContent = '—';
      net.title = e.cost ? `cost ${e.cost} div · enter revenue for net` : 'enter revenue for net';
    } else {
      net.className = 'run-net ' + (e.net >= 0 ? 'pos' : 'neg');
      net.textContent = fmtDiv(e.net);
      net.title = `revenue ${e.revenue} − cost ${e.cost} = ${fmtDiv(e.net)} div${e.divPerHour != null ? ` · ${fmtDiv(e.divPerHour)}/h` : ''}`;
    }

    const del = document.createElement('button');
    del.className = 'run-del';
    del.textContent = '✕';
    del.title = 'Удалить проходку — не считать в статистике';
    del.onclick = () => window.api.excludeRun(r.id, true);

    row.append(time, dur, deaths, rev, net, del);

    const entry = document.createElement('div');
    entry.className = 'run-entry';
    entry.appendChild(row);

    // Map config (waystone) this run used — compact line, click to expand full stats.
    if (r.waystone) {
      const ws = document.createElement('div');
      ws.className = 'run-ws';
      const label = r.waystone.short || `${r.waystone.tier != null ? 'T' + r.waystone.tier + ' ' : ''}${r.waystone.name || 'map'}`;
      ws.textContent = '🗺 ' + label;
      ws.title = 'click for full map stats';
      const detail = document.createElement('div');
      detail.className = 'ws-detail run-ws-detail' + (expandedWs.has(r.id) ? '' : ' hidden');
      renderWaystoneDetail(detail, r.waystone);
      ws.onclick = () => {
        if (expandedWs.has(r.id)) expandedWs.delete(r.id); else expandedWs.add(r.id);
        detail.classList.toggle('hidden');
      };
      entry.append(ws, detail);
    }
    list.appendChild(entry);
  }
}

function fmtDiv(n) {
  if (n == null) return '—';
  const r = Math.round(n * 100) / 100;
  return (r > 0 ? '+' : '') + r;
}

let lootRunId = null;
function renderLoot(loot) {
  const card = $('lootCard');
  if (!loot || !loot.lines || !loot.lines.length) { card.classList.add('hidden'); lootRunId = null; return; }
  card.classList.remove('hidden');
  lootRunId = loot.runId;
  $('lootTotal').textContent = (loot.total != null ? fmtDiv(loot.total) + ' div' : 'prices loading…') +
    (loot.unpricedCount ? ` · ${loot.unpricedCount} unpriced` : '');
  const list = $('lootList');
  list.innerHTML = '';
  for (const ln of loot.lines) {
    const row = document.createElement('div');
    row.className = 'loot-row' + (ln.priced ? '' : ' unpriced');
    const name = document.createElement('span');
    name.className = 'loot-name';
    name.textContent = `${ln.count}× ${ln.name}`;
    const val = document.createElement('span');
    val.className = 'loot-val';
    val.textContent = ln.priced ? `${fmtDiv(ln.value)} (@${ln.unit != null ? (Math.round(ln.unit * 1000) / 1000) : '?'})` : 'not priced';
    row.append(name, val);
    list.appendChild(row);
  }
}

function renderStrategies(cards) {
  const list = $('stratList');
  list.innerHTML = '';
  if (!cards.length) {
    list.innerHTML = '<div class="strat-card" style="opacity:.5;grid-template-columns:1fr">no runs yet</div>';
    return;
  }
  cards.forEach((c, i) => {
    const card = document.createElement('div');
    const ranked = c.divPerHour != null;
    card.className = 'strat-card' + (ranked && i === 0 ? ' best' : '');

    const name = document.createElement('div');
    name.className = 'strat-name';
    name.textContent = prettyStrategy(c);

    const dph = document.createElement('div');
    if (c.divPerHour == null) {
      dph.className = 'strat-dph unknown';
      dph.textContent = 'no $ yet';
      dph.title = 'Enter divines earned on this strategy\'s runs to rank it';
    } else {
      dph.className = 'strat-dph ' + (c.divPerHour >= 0 ? 'pos' : 'neg');
      dph.textContent = fmtDiv(c.divPerHour);
      dph.title = `${fmtDiv(c.net)} div net over ${(c.hours).toFixed(1)}h`;
    }

    const meta = document.createElement('div');
    meta.className = 'strat-meta';
    const parts = [`${c.count} run${c.count === 1 ? '' : 's'}`, `${c.hours.toFixed(1)}h`];
    if (c.knownCount < c.count) parts.push(`${c.knownCount}/${c.count} priced`);
    if (c.totalCost) parts.push(`cost ${fmtDiv(c.totalCost).replace('+', '')}`);
    parts.push(`${c.avgDeaths}☠/run`);
    meta.innerHTML = parts.join('<span class="sep">·</span>');

    card.append(name, dph, meta);
    list.appendChild(card);
  });
}

function prettyStrategy(c) {
  const key = c.key || 'unknown';
  if (key === 'Simulacrum') return 'Simulacrum';
  // loadout key like "T15Waystone|Irradiated Tablet" → friendlier
  return key.replace('|', ' · ').replace('no-tablets', 'no tablets');
}

// ----------------------------------------------------------- live timer
function liveActiveMs() {
  const cur = state && state.snapshot && state.snapshot.current;
  if (!cur) return 0;
  if (state.mode === 'live' && cur.inArena) {
    return cur.activeMs + (performance.now() - recvPerf);
  }
  return cur.activeMs;
}

function tick() {
  if (state && state.snapshot && state.snapshot.inSim) {
    $('currentTimer').textContent = fmtDur(liveActiveMs());
  }
  requestAnimationFrame(tick);
}

// --------------------------------------------------------------- settings
function openSettings() {
  const c = state.config;
  $('cfgLogPath').value = c.logPath || '';
  $('cfgCharacter').value = c.character || '';
  $('cfgLeague').value = c.leagueStartIso || '';
  $('cfgMinMin').value = c.minCompleteMinutes ?? 4;
  $('cfgMaxDeaths').value = c.maxDeaths ?? 3;
  $('cfgSimCost').value = (state.snapshot && state.snapshot.simCost != null) ? state.snapshot.simCost : '';
  $('cfgOpacity').value = c.opacity ?? 0.92;
  $('mainView').classList.add('hidden');
  $('settingsView').classList.remove('hidden');
}
function closeSettings() {
  $('settingsView').classList.add('hidden');
  $('mainView').classList.remove('hidden');
}

// ------------------------------------------------------------------ wire
window.onerror = (msg, src, line, col) => console.error(`render error: ${msg} @${line}:${col}`);

window.api.onState((s) => {
  state = s;
  recvPerf = performance.now();
  try {
    render();
  } catch (e) {
    console.error('render threw:', e);
  }
});

$('btnSettings').onclick = openSettings;
$('btnSettingsClose').onclick = closeSettings;
$('btnMin').onclick = () => window.api.window('minimize');
$('btnClose').onclick = () => window.api.window('close');

// Collapsible recent-runs list (collapsed by default to keep the window small).
$('recentToggle').onclick = () => {
  const hidden = $('recentList').classList.toggle('hidden');
  $('recentCaret').textContent = hidden ? '▶' : '▼';
};

$('loCapture').onclick = () => window.api.loadout('capture');
$('loClearWs').onclick = () => window.api.loadout('clear-waystone');
$('lootClear').onclick = () => { if (lootRunId) window.api.clearCaptured(lootRunId); };
$('lootToggle').onclick = () => {
  const hidden = $('lootList').classList.toggle('hidden');
  $('lootCaret').textContent = hidden ? '▶' : '▼';
};

// A map opened with no staged waystone — flash the card red to catch the eye.
window.api.onLoadoutEvent((evt) => {
  if (evt && evt.type === 'no-loadout') {
    const card = $('loadoutCard');
    card.classList.remove('flash');
    void card.offsetWidth; // reflow so the animation restarts
    card.classList.add('flash');
  }
});

$('btnBrowse').onclick = async () => {
  const p = await window.api.pickLog();
  if (p) $('cfgLogPath').value = p;
};
$('cfgLogPath').onchange = (e) => window.api.applyConfig({ logPath: e.target.value.trim() || null });
$('cfgCharacter').onchange = (e) => window.api.applyConfig({ character: e.target.value.trim() || null });
$('cfgLeague').onchange = (e) => window.api.applyConfig({ leagueStartIso: e.target.value || null });
$('cfgMinMin').onchange = (e) => window.api.applyConfig({ minCompleteMinutes: Number(e.target.value) });
$('cfgMaxDeaths').onchange = (e) => window.api.applyConfig({ maxDeaths: Number(e.target.value) });
$('cfgSimCost').onchange = (e) => window.api.setPrice('Simulacrum', e.target.value);
$('btnAutoCap').onclick = () => {
  const active = state && state.autoCapture && state.autoCapture.active;
  window.api.setAutoCapture(!active);
};
console.log('[diag] handlers bound ok');
$('cfgOpacity').oninput = (e) => { $('overlay').style.opacity = e.target.value; };
$('cfgOpacity').onchange = (e) => window.api.setOpacity(Number(e.target.value));

requestAnimationFrame(tick);
