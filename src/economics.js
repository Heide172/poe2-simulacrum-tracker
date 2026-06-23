'use strict';

/**
 * Economics — turns runs + a price book into the north-star metric:
 * **net divines per hour, per strategy** (HANDOFF §1).
 *
 * P1 (no API): cost is computed from a manual price book; revenue is entered by
 * hand per run (blank = unknown, excluded from profit). P2 will auto-price the
 * loadout from poe2scout and auto-fill revenue from a stash-diff.
 *
 * Cost model:
 *   - Waystone: 1 consumed per map. Priced by tier (all "T15 Waystone" share a price).
 *   - Tablet: sticky, seeds N maps ("N uses remaining"), so its price is
 *     **amortized per map** (price / uses). A 10-use tablet at 2 div = 0.2 div/map.
 *
 * All functions are pure so they can be unit-tested headless.
 */

const DEFAULT_TABLET_USES = 1; // when a tablet has no "uses remaining" line

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round = (n) => Math.round(n * 1000) / 1000;

/** Price-book key for a waystone: "<base> T<tier>", e.g. "Waystone T15". */
function waystonePriceKey(ws) {
  if (!ws) return null;
  const base = ws.baseType || 'Waystone';
  return ws.tier != null ? `${base} T${ws.tier}` : base;
}

/** Price-book key for a tablet: its base type, e.g. "Irradiated Tablet". */
function tabletPriceKey(tab) {
  return tab ? (tab.baseType || 'Tablet') : null;
}

/**
 * Cost of one map's inputs given a loadout snapshot ({ waystone, tablets }).
 * Tablets are amortized over their uses. Returns { cost, lines } where lines is
 * an itemized breakdown for display.
 * @param {object} active loadout snapshot (run.loadout)
 * @param {Object<string,number>} prices price book (key -> divines)
 */
function loadoutCost(active, prices = {}) {
  const lines = [];
  let cost = 0;
  if (active && active.waystone) {
    const key = waystonePriceKey(active.waystone);
    const price = num(prices[key]);
    cost += price;
    lines.push({ kind: 'waystone', key, price, uses: 1, perMap: round(price) });
  }
  if (active && active.tablets) {
    for (const t of active.tablets) {
      const key = tabletPriceKey(t);
      const uses = t.uses && t.uses > 0 ? t.uses : DEFAULT_TABLET_USES;
      const price = num(prices[key]);
      const perMap = price / uses;
      cost += perMap;
      lines.push({ kind: 'tablet', key, price, uses, perMap: round(perMap) });
    }
  }
  return { cost: round(cost), lines };
}

/**
 * Per-run economics. `run.manualCost` (if set) overrides the computed loadout
 * cost — useful for content the price book doesn't model (e.g. Simulacrum
 * splinters). `run.revenue` is the manually-entered gross divines (null/undefined
 * = unknown).
 */
function runEconomics(run, prices = {}) {
  const computedCost = run.loadout ? loadoutCost(run.loadout, prices).cost : 0;
  const cost = run.manualCost != null ? num(run.manualCost) : computedCost;
  const revenue = run.revenue != null ? num(run.revenue) : null;
  const net = revenue == null ? null : round(revenue - cost);
  const hours = (run.activeMs || 0) / 3.6e6;
  // Divide by at least 1 hour so a short sample isn't extrapolated upward — the
  // rate never exceeds what was actually earned (no predictive inflation).
  const divPerHour = net != null ? round(net / Math.max(hours, 1)) : null;
  return { cost, revenue, net, hours: round(hours), divPerHour };
}

/**
 * Group runs into strategy cards and rank by net div/hour.
 * @param {object[]} runs each: { activeMs, deaths, revenue?, manualCost?, loadout?, strategyKey? }
 * @param {Object<string,number>} prices price book
 * @param {(run)=>string} [keyFn] strategy grouping key (defaults to run.strategyKey)
 */
function strategyCards(runs, prices = {}, keyFn = (r) => r.strategyKey || 'unknown') {
  const groups = new Map();
  for (const run of runs) {
    const key = keyFn(run);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(run);
  }

  const cards = [];
  for (const [key, rs] of groups) {
    let totalCost = 0;   // cost across ALL runs ("what you spent")
    let net = 0;         // net across runs with KNOWN revenue
    let revenue = 0;     // gross across known runs
    let msAll = 0;       // wall/active time across all runs
    let msKnown = 0;     // time across known-revenue runs (for div/hour)
    let deaths = 0;
    let knownCount = 0;

    for (const run of rs) {
      const e = runEconomics(run, prices);
      totalCost += e.cost;
      msAll += run.activeMs || 0;
      deaths += run.deaths || 0;
      if (e.net != null) {
        net += e.net;
        revenue += e.revenue;
        msKnown += run.activeMs || 0;
        knownCount += 1;
      }
    }

    const hoursKnown = msKnown / 3.6e6;
    cards.push({
      key,
      count: rs.length,
      knownCount, // how many of those runs have revenue entered
      deaths,
      avgDeaths: rs.length ? round(deaths / rs.length) : 0,
      totalCost: round(totalCost),
      totalRevenue: round(revenue),
      net: knownCount ? round(net) : null,
      hours: round(msAll / 3.6e6),
      // Floor the denominator at 1h so the rate never exceeds the net earned.
      divPerHour: knownCount ? round(net / Math.max(hoursKnown, 1)) : null,
      sample: rs[rs.length - 1], // most recent run, for label/loadout display
    });
  }

  // Rank by net div/hour, best first; strategies with no revenue yet sink down.
  cards.sort((a, b) => (b.divPerHour ?? -Infinity) - (a.divPerHour ?? -Infinity));
  return cards;
}

module.exports = {
  loadoutCost,
  runEconomics,
  strategyCards,
  waystonePriceKey,
  tabletPriceKey,
  DEFAULT_TABLET_USES,
};
