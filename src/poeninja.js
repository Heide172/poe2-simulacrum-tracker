'use strict';

/**
 * poe.ninja PoE2 currency-exchange price source — a complement to poe2scout
 * (covers some items poe2scout lacks, and vice versa).
 *
 * Discovered live endpoint (the API is undocumented; league must be the exact
 * NAME, not the url slug):
 *   GET https://poe.ninja/poe2/api/economy/exchange/current/overview?league=<Name>&type=<Type>
 *   → { core, lines: [{id, primaryValue, ...}], items: [{id, name, detailsId, ...}] }
 * `primaryValue` is the price **in divines** directly (divine=1, exalted≈0.0031).
 * Join lines↔items by `id`.
 *
 * Cloudflare-fronted: requires a browser User-Agent. `mergeOverview` is pure and
 * unit-tested; the fetch is thin and injectable.
 */

const BASE = 'https://poe.ninja/poe2/api/economy/exchange/current/overview';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';

// Exchange overview "type" values that return data (others 404/empty).
const TYPES = ['Currency', 'Fragments', 'Breach', 'Ritual', 'Expedition', 'Delirium', 'Essence', 'Abyss', 'Ultimatum'];

const norm = (s) => String(s || '').trim().toLowerCase();

/** Merge one overview response into a name→divines map (joins lines↔items by id). */
function mergeOverview(data, byName) {
  if (!data || !Array.isArray(data.lines) || !Array.isArray(data.items)) return byName;
  const priceById = {};
  for (const l of data.lines) if (l && l.id != null) priceById[l.id] = Number(l.primaryValue);
  for (const it of data.items) {
    if (!it || !it.name) continue;
    const p = priceById[it.id];
    if (Number.isFinite(p)) byName[norm(it.name)] = p;
  }
  return byName;
}

async function fetchType(league, type, fetchImpl) {
  const f = fetchImpl || globalThis.fetch;
  const url = `${BASE}?league=${encodeURIComponent(league)}&type=${encodeURIComponent(type)}`;
  const res = await f(url, { headers: { 'User-Agent': UA, Referer: 'https://poe.ninja/poe2/economy' } });
  if (!res.ok) return null;
  return res.json();
}

/**
 * Fetch a name→divines price map across the exchange types.
 * @returns {{ byName: Object<string,number>, league: string, count: number }}
 */
async function fetchDivPrices(league, { fetchImpl, types = TYPES } = {}) {
  const byName = {};
  for (const t of types) {
    try { mergeOverview(await fetchType(league, t, fetchImpl), byName); } catch { /* skip type */ }
  }
  return { byName, league, count: Object.keys(byName).length };
}

module.exports = { BASE, TYPES, mergeOverview, fetchType, fetchDivPrices };
