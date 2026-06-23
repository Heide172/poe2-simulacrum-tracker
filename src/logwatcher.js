'use strict';

const fs = require('fs');
const readline = require('readline');

/**
 * Reads Path of Exile 2's Client.txt:
 *   - backfill(): stream the whole file once (history on startup)
 *   - tail():     poll for appended bytes and emit new lines (live)
 *   - replay():   feed an existing log back, paced, for development on any OS
 *
 * Tailing uses byte-offset polling (robust on Windows where fs.watch is flaky)
 * and only decodes up to the last newline so multi-byte UTF-8 (Cyrillic names)
 * is never split across reads.
 */

const NEWLINE = 0x0a;

async function backfill(logPath, onLine) {
  if (!fs.existsSync(logPath)) return 0;
  let n = 0;
  const rl = readline.createInterface({
    input: fs.createReadStream(logPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    onLine(line);
    n++;
  }
  return n;
}

class Tail {
  constructor(logPath, onLine, { pollMs = 700 } = {}) {
    this.logPath = logPath;
    this.onLine = onLine;
    this.pollMs = pollMs;
    this.offset = 0;
    this.leftover = Buffer.alloc(0);
    this.timer = null;
    this.busy = false;
  }

  /** Start tailing from the current end of the file (skip existing content). */
  start({ fromStart = false } = {}) {
    try {
      const st = fs.statSync(this.logPath);
      this.offset = fromStart ? 0 : st.size;
    } catch {
      this.offset = 0;
    }
    this.timer = setInterval(() => this._poll(), this.pollMs);
    return this;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  _poll() {
    if (this.busy) return;
    this.busy = true;
    fs.stat(this.logPath, (err, st) => {
      if (err) { this.busy = false; return; }
      if (st.size < this.offset) {
        // File truncated or rotated — restart from the top.
        this.offset = 0;
        this.leftover = Buffer.alloc(0);
      }
      if (st.size === this.offset) { this.busy = false; return; }

      const stream = fs.createReadStream(this.logPath, { start: this.offset, end: st.size - 1 });
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('error', () => { this.busy = false; });
      stream.on('end', () => {
        this.offset = st.size;
        const combined = Buffer.concat([this.leftover, ...chunks]);
        const lastNL = combined.lastIndexOf(NEWLINE);
        if (lastNL === -1) {
          this.leftover = combined;
        } else {
          const text = combined.slice(0, lastNL).toString('utf8');
          this.leftover = combined.slice(lastNL + 1);
          for (const line of text.split('\n')) {
            this.onLine(line.replace(/\r$/, ''));
          }
        }
        this.busy = false;
      });
    });
  }
}

/**
 * Replay an existing log for development. Emits non-event lines instantly and
 * pauses `intervalMs` on each "interesting" line so sim runs build up visibly.
 * Returns a handle with stop().
 */
function replay(logPath, onLine, { intervalMs = 90, onDone = () => {} } = {}) {
  const interesting = /Generating level|has been slain|is now level|LOG FILE OPENING|Closing game gracefully/;
  let stopped = false;
  const handle = { stop: () => { stopped = true; } };

  (async () => {
    const lines = [];
    const rl = readline.createInterface({
      input: fs.createReadStream(logPath, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) lines.push(line);

    for (const line of lines) {
      if (stopped) return;
      onLine(line);
      if (interesting.test(line)) {
        await new Promise((r) => setTimeout(r, intervalMs));
      }
    }
    if (!stopped) onDone();
  })();

  return handle;
}

module.exports = { backfill, Tail, replay };
