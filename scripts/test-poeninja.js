'use strict';

const assert = require('assert');
const { mergeOverview, fetchDivPrices } = require('../src/poeninja');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };
const near = (a, b) => Math.abs(a - b) < 1e-9;

console.log('poeninja: mergeOverview joins lines<->items by id (prices in divines)');
const data = {
  lines: [
    { id: 'divine', primaryValue: 1 },
    { id: 'alch', primaryValue: 0.0028 },
    { id: 'orphan', primaryValue: 5 }, // line with no matching item
  ],
  items: [
    { id: 'divine', name: 'Divine Orb' },
    { id: 'alch', name: 'Orb of Alchemy' },
    { id: 'noprice', name: 'Mystery' }, // item with no matching line
  ],
};
const m = {};
mergeOverview(data, m);
ok('divine = 1 div', near(m['divine orb'], 1));
ok('alch priced', near(m['orb of alchemy'], 0.0028));
ok('item without line is skipped', !('mystery' in m));
ok('name lowercased', m['divine orb'] !== undefined);

console.log('poeninja: bad input is safe');
mergeOverview(null, m); mergeOverview({}, m);
ok('null/empty no-throw', Object.keys(m).length === 2);

console.log('poeninja: fetchDivPrices with injected fetch');
(async () => {
  const fake = async (url) => ({
    ok: true,
    json: async () => url.includes('type=Currency')
      ? { lines: [{ id: 'divine', primaryValue: 1 }], items: [{ id: 'divine', name: 'Divine Orb' }] }
      : { lines: [], items: [] },
  });
  const r = await fetchDivPrices('Runes of Aldur', { fetchImpl: fake, types: ['Currency', 'Fragments'] });
  ok('aggregated map', r.byName['divine orb'] === 1 && r.count === 1);
  ok('league passed through', r.league === 'Runes of Aldur');
  console.log(`\n${n} assertions passed.`);
})();
