'use strict';

/**
 * Proof-of-concept: read the inventory screenshot, crop each cell using the
 * calibrated 4K grid, and match occupied cells against the poe2scout reference
 * icons (refs/). Prints a 12x5 grid of predictions to verify matching works
 * before building the full pipeline.
 *
 *   node scripts/cv-poc.js [path-to-screenshot]
 */

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const SHOT = process.argv[2] || path.join(process.env.APPDATA || '', 'poe2-sim-tracker', 'inventory-shot.png');
const REFDIR = path.join(__dirname, '..', 'refs');

// Calibrated 4K geometry (see cv-inventory memory).
const GRID = { x0: 2547, y0: 1153, px: 104.5, py: 99.8, cols: 12, rows: 5 };
const N = 20; // feature grid resolution

function featuresFromPng(png, sx, sy, sw, sh, alphaOverBlack) {
  const { width, data } = png;
  const out = new Float64Array(N * N * 3);
  for (let gy = 0; gy < N; gy++) {
    for (let gx = 0; gx < N; gx++) {
      let r = 0, g = 0, b = 0, cnt = 0;
      const bx0 = sx + Math.floor((gx * sw) / N), bx1 = sx + Math.floor(((gx + 1) * sw) / N);
      const by0 = sy + Math.floor((gy * sh) / N), by1 = sy + Math.floor(((gy + 1) * sh) / N);
      for (let y = by0; y < by1; y++) {
        for (let x = bx0; x < bx1; x++) {
          const i = (width * y + x) << 2;
          let R = data[i], G = data[i + 1], B = data[i + 2];
          if (alphaOverBlack) { const a = data[i + 3] / 255; R *= a; G *= a; B *= a; }
          r += R; g += G; b += B; cnt++;
        }
      }
      const o = (gy * N + gx) * 3;
      out[o] = cnt ? r / cnt : 0; out[o + 1] = cnt ? g / cnt : 0; out[o + 2] = cnt ? b / cnt : 0;
    }
  }
  return out;
}

function brightness(feat) { let s = 0; for (let i = 0; i < feat.length; i++) s += feat[i]; return s / feat.length; }
function dist(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return s; }

// Load + cache reference features (centered, alpha over black).
function loadRefs() {
  const index = JSON.parse(fs.readFileSync(path.join(REFDIR, 'index.json'), 'utf8'));
  const refs = [];
  for (const r of index) {
    try {
      const png = PNG.sync.read(fs.readFileSync(path.join(REFDIR, r.file)));
      refs.push({ ...r, feat: featuresFromPng(png, 0, 0, png.width, png.height, true) });
    } catch { /* skip unreadable */ }
  }
  return refs;
}

function main() {
  if (!fs.existsSync(SHOT)) { console.error('screenshot not found:', SHOT); process.exit(1); }
  const shot = PNG.sync.read(fs.readFileSync(SHOT));
  console.log(`shot ${shot.width}x${shot.height}, matching against refs...`);
  const refs = loadRefs();
  console.log(`refs loaded: ${refs.length}\n`);

  const box = 70; // centered icon box per cell (avoids the top-left stack number)
  for (let row = 0; row < GRID.rows; row++) {
    const cells = [];
    for (let col = 0; col < GRID.cols; col++) {
      const cx = Math.round(GRID.x0 + (col + 0.5) * GRID.px);
      const cy = Math.round(GRID.y0 + (row + 0.5) * GRID.py);
      const feat = featuresFromPng(shot, cx - box / 2, cy - box / 2, box, box, false);
      const b = brightness(feat);
      if (b < 22) { cells.push('·'.padEnd(16)); continue; } // empty cell
      let best = null, second = null;
      for (const r of refs) {
        const d = dist(feat, r.feat);
        if (!best || d < best.d) { second = best; best = { r, d }; }
        else if (!second || d < second.d) second = { r, d };
      }
      const label = `${best.r.apiId}`.slice(0, 15);
      cells.push(label.padEnd(16));
      // detailed line
      console.error(`[${col},${row}] b=${b.toFixed(0)} -> ${best.r.name} (${best.r.apiId}) d=${Math.round(best.d)} | 2nd: ${second ? second.r.name : '-'}`);
    }
    // (grid view goes to stdout after details)
  }
}

main();
