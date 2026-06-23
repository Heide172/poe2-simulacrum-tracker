'use strict';

/**
 * Parser for Path of Exile 2 clipboard item text (the exact text PoE2 puts on
 * the clipboard when you hover an item and press Ctrl+C). This is the loot-input
 * mechanism for the tracker — exact, no OCR (see HANDOFF §4).
 *
 * The format is block-based: blocks are separated by lines of dashes ("--------").
 * Two real samples this parser is built and tested against (captured-items.txt):
 *
 *   Waystone                              Tablet
 *   --------                              --------
 *   Item Class: Waystones                 Item Class: Tablet
 *   Rarity: Rare                          Rarity: Rare
 *   Graven Course           (name)        Interdimensional Invocation   (name)
 *   Waystone (Tier 15)      (base)        Irradiated Tablet             (base)
 *   --------                              --------
 *   Revives Available: 0 (augmented)      Item Level: 79
 *   Monster Effectiveness: +70% (aug...)  --------
 *   Waystone Drop Chance: +85% (aug...)   { Implicit Modifier }
 *   --------                              Adds Irradiated to a Map
 *   Item Level: 80                        10 uses remaining
 *   --------                              --------
 *   { Prefix Modifier "Infernal" ... }    { Prefix Modifier "Collector's" ... }
 *   Monsters deal 19(15-19)% ...          10(8-12)% increased Rarity ...
 *   ...                                   ...
 *   --------                              --------
 *   Can be used in a Map Device ...       Can be used in a personal Map Device ...
 *   --------
 *   Corrupted
 *
 * `parseItem` is pure (string -> object|null) so it can be unit-tested headless.
 */

const SEP_RE = /^-{3,}\s*$/;
const RE_ITEM_CLASS = /^Item Class:\s*(.+)$/m;
const RE_RARITY = /^Rarity:\s*(.+)$/m;
const RE_TIER = /\(Tier\s*(\d+)\)/;
const RE_ITEM_LEVEL = /^Item Level:\s*(\d+)$/;
// `{ Prefix Modifier "Infernal" (Tier: 1) }`, `{ Suffix Modifier "of X" (Tier: 2) }`,
// `{ Implicit Modifier }`, `{ Crafted Prefix Modifier "..." (Tier: 1) }`.
const RE_MOD_HEADER = /^\{\s*(?:(Crafted|Fractured|Enchant)\s+)?(Prefix|Suffix|Implicit|Explicit)\s+Modifier(?:\s+"([^"]*)")?(?:\s+\(Tier:\s*(\d+)\))?\s*\}$/;
// Property line in the stat block: `Monster Effectiveness: +70% (augmented)`.
const RE_PROP = /^([A-Za-z][A-Za-z '/]+):\s*(.+?)(\s*\(augmented\))?$/;
// A flag block is a single word line like `Corrupted`, `Mirrored`, `Unidentified`.
const FLAG_WORDS = new Set(['Corrupted', 'Mirrored', 'Unidentified', 'Split', 'Synthesised']);

// Map of known waystone/tablet property labels -> camelCase numeric keys.
const PROP_KEYS = {
  'Item Quantity': 'itemQuantity',
  'Item Rarity': 'itemRarity',
  'Monster Pack Size': 'packSize',
  'Monster Effectiveness': 'monsterEffectiveness',
  'Waystone Drop Chance': 'waystoneDropChance',
  'Revives Available': 'revives',
  'Quality': 'quality',
};

function classOf(itemClass) {
  if (/waystone/i.test(itemClass)) return 'WAYSTONE';
  if (/tablet/i.test(itemClass)) return 'TABLET';
  if (/currency/i.test(itemClass)) return 'CURRENCY'; // "Stackable Currency", fragments, etc.
  return 'OTHER';
}

/** "+70%" -> 70, "0" -> 0, "19(15-19)%" -> 19, "+87" -> 87. Returns null if no number. */
function firstNumber(s) {
  const m = /-?\d+(?:\.\d+)?/.exec(String(s));
  return m ? parseFloat(m[0]) : null;
}

/**
 * Parse a single stat line value of the form `actual(min-max)`, e.g.
 * "19(15-19)% of Damage as Extra Fire" -> { value: 19, min: 15, max: 20? }.
 * Returns { value, min, max } using the first such token; min/max null if absent.
 */
function parseStatValue(line) {
  const m = /(-?\d+(?:\.\d+)?)\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/.exec(line);
  if (m) return { value: parseFloat(m[1]), min: parseFloat(m[2]), max: parseFloat(m[3]) };
  const n = firstNumber(line);
  return { value: n, min: null, max: null };
}

function splitBlocks(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let cur = [];
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (SEP_RE.test(line)) {
      blocks.push(cur);
      cur = [];
    } else {
      cur.push(line);
    }
  }
  blocks.push(cur);
  // Drop leading/trailing empties inside each block and drop fully-empty blocks.
  return blocks
    .map((b) => {
      while (b.length && b[0] === '') b.shift();
      while (b.length && b[b.length - 1] === '') b.pop();
      return b;
    })
    .filter((b) => b.length);
}

/**
 * Parse a modifier block (one with `{ ... Modifier ... }` headers). Each header
 * starts a modifier; subsequent non-header lines are its stat lines.
 */
function parseMods(block) {
  const mods = [];
  let cur = null;
  for (const line of block) {
    const h = RE_MOD_HEADER.exec(line);
    if (h) {
      cur = {
        category: h[1] || null, // Crafted / Fractured / Enchant
        affix: h[2], // Prefix / Suffix / Implicit / Explicit
        name: h[3] || null,
        tier: h[4] != null ? +h[4] : null,
        lines: [],
        values: [],
      };
      mods.push(cur);
    } else if (cur) {
      cur.lines.push(line);
      cur.values.push(parseStatValue(line));
    }
  }
  return mods;
}

/**
 * @param {string} text clipboard item text
 * @returns {object|null} structured item, or null if it doesn't look like an item.
 */
function parseItem(text) {
  if (!text) return null;
  const norm = text.replace(/\r\n/g, '\n');
  if (!RE_ITEM_CLASS.test(norm) && !RE_RARITY.test(norm)) return null;

  const blocks = splitBlocks(norm);
  if (!blocks.length) return null;

  const head = blocks[0];
  const itemClass = (RE_ITEM_CLASS.exec(norm) || [])[1]?.trim() || null;
  const rarity = (RE_RARITY.exec(norm) || [])[1]?.trim() || null;
  const kind = classOf(itemClass || '');

  // Header block: Item Class, Rarity, then name/base lines.
  const headExtra = head.filter((l) => !/^Item Class:/.test(l) && !/^Rarity:/.test(l));
  let name = null;
  let base = null;
  if (rarity === 'Rare' || rarity === 'Unique') {
    // Two lines: a unique/rare name, then the base type.
    name = headExtra[0] || null;
    base = headExtra[1] || headExtra[0] || null;
  } else {
    // Magic / Normal: one line, the (possibly affixed) base.
    base = headExtra[headExtra.length - 1] || null;
  }

  const tierM = base ? RE_TIER.exec(base) : null;
  const tier = tierM ? +tierM[1] : null;
  // Base type word, stripped of "(Tier N)" and trailing whitespace.
  const baseType = base ? base.replace(RE_TIER, '').trim() : null;

  const item = {
    kind,
    itemClass,
    rarity,
    name,
    base,
    baseType,
    tier,
    itemLevel: null,
    stackSize: null, // currency: count in the copied stack ("Stack Size: N/max")
    uses: null, // tablets: "N uses remaining" — used to amortize tablet cost per map
    corrupted: false,
    flags: [],
    properties: {}, // raw label -> raw value string
    props: {}, // camelCase numeric, e.g. monsterEffectiveness: 70
    mods: [],
    implicits: [],
    description: null,
    raw: norm.trimEnd(),
  };

  // Tablets carry "N uses remaining" (one tablet seeds N maps) — capture it so
  // its cost can be amortized per map in the economics layer.
  const usesM = /(\d+)\s+uses? remaining/i.exec(norm);
  if (usesM) item.uses = +usesM[1];

  // Currency stack count: "Stack Size: 2/10" → 2.
  const ssM = /^Stack Size:\s*([\d,]+)\s*\//m.exec(norm);
  if (ssM) item.stackSize = parseInt(ssM[1].replace(/,/g, ''), 10);

  // Walk the remaining blocks and classify each.
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const text0 = block[0] || '';

    // Item Level block.
    const il = block.map((l) => RE_ITEM_LEVEL.exec(l)).find(Boolean);
    if (il) {
      item.itemLevel = +il[1];
      continue;
    }

    // Flag block: a single recognised flag word.
    if (block.length === 1 && FLAG_WORDS.has(block[0])) {
      item.flags.push(block[0]);
      if (block[0] === 'Corrupted') item.corrupted = true;
      continue;
    }

    // Modifier block.
    if (RE_MOD_HEADER.test(text0)) {
      const mods = parseMods(block);
      for (const m of mods) {
        if (m.affix === 'Implicit') item.implicits.push(m);
        else item.mods.push(m);
      }
      continue;
    }

    // Property block: lines like `Monster Effectiveness: +70% (augmented)`.
    // Heuristic: most lines parse as `Label: value` and it's not the description.
    const propMatches = block.map((l) => RE_PROP.exec(l));
    const propCount = propMatches.filter(Boolean).length;
    if (propCount && propCount >= Math.ceil(block.length / 2)) {
      for (const pm of propMatches) {
        if (!pm) continue;
        const label = pm[1].trim();
        const value = pm[2].trim();
        item.properties[label] = value;
        const key = PROP_KEYS[label];
        if (key) item.props[key] = firstNumber(value);
      }
      continue;
    }

    // Otherwise: free-text description (e.g. "Can be used in a Map Device ...").
    const joined = block.join(' ').trim();
    item.description = item.description ? item.description + '\n' + joined : joined;
  }

  return item;
}

/**
 * A short, glanceable label for the overlay.
 *   Waystone -> "T15 Graven Course · +85% drop, +70% mons ⚠corrupted"
 *   Tablet   -> "Irradiated · +10% rarity, +17% mon-rarity, Shrines, Summoning"
 */
function summarize(item) {
  if (!item) return '';
  if (item.kind === 'WAYSTONE') {
    const parts = [];
    if (item.props.itemRarity != null) parts.push(`+${item.props.itemRarity}% rarity`);
    if (item.props.itemQuantity != null) parts.push(`+${item.props.itemQuantity}% qty`);
    if (item.props.packSize != null) parts.push(`+${item.props.packSize}% pack`);
    if (item.props.waystoneDropChance != null) parts.push(`+${item.props.waystoneDropChance}% drop`);
    if (item.props.monsterEffectiveness != null) parts.push(`+${item.props.monsterEffectiveness}% mons`);
    const tier = item.tier != null ? `T${item.tier} ` : '';
    const nm = item.name || item.baseType || 'Waystone';
    const corrupt = item.corrupted ? ' ⚠corrupted' : '';
    return `${tier}${nm}${parts.length ? ' · ' + parts.join(', ') : ''}${corrupt}`;
  }
  if (item.kind === 'TABLET') {
    // Tablet "type" comes from the implicit "Adds X to a Map", else the base word.
    let mechanic = null;
    for (const im of item.implicits) {
      const m = /Adds (.+?) to a Map/i.exec(im.lines.join(' '));
      if (m) mechanic = m[1];
    }
    const head = mechanic || (item.baseType ? item.baseType.replace(/\s*Tablet$/i, '') : 'Tablet');
    const bonuses = [];
    for (const mod of item.mods) {
      // Drop the `(min-max)` roll range so "10(8-12)% increased Rarity" reads as
      // "10% increased Rarity" for keyword matching.
      const text = mod.lines.join(' ').replace(/\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g, '');
      let mm;
      if ((mm = /(\d+)%? increased Rarity of Items/i.exec(text))) bonuses.push(`+${mm[1]}% rarity`);
      else if ((mm = /(\d+)%? increased (?:Monster )?Rarity/i.exec(text))) bonuses.push(`+${mm[1]}% mon-rarity`);
      else if ((mm = /(\d+)%? increased (?:item )?Quantity/i.exec(text))) bonuses.push(`+${mm[1]}% qty`);
      else if ((mm = /chance to contain (.+?)$/i.exec(text.trim()))) bonuses.push(mm[1].replace(/^an? /i, ''));
    }
    return `${head}${bonuses.length ? ' · ' + bonuses.join(', ') : ''}`;
  }
  return item.name || item.baseType || item.itemClass || 'item';
}

/** A currency item as a price-able stack { name, count } for prices/earnings. */
function toStack(item) {
  if (!item) return null;
  return { name: item.baseType, count: item.stackSize || 1 };
}

// Order the headline waystone properties consistently for display.
const WS_STAT_ORDER = [
  'Waystone Drop Chance', 'Item Rarity', 'Item Quantity', 'Monster Pack Size',
  'Monster Effectiveness', 'Revives Available', 'Quality',
];

/**
 * Full, displayable detail of a waystone (the "map" config): tier, all its
 * augmented stats, and every affix effect line (ranges stripped). Used to show
 * the inserted map and to record it against a run.
 */
function waystoneDetail(item) {
  if (!item || item.kind !== 'WAYSTONE') return null;
  const stats = [];
  const seen = new Set();
  for (const k of WS_STAT_ORDER) {
    if (item.properties[k] != null) { stats.push({ label: k, value: item.properties[k] }); seen.add(k); }
  }
  for (const [k, v] of Object.entries(item.properties)) {
    if (!seen.has(k)) stats.push({ label: k, value: v });
  }
  const stripRange = (s) => s.replace(/\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g, '').replace(/\s+—\s+Unscalable Value/i, '').trim();
  const mods = item.mods.map((m) => m.lines.map(stripRange).join(' · '));
  return {
    tier: item.tier,
    name: item.name || item.baseType,
    baseType: item.baseType,
    corrupted: item.corrupted,
    itemLevel: item.itemLevel,
    stats,
    mods,
    short: summarize(item),
  };
}

module.exports = { parseItem, summarize, parseStatValue, splitBlocks, classOf, toStack, waystoneDetail };
