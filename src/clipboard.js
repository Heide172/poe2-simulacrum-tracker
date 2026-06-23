'use strict';

const { parseItem } = require('./items');

/**
 * ClipboardWatcher — passive ~500ms poll of the system clipboard (Electron's
 * `clipboard` module). When PoE2 puts item text on the clipboard (hover + Ctrl+C),
 * we parse it and hand the parsed item to a callback. Non-item clipboard contents
 * (URLs, prices, normal copied text) parse to null and are ignored, so the user
 * can price-check freely without polluting the loadout.
 *
 * Dependency-free apart from Electron itself; the clipboard module is injectable
 * so this can be unit-tested headless with a fake.
 */

const DEFAULT_POLL_MS = 500;

class ClipboardWatcher {
  /**
   * @param {(item: object, raw: string) => void} onItem called once per new item
   * @param {object} [opts]
   * @param {number} [opts.pollMs]
   * @param {{readText: () => string}} [opts.clipboard] injectable clipboard (defaults to Electron's)
   */
  constructor(onItem, opts = {}) {
    this.onItem = onItem;
    this.pollMs = opts.pollMs || DEFAULT_POLL_MS;
    this.clipboard = opts.clipboard || require('electron').clipboard;
    this.timer = null;
    this.last = null;
  }

  start() {
    if (this.timer) return this;
    // Seed `last` with whatever is already on the clipboard so we don't fire on
    // a stale item left over from before the watcher started.
    try { this.last = this.clipboard.readText(); } catch { this.last = null; }
    this.timer = setInterval(() => this._tick(), this.pollMs);
    if (this.timer.unref) this.timer.unref();
    return this;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Force an immediate read (e.g. bound to a hotkey for explicit capture). */
  capture() {
    this._tick(true);
  }

  /**
   * Re-arm the watcher after the user clears a staged item. A passive watcher
   * only fires on a *text change*, so re-copying the same item wouldn't restage
   * it. If the clipboard still holds the just-cleared item(s), we empty the OS
   * clipboard so the next Ctrl+C — even of the same item — is seen as new. We
   * only wipe when it matches, so unrelated copied text is left alone.
   * @param {string|string[]} rawOrList normalized raw text of the cleared item(s)
   */
  reset(rawOrList) {
    const list = (Array.isArray(rawOrList) ? rawOrList : [rawOrList]).filter(Boolean);
    let cur = '';
    try { cur = this.clipboard.readText(); } catch { cur = ''; }
    const norm = typeof cur === 'string' ? cur.replace(/\r\n/g, '\n').replace(/\s+$/, '') : '';
    if (norm && list.includes(norm)) {
      try {
        if (typeof this.clipboard.clear === 'function') this.clipboard.clear();
        else if (typeof this.clipboard.writeText === 'function') this.clipboard.writeText('');
      } catch { /* best effort */ }
      this.last = '';
    } else {
      // Clipboard holds something else (or nothing) — just mark it seen so we
      // don't auto-ingest it, and a future distinct copy still fires.
      this.last = cur;
    }
  }

  _tick(force = false) {
    let text;
    try { text = this.clipboard.readText(); } catch { return; }
    if (typeof text !== 'string' || (!force && text === this.last)) return;
    this.last = text;
    const item = parseItem(text);
    if (item) this.onItem(item, text);
  }
}

module.exports = { ClipboardWatcher, DEFAULT_POLL_MS };
