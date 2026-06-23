'use strict';

/**
 * poe2scout price client — values PoE2 currency/items in divines.
 *
 * Confirmed live (2026-06): realm `poe2`, current league "Fate of the Vaal".
 *   GET /api/poe2/Leagues                                   → leagues (+ IsCurrent)
 *   GET /api/poe2/Leagues/{league}/Items/Categories         → currency category ApiIds
 *   GET /api/poe2/Leagues/{league}/Currencies/ByCategory?Category=currency&PerPage=..&Page=..
 *        → { CurrentPage, Pages, Total, Items: [{ apiId, text, currentPrice }, ...] }
 *
 * `currentPrice` is in the league BASE currency (Exalted Orb). We convert to
 * divines using the Divine Orb's own price (e.g. divine = 187 exalted ⇒ 1 div).
 *
 * The pure mapping/lookup functions are unit-tested; the network fetch is thin
 * and injectable so it can be mocked.
 */

const REALM = 'poe2';
const BASE = 'https://poe2scout.com/api';

// Currency-side categories worth pricing for drop valuation. (Item categories
// like maps/uniques are priced separately; currency covers the bulk of drops.)
const CURRENCY_CATEGORIES = [
  'currency', 'fragments', 'runes', 'essences', 'breach', 'delirium',
  'expedition', 'ritual', 'abyss', 'ultimatum', 'incursion',
];

const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * Build a price map from raw poe2scout currency items.
 * @param {Array<{apiId:string,text:string,currentPrice:number}>} items
 * @returns {{ byApiId: Object, byName: Object, divineExalted: number|null }}
 *   prices are kept in Exalted (the API base); use toDivine() to convert.
 */
function buildPriceMap(items) {
  const byApiId = {};
  const byName = {};
  let divineExalted = null;
  for (const it of items || []) {
    if (!it) continue;
    // poe2scout returns PascalCase (ApiId/Text/CurrentPrice); tolerate camelCase too.
    const apiId = it.ApiId != null ? it.ApiId : it.apiId;
    const text = it.Text != null ? it.Text : it.text;
    const price = Number(it.CurrentPrice != null ? it.CurrentPrice : it.currentPrice);
    if (!Number.isFinite(price)) continue;
    if (apiId) byApiId[norm(apiId)] = price;
    if (text) byName[norm(text)] = price;
    if (norm(apiId) === 'divine' || norm(text) === 'divine orb') divineExalted = price;
  }
  return { byApiId, byName, divineExalted };
}

/** Convert an Exalted-denominated price to divines. Null if divine price unknown. */
function toDivine(exalted, divineExalted) {
  if (!Number.isFinite(exalted) || !divineExalted) return null;
  return exalted / divineExalted;
}

/**
 * Look up an item's unit price (in divines) by apiId or display name.
 * @returns {number|null}
 */
function priceOf(map, { apiId, name } = {}) {
  if (!map) return null;
  let exalted = null;
  if (apiId != null && map.byApiId[norm(apiId)] != null) exalted = map.byApiId[norm(apiId)];
  else if (name != null && map.byName[norm(name)] != null) exalted = map.byName[norm(name)];
  if (exalted == null) return null;
  return toDivine(exalted, map.divineExalted);
}

/**
 * Total value (divines) of a list of stacks.
 * @param {Array<{apiId?:string,name?:string,count?:number}>} stacks
 * @returns {{ total:number, lines:Array, unpriced:Array }}
 */
function valueStacks(map, stacks) {
  let total = 0;
  const lines = [];
  const unpriced = [];
  for (const s of stacks || []) {
    const unit = priceOf(map, s);
    const count = Number(s.count) || 0;
    if (unit == null) {
      unpriced.push(s);
      lines.push({ ...s, unit: null, value: null });
    } else {
      const value = unit * count;
      total += value;
      lines.push({ ...s, unit, value });
    }
  }
  return { total: Math.round(total * 1000) / 1000, lines, unpriced };
}

// ----------------------------------------------------------------- network

async function getJson(url, fetchImpl) {
  const f = fetchImpl || globalThis.fetch;
  const res = await f(url, { headers: { 'User-Agent': 'poe2-sim-tracker/0.1' } });
  if (!res.ok) throw new Error(`poe2scout ${res.status} for ${url}`);
  return res.json();
}

/** Resolve the current PoE2 league name (e.g. "Fate of the Vaal"). */
async function currentLeague(fetchImpl) {
  const leagues = await getJson(`${BASE}/${REALM}/Leagues`, fetchImpl);
  const cur = (leagues || []).find((l) => l.IsCurrent) || (leagues || [])[0];
  return cur ? cur.Value : null;
}

/**
 * Fetch a full currency price map for a league. Pages through the configured
 * currency categories. Returns the same shape as buildPriceMap plus { league }.
 */
async function fetchPriceBook(league, { fetchImpl, categories = CURRENCY_CATEGORIES } = {}) {
  const lg = league || (await currentLeague(fetchImpl));
  const enc = encodeURIComponent(lg);
  const all = [];
  for (const cat of categories) {
    let page = 1;
    let pages = 1;
    do {
      // poe2scout caps PerPage at 250 (300+ → HTTP 422).
      const url = `${BASE}/${REALM}/Leagues/${enc}/Currencies/ByCategory?Category=${cat}&PerPage=250&Page=${page}`;
      let data;
      try { data = await getJson(url, fetchImpl); } catch { break; } // skip a bad category
      const items = data.Items || data.items || [];
      all.push(...items);
      pages = data.Pages || 1;
      page += 1;
    } while (page <= pages);
  }
  const map = buildPriceMap(all);
  return { ...map, league: lg, count: all.length };
}

module.exports = {
  REALM,
  BASE,
  CURRENCY_CATEGORIES,
  buildPriceMap,
  toDivine,
  priceOf,
  valueStacks,
  currentLeague,
  fetchPriceBook,
};
