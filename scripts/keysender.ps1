# Persistent key sender for the inventory auto-capture hook.
# Reads commands from stdin (one per line) and injects a keystroke into the
# foreground window (the game) via Win32 keybd_event. Spawned once by keysend.js;
# kept alive so there's no per-keystroke process spawn latency.
#
#   c   -> press+release the 'C' key (by scancode 0x2E). The user is already
#          holding Ctrl during a Ctrl+click, so the game receives Ctrl+C (copy).

$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class KS {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, IntPtr extra);
  const uint KEYUP = 0x2; const uint SCANCODE = 0x8;
  public static void Tap(byte scan) {
    keybd_event(0, scan, SCANCODE, IntPtr.Zero);
    keybd_event(0, scan, SCANCODE | KEYUP, IntPtr.Zero);
  }
}
"@

# Signal readiness, then loop on stdin.
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }   # stdin closed -> parent exited
  switch ($line.Trim()) {
    'c'    { [KS]::Tap(0x2E) }      # 'C' scancode
    'quit' { break }
    default { }
  }
}
