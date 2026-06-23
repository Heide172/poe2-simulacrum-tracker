'use strict';

const { parseItem, summarize } = require('./items');

/**
 * Loadout — the per-strategy input model and the "stage your waystone" reminder
 * state machine (HANDOFF §4).
 *
 * Granularity that drove this design:
 *   - **Tablets are sticky**: placed in towers, you grind a region, capture them
 *     occasionally. Modelled as a set we update on capture.
 *   - **Waystone is per-map**: consumed each map, so it must be (re)captured before
 *     each open. This is why a pre-map reminder exists.
 *
 * Two inputs drive the machine:
 *   - `ingest(item|text)` — a clipboard capture. Waystone → stage as the next
 *     map's waystone; Tablet → update the sticky set; anything else is ignored
 *     (so price-checking random items doesn't pollute the loadout).
 *   - `onLocation(kind)` — an area-change from the log (`hideout`/`town`/`map`/
 *     `sim`/…). Entering a map consumes the staged waystone and snapshots the
 *     loadout that map ran with; returning to hideout re-arms the reminder.
 *
 * `state()` returns a glanceable phase for the overlay:
 *   stage   🟠  in hideout, no waystone staged → "STAGE WAYSTONE — Ctrl+C"
 *   ready   🟢  waystone staged                → "READY: <waystone summary>"
 *   mapping ⚪  in a map/sim with a loadout    → "MAPPING: <waystone>"
 *   warn    🔴  map started with NO waystone   → "no-loadout" (run still counts,
 *                                                excluded from strategy aggregates)
 */

const CONTENT_KINDS = new Set(['map', 'sim']);
const HOME_KINDS = new Set(['hideout', 'town']);

class Loadout {
  constructor(opts = {}) {
    this.waystone = null; // staged parsed waystone for the next map, or null
    this.tablets = []; // sticky set of parsed tablets (in towers)
    this.locationKind = null; // last area kind seen from the log
    this.grinding = !!opts.grinding; // "grinding a series": keep waystone on return
    this.lockTablets = !!opts.lockTablets; // ignore further tablet captures until unlocked

    // Snapshot of what the *current* map run opened with (set on map entry).
    this.active = null; // { waystone, tablets, noLoadout, startKind }
    this.lastConsumed = null; // the waystone the last map consumed (for display)
    this.activeSeed = null; // seed of the current content instance (for re-entry detection)
  }

  /**
   * Ingest a clipboard capture. Accepts raw clipboard text or an already-parsed
   * item. Returns { action, kind, summary } describing what was staged.
   */
  ingest(itemOrText) {
    const item = typeof itemOrText === 'string' ? parseItem(itemOrText) : itemOrText;
    if (!item) return { action: 'ignored', reason: 'not-an-item' };

    if (item.kind === 'WAYSTONE') {
      this.waystone = item;
      return { action: 'staged', kind: 'waystone', summary: summarize(item) };
    }
    if (item.kind === 'TABLET') {
      if (this.lockTablets) return { action: 'ignored', reason: 'tablets-locked', kind: 'tablet' };
      // Dedupe by raw text so a re-copy of the same tablet doesn't double-add.
      if (!this.tablets.some((t) => t.raw === item.raw)) this.tablets.push(item);
      return { action: 'staged', kind: 'tablet', summary: summarize(item), count: this.tablets.length };
    }
    return { action: 'ignored', reason: 'other-class', kind: item.kind };
  }

  /** Manually clear the sticky tablet set (e.g. moving to a new region). */
  clearTablets() {
    this.tablets = [];
  }

  /** Manually clear the staged waystone. */
  clearWaystone() {
    this.waystone = null;
  }

  /**
   * React to an area-change. `kind` is from parser.classifyArea; `seed` is the
   * area seed so re-entering the SAME instance (refill trip) is a continuation,
   * not a new map. Returns { event } on a meaningful transition, else null.
   */
  onLocation(kind, seed) {
    const prev = this.locationKind;
    this.locationKind = kind;

    // Simulacrum uses no waystone — never consume/reset the staged waystone or
    // warn. (This is the refill-into-sim bug: sim re-entry must not reset.)
    if (kind === 'sim') {
      if (seed != null) this.activeSeed = seed;
      return null;
    }

    if (kind === 'map') {
      // Re-entry of the same map instance (portalled out and back) = continuation.
      if (seed != null && seed === this.activeSeed) return null;
      if (seed != null) this.activeSeed = seed;
      const noLoadout = !this.waystone;
      this.active = { waystone: this.waystone, tablets: this.tablets.slice(), noLoadout, startKind: kind };
      this.lastConsumed = this.waystone;
      if (!this.grinding) this.waystone = null; // per-map: consumed
      return { event: noLoadout ? 'map-open-no-loadout' : 'map-open', active: this.active };
    }

    // Returning home from content: re-arm display. Tablets stay (sticky); the
    // activeSeed is kept so a refill back into the same instance is recognised.
    if (HOME_KINDS.has(kind) && CONTENT_KINDS.has(prev)) {
      this.active = null;
      return { event: 'home' };
    }

    return null;
  }

  /** Glanceable overlay state. */
  state() {
    // In Simulacrum: waystone-irrelevant. Show a neutral state but keep the
    // staged-waystone reminder intact for the next map.
    if (this.locationKind === 'sim') {
      return {
        phase: 'sim',
        icon: '⚔',
        label: this.waystone ? `Simulacrum · next: ${summarize(this.waystone)}` : 'Simulacrum',
        waystone: this.waystone ? summarize(this.waystone) : null,
        tablets: this.tablets.length,
      };
    }
    if (this.locationKind === 'map') {
      const a = this.active;
      if (a && a.noLoadout) {
        return { phase: 'warn', icon: '🔴', label: 'no-loadout', waystone: null, tablets: a.tablets.length };
      }
      return {
        phase: 'mapping',
        icon: '⚪',
        label: a && a.waystone ? `MAPPING: ${summarize(a.waystone)}` : 'MAPPING',
        waystone: a && a.waystone ? summarize(a.waystone) : null,
        tablets: (a ? a.tablets.length : this.tablets.length),
      };
    }
    // At home (or unknown location): staging.
    if (this.waystone) {
      return {
        phase: 'ready',
        icon: '🟢',
        label: `READY: ${summarize(this.waystone)}`,
        waystone: summarize(this.waystone),
        tablets: this.tablets.length,
      };
    }
    return {
      phase: 'stage',
      icon: '🟠',
      label: 'STAGE WAYSTONE — Ctrl+C',
      waystone: null,
      tablets: this.tablets.length,
    };
  }

  /** A compact strategy key for grouping runs by their inputs (see step 4). */
  key() {
    const ws = this.lastConsumed ? (this.lastConsumed.baseType || 'Waystone') : 'none';
    const tier = this.lastConsumed && this.lastConsumed.tier != null ? `T${this.lastConsumed.tier}` : '';
    const tabs = this.tablets
      .map((t) => t.baseType || 'Tablet')
      .sort()
      .join('+');
    return `${tier}${ws}|${tabs || 'no-tablets'}`;
  }
}

module.exports = { Loadout, CONTENT_KINDS, HOME_KINDS };
