'use strict';

/**
 * ClickHook — global input hook (uiohook-napi) that detects a Ctrl+LeftClick
 * (the player's "dump to stash" action) and fires a callback. main wires that to
 * a Ctrl+C injection so each dumped stack is copied → parsed → valued, with no
 * extra action from the user.
 *
 * uiohook-napi is N-API (ABI-stable, loads in Electron without rebuild). The
 * module is lazy-required so the app still runs if it's unavailable.
 *
 * Ctrl state is tracked from key events (uiohook mouse events don't reliably
 * carry modifier flags).
 */

let mod = null;
function load() {
  if (!mod) mod = require('uiohook-napi');
  return mod;
}

const LEFT_BUTTON = 1; // uiohook MouseEventButton: 1 = left

class ClickHook {
  /** @param {() => void} onCtrlLeftClick @param {(msg:string)=>void} [log] */
  constructor(onCtrlLeftClick, log) {
    this.cb = onCtrlLeftClick;
    this.log = log || (() => {});
    this.ctrlDown = false;
    this.running = false;
  }

  start() {
    if (this.running) return this;
    const { uIOhook, UiohookKey } = load();
    this.log(`uiohook loaded; Ctrl keycode=${UiohookKey.Ctrl}/${UiohookKey.CtrlRight}`);
    const isCtrl = (kc) => kc === UiohookKey.Ctrl || kc === UiohookKey.CtrlRight;
    this._kd = (e) => { if (isCtrl(e.keycode)) this.ctrlDown = true; };
    this._ku = (e) => { if (isCtrl(e.keycode)) this.ctrlDown = false; };
    this._md = (e) => {
      this.log(`mousedown button=${e.button} ctrlDown=${this.ctrlDown}`);
      if (e.button === LEFT_BUTTON && this.ctrlDown && this.cb) this.cb();
    };
    uIOhook.on('keydown', this._kd);
    uIOhook.on('keyup', this._ku);
    uIOhook.on('mousedown', this._md);
    uIOhook.start();
    this.running = true;
    return this;
  }

  stop() {
    if (!this.running) return;
    const { uIOhook } = load();
    if (this._kd) uIOhook.removeListener('keydown', this._kd);
    if (this._ku) uIOhook.removeListener('keyup', this._ku);
    if (this._md) uIOhook.removeListener('mousedown', this._md);
    try { uIOhook.stop(); } catch { /* ignore */ }
    this.running = false;
    this.ctrlDown = false;
  }
}

module.exports = { ClickHook };
