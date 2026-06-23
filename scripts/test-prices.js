'use strict';

const assert = require('assert');
const { buildPriceMap, toDivine, priceOf, valueStacks, fetchPriceBook } = require('../src/prices');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };
const near = (a, b) => Math.abs(a - b) < 1e-6;

// Real shape from the live API: PascalCase ApiId/Text/CurrentPrice, Exalted base
// (Divine = 187 ex). Field casing matters — JS is case-sensitive.
const ITEMS = [
  { ApiId: 'divine', Text: 'Divine Orb', CurrentPrice: 187.0 },
  { ApiId: 'mirror', Text: 'Mirror of Kalandra', CurrentPrice: 1519375.0 },
  { ApiId: 'perfect-exalted-orb', Text: 'Perfect Exalted Orb', CurrentPrice: 93.5 },
  { ApiId: 'annul', Text: 'Orb of Annulment', CurrentPrice: 26.71 },
  { ApiId: 'exalted', Text: 'Exalted Orb', CurrentPrice: 1.0 },
];

console.log('prices: build map + divine conversion');
const map = buildPriceMap(ITEMS);
ok('divine price detected', map.divineExalted === 187);
ok('byApiId populated', map.byApiId['mirror'] === 1519375);
ok('byName lowercased', map.byName['orb of annulment'] === 26.71);
ok('toDivine converts', near(toDivine(187, 187), 1));
ok('mirror in divines', near(toDivine(1519375, 187), 1519375 / 187));

console.log('prices: lookup by apiId and name');
ok('priceOf by apiId', near(priceOf(map, { apiId: 'divine' }), 1));
ok('priceOf by name (case-insensitive)', near(priceOf(map, { name: 'Mirror of Kalandra' }), 1519375 / 187));
ok('priceOf unknown -> null', priceOf(map, { apiId: 'nonsense' }) === null);
ok('exalted is ~1/187 div', near(priceOf(map, { apiId: 'exalted' }), 1 / 187));

console.log('prices: value a pile of drops');
const drops = [
  { apiId: 'divine', count: 3 },              // 3 div
  { name: 'Exalted Orb', count: 187 },        // 187 ex = 1 div
  { apiId: 'unpriceable', count: 5 },         // unknown
];
const v = valueStacks(map, drops);
ok('total divines', near(v.total, 4)); // 3 + 1 + 0
ok('unpriced tracked', v.unpriced.length === 1 && v.unpriced[0].apiId === 'unpriceable');
ok('line values', near(v.lines[0].value, 3) && near(v.lines[1].value, 1) && v.lines[2].value === null);

console.log('prices: fetchPriceBook with injected fetch (offline)');
(async () => {
  const fakeFetch = async (url) => {
    const u = String(url);
    const json = () => {
      if (u.endsWith('/poe2/Leagues')) return [{ Value: 'Fate of the Vaal', IsCurrent: true }];
      if (u.includes('Category=currency')) {
        return { CurrentPage: 1, Pages: 1, Total: 2, Items: [
          { ApiId: 'divine', Text: 'Divine Orb', CurrentPrice: 187 },
          { ApiId: 'chaos', Text: 'Chaos Orb', CurrentPrice: 0.5 },
        ] };
      }
      return { CurrentPage: 1, Pages: 1, Total: 0, Items: [] };
    };
    return { ok: true, status: 200, json: async () => json() };
  };
  const book = await fetchPriceBook(null, { fetchImpl: fakeFetch, categories: ['currency'] });
  ok('resolved current league', book.league === 'Fate of the Vaal');
  ok('book has divine', book.divineExalted === 187);
  ok('book priced chaos', near(priceOf(book, { apiId: 'chaos' }), 0.5 / 187));

  console.log(`\n${n} assertions passed.`);
})();
