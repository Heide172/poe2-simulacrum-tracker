'use strict';

/**
 * CV PoC v2 — foreground color-histogram matching + a visual montage.
 * Estimates each cell's background, masks it out, builds a color histogram of
 * the foreground, and matches against reference-icon histograms. Writes a
 * montage PNG (cell crop | predicted reference) so matches can be eyeballed.
 *
 *   node scripts/cv-poc2.js
 */

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const SHOT = path.join(process.env.APPDATA || '', 'poe2-sim-tracker', 'inventory-shot.png');
const REFDIR = path.join(__dirname, '..', 'refs');
const OUT = path.join(process.env.TEMP || '.', 'cv_montage.png');
const GRID = { x0: 2547, y0: 1153, px: 104.5, py: 99.8, cols: 12, rows: 5 };
const BINS = 4; // per channel -> 64-bin RGB histogram

const px = (png, x, y) => { const i = (png.width * y + x) << 2; const d = png.data; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
const cdist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

function histRegion(png, sx, sy, sw, sh, isRef, bg) {
  const h = new Float64Array(BINS * BINS * BINS);
  let n = 0;
  for (let y = sy; y < sy + sh; y++) {
    for (let x = sx; x < sx + sw; x++) {
      if (x < 0 || y < 0 || x >= png.width || y >= png.height) continue;
      const p = px(png, x, y);
      if (isRef) { if (p[3] < 40) continue; }                         // ref: alpha foreground
      else { const br = (p[0] + p[1] + p[2]) / 3; if (br < 28) continue; if (bg && cdist(p, bg) < 55) continue; } // cell: not bg, not dark
      const r = Math.min(BINS - 1, (p[0] * BINS) >> 8);
      const g = Math.min(BINS - 1, (p[1] * BINS) >> 8);
      const b = Math.min(BINS - 1, (p[2] * BINS) >> 8);
      h[r * BINS * BINS + g * BINS + b]++; n++;
    }
  }
  if (n) for (let i = 0; i < h.length; i++) h[i] /= n;
  return { h, n };
}

const histDist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s; };

function cellBg(png, x0, y0, w, hh) {
  // average of four corner 10x10 patches
  let r = 0, g = 0, b = 0, c = 0;
  const corners = [[x0 + 2, y0 + 2], [x0 + w - 12, y0 + 2], [x0 + 2, y0 + hh - 12], [x0 + w - 12, y0 + hh - 12]];
  for (const [bx, by] of corners) for (let y = by; y < by + 10; y++) for (let x = bx; x < bx + 10; x++) { const p = px(png, x, y); r += p[0]; g += p[1]; b += p[2]; c++; }
  return [r / c, g / c, b / c];
}

const DIV_EXALTED = 308.39; // current Divine price in exalted
const MIN_DIV = 0.5;        // only track currency worth > 0.5 div (user's choice)
const CONF = 0.42;          // accept a match only if histogram distance below this

function loadRefs() {
  const index = JSON.parse(fs.readFileSync(path.join(REFDIR, 'index.json'), 'utf8'))
    .filter((r) => (r.price / DIV_EXALTED) > MIN_DIV);
  const refs = [];
  for (const r of index) {
    try { const png = PNG.sync.read(fs.readFileSync(path.join(REFDIR, r.file))); refs.push({ ...r, png, hist: histRegion(png, 0, 0, png.width, png.height, true).h }); }
    catch { /* skip */ }
  }
  return refs;
}

// nearest-neighbour scale copy of a source region into dst tile
function blit(dst, dx, dy, tile, srcGet, sw, sh) {
  for (let y = 0; y < tile; y++) for (let x = 0; x < tile; x++) {
    const [r, g, b] = srcGet(Math.floor((x * sw) / tile), Math.floor((y * sh) / tile));
    const i = (dst.width * (dy + y) + (dx + x)) << 2;
    dst.data[i] = r; dst.data[i + 1] = g; dst.data[i + 2] = b; dst.data[i + 3] = 255;
  }
}

function main() {
  const shot = PNG.sync.read(fs.readFileSync(SHOT));
  const refs = loadRefs();
  console.error(`refs: ${refs.length}`);
  const box = 76;
  const found = [];
  for (let row = 0; row < GRID.rows; row++) {
    for (let col = 0; col < GRID.cols; col++) {
      const x0 = Math.round(GRID.x0 + col * GRID.px), y0 = Math.round(GRID.y0 + row * GRID.py);
      const cw = Math.round(GRID.px), ch = Math.round(GRID.py);
      const bg = cellBg(shot, x0, y0, cw, ch);
      const cx = Math.round(x0 + cw / 2), cy = Math.round(y0 + ch / 2);
      const { h, n } = histRegion(shot, cx - box / 2, cy - box / 2, box, box, false, bg);
      if (n < 200) continue; // empty / too little foreground
      let best = null, second = null;
      for (const r of refs) { const d = histDist(h, r.hist); if (!best || d < best.d) { second = best; best = { r, d }; } else if (!second || d < second.d) second = { r, d }; }
      const confident = best.d < CONF;
      if (confident) found.push({ col, row, x0, y0, cw, ch, best, second });
      console.error(`[${col},${row}] n=${n} ${confident ? '✓' : '·'} ${best.r.name} d=${best.d.toFixed(3)} (${(best.r.price / DIV_EXALTED).toFixed(2)}div) | 2nd ${second.r.name} ${second.d.toFixed(3)}`);
    }
  }
  console.error(`\nconfident matches (d<${CONF}): ${found.length}`);

  // montage: each row = [cell | best ref], scaled to 64px tiles
  const tile = 64, pad = 6, rowH = tile + pad;
  const mont = new PNG({ width: tile * 2 + pad * 3, height: found.length * rowH + pad });
  mont.data.fill(20);
  found.forEach((f, idx) => {
    const dy = pad + idx * rowH;
    blit(mont, pad, dy, tile, (x, y) => px(shot, f.x0 + x, f.y0 + y), f.cw, f.ch);
    const rp = f.best.r.png;
    blit(mont, pad * 2 + tile, dy, tile, (x, y) => { const p = px(rp, x, y); const a = p[3] / 255; return [p[0] * a + 20 * (1 - a), p[1] * a + 20 * (1 - a), p[2] * a + 20 * (1 - a)]; }, rp.width, rp.height);
  });
  fs.writeFileSync(OUT, PNG.sync.write(mont));
  console.error(`\nmontage -> ${OUT} (${found.length} occupied cells; left=your cell, right=predicted)`);
}

main();
