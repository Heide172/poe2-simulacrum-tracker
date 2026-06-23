'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Config + persisted state. Files live in Electron's userData dir:
 *   config.json     — user settings (log path, league start, thresholds, UI)
 *   overrides.json  — per-run manual "completed" overrides, keyed by run id
 */

const DEFAULT_CONFIG = {
  logPath: null,        // resolved on first run if null
  character: null,      // null = auto-detect from level-ups
  leagueStartIso: null, // e.g. "2026-06-01"; null = treat all history as "this league"
  minCompleteMinutes: 4,
  maxDeaths: 3,
  prices: {},           // manual price book (key -> divines); Simulacrum = sim input cost
  autoCapture: false,   // auto Ctrl+C on Ctrl+Click to capture dumped currency (injects input)
  ggg: {                // GGG OAuth (PoE2 account data); token stored locally only
    clientId: null,
    token: null,        // { accessToken, refreshToken, expiresAt, scope }
    character: null,    // PoE2 character to read (defaults to tracked character)
  },
  ui: {
    opacity: 0.92,
    bounds: null,       // { x, y, width, height }
    clickThrough: false,
  },
  hotkeys: {
    toggle: 'CommandOrControl+Shift+S',
    clickThrough: 'CommandOrControl+Shift+X',
    capture: 'CommandOrControl+Shift+I', // grab a full-screen shot (inventory CV)
  },
};

// Common Client.txt locations (Steam + standalone), Windows first.
function logCandidates() {
  const c = [];
  if (process.env.POE_LOG) c.push(process.env.POE_LOG);
  const drives = ['C', 'D', 'E', 'F', 'G'];
  for (const d of drives) {
    c.push(`${d}:/SteamLibrary/steamapps/common/Path of Exile 2/logs/Client.txt`);
    c.push(`${d}:/Steam/steamapps/common/Path of Exile 2/logs/Client.txt`);
    c.push(`${d}:/Program Files (x86)/Steam/steamapps/common/Path of Exile 2/logs/Client.txt`);
    c.push(`${d}:/Program Files (x86)/Grinding Gear Games/Path of Exile 2/logs/Client.txt`);
    c.push(`${d}:/Path of Exile 2/logs/Client.txt`);
  }
  return c;
}

function detectLogPath() {
  for (const p of logCandidates()) {
    try { if (fs.existsSync(p)) return p; } catch { /* ignore */ }
  }
  return null;
}

function readJson(file, fallback) {
  try {
    return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    return { ...fallback };
  }
}

function writeJson(file, obj) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj, null, 2));
  } catch (e) {
    // best-effort persistence
  }
}

function loadConfig(dir) {
  const cfg = readJson(path.join(dir, 'config.json'), DEFAULT_CONFIG);
  cfg.ui = { ...DEFAULT_CONFIG.ui, ...(cfg.ui || {}) };
  cfg.hotkeys = { ...DEFAULT_CONFIG.hotkeys, ...(cfg.hotkeys || {}) };
  cfg.ggg = { ...DEFAULT_CONFIG.ggg, ...(cfg.ggg || {}) };
  if (!cfg.prices) cfg.prices = {};
  return cfg;
}
function saveConfig(dir, cfg) { writeJson(path.join(dir, 'config.json'), cfg); }

function loadOverrides(dir) { return readJson(path.join(dir, 'overrides.json'), {}); }
function saveOverrides(dir, ov) { writeJson(path.join(dir, 'overrides.json'), ov); }

function leagueStartMs(cfg) {
  if (!cfg.leagueStartIso) return null;
  const t = new Date(cfg.leagueStartIso + 'T00:00:00').getTime();
  return Number.isFinite(t) ? t : null;
}

module.exports = {
  DEFAULT_CONFIG,
  detectLogPath,
  loadConfig,
  saveConfig,
  loadOverrides,
  saveOverrides,
  leagueStartMs,
};
