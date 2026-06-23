'use strict';

const assert = require('assert');
const { parseItem, summarize, parseStatValue, toStack } = require('../src/items');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };

// The two real samples captured on Windows (see captured-items.txt / HANDOFF §6).
const WAYSTONE = `Item Class: Waystones
Rarity: Rare
Graven Course
Waystone (Tier 15)
--------
Revives Available: 0 (augmented)
Monster Effectiveness: +70% (augmented)
Waystone Drop Chance: +85% (augmented)
--------
Item Level: 80
--------
{ Prefix Modifier "Infernal" (Tier: 1) }
Monsters deal 19(15-19)% of Damage as Extra Fire
{ Prefix Modifier "Impacting" (Tier: 1) }
Monsters have 95(90-100)% increased Stun Buildup
{ Prefix Modifier "Puncturing" (Tier: 1) }
Monsters have 18(15-20)% chance to inflict Bleeding on Hit
{ Suffix Modifier "of the Unwavering" (Tier: 1) }
Monsters have 77(70-79)% increased Ailment Threshold
Monsters have 67(60-69)% increased Stun Threshold
{ Suffix Modifier "Flaming" (Tier: 1) }
Area has patches of Ignited Ground
{ Suffix Modifier "of Enfeebling" (Tier: 1) }
Players are periodically Cursed with Enfeeble — Unscalable Value
--------
Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.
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
10 uses remaining
--------
{ Prefix Modifier "Collector's" (Tier: 1) }
10(8-12)% increased Rarity of Items found in Map
{ Prefix Modifier "Abounding" (Tier: 1) }
Map has 17(15-20)% increased Monster Rarity
{ Suffix Modifier "of Shrines" (Tier: 1) }
Map has 75(70-100)% increased chance to contain Shrines
{ Suffix Modifier "of the Summoning" (Tier: 1) }
Map has 73(70-100)% increased chance to contain a Summoning Circle
--------
Can be used in a personal Map Device to add modifiers to a Map.`;

console.log('items: waystone');
const w = parseItem(WAYSTONE);
ok('kind WAYSTONE', w.kind === 'WAYSTONE');
ok('itemClass', w.itemClass === 'Waystones');
ok('rarity Rare', w.rarity === 'Rare');
ok('name', w.name === 'Graven Course');
ok('baseType', w.baseType === 'Waystone');
ok('tier 15', w.tier === 15);
ok('itemLevel 80', w.itemLevel === 80);
ok('corrupted', w.corrupted === true && w.flags.includes('Corrupted'));
ok('prop monsterEffectiveness 70', w.props.monsterEffectiveness === 70);
ok('prop waystoneDropChance 85', w.props.waystoneDropChance === 85);
ok('prop revives 0', w.props.revives === 0);
ok('6 explicit mods', w.mods.length === 6);
ok('no implicits', w.implicits.length === 0);
ok('first mod parsed', w.mods[0].affix === 'Prefix' && w.mods[0].name === 'Infernal' && w.mods[0].tier === 1);
ok('stat value actual(min-max)', w.mods[0].values[0].value === 19 && w.mods[0].values[0].min === 15 && w.mods[0].values[0].max === 19);
ok('multi-line suffix keeps both lines', w.mods[3].lines.length === 2);
ok('description captured', /Map Device/.test(w.description));
ok('summary mentions tier + drop', /T15/.test(summarize(w)) && /85% drop/.test(summarize(w)) && /corrupted/.test(summarize(w)));

console.log('items: tablet');
const t = parseItem(TABLET);
ok('kind TABLET', t.kind === 'TABLET');
ok('itemClass', t.itemClass === 'Tablet');
ok('name', t.name === 'Interdimensional Invocation');
ok('baseType', t.baseType === 'Irradiated Tablet');
ok('tier null (no tier on tablet base)', t.tier === null);
ok('itemLevel 79', t.itemLevel === 79);
ok('not corrupted', t.corrupted === false);
ok('1 implicit', t.implicits.length === 1 && t.implicits[0].affix === 'Implicit');
ok('implicit adds mechanic line', /Adds Irradiated to a Map/.test(t.implicits[0].lines.join('\n')));
ok('4 explicit mods', t.mods.length === 4);
ok('rarity mod value 10(8-12)', t.mods[0].values[0].value === 10 && t.mods[0].values[0].min === 8 && t.mods[0].values[0].max === 12);
ok('summary head Irradiated', /Irradiated/.test(summarize(t)));
ok('summary lists rarity + mechanics', /rarity/.test(summarize(t)) && /Shrines/.test(summarize(t)));

console.log('items: currency (real Divine Orb sample)');
const CURRENCY = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 2/10
--------
Randomises the numeric values of modifiers on an item
--------
Right click this item then left click an item to apply it.
Shift click to unstack.`;
const cur = parseItem(CURRENCY);
ok('kind CURRENCY', cur.kind === 'CURRENCY');
ok('currency baseType = name', cur.baseType === 'Divine Orb');
ok('stack size parsed', cur.stackSize === 2);
ok('toStack for valuation', toStack(cur).name === 'Divine Orb' && toStack(cur).count === 2);

console.log('items: edge cases');
ok('non-item returns null', parseItem('just some random text\nnot an item') === null);
ok('empty returns null', parseItem('') === null);
const sv = parseStatValue('Map has 75(70-100)% increased chance');
ok('parseStatValue', sv.value === 75 && sv.min === 70 && sv.max === 100);
ok('parseStatValue flat', parseStatValue('+70%').value === 70);

console.log(`\n${n} assertions passed.`);
