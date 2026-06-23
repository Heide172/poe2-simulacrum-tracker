'use strict';

const assert = require('assert');
const { toCountMap, gainedStacks, valueRun, RunEarnings } = require('../src/earnings');
const { buildPriceMap } = require('../src/prices');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };
// valueStacks rounds totals to 3 decimals, so allow that much slack.
const near = (a, b) => Math.abs(a - b) < 1e-3;

// Price map: Divine = 187 ex base, so divine=1, exalted=1/187, chaos=0.5/187.
const prices = buildPriceMap([
  { ApiId: 'divine', Text: 'Divine Orb', CurrentPrice: 187 },
  { ApiId: 'exalted', Text: 'Exalted Orb', CurrentPrice: 1 },
  { ApiId: 'chaos', Text: 'Chaos Orb', CurrentPrice: 0.5 },
]);

console.log('earnings: count map merges duplicates');
const m = toCountMap([{ apiId: 'exalted', count: 10 }, { apiId: 'exalted', count: 5 }, { apiId: 'divine', count: 1 }]);
ok('merged exalted', m['exalted'].count === 15);
ok('divine present', m['divine'].count === 1);

console.log('earnings: gain = new + increased stacks (positive only)');
const baseline = [{ apiId: 'exalted', count: 40 }, { apiId: 'chaos', count: 100 }];
const current = [
  { apiId: 'exalted', count: 95 },   // +55
  { apiId: 'chaos', count: 100 },    // +0 (ignored)
  { apiId: 'divine', count: 3 },     // new +3
];
const g = gainedStacks(baseline, current);
ok('two gained stacks', g.length === 2);
ok('exalted +55', g.find((x) => x.apiId === 'exalted').count === 55);
ok('divine +3 (new)', g.find((x) => x.apiId === 'divine').count === 3);
ok('unchanged chaos excluded', !g.find((x) => x.apiId === 'chaos'));

console.log('earnings: drop in a stack does not go negative');
const g2 = gainedStacks([{ apiId: 'exalted', count: 50 }], [{ apiId: 'exalted', count: 20 }]);
ok('stashed-out stack ignored (no negative)', g2.length === 0);

console.log('earnings: value the run in divines');
// +55 exalted = 55/187 div, +3 divine = 3 div  → ~3.2941 div
const v = valueRun(baseline, current, prices);
ok('run value in divines', near(v.total, 3 + 55 / 187));
ok('lines valued', v.lines.length === 2);

console.log('earnings: RunEarnings accumulator across polls');
const re = new RunEarnings([{ apiId: 'exalted', count: 40 }], prices);
re.update([{ apiId: 'exalted', count: 50 }]);          // +10 ex
ok('poll 1', near(re.total, 10 / 187));
re.update([{ apiId: 'exalted', count: 90 }, { apiId: 'divine', count: 2 }]); // +50 ex, +2 div
ok('poll 2 grows', near(re.total, 2 + 50 / 187));
ok('gained stacks tracked', re.gained.length === 2);

console.log('earnings: unpriced currency surfaced');
const re2 = new RunEarnings([], prices);
re2.update([{ apiId: 'mystery-orb', count: 5 }, { apiId: 'divine', count: 1 }]);
ok('priced part counted', near(re2.total, 1));
ok('unpriced reported', re2.unpriced.length === 1 && re2.unpriced[0].apiId === 'mystery-orb');

console.log(`\n${n} assertions passed.`);
