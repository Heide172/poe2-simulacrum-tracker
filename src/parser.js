'use strict';

/**
 * Parser for Path of Exile 2 `Client.txt` log lines.
 *
 * Every normal line looks like:
 *   2026/06/22 01:06:44 1320295625 2caa233f [DEBUG Client 19072] Generating level 80 area "Delirium_Act1Town" with seed 3131385438
 *   <date>      <time>   <uptime>   <hash>   [<lvl>  Client <pid>] <message>
 *
 * The session banner is special (no uptime/hash):
 *   2026/06/22 10:53:57 ***** LOG FILE OPENING *****
 *
 * `parseLine` returns a structured event object or `null` for lines we don't care about.
 * It is a pure function (no state) so it can be unit-tested and reused headless.
 */

const LINE_RE =
  /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2}) (\d+) ([0-9a-f]+) \[(\w+) Client (\d+)\] (.*)$/;

const BANNER_RE =
  /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2}) \*+ LOG FILE OPENING \*+/;

// Message-body matchers. Anchored to keep them cheap.
const RE_AREA = /^Generating level (\d+) area "([^"]+)" with seed (\d+)/;
const RE_LOADING = /^\[LOADING SCREEN\] \(([^)]+)\) Duration = ([\d.]+) seconds/;
const RE_SCENE = /^\[SCENE\] Set Source \[(.*)\]$/;
const RE_LEVELUP = /^: (.+) \(([^)]+)\) is now level (\d+)/;
const RE_SLAIN = /^: (.+) has been slain\.$/;
const RE_WHISPER = /^@(From|To) (.+?): (.*)$/;
const RE_RAVEN = /^The Raven: (.+)$/;

// The Raven narrates one fixed line per Simulacrum wave (7 waves total). Match by
// a distinctive lowercase fragment → wave number. Wave 7 ("shrivels to nothing")
// is the completion marker. Verified against the real Client.txt.
const SIM_WAVE_FRAGMENTS = [
  [1, 'defend clearfell'],
  [2, 'she lost everything'],
  [3, 'you promised him a home'],
  [4, 'no songs will be sung'],
  [5, 'have you no shame'],
  [6, 'because of your lies'],
  [7, 'shrivels to nothing'],
];

function ravenWave(text) {
  const t = text.toLowerCase();
  for (const [n, frag] of SIM_WAVE_FRAGMENTS) if (t.includes(frag)) return n;
  return null;
}

function tsFrom(y, mo, d, h, mi, s) {
  // Log timestamps are local wall-clock; build a local Date.
  return new Date(+y, +mo - 1, +d, +h, +mi, +s).getTime();
}

/**
 * @param {string} line raw log line (without trailing newline)
 * @returns {object|null} event with at least { type, ts }
 */
function parseLine(line) {
  if (!line) return null;

  const banner = BANNER_RE.exec(line);
  if (banner) {
    return { type: 'session_start', ts: tsFrom(banner[1], banner[2], banner[3], banner[4], banner[5], banner[6]), raw: line };
  }

  const m = LINE_RE.exec(line);
  if (!m) return null;

  const ts = tsFrom(m[1], m[2], m[3], m[4], m[5], m[6]);
  const pid = +m[10];
  const msg = m[11];
  const base = { ts, pid, raw: line };

  let mm;
  if ((mm = RE_AREA.exec(msg))) {
    return { ...base, type: 'area', areaLevel: +mm[1], area: mm[2], seed: mm[3] };
  }
  if ((mm = RE_LOADING.exec(msg))) {
    return { ...base, type: 'loading', zone: mm[1], duration: parseFloat(mm[2]) };
  }
  if ((mm = RE_SCENE.exec(msg))) {
    return { ...base, type: 'scene', scene: mm[1] };
  }
  if ((mm = RE_LEVELUP.exec(msg))) {
    return { ...base, type: 'levelup', char: mm[1], ascendancy: mm[2], level: +mm[3] };
  }
  if ((mm = RE_SLAIN.exec(msg))) {
    return { ...base, type: 'slain', char: mm[1] };
  }
  if ((mm = RE_RAVEN.exec(msg))) {
    const wave = ravenWave(mm[1]);
    if (wave != null) return { ...base, type: 'sim_wave', wave, text: mm[1] };
    return null; // Raven taunt without a wave marker — ignore
  }
  if ((mm = RE_WHISPER.exec(msg))) {
    return { ...base, type: 'whisper', dir: mm[1], who: mm[2], text: mm[3] };
  }
  if (msg.indexOf('Closing game gracefully') !== -1) {
    return { ...base, type: 'session_end' };
  }
  return null;
}

/**
 * Classify an internal area name into a coarse kind.
 * IMPORTANT: the Simulacrum arena's internal name is `Delirium_Act1Town`, which
 * also matches /Town/ — so the sim check MUST come first.
 */
function classifyArea(area) {
  if (/^Delirium_Act1Town/i.test(area)) return 'sim';
  if (/Hideout/i.test(area)) return 'hideout';
  if (/^(Map|MapUberBoss|Delirium_HungerBoss|Expedition|MapWorlds)/i.test(area)) return 'map';
  if (/Town/i.test(area)) return 'town';
  return 'other';
}

// The scene/display name for the Simulacrum arena (what shows on the loading screen).
const SIM_SCENE_NAME = 'Simulacrum of Delusion';
const SIM_AREA_PREFIX = 'Delirium_Act1Town';

module.exports = { parseLine, classifyArea, ravenWave, SIM_WAVE_FRAGMENTS, SIM_SCENE_NAME, SIM_AREA_PREFIX, LINE_RE };
