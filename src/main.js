'use strict';

const { app, BrowserWindow, ipcMain, globalShortcut, dialog, shell, desktopCapturer, screen, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');

const { parseLine, classifyArea } = require('./parser');
const { Tracker } = require('./tracker');
const { backfill, Tail, replay } = require('./logwatcher');
const { Loadout } = require('./loadout');
const { ClipboardWatcher } = require('./clipboard');
const { summarize, toStack, waystoneDetail } = require('./items');
const { runEconomics, strategyCards } = require('./economics');
const { fetchPriceBook, valueStacks, priceOf } = require('./prices');
const { fetchDivPrices } = require('./poeninja');
const { parseItem } = require('./items');
const { KeySender } = require('./keysend');
const { ClickHook } = require('./clickhook');
const gggOAuth = require('./ggg-oauth');
const { Poe2Client } = require('./ggg-poe2');
const cfgStore = require('./config');

const REPLAY = process.argv.includes('--replay');

let win = null;
let cfg = null;
let overrides = {};
let userDir = '';

let tracker = null;
let tail = null;
let replayHandle = null;
let pushTimer = null;
let saveBoundsTimer = null;

let loadout = null;     // staged waystone + sticky tablets + reminder state
let clipWatch = null;   // passive clipboard watcher feeding the loadout
let gggLastError = null; // last GGG OAuth/API error message, surfaced to the UI
let lastCapture = null;  // { path, width, height } of the most recent screen capture
let priceBook = null;    // poe2scout price map (currency -> divines), loaded async
let keySender = null;    // injects Ctrl+C's "C" into the game
let clickHook = null;    // global Ctrl+LeftClick hook
let autoCaptureActive = false; // when true, the hook owns currency capture (not the watcher)

// ---------------------------------------------------------------- data layer

function resolveLogPath() {
  if (REPLAY) return process.env.POE_LOG || cfg.logPath || null;
  return cfg.logPath || cfgStore.detectLogPath();
}

async function initData() {
  teardownWatchers();
  const logPath = resolveLogPath();
  cfg.logPath = logPath; // persist whatever we resolved to

  tracker = new Tracker({
    character: cfg.character || undefined,
    minCompleteMs: (cfg.minCompleteMinutes || 4) * 60 * 1000,
    maxDeaths: cfg.maxDeaths != null ? cfg.maxDeaths : 3,
  });

  if (!logPath) { pushState(); return; }

  // Scan the file once: auto-detect the character (most-levelled name) and, in
  // live mode, replay history into the tracker. In replay mode we DON'T process
  // here — the replay() feed below re-plays the whole file so runs build up
  // visibly; processing here too would double-count.
  const events = [];
  const charCounts = new Map();
  await backfill(logPath, (line) => {
    const ev = parseLine(line);
    if (!ev) return;
    if (ev.type === 'levelup') charCounts.set(ev.char, (charCounts.get(ev.char) || 0) + 1);
    if (!REPLAY) events.push(ev);
  });
  if (!cfg.character && charCounts.size) {
    const main = [...charCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    tracker.setCharacter(main);
  }
  for (const ev of events) tracker.process(ev);
  // Seed the loadout's location from where the backfill left us (so the reminder
  // phase matches reality on startup), without firing transition events on history.
  if (loadout && tracker.currentArea) loadout.locationKind = tracker.currentArea.kind;
  pushState();

  // Go live.
  const onLine = (line) => {
    const ev = parseLine(line);
    if (!ev) return;
    tracker.process(ev);
    if (loadout && ev.type === 'area') {
      const t = loadout.onLocation(classifyArea(ev.area), ev.seed);
      if (t && t.event === 'map-open-no-loadout' && win && !win.isDestroyed()) {
        win.webContents.send('loadout-event', { type: 'no-loadout' });
      }
    }
    schedulePush();
  };

  if (REPLAY) {
    replayHandle = replay(logPath, onLine, { intervalMs: 60 });
  } else {
    tail = new Tail(logPath, onLine, { pollMs: 700 }).start({ fromStart: false });
  }
}

function teardownWatchers() {
  if (tail) { tail.stop(); tail = null; }
  if (replayHandle) { replayHandle.stop(); replayHandle = null; }
}

function buildState() {
  const now = REPLAY ? (tracker && tracker.lastEventTs) || Date.now() : Date.now();
  const snap = tracker
    ? tracker.snapshot({ now, leagueStart: cfgStore.leagueStartMs(cfg), overrides })
    : null;
  if (snap) attachEconomics(snap);
  return {
    mode: REPLAY ? 'replay' : 'live',
    logPath: cfg.logPath || null,
    hasLog: !!cfg.logPath,
    config: publicConfig(),
    snapshot: snap,
    loadout: buildLoadoutState(),
    ggg: buildGggState(),
    lastCapture,
    autoCapture: { enabled: !!cfg.autoCapture, active: autoCaptureActive, error: gggLastError },
  };
}

// GGG OAuth status for the renderer — never exposes the token itself.
function buildGggState() {
  const g = cfg.ggg || {};
  const tok = g.token || null;
  return {
    hasClientId: !!g.clientId,
    connected: !!(tok && tok.accessToken),
    expired: tok ? gggOAuth.isExpired(tok) : null,
    expiresAt: tok ? tok.expiresAt : null,
    scope: tok ? tok.scope : null,
    character: g.character || (tracker && tracker.character) || null,
    lastError: gggLastError,
  };
}

// Compute per-run economics and ranked strategy cards using the price book.
// Mutates the snapshot's run objects (allRuns and recentRuns share refs).
function attachEconomics(snap) {
  const prices = cfg.prices || {};
  const simCost = Number(prices.Simulacrum);
  // Sim runs have no waystone/tablet loadout; their input cost (splinters) comes
  // from the configurable "Simulacrum" price, unless a run has an explicit cost.
  const effCost = (r) =>
    r.manualCost != null ? r.manualCost
      : (r.type === 'sim' && Number.isFinite(simCost) ? simCost : null);

  // Auto revenue from currency Ctrl+C'd during the dump, valued via poe2scout.
  // A manual revenue entry (if any) takes precedence over the captured value.
  const capturedValue = (r) => {
    if (!priceBook || !r.capturedStacks || !r.capturedStacks.length) return null;
    return valueStacks(priceBook, r.capturedStacks).total;
  };

  const norm = (snap.allRuns || []).map((r) => {
    const cap = capturedValue(r);
    const revenue = r.revenue != null ? r.revenue : cap;
    r.capturedValue = cap;
    r.capturedCount = r.capturedStacks ? r.capturedStacks.length : 0;
    r.econ = runEconomics({ ...r, revenue, manualCost: effCost(r) }, prices);
    return { ...r, revenue, manualCost: effCost(r) };
  });
  snap.strategies = strategyCards(norm, prices);
  // Single headline metric: net divines/hour across all priced runs.
  const overall = strategyCards(norm, prices, () => 'all')[0];
  snap.overallDivPerHour = overall ? overall.divPerHour : null;
  snap.prices = prices;
  snap.simCost = Number.isFinite(simCost) ? simCost : null;
  snap.priceBook = priceBook ? { league: priceBook.league, count: Object.keys(priceBook.byName).length } : null;

  // Itemized loot breakdown of the most recent run with captures, for auditing.
  snap.lastLoot = null;
  for (let i = (snap.allRuns || []).length - 1; i >= 0; i--) {
    const r = snap.allRuns[i];
    if (r.capturedStacks && r.capturedStacks.length) {
      const v = priceBook ? valueStacks(priceBook, r.capturedStacks) : { total: null, lines: r.capturedStacks.map((s) => ({ ...s, unit: null, value: null })), unpriced: [] };
      // merge identical names for a tidy view
      const byName = {};
      for (const ln of v.lines) { const k = ln.name || '?'; if (!byName[k]) byName[k] = { name: k, count: 0, unit: ln.unit, value: 0, priced: ln.value != null }; byName[k].count += ln.count; byName[k].value += ln.value || 0; }
      snap.lastLoot = { runId: r.id, total: v.total, lines: Object.values(byName).sort((a, b) => (b.value || 0) - (a.value || 0)), unpricedCount: v.unpriced.length };
      break;
    }
  }
}

async function loadPrices() {
  try {
    const book = await fetchPriceBook(); // poe2scout (prices in exalted)
    // Fold in poe.ninja exchange prices (in divines) for names poe2scout lacks,
    // converting to exalted via the divine rate so the book stays uniform.
    if (book && book.divineExalted) {
      try {
        const nj = await fetchDivPrices(book.league);
        for (const [name, div] of Object.entries(nj.byName)) {
          if (book.byName[name] == null && Number.isFinite(div)) book.byName[name] = div * book.divineExalted;
        }
      } catch { /* poe.ninja optional */ }
    }
    priceBook = book;
    pushState();
  } catch (e) { /* offline / API down — keep last book, stay on manual */ }
}

// Auto-capture: on each Ctrl+LeftClick (dump-to-stash), inject "C" so the game
// copies the hovered stack, then read+value it. Reads the clipboard directly
// (not via the 500ms poll) so rapid dumping doesn't overwrite uncaptured items.
function dbg(msg) {
  try { fs.appendFileSync(path.join(userDir, 'autocap.log'), `${new Date().toISOString()} ${msg}\n`); } catch { /* ignore */ }
}

function onCtrlLeftClick() {
  if (!keySender) return;
  dbg('ctrl-click -> sendCopy');
  keySender.sendCopy();
  setTimeout(() => {
    let text;
    try { text = clipboard.readText(); } catch { return; }
    const item = parseItem(text);
    const captured = captureLoot(item);
    dbg(`read len=${(text || '').length} kind=${item ? item.kind : 'null'} base=${item ? item.baseType : '-'} captured=${captured}`);
  }, 80); // let the game write the clipboard before reading
}

function enableAutoCapture() {
  if (autoCaptureActive) return true;
  try {
    dbg('enabling…');
    keySender = new KeySender().start();
    clickHook = new ClickHook(onCtrlLeftClick, dbg).start();
    autoCaptureActive = true;
    gggLastError = null;
    dbg(`active; keySender.ready=${keySender.ready}`);
    return true;
  } catch (e) {
    gggLastError = 'auto-capture failed to start: ' + String(e.message || e);
    dbg('ERROR ' + (e && e.stack || e));
    disableAutoCapture();
    return false;
  }
}

function disableAutoCapture() {
  if (clickHook) { try { clickHook.stop(); } catch { /* */ } clickHook = null; }
  if (keySender) { try { keySender.stop(); } catch { /* */ } keySender = null; }
  autoCaptureActive = false;
}

// Attribute a Ctrl+C'd priceable item (currency, fragment, omen, …) to the most
// recent run (you dump in the hideout right after the map). Gated on the
// poe2scout price book so junk (rare gear, etc.) is ignored; this generalizes
// capture beyond "Stackable Currency" to anything poe2scout prices. Stored in
// overrides so it persists and flows through economics as that run's revenue.
function captureLoot(item) {
  if (!item || item.kind === 'WAYSTONE' || item.kind === 'TABLET' || !tracker) return false;
  const candidates = [item.baseType, item.name].filter(Boolean);
  let name = null;
  if (priceBook) {
    name = candidates.find((c) => priceOf(priceBook, { name: c }) != null) || null;
    if (!name) return false; // price book loaded but item not priceable → ignore
  } else {
    name = candidates[0] || null; // book not loaded yet: best-effort, valued later
  }
  if (!name) return false;
  const run = tracker.runs[tracker.runs.length - 1];
  if (!run) return false;
  const ov = overrides[run.id] || {};
  const stacks = (ov.capturedStacks || []).slice();
  stacks.push({ name, count: item.stackSize || 1 });
  patchOverride(run.id, { capturedStacks: stacks }); // saves + pushState
  // Clear the clipboard so dumping two identical stacks both register (otherwise
  // the watcher would dedupe the identical text).
  if (clipWatch) clipWatch.reset(item.raw);
  return true;
}

// Attach the just-staged waystone's full detail to the most recent run, so the
// run list shows which map config it ran with.
function attachWaystoneToRun(item) {
  if (!tracker) return;
  const run = tracker.runs[tracker.runs.length - 1];
  if (!run) return;
  patchOverride(run.id, { waystone: waystoneDetail(item) });
}

function buildLoadoutState() {
  if (!loadout) return null;
  const s = loadout.state();
  return {
    phase: s.phase,
    icon: s.icon,
    label: s.label,
    waystone: s.waystone, // summary string or null
    waystoneDetail: waystoneDetail(loadout.waystone), // full stats of the staged map
    grinding: loadout.grinding,
  };
}

function publicConfig() {
  return {
    logPath: cfg.logPath,
    character: cfg.character,
    leagueStartIso: cfg.leagueStartIso,
    minCompleteMinutes: cfg.minCompleteMinutes,
    maxDeaths: cfg.maxDeaths,
    opacity: cfg.ui.opacity,
    clickThrough: cfg.ui.clickThrough,
    hotkeys: cfg.hotkeys,
  };
}

function pushState() {
  if (win && !win.isDestroyed()) win.webContents.send('state', buildState());
}

// Debounced push (events can arrive in bursts); a steady 1s tick keeps the
// live run timer moving even when nothing new is logged.
function schedulePush() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; pushState(); }, 150);
}

// ------------------------------------------------------------------- window

function createWindow() {
  const b = cfg.ui.bounds || {};
  win = new BrowserWindow({
    width: b.width || 330,
    height: b.height || 400,
    x: b.x,
    y: b.y,
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: false, // show in taskbar so it's a normal, closable window
    backgroundColor: '#00000000',
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.setIgnoreMouseEvents(false); // always interactive (click-through removed)

  // Diagnostics: write renderer console + crashes to a file (Electron GUI stdout
  // isn't captured on Windows).
  win.webContents.on('console-message', (_e, _lvl, message) => {
    try { fs.appendFileSync(path.join(userDir, 'renderer.log'), `${new Date().toISOString()} ${message}\n`); } catch { /* */ }
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    try { fs.appendFileSync(path.join(userDir, 'renderer.log'), `RENDER GONE: ${d.reason}\n`); } catch { /* */ }
  });

  win.on('move', persistBoundsSoon);
  win.on('resize', persistBoundsSoon);
  win.webContents.on('did-finish-load', () => pushState());
}

function persistBoundsSoon() {
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    if (win && !win.isDestroyed()) {
      cfg.ui.bounds = win.getBounds();
      cfgStore.saveConfig(userDir, cfg);
    }
  }, 500);
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  try {
    globalShortcut.register(cfg.hotkeys.toggle, () => {
      if (!win) return;
      if (win.isVisible()) win.hide();
      else win.show();
    });
    if (cfg.hotkeys.capture) {
      globalShortcut.register(cfg.hotkeys.capture, async () => {
        try {
          lastCapture = await captureScreenToFile();
          pushState();
        } catch (e) { gggLastError = 'capture: ' + String(e.message || e); pushState(); }
      });
    }
  } catch (e) { /* invalid accelerator — ignore */ }
}

// ---------------------------------------------------------------------- IPC

// Merge a per-run override field, dropping the key entirely when it empties out.
function patchOverride(id, patch) {
  const cur = { ...(overrides[id] || {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete cur[k];
    else cur[k] = v;
  }
  if (Object.keys(cur).length) overrides[id] = cur;
  else delete overrides[id];
  cfgStore.saveOverrides(userDir, overrides);
  pushState();
}

// Manually exclude a run from the stats (false-positive auto-complete, test run…).
ipcMain.handle('exclude-run', (_e, { id, value }) => {
  patchOverride(id, { excluded: value ? true : null });
});

ipcMain.handle('set-revenue', (_e, { id, value }) => {
  const n = value === '' || value == null ? null : Number(value);
  patchOverride(id, { revenue: Number.isFinite(n) ? n : null });
});

ipcMain.handle('set-cost', (_e, { id, value }) => {
  const n = value === '' || value == null ? null : Number(value);
  patchOverride(id, { manualCost: Number.isFinite(n) ? n : null });
});

ipcMain.handle('clear-captured', (_e, id) => {
  patchOverride(id, { capturedStacks: null });
});

ipcMain.handle('set-auto-capture', (_e, on) => {
  cfg.autoCapture = !!on;
  cfgStore.saveConfig(userDir, cfg);
  if (on) enableAutoCapture(); else disableAutoCapture();
  pushState();
  return { ok: autoCaptureActive, error: gggLastError };
});

ipcMain.handle('set-price', (_e, { key, value }) => {
  if (!cfg.prices) cfg.prices = {};
  const n = value === '' || value == null ? null : Number(value);
  if (Number.isFinite(n)) cfg.prices[key] = n;
  else delete cfg.prices[key];
  cfgStore.saveConfig(userDir, cfg);
  pushState();
});

ipcMain.handle('set-opacity', (_e, value) => {
  cfg.ui.opacity = Math.max(0.3, Math.min(1, value));
  cfgStore.saveConfig(userDir, cfg);
  pushState();
});

ipcMain.handle('apply-config', async (_e, patch) => {
  const needsReinit =
    ('logPath' in patch && patch.logPath !== cfg.logPath) ||
    ('character' in patch && patch.character !== cfg.character) ||
    ('minCompleteMinutes' in patch && patch.minCompleteMinutes !== cfg.minCompleteMinutes) ||
    ('maxDeaths' in patch && patch.maxDeaths !== cfg.maxDeaths);

  if ('logPath' in patch) cfg.logPath = patch.logPath || null;
  if ('character' in patch) cfg.character = patch.character || null;
  if ('leagueStartIso' in patch) cfg.leagueStartIso = patch.leagueStartIso || null;
  if ('minCompleteMinutes' in patch) cfg.minCompleteMinutes = Number(patch.minCompleteMinutes) || 4;
  if ('maxDeaths' in patch) cfg.maxDeaths = Number(patch.maxDeaths);
  cfgStore.saveConfig(userDir, cfg);

  if (needsReinit) await initData();
  else pushState();
});

ipcMain.handle('pick-log', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Select Path of Exile 2 Client.txt',
    properties: ['openFile'],
    filters: [{ name: 'Log', extensions: ['txt'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  cfg.logPath = r.filePaths[0];
  cfgStore.saveConfig(userDir, cfg);
  await initData();
  return cfg.logPath;
});

ipcMain.handle('loadout', (_e, action) => {
  if (!loadout) return;
  switch (action) {
    case 'clear-waystone': {
      const raw = loadout.waystone && loadout.waystone.raw;
      loadout.clearWaystone();
      if (clipWatch) clipWatch.reset(raw);
      break;
    }
    case 'clear-tablets': {
      const raws = loadout.tablets.map((t) => t.raw);
      loadout.clearTablets();
      if (clipWatch) clipWatch.reset(raws);
      break;
    }
    case 'capture': if (clipWatch) clipWatch.capture(); break;
    case 'toggle-grinding':
      loadout.grinding = !loadout.grinding;
      cfg.grinding = loadout.grinding;
      cfgStore.saveConfig(userDir, cfg);
      break;
    case 'toggle-lock-tablets':
      loadout.lockTablets = !loadout.lockTablets;
      cfg.lockTablets = loadout.lockTablets;
      cfgStore.saveConfig(userDir, cfg);
      break;
  }
  pushState();
});

// ---- GGG OAuth (PoE2 account data) ----
function saveToken(tok) {
  cfg.ggg.token = tok;
  cfgStore.saveConfig(userDir, cfg);
}

ipcMain.handle('set-ggg-client-id', (_e, value) => {
  cfg.ggg.clientId = (value || '').trim() || null;
  cfgStore.saveConfig(userDir, cfg);
  pushState();
});

ipcMain.handle('set-ggg-character', (_e, value) => {
  cfg.ggg.character = (value || '').trim() || null;
  cfgStore.saveConfig(userDir, cfg);
  pushState();
});

ipcMain.handle('ggg-connect', async () => {
  gggLastError = null;
  if (!cfg.ggg.clientId) { gggLastError = 'Set your GGG client_id first.'; pushState(); return { ok: false }; }
  try {
    const tok = await gggOAuth.runAuthFlow({
      clientId: cfg.ggg.clientId,
      openUrl: (url) => shell.openExternal(url),
    });
    saveToken(tok);
    pushState();
    return { ok: true };
  } catch (e) {
    gggLastError = String(e.message || e);
    pushState();
    return { ok: false, error: gggLastError };
  }
});

ipcMain.handle('ggg-disconnect', () => {
  cfg.ggg.token = null;
  cfgStore.saveConfig(userDir, cfg);
  gggLastError = null;
  pushState();
});

// Capture a real PoE2 character response so the rucksack parser can be built
// against the actual shape (we deliberately don't guess it). Writes raw JSON to
// userData and returns the path.
ipcMain.handle('ggg-capture-sample', async () => {
  gggLastError = null;
  try {
    const client = new Poe2Client({ clientId: cfg.ggg.clientId, token: cfg.ggg.token, onToken: saveToken });
    const charName = cfg.ggg.character || (tracker && tracker.character);
    const list = await client.listCharacters();
    const result = { characters: list };
    if (charName) result.character = await client.getCharacter(charName);
    const out = path.join(userDir, 'ggg-character-sample.json');
    fs.writeFileSync(out, JSON.stringify(result, null, 2));
    pushState();
    return { ok: true, path: out, characterName: charName };
  } catch (e) {
    gggLastError = String(e.message || e);
    pushState();
    return { ok: false, error: gggLastError };
  }
});

// ---- Screen capture (for inventory CV) ----
// Grabs the primary display at full pixel resolution and saves a PNG to userData.
// Used to calibrate the CV grid and, later, to read the rucksack live.
async function captureScreenToFile(name = 'inventory-shot.png') {
  const display = screen.getPrimaryDisplay();
  const sf = display.scaleFactor || 1;
  const w = Math.round(display.size.width * sf);
  const h = Math.round(display.size.height * sf);
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
  const src = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
  if (!src) throw new Error('no screen source available');
  const out = path.join(userDir, name);
  fs.writeFileSync(out, src.thumbnail.toPNG());
  return { path: out, width: w, height: h, scaleFactor: sf };
}

ipcMain.handle('capture-screen', async () => {
  try {
    lastCapture = await captureScreenToFile();
    pushState();
    return { ok: true, ...lastCapture };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

ipcMain.handle('window', (_e, action) => {
  if (!win) return;
  if (action === 'close') win.close();
  if (action === 'minimize') win.minimize();
});

// --------------------------------------------------------------- app start

app.whenReady().then(async () => {
  userDir = app.getPath('userData');
  cfg = cfgStore.loadConfig(userDir);
  overrides = cfgStore.loadOverrides(userDir);

  // Loadout + clipboard watcher persist across log/config reinits so a staged
  // waystone isn't lost when settings change. Not used in replay mode.
  loadout = new Loadout({
    grinding: !!cfg.grinding,
    lockTablets: !!cfg.lockTablets,
  });
  if (!REPLAY) {
    clipWatch = new ClipboardWatcher((item) => {
      // Waystone/tablet → loadout staging.
      if (item.kind === 'WAYSTONE' || item.kind === 'TABLET') {
        const r = loadout.ingest(item);
        if (r.action === 'staged' && item.kind === 'WAYSTONE') attachWaystoneToRun(item);
        if (r.action === 'staged') pushState();
        return;
      }
      // Anything else priceable → run loot. When auto-capture is on, the
      // Ctrl+Click hook owns this (avoid double-counting).
      if (!autoCaptureActive) captureLoot(item);
    }).start();
    if (cfg.autoCapture) enableAutoCapture();
  }
  loadPrices();
  setInterval(loadPrices, 30 * 60 * 1000); // refresh prices every 30 min

  createWindow();
  registerHotkeys();
  await initData();

  // Steady tick so the active-run timer advances in live mode.
  setInterval(() => { if (!REPLAY) pushState(); }, 1000);
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (clipWatch) clipWatch.stop();
  disableAutoCapture();
});
app.on('window-all-closed', () => app.quit());
