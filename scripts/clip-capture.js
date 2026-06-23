'use strict';

/**
 * Tiny dependency-free clipboard watcher to collect real PoE2 item formats.
 *
 *   node scripts/clip-capture.js
 *
 * Run it on Windows next to the game, then in PoE2 hover an item and press
 * Ctrl+C. Each PoE2 item that lands on the clipboard is printed here and
 * appended to `captured-items.txt`, with its detected class (Waystone / Tablet
 * / other). Paste a Waystone and a Tablet back so the parser can be built
 * against the exact format.
 *
 * Cross-platform: uses `Get-Clipboard` on Windows, `pbpaste` on macOS,
 * `xclip`/`wl-paste` on Linux. No npm install needed.
 */

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'captured-items.txt');
const POLL_MS = 500;

function clipReader() {
  if (process.platform === 'win32') {
    return (cb) =>
      execFile('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { maxBuffer: 4 << 20 }, cb);
  }
  if (process.platform === 'darwin') {
    return (cb) => execFile('pbpaste', [], { maxBuffer: 4 << 20 }, cb);
  }
  // Linux: try wl-paste then xclip
  return (cb) =>
    execFile('sh', ['-c', 'wl-paste 2>/dev/null || xclip -selection clipboard -o 2>/dev/null'], { maxBuffer: 4 << 20 }, cb);
}

const read = clipReader();
let last = null;

function looksLikeItem(t) {
  return /^Item Class:/m.test(t) || /^Rarity:/m.test(t);
}

function classify(t) {
  const m = /^Item Class:\s*(.+)$/m.exec(t);
  const cls = m ? m[1].trim() : '(no Item Class line)';
  let kind = 'OTHER';
  if (/waystone/i.test(cls)) kind = 'WAYSTONE';
  else if (/tablet/i.test(cls)) kind = 'TABLET';
  return { cls, kind };
}

function tick() {
  read((err, stdout) => {
    if (!err && typeof stdout === 'string') {
      const t = stdout.replace(/\r\n/g, '\n').trimEnd();
      if (t && t !== last) {
        last = t;
        if (looksLikeItem(t)) {
          const { cls, kind } = classify(t);
          const banner = `\n===== ${kind}  (Item Class: ${cls})  =====\n`;
          process.stdout.write(banner + t + '\n');
          fs.appendFileSync(OUT, banner + t + '\n');
        }
      }
    }
    setTimeout(tick, POLL_MS);
  });
}

console.log('Watching clipboard. In PoE2, hover a Waystone / Tablet and press Ctrl+C.');
console.log(`Captured items are also saved to: ${OUT}`);
console.log('Press Ctrl+C in THIS terminal to stop.\n');
tick();
