# PoE2 Sim Tracker

A real-time **Simulacrum profit overlay** for **Path of Exile 2**. It tails the
game's `Client.txt`, reconstructs every Simulacrum run, prices your inputs and
loot, and shows an always-on-top panel ranked by the only number that matters:
**net divines per hour**.

> 📥 **[Download the installer](https://github.com/Heide172/poe2-simulacrum-tracker/releases/latest)** ·
> 🌐 **[Website / guide](https://Heide172.github.io/poe2-simulacrum-tracker/)**

---

## Features

- **Automatic run tracking** — every Simulacrum run reconstructed from the log
  (time in arena, deaths, trips, wave progress). No manual logging.
- **Completion detection** — a run is *completed* when you reach **wave 7** (The
  Raven's final narration, `…shrivels to nothing`) **and** return to your hideout
  (mirror used). Only completed runs are counted; failed/abandoned runs are skipped.
- **Automatic pricing** — loadout cost and picked-up currency are valued in
  **divines** from live **[poe2scout](https://poe2scout.com)** + **[poe.ninja](https://poe.ninja/poe2/economy)**
  data (current league auto-detected).
- **Auto loot capture** — toggle **CAP**: while you `Ctrl+Click` loot into your
  stash, each stack is copied, identified and valued automatically (same
  injection pattern as price-check tools). Or enter divines per run by hand.
- **Strategy cards** — runs grouped by config and ranked by **net div/hour**.
- **Map readout** — the staged waystone's stats (rarity, drop chance, quantity…)
  shown live and recorded against each run.

---

## Install (Windows)

1. Download `PoE2SimTracker-Setup-x.y.z.exe` from the
   [latest release](https://github.com/Heide172/poe2-simulacrum-tracker/releases/latest) and run it.
2. The app is unsigned, so SmartScreen warns — click **More info → Run anyway**.
3. Launch it. `Client.txt` is auto-detected in the usual Steam / standalone paths;
   if not, open ⚙ Settings → **Browse…** and point it at
   `…\Path of Exile 2\logs\Client.txt`.
4. Run PoE2 in **Windowed Fullscreen** so the overlay can draw over the game.

Windows x64 only. Prices require an internet connection. Settings and per-run data
are stored in `%APPDATA%\poe2-sim-tracker\`.

---

## How completion & profit work

PoE2's log has **no loot, no wave counter, and no completion line**, and using the
end-of-run mirror isn't logged either. What *is* logged is **The Raven's
narration** — one line per wave. So:

- **Completed** = wave 7 narration seen **and** then exited to hideout. Validated
  against a real 99 MB log (59 completed runs, all wave 7, 8–17 min, 0–2 deaths).
- A run you didn't finish never reaches that state, so it isn't counted. The **✕**
  button on any run removes a false positive.
- **Cost** = waystone (priced by tier) + Simulacrum input cost (Settings).
  **Revenue** = currency you captured (CAP) or typed. **Net div/hr = Σnet ÷ Σhours**
  (the rate never exceeds what you actually earned — short samples aren't extrapolated).

---

## Run from source (works on macOS/Linux for the headless parts)

```bash
npm install
npm start                 # live overlay (Windows)
npm test                  # unit tests (pure modules)
node scripts/analyze.js "/path/to/Client.txt"   # headless report, no GUI
npm run dist:win          # build the installer into dist/
```

---

## Layout

```
src/parser.js      log line  -> structured event (areas, deaths, Raven waves)
src/tracker.js     events    -> Simulacrum run model + completed-only aggregates
src/items.js       PoE2 clipboard item text -> waystone / tablet / currency
src/loadout.js     staged waystone + "stage the mirror" state machine
src/clipboard.js   passive clipboard watcher
src/clickhook.js   Ctrl+Click global hook  (uiohook-napi)
src/keysend.js     injects Ctrl+C into the game on capture
src/prices.js      poe2scout price client (currency -> divines)
src/poeninja.js    poe.ninja price client (gap-fill)
src/economics.js   cost / revenue / net div-hour + strategy cards
src/logwatcher.js  backfill / poll-tail / replay
src/config.js      settings + per-run overrides + path autodetect
src/main.js        Electron main: overlay window, IPC, hooks
renderer/          overlay UI (index.html / styles.css / app.js)
scripts/           analyze.js (headless), test-*.js, keysender.ps1
```

---

Not affiliated with or endorsed by Grinding Gear Games.
