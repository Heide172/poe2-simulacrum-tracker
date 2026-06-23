'use strict';

const assert = require('assert');
const { Loadout } = require('../src/loadout');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };

const WAYSTONE = `Item Class: Waystones
Rarity: Rare
Graven Course
Waystone (Tier 15)
--------
Waystone Drop Chance: +85% (augmented)
--------
Item Level: 80
--------
Corrupted`;

const TABLET = `Item Class: Tablet
Rarity: Rare
Interdimensional Invocation
Irradiated Tablet
--------
Item Level: 79
--------
{ Implicit Modifier }
Adds Irradiated to a Map
--------
{ Prefix Modifier "Collector's" (Tier: 1) }
10(8-12)% increased Rarity of Items found in Map`;

console.log('loadout: staging + reminder state machine');
let L = new Loadout();
L.onLocation('hideout');
ok('starts in stage phase', L.state().phase === 'stage' && L.state().icon === '🟠');

ok('random item ignored', L.ingest('just some text').action === 'ignored');
ok('still stage after junk', L.state().phase === 'stage');

const r1 = L.ingest(TABLET);
ok('tablet staged', r1.action === 'staged' && r1.kind === 'tablet');
ok('tablet does not satisfy waystone reminder', L.state().phase === 'stage');
ok('tablet count tracked', L.state().tablets === 1);

const r2 = L.ingest(WAYSTONE);
ok('waystone staged', r2.action === 'staged' && r2.kind === 'waystone');
ok('now ready (green)', L.state().phase === 'ready' && L.state().icon === '🟢');
ok('ready label has tier', /T15/.test(L.state().label));

// Enter a map: waystone consumed, snapshot taken.
const t1 = L.onLocation('map');
ok('map-open event', t1 && t1.event === 'map-open');
ok('mapping phase', L.state().phase === 'mapping' && L.state().icon === '⚪');
ok('waystone consumed on open', L.waystone === null);
ok('mapping shows the consumed waystone', /T15/.test(L.state().label));
ok('tablets persist into map snapshot', L.state().tablets === 1);

// Back to hideout: re-arm; tablets are sticky.
const t2 = L.onLocation('hideout');
ok('home event', t2 && t2.event === 'home');
ok('back to stage (waystone consumed)', L.state().phase === 'stage');
ok('tablets still sticky', L.state().tablets === 1);

console.log('loadout: no-loadout warning');
let L2 = new Loadout();
L2.onLocation('hideout');
const w = L2.onLocation('map'); // open a map with nothing staged
ok('map-open-no-loadout event', w && w.event === 'map-open-no-loadout');
ok('warn phase (red)', L2.state().phase === 'warn' && L2.state().icon === '🔴');
ok('active flagged noLoadout', L2.active.noLoadout === true);

console.log('loadout: Simulacrum does NOT consume/reset the staged waystone');
let L3 = new Loadout();
L3.ingest(WAYSTONE);
L3.onLocation('hideout');
L3.onLocation('sim', 'simseed');
ok('sim phase (neutral)', L3.state().phase === 'sim');
ok('sim keeps waystone staged', L3.waystone !== null);
ok('no map-open event for sim', L3.onLocation('sim', 'simseed') === null);
// refill: sim -> hideout -> same sim, waystone must survive
L3.onLocation('hideout');
L3.onLocation('sim', 'simseed');
ok('waystone survives sim refill', L3.waystone !== null);

console.log('loadout: same map seed re-entry is a continuation (no re-warn)');
let L7 = new Loadout();
L7.ingest(WAYSTONE);
L7.onLocation('hideout');
const open = L7.onLocation('map', 'mapA');
ok('first map open consumes', open.event === 'map-open' && L7.waystone === null);
L7.onLocation('hideout');
ok('re-enter same map = no event (continuation)', L7.onLocation('map', 'mapA') === null);
ok('no false no-loadout on refill', L7.state().phase === 'mapping');

console.log('loadout: tablet dedupe + clear + grinding');
let L4 = new Loadout();
L4.ingest(TABLET);
L4.ingest(TABLET);
ok('duplicate tablet not re-added', L4.tablets.length === 1);
L4.clearTablets();
ok('clearTablets empties set', L4.tablets.length === 0);

let L5 = new Loadout({ grinding: true });
L5.ingest(WAYSTONE);
L5.onLocation('hideout');
L5.onLocation('map');
ok('grinding keeps waystone on open', L5.waystone !== null);

console.log('loadout: strategy key');
let L6 = new Loadout();
L6.ingest(WAYSTONE);
L6.ingest(TABLET);
L6.onLocation('hideout');
L6.onLocation('map');
ok('key includes tier + tablet base', /T15Waystone/.test(L6.key()) && /Irradiated Tablet/.test(L6.key()));

console.log(`\n${n} assertions passed.`);
