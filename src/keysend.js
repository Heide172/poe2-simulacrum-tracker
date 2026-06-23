'use strict';

const { spawn } = require('child_process');
const path = require('path');

/**
 * KeySender — injects a single keystroke into the foreground window (the game),
 * used by the inventory auto-capture hook to fire the in-game Ctrl+C copy while
 * the user is already holding Ctrl during a Ctrl+click.
 *
 * Implemented as a persistent PowerShell process (scripts/keysender.ps1) using
 * Win32 keybd_event — no extra native module, and no per-keystroke spawn cost.
 * Windows only. Same input-injection pattern as price-check tools (Awakened PoE
 * Trade / Exiled Exchange 2) which GGG has long tolerated.
 */

class KeySender {
  constructor() {
    this.proc = null;
    this.ready = false;
  }

  start() {
    if (this.proc || process.platform !== 'win32') return this;
    // In a packaged app this resolves inside app.asar; the ps1 is asarUnpack'd,
    // so point at the real on-disk copy (powershell can't run from inside asar).
    const script = path.join(__dirname, '..', 'scripts', 'keysender.ps1')
      .replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    this.proc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    this.proc.stdout.on('data', (d) => { if (String(d).includes('ready')) this.ready = true; });
    this.proc.on('exit', () => { this.proc = null; this.ready = false; });
    this.proc.on('error', () => { this.proc = null; this.ready = false; });
    return this;
  }

  /** Send Ctrl+C's "C" (user holds Ctrl). No-op if the sender isn't running. */
  sendCopy() {
    if (this.proc && this.proc.stdin.writable) {
      try { this.proc.stdin.write('c\n'); } catch { /* ignore */ }
    }
  }

  stop() {
    if (this.proc) {
      try { this.proc.stdin.write('quit\n'); } catch { /* ignore */ }
      try { this.proc.kill(); } catch { /* ignore */ }
      this.proc = null;
      this.ready = false;
    }
  }
}

module.exports = { KeySender };
