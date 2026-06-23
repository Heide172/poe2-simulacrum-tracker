'use strict';

const assert = require('assert');
const { loadoutCost, runEconomics, strategyCards, waystonePriceKey, tabletPriceKey } = require('../src/economics');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };
const near = (a, b) => Math.abs(a - b) < 1e-6;

// Minimal item-shaped fixtures (only the fields economics reads).
const ws = { kind: 'WAYSTONE', baseType: 'Waystone', tier: 15 };
const tablet = (uses) => ({ kind: 'TABLET', baseType: 'Irradiated Tablet', uses });
const prices = { 'Waystone T15': 1, 'Irradiated Tablet': 2 };

console.log('economics: price keys');
ok('waystone key includes tier', waystonePriceKey(ws) === 'Waystone T15');
ok('tablet key is base', tabletPriceKey(tablet(10)) === 'Irradiated Tablet');

console.log('economics: loadout cost with tablet amortization');
const c1 = loadoutCost({ waystone: ws, tablets: [tablet(10)] }, prices);
// 1 div waystone + 2 div tablet / 10 uses = 1 + 0.2 = 1.2
ok('amortized cost', near(c1.cost, 1.2));
ok('itemized lines', c1.lines.length === 2 && c1.lines[1].perMap === 0.2);

const c2 = loadoutCost({ waystone: ws, tablets: [tablet(0)] }, prices);
ok('zero/absent uses falls back to 1', near(c2.cost, 3)); // 1 + 2/1

const c3 = loadoutCost({ waystone: ws, tablets: [] }, {});
ok('missing prices treated as 0', c3.cost === 0);

console.log('economics: per-run net + div/hour');
const run = { activeMs: 30 * 60 * 1000, deaths: 1, revenue: 7, loadout: { waystone: ws, tablets: [tablet(10)] } };
const e = runEconomics(run, prices);
ok('cost from loadout', near(e.cost, 1.2));
ok('net = revenue - cost', near(e.net, 5.8));
ok('half-hour run', near(e.hours, 0.5));
// Under 1h: denominator floored at 1h, so div/hr = net (no upward extrapolation).
ok('div/hour not extrapolated under 1h', near(e.divPerHour, 5.8));

const unknown = runEconomics({ activeMs: 1e6, loadout: { waystone: ws, tablets: [] } }, prices);
ok('no revenue -> net null', unknown.net === null && unknown.divPerHour === null);

const manual = runEconomics({ activeMs: 3.6e6, revenue: 10, manualCost: 4 }, prices);
ok('manualCost overrides computed', near(manual.cost, 4) && near(manual.net, 6) && near(manual.divPerHour, 6));

console.log('economics: strategy cards ranked by div/hour');
const runs = [
  // Strategy A: two runs, 1 div/h-ish
  { strategyKey: 'A', activeMs: 3.6e6, deaths: 0, revenue: 5, loadout: { waystone: ws, tablets: [tablet(10)] } },
  { strategyKey: 'A', activeMs: 3.6e6, deaths: 2, revenue: 7, loadout: { waystone: ws, tablets: [tablet(10)] } },
  // Strategy B: one rich run
  { strategyKey: 'B', activeMs: 1.8e6, deaths: 0, revenue: 20, loadout: { waystone: ws, tablets: [] } },
  // Strategy A: one run with no revenue yet (counts time, not profit)
  { strategyKey: 'A', activeMs: 3.6e6, deaths: 1, loadout: { waystone: ws, tablets: [tablet(10)] } },
];
const cards = strategyCards(runs, prices);
ok('two strategies', cards.length === 2);
ok('B ranks first (higher div/hour)', cards[0].key === 'B');
// B: net 19 over 0.5h, but denominator floored at 1h → 19 div/h (not 38).
ok('B div/hour floored at 1h', near(cards[0].divPerHour, 19));
const A = cards.find((c) => c.key === 'A');
ok('A counts all 3 runs', A.count === 3 && A.knownCount === 2);
// A net = (5-1.2) + (7-1.2) = 3.8 + 5.8 = 9.6 over 2h known = 4.8 div/h
ok('A div/hour over known runs only', near(A.divPerHour, 4.8));
ok('A avgDeaths over all runs', near(A.avgDeaths, 1)); // (0+2+1)/3

console.log('economics: strategy with no revenue sinks, divPerHour null');
const none = strategyCards([{ strategyKey: 'Z', activeMs: 3.6e6, loadout: { waystone: ws, tablets: [] } }], prices);
ok('null div/hour when no revenue', none[0].divPerHour === null && none[0].net === null);

console.log(`\n${n} assertions passed.`);
