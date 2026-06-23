'use strict';

const { valueStacks } = require('./prices');

/**
 * Earnings engine — computes what was picked up during a run by diffing the
 * character's rucksack (PoE2 loot bag) against a baseline taken at run start,
 * then values the gain in divines via the price book.
 *
 * Lifecycle (ties into the run/loadout state machine):
 *   - map opens  → take a baseline snapshot of the rucksack
 *   - during run → poll rucksack every ~10–15s, earnings = gain vs baseline (live)
 *   - map closes → freeze the final gain (snapshot is taken on the map→hideout
 *     transition, BEFORE you stash in the hideout, so it captures the full haul)
 *
 * A "snapshot" is a list of stacks: [{ key, name?, apiId?, count }]. `key` is a
 * stable identity (apiId or normalized name). This module is format-agnostic:
 * extracting stacks from the raw character JSON is a separate adapter built from
 * a real API sample (we don't guess that shape).
 *
 * Mid-run caveat: gain is computed from positive deltas + new stacks. If you
 * move loot OUT of the rucksack mid-run (stash/craft), that portion is
 * undercounted — there is no PoE2 stash API to reconcile against. In practice
 * you stash in the hideout AFTER the run, so the end-of-run snapshot is whole.
 */

const norm = (s) => String(s || '').trim().toLowerCase();

/** Stable key for a stack: prefer apiId, else normalized name, else key. */
function stackKey(s) {
  return norm(s.apiId || s.key || s.name);
}

/** Sum stacks into { key: { count, name, apiId } } (merging duplicate keys). */
function toCountMap(stacks) {
  const m = {};
  for (const s of stacks || []) {
    const k = stackKey(s);
    if (!k) continue;
    if (!m[k]) m[k] = { count: 0, name: s.name || null, apiId: s.apiId || null, key: k };
    m[k].count += Number(s.count) || 0;
  }
  return m;
}

/**
 * Positive gain of `current` over `baseline` (new stacks + increased stacks).
 * @returns {Array<{key,name,apiId,count}>}
 */
function gainedStacks(baseline, currentStacks) {
  // baseline may be a stack list or an already-built count-map.
  const base = Array.isArray(baseline) ? toCountMap(baseline) : (baseline || {});
  const cur = toCountMap(currentStacks);
  const out = [];
  for (const k of Object.keys(cur)) {
    const delta = cur[k].count - (base[k] ? base[k].count : 0);
    if (delta > 0) out.push({ key: k, name: cur[k].name, apiId: cur[k].apiId, count: delta });
  }
  return out;
}

/**
 * Value the gain of a run in divines.
 * @param {object|Array} baseline  count-map or stack list captured at run start
 * @param {Array} currentStacks    current rucksack stacks
 * @param {object} priceMap        from prices.buildPriceMap / fetchPriceBook
 * @returns {{ total:number, gained:Array, lines:Array, unpriced:Array }}
 */
function valueRun(baseline, currentStacks, priceMap) {
  const gained = gainedStacks(baseline, currentStacks);
  const valued = valueStacks(priceMap, gained.map((g) => ({ apiId: g.apiId, name: g.name, count: g.count })));
  return { total: valued.total, gained, lines: valued.lines, unpriced: valued.unpriced };
}

/**
 * Tracks one run's earnings across polls. Construct at map-open with the
 * baseline rucksack; call update() on each poll; read .total (divines).
 */
class RunEarnings {
  constructor(baselineStacks, priceMap) {
    this.baseline = toCountMap(baselineStacks);
    this.priceMap = priceMap;
    this.total = 0;
    this.gained = [];
    this.unpriced = [];
  }

  setPrices(priceMap) { this.priceMap = priceMap; }

  /** Recompute earnings from the latest rucksack snapshot. */
  update(currentStacks) {
    const r = valueRun(this.baseline, currentStacks, this.priceMap);
    this.total = r.total;
    this.gained = r.gained;
    this.unpriced = r.unpriced;
    return this.total;
  }
}

module.exports = { stackKey, toCountMap, gainedStacks, valueRun, RunEarnings };
