'use strict';

const { classifyArea } = require('./parser');

/**
 * Tracker — consumes parsed events in chronological order and reconstructs
 * Simulacrum runs.
 *
 * A "run" is a single Simulacrum *instance*, identified by its area seed.
 * The Simulacrum arena's internal area name is `Delirium_Act1Town`
 * (scene "Simulacrum of Delusion"). Re-entering the same seed (e.g. portaling
 * to the hideout to refill and coming back) continues the same run; entering a
 * *different* seed, a map, or restarting the game closes it.
 *
 * The PoE2 client log contains NO wave counter and NO per-sim completion/reward
 * line, so true "completed" cannot be read directly. We expose:
 *   - definitive facts: started, active time in arena, deaths in arena, trips
 *   - a clearly-labelled `completedGuess` heuristic (few deaths + enough time)
 *   - a per-run manual override (the honest source of truth) handled at snapshot.
 */

const DEFAULTS = {
  minCompleteMs: 4 * 60 * 1000, // arena time below which a run is unlikely a full clear
  maxDeaths: 3,                 // deaths above which a run is unlikely a clean clear
};

class Tracker {
  constructor(opts = {}) {
    this.opts = { ...DEFAULTS, ...opts };
    this.character = opts.character || null; // pinned main character (death attribution)
    this.characterPinned = !!opts.character;

    this.level = null;
    this.ascendancy = null;

    this.currentArea = null;   // { area, kind, seed, enterTs }
    this.inArenaSince = null;  // ts the player entered the sim arena, or null
    this.currentRun = null;    // active (not yet closed) run, or null
    this.runs = [];            // all runs (closed + the active one)

    this.lastEventTs = null;
  }

  setCharacter(name) {
    this.character = name || null;
    this.characterPinned = !!name;
  }

  /** Feed one parsed event (or null, which is ignored). */
  process(ev) {
    if (!ev) return;
    this.lastEventTs = ev.ts;
    switch (ev.type) {
      case 'area': return this._onArea(ev);
      case 'slain': return this._onSlain(ev);
      case 'sim_wave': return this._onSimWave(ev);
      case 'levelup': return this._onLevelUp(ev);
      case 'session_start': return this._closeActive('session', ev.ts);
      case 'session_end': return this._closeActive('logout', ev.ts);
      default: return;
    }
  }

  _newRun(seed, ts, opts = {}) {
    const run = {
      id: `${seed}@${ts}`,
      seed,
      type: opts.type || 'sim',          // 'sim' | 'map' (maps added when generalized)
      strategyKey: opts.strategyKey || 'Simulacrum',
      loadout: opts.loadout || null,     // { waystone, tablets } snapshot, or null
      mapBase: opts.mapBase || null,
      areaLevel: opts.areaLevel || null,
      startTs: ts,
      endTs: null,
      activeMs: 0,
      entries: 0,
      deaths: 0,
      maxWave: 0,            // highest Simulacrum wave narrated by The Raven
      wave7: false,          // reached the final (7th) wave
      exitedAfterWave7: false, // returned to hideout/town after wave 7 (used the mirror → done)
      endReason: null,
      closed: false,
    };
    this.runs.push(run);
    return run;
  }

  _computeGuess(run) {
    run.completedGuess =
      run.deaths <= this.opts.maxDeaths && run.activeMs >= this.opts.minCompleteMs;
  }

  _closeActive(reason, ts) {
    // Accumulate any in-arena time up to now, then close the active run.
    if (this.inArenaSince != null && this.currentRun) {
      this.currentRun.activeMs += Math.max(0, ts - this.inArenaSince);
    }
    this.inArenaSince = null;
    if (this.currentRun && !this.currentRun.closed) {
      this.currentRun.endTs = ts;
      this.currentRun.endReason = reason;
      this.currentRun.closed = true;
      this._computeGuess(this.currentRun);
    }
    this.currentRun = null;
  }

  _onArea(ev) {
    const kind = classifyArea(ev.area);

    // Leaving the arena (to anywhere): bank the arena time spent so far.
    if (this.inArenaSince != null && this.currentRun) {
      this.currentRun.activeMs += Math.max(0, ev.ts - this.inArenaSince);
      this.inArenaSince = null;
    }

    if (kind === 'sim') {
      if (this.currentRun && !this.currentRun.closed && this.currentRun.seed === ev.seed) {
        // Re-entry into the same Simulacrum instance.
        this.currentRun.entries += 1;
        this.inArenaSince = ev.ts;
      } else {
        // A different sim instance — close the previous run, open a fresh one.
        this._closeActive('next-sim', ev.ts);
        this.currentRun = this._newRun(ev.seed, ev.ts);
        this.currentRun.entries = 1;
        this.inArenaSince = ev.ts;
      }
    } else if (kind === 'hideout' || kind === 'town') {
      // Refill trip — keep the current run open (paused) so a return continues it.
      // Returning home AFTER wave 7 means you used the mirror → run is completed.
      if (this.currentRun && !this.currentRun.closed && this.currentRun.wave7) {
        this.currentRun.exitedAfterWave7 = true;
      }
    } else {
      // Map / other content — the run is over.
      this._closeActive(kind === 'map' ? 'map' : 'other', ev.ts);
    }

    this.currentArea = { area: ev.area, kind, seed: ev.seed, enterTs: ev.ts };
  }

  _onSlain(ev) {
    // Only count the tracked character's deaths, and only while inside the arena.
    if (this.inArenaSince == null || !this.currentRun) return;
    if (this.character && ev.char !== this.character) return;
    this.currentRun.deaths += 1;
  }

  _onSimWave(ev) {
    // The Raven narrates one line per wave; track progress on the active sim run.
    if (!this.currentRun || this.currentRun.closed) return;
    if (ev.wave > this.currentRun.maxWave) this.currentRun.maxWave = ev.wave;
    if (ev.wave >= 7) this.currentRun.wave7 = true;
  }

  _onLevelUp(ev) {
    if (!this.characterPinned && !this.character) this.character = ev.char;
    if (!this.characterPinned && this.character === ev.char) {
      this.level = ev.level;
      this.ascendancy = ev.ascendancy;
    } else if (ev.char === this.character) {
      this.level = ev.level;
      this.ascendancy = ev.ascendancy;
    }
  }

  /**
   * Produce a UI-friendly snapshot.
   * @param {object} o
   * @param {number} o.now          current epoch ms (for the live run timer)
   * @param {number} [o.leagueStart] epoch ms; runs at/after this count as "this league"
   * @param {object} [o.overrides]  { [runId]: { manualCompleted: boolean } }
   * @param {number} [o.recent]     how many recent runs to include (default 8)
   */
  snapshot({ now, leagueStart = null, overrides = {}, recent = 8 } = {}) {
    now = now || this.lastEventTs || Date.now();
    const startOfToday = startOfLocalDay(now);

    const decorate = (run) => {
      const isActive = !run.closed;
      const liveActiveMs =
        run.activeMs + (isActive && this.inArenaSince != null ? Math.max(0, now - this.inArenaSince) : 0);
      const ov = overrides[run.id] || {};
      const excluded = !!ov.excluded;
      // Completed = reached wave 7 AND returned to hideout/town afterward (mirror
      // used), unless manually excluded. No closed/✓-heuristic display anymore.
      const completed = !excluded && run.wave7 && run.exitedAfterWave7;
      return {
        id: run.id,
        seed: run.seed,
        type: run.type,
        strategyKey: run.strategyKey,
        loadout: run.loadout,
        mapBase: run.mapBase,
        areaLevel: run.areaLevel,
        startTs: run.startTs,
        endTs: run.endTs,
        activeMs: liveActiveMs,
        wallMs: (run.endTs || now) - run.startTs,
        entries: run.entries,
        deaths: run.deaths,
        maxWave: run.maxWave,
        wave7: run.wave7,
        endReason: run.endReason,
        active: isActive,
        inArena: isActive && this.inArenaSince != null,
        completed,
        excluded,
        // Economics inputs (manual P1); net/div-hour computed by the economics layer.
        revenue: ov.revenue != null ? ov.revenue : null,
        manualCost: ov.manualCost != null ? ov.manualCost : null,
        capturedStacks: ov.capturedStacks || null,
        waystone: ov.waystone || null,
      };
    };

    const agg = (runs) => {
      const count = runs.length;
      const deaths = runs.reduce((a, r) => a + r.deaths, 0);
      const activeMs = runs.reduce((a, r) => a + r.activeMs, 0);
      return {
        count,
        deaths,
        activeMs,
        avgActiveMs: count ? Math.round(activeMs / count) : 0,
        avgDeaths: count ? +(deaths / count).toFixed(2) : 0,
      };
    };

    // Only COMPLETED runs are counted/shown (the active run shows separately in
    // the current card).
    const completedRuns = this.runs.map(decorate).filter((r) => r.completed);
    const today = completedRuns.filter((r) => r.startTs >= startOfToday);
    const league = leagueStart != null ? completedRuns.filter((r) => r.startTs >= leagueStart) : completedRuns;

    const current = this.currentRun ? decorate(this.currentRun) : null;
    const recentRuns = completedRuns.slice(-recent).reverse();

    return {
      now,
      character: this.character,
      level: this.level,
      ascendancy: this.ascendancy,
      location: this.currentArea
        ? { name: this.currentArea.area, kind: this.currentArea.kind }
        : null,
      inSim: !!(current && current.inArena),
      current,
      today: agg(today),
      league: agg(league),
      allTime: agg(completedRuns),
      leagueStart,
      recentRuns,
      allRuns: completedRuns, // completed runs only, for economics
    };
  }
}

function startOfLocalDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

module.exports = { Tracker, DEFAULTS, startOfLocalDay };
