'use strict';

/**
 * Download poe2scout reference icons for currency-side categories, so the
 * inventory CV can match cell icons against them. Writes:
 *   refs/<apiId>.png         each reference icon
 *   refs/index.json          [{ apiId, name, category, price, file }]
 *
 *   node scripts/cv-fetch-refs.js
 */

const fs = require('fs');
const path = require('path');
const { fetchPriceBook, currentLeague, BASE, REALM } = require('../src/prices');

const CATS = ['currency', 'fragments', 'runes', 'essences', 'ultimatum', 'expedition',
  'ritual', 'abyss', 'breach', 'delirium', 'incursion'];
const REFDIR = path.join(__dirname, '..', 'refs');
const UA = 'poe2sim/0.1 (cetapulta@gmail.com)';

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

async function main() {
  fs.mkdirSync(REFDIR, { recursive: true });
  const league = await currentLeague();
  const enc = encodeURIComponent(league);
  console.log('league:', league);

  const index = [];
  for (const cat of CATS) {
    let page = 1, pages = 1;
    do {
      const url = `${BASE}/${REALM}/Leagues/${enc}/Currencies/ByCategory?Category=${cat}&PerPage=250&Page=${page}`;
      let data;
      try { data = await getJson(url); } catch (e) { console.log('skip', cat, e.message); break; }
      for (const it of (data.Items || [])) {
        const apiId = it.ApiId; const icon = it.IconUrl || (it.ItemMetadata && it.ItemMetadata.icon);
        if (!apiId || !icon) continue;
        index.push({ apiId, name: it.Text, category: cat, price: it.CurrentPrice, icon, file: `${apiId}.png` });
      }
      pages = data.Pages || 1; page += 1;
    } while (page <= pages);
  }
  console.log('refs to fetch:', index.length);

  let ok = 0, fail = 0;
  for (const r of index) {
    const dest = path.join(REFDIR, r.file);
    if (fs.existsSync(dest)) { ok++; continue; }
    try {
      const res = await fetch(r.icon, { headers: { 'User-Agent': UA } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(dest, buf);
      ok++;
    } catch (e) { fail++; r.file = null; }
    if ((ok + fail) % 50 === 0) console.log(`  ${ok + fail}/${index.length}`);
  }
  fs.writeFileSync(path.join(REFDIR, 'index.json'), JSON.stringify(index.filter((r) => r.file), null, 2));
  console.log(`done: ${ok} icons, ${fail} failed → ${REFDIR}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
