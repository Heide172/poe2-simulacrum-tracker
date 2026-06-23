'use strict';

const assert = require('assert');
const { parseLine, classifyArea } = require('../src/parser');
const { Tracker } = require('../src/tracker');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };

console.log('parser:');
const area = parseLine('2026/06/22 01:06:44 1320295625 2caa233f [DEBUG Client 19072] Generating level 80 area "Delirium_Act1Town" with seed 3131385438');
ok('area type', area.type === 'area' && area.area === 'Delirium_Act1Town' && area.seed === '3131385438');

const load = parseLine('2026/06/22 10:54:37 1355568843 4cba6a95 [INFO Client 3792] [LOADING SCREEN] (Simulacrum of Delusion) Duration = 4.22059 seconds');
ok('loading type', load.type === 'loading' && Math.abs(load.duration - 4.22059) < 1e-6);

const slain = parseLine('2026/06/22 01:11:22 1320573984 3ef23347 [INFO Client 19072] : АйсшотДавалка has been slain.');
ok('slain type + cyrillic', slain.type === 'slain' && slain.char === 'АйсшотДавалка');

const lvl = parseLine('2026/06/15 13:25:39 759834609 3ef23347 [INFO Client 13284] : АйсшотДавалка (Deadeye) is now level 96');
ok('levelup type', lvl.type === 'levelup' && lvl.level === 96 && lvl.ascendancy === 'Deadeye');

ok('banner', parseLine('2026/06/22 10:53:57 ***** LOG FILE OPENING *****').type === 'session_start');
ok('end', parseLine('2026/06/22 11:04:25 1356156062 a1e41514 [INFO Client 3792] Closing game gracefully').type === 'session_end');
ok('noise ignored', parseLine('2026/06/22 10:53:57 1355528062 84b56fbd [INFO Client 3792] [JOB] Start') === null);

console.log('classify:');
ok('sim before town', classifyArea('Delirium_Act1Town') === 'sim');
ok('hideout', classifyArea('HideoutArenaIncursion') === 'hideout');
ok('map', classifyArea('MapAridPlains') === 'map');

console.log('parser: Raven wave detection');
const w7 = parseLine('2026/06/22 00:05:00 1 3ef23347 [INFO Client 1] The Raven: He was a fool to put his trust in you. His power wanes, and he shrivels to nothing.');
ok('wave 7 line parsed', w7 && w7.type === 'sim_wave' && w7.wave === 7);
const w1 = parseLine('2026/06/22 00:01:00 1 3ef23347 [INFO Client 1] The Raven: He did his best to defend Clearfell. One old fool against all the dangers you brought.');
ok('wave 1 line parsed', w1 && w1.wave === 1);
ok('raven taunt ignored', parseLine('2026/06/22 00:01:00 1 3ef23347 [INFO Client 1] The Raven: Stay calm. This is all in my mind.') === null);

console.log('tracker: completed = reached wave 7 + exit to hideout');
const t = new Tracker({ character: 'X' });
[
  '2026/06/22 00:00:00 1 2caa233f [DEBUG Client 1] Generating level 80 area "Delirium_Act1Town" with seed 555',
  '2026/06/22 00:01:00 1 3ef23347 [INFO Client 1] The Raven: He did his best to defend Clearfell.',
  '2026/06/22 00:04:00 1 3ef23347 [INFO Client 1] The Raven: His power wanes, and he shrivels to nothing.',
  '2026/06/22 00:05:00 1 2caa233f [DEBUG Client 1] Generating level 65 area "RoyaleHideout" with seed 1',
].forEach((l) => t.process(parseLine(l)));
let snap = t.snapshot({ now: Date.parse('2026-06-22T00:05:10') });
ok('completed run counted', snap.allTime.count === 1);
ok('reached wave 7', snap.recentRuns[0].maxWave === 7 && snap.recentRuns[0].completed);

console.log('tracker: reached wave 7 but NO exit yet → not counted');
const t2 = new Tracker({ character: 'X' });
[
  '2026/06/22 01:00:00 1 2caa233f [DEBUG Client 1] Generating level 80 area "Delirium_Act1Town" with seed 777',
  '2026/06/22 01:04:00 1 3ef23347 [INFO Client 1] The Raven: His power wanes, and he shrivels to nothing.',
].forEach((l) => t2.process(parseLine(l)));
ok('not counted until exit to hideout', t2.snapshot({ now: Date.parse('2026-06-22T01:04:30') }).allTime.count === 0);

console.log('tracker: run that never reached wave 7 → not counted');
const t3 = new Tracker({ character: 'X' });
[
  '2026/06/22 02:00:00 1 2caa233f [DEBUG Client 1] Generating level 80 area "Delirium_Act1Town" with seed 888',
  '2026/06/22 02:01:00 1 3ef23347 [INFO Client 1] : X has been slain.',
  '2026/06/22 02:02:00 1 2caa233f [DEBUG Client 1] Generating level 65 area "RoyaleHideout" with seed 1',
].forEach((l) => t3.process(parseLine(l)));
ok('incomplete run excluded', t3.snapshot({ now: Date.parse('2026-06-22T02:02:30') }).allTime.count === 0);

console.log('tracker: manual exclude removes a completed run');
const ex = snap.recentRuns[0].id;
snap = t.snapshot({ now: Date.parse('2026-06-22T00:05:10'), overrides: { [ex]: { excluded: true } } });
ok('excluded run not counted', snap.allTime.count === 0);

console.log(`\n${n} assertions passed.`);
