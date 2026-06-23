'use strict';

const assert = require('assert');
const { ClipboardWatcher } = require('../src/clipboard');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };

const WAYSTONE = `Item Class: Waystones
Rarity: Rare
Graven Course
Waystone (Tier 15)
--------
Item Level: 80`;

// Fake clipboard whose contents we control.
function fakeClip(initial) {
  return {
    text: initial,
    readText() { return this.text; },
    clear() { this.text = ''; },
    writeText(t) { this.text = t; },
  };
}

console.log('clipboard: fires once per new item, ignores junk');
const clip = fakeClip('some pre-existing junk');
const seen = [];
const w = new ClipboardWatcher((item, raw) => seen.push(item), { clipboard: clip, pollMs: 9999 });
w.start(); // seeds `last` with the junk so it isn't treated as a new item

clip.text = 'https://poe2scout.com'; // non-item text
w.capture();
ok('non-item ignored', seen.length === 0);

clip.text = WAYSTONE;
w.capture();
ok('waystone fires once', seen.length === 1 && seen[0].kind === 'WAYSTONE');

w.capture(); // same contents, forced read
ok('same item via capture re-fires (explicit)', seen.length === 2);

clip.text = WAYSTONE;
const before = seen.length;
w._tick(); // passive tick, unchanged since last
ok('unchanged passive tick does not re-fire', seen.length === before);

w.stop();
ok('stop clears timer', w.timer === null);

console.log('clipboard: reset re-arms after clearing the same item');
// Clipboard still holds the staged waystone; reset(raw) should wipe it so the
// next identical Ctrl+C is seen as a new change and fires.
const clip2 = fakeClip(WAYSTONE);
const seen2 = [];
const w2 = new ClipboardWatcher((item) => seen2.push(item), { clipboard: clip2, pollMs: 9999 });
w2.start();                  // last = WAYSTONE
w2.reset(WAYSTONE);          // matches -> clears OS clipboard, last = ''
ok('reset emptied matching clipboard', clip2.text === '');
clip2.text = WAYSTONE;       // user re-copies the SAME waystone
w2._tick();                  // passive tick now sees a change
ok('same item restages after reset', seen2.length === 1 && seen2[0].kind === 'WAYSTONE');

console.log('clipboard: reset leaves unrelated clipboard untouched');
const clip3 = fakeClip('https://poe2scout.com'); // user copied something else
const w3 = new ClipboardWatcher(() => {}, { clipboard: clip3, pollMs: 9999 });
w3.start();
w3.reset(WAYSTONE);          // does NOT match current clipboard
ok('non-matching clipboard preserved', clip3.text === 'https://poe2scout.com');

console.log(`\n${n} assertions passed.`);
