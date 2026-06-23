<#
  Dependency-free clipboard watcher to collect real PoE2 item formats.
  Pure PowerShell twin of clip-capture.js (no Node required).

    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/clip-capture.ps1

  Run it on Windows next to the game, then in PoE2 hover an item and press
  Ctrl+C. Each PoE2 item that lands on the clipboard is printed here and
  appended to captured-items.txt, classified as Waystone / Tablet / other.
  Press Ctrl+C in THIS terminal to stop.
#>

$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot '..\captured-items.txt'
$pollMs = 500
$last = $null

function Test-IsItem($t) {
  return ($t -match '(?m)^Item Class:') -or ($t -match '(?m)^Rarity:')
}

function Get-Kind($t) {
  $m = [regex]::Match($t, '(?m)^Item Class:\s*(.+)$')
  $cls = if ($m.Success) { $m.Groups[1].Value.Trim() } else { '(no Item Class line)' }
  $kind = 'OTHER'
  if ($cls -match '(?i)waystone') { $kind = 'WAYSTONE' }
  elseif ($cls -match '(?i)tablet') { $kind = 'TABLET' }
  return @{ cls = $cls; kind = $kind }
}

Write-Host 'Watching clipboard. In PoE2, hover a Waystone / Tablet and press Ctrl+C.'
Write-Host "Captured items are also saved to: $out"
Write-Host 'Press Ctrl+C in THIS terminal to stop.'
Write-Host ''

while ($true) {
  try {
    $t = Get-Clipboard -Raw
    if ($t) { $t = ($t -replace "`r`n", "`n").TrimEnd() }
    if ($t -and ($t -ne $last)) {
      $last = $t
      if (Test-IsItem $t) {
        $info = Get-Kind $t
        $banner = "`n===== $($info.kind)  (Item Class: $($info.cls))  =====`n"
        Write-Host ($banner + $t)
        Add-Content -Path $out -Value ($banner + $t) -Encoding UTF8
      }
    }
  } catch {}
  Start-Sleep -Milliseconds $pollMs
}
