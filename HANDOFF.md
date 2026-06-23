# HANDOFF — PoE2 farm-strategy tracker

This document is a self-contained brief so a fresh Claude session (or you) can
continue this project on the Windows machine with full context. Read it top to
bottom; everything below was established across the prior design conversation.

---

## 1. What this project is

Started as a **Path of Exile 2 Simulacrum run counter**, but the scope was
deliberately widened (by the user) into a **farm-strategy accounting & selection
system**. North-star metric: **net divines per hour, per strategy**, so you can
pick the most profitable farm from your own data.

The user's 4 stated needs:
1. Which **atlas skills** to pick.
2. Which **maps / tablets / waystone** to use.
3. The **cost** of all those inputs.
4. Capture **currency + valuable drops per run** → analyze profit → net div/hour.

Crucial framing the user gave: **the "guide" is emergent** — the app must learn
the best strategy from accumulated statistics, NOT from a hardcoded/curated meta.
A "strategy card" is auto-generated per distinct input config and ranked by net
div/hour over N runs.

Simulacrum is just the first strategy; the model must generalize to
mapping / breach / ritual / etc.

---

## 2. Current state (what's built & verified)

A working **Electron overlay MVP** that tails `Client.txt` and tracks Simulacrum
runs. Built and verified on macOS; an x64 Windows build was produced and the user
confirmed **"работает"** (it works) on their PC.

Verified against the user's real 731k-line `Client.txt`:
- Character auto-detected: **АйсшотДавалка, Deadeye, lvl 96**.
- **20 Simulacrum runs** reconstructed; today=8.
- Completion heuristic matches reality (a 9-trip/8-death ragequit run is correctly
  flagged not-completed; clean 0–2 death runs completed).

Pieces done:
- `src/parser.js` — pure log-line → event.
- `src/tracker.js` — pure events → sim-run model + today/league/all-time aggregates
  + completion heuristic + manual-override hook.
- `src/logwatcher.js` — backfill / poll-tail (byte-offset, rotation-safe, UTF-8
  safe) / replay.
- `src/config.js` — settings + per-run overrides persistence + Windows log-path
  autodetect.
- `src/main.js` + `src/preload.js` — Electron overlay (transparent, always-on-top,
  hotkeys, IPC).
- `renderer/` — overlay UI (current run, today/league/all counters, recent runs
  with ✓/✗ manual toggle, settings).
- `scripts/analyze.js` — headless report (no GUI). `scripts/test-parser.js` — 14
  passing assertions. `scripts/clip-capture.js` — clipboard sampler (see §6).

How to run / dev:
```bash
npm install
npm start                                   # live overlay (Windows: finds Client.txt)
node scripts/analyze.js "<Client.txt>"      # headless report
npm test
POE_LOG="<Client.txt>" npm run dev:replay   # replay a saved log into the overlay
npm run dist:win -- --x64                    # build Windows x64 zip into dist/
```
A prebuilt runnable Windows x64 zip already exists at
`dist/PoE2 Sim Tracker-0.1.0-win.zip` (unsigned → SmartScreen "More info → Run
anyway"). Node is NOT required to run that build.

---

## 3. Hard data findings (don't re-derive these)

`Client.txt` line format:
```
YYYY/MM/DD HH:MM:SS <uptimeMs> <hash> [LEVEL Client <pid>] <message>
```
Patterns we rely on:
- Area change: `Generating level <N> area "<AreaName>" with seed <seed>`  (DEBUG)
- Loading:     `[LOADING SCREEN] (<DisplayName>) Duration = <sec> seconds`
- Scene:       `[SCENE] Set Source [<DisplayName>]`
- Death:       `: <Char> has been slain.`
- Level-up:    `: <Char> (<Ascendancy>) is now level <N>`
- Session:     `***** LOG FILE OPENING *****`  /  `Closing game gracefully`
- Atlas/char passives: `Successfully (allocated|unallocated) passive skill id: <id>, name: <name>`

**Simulacrum** = a unique area **seed** of `Delirium_Act1Town` (also level 79/80,
plus a `_Quest` variant); scene shows "Simulacrum of Delusion". Re-entering the
same seed (hideout refill) continues the run; a new seed / map / restart closes it.
`Delirium_HungerBoss` and `MapUberBoss_Delirium` are the **map pinnacle boss**
("The Hunger"), reached from a normal map — **NOT** the Simulacrum's wave-15 boss,
so do not treat them as sim completion.

**Critical limits of the log (this drove the whole design):**
- **No loot / currency / drop data** at all. Only "You have received N Atlas/Passive
  Skill Points" exist (progression, not items).
- **No wave counter** and **no per-sim completion/reward line** → "completed" is a
  heuristic + manual toggle, never exact.
- **Atlas passive allocations ARE logged** (`AtlasDelirium*` ids) but **noisy**:
  mixed with character-tree ids (`dexterity52`, `marks8`, `shock3`…) and re-dumped
  on every login. Usable for atlas-state with care; API is the clean source.
- **Tablet mods and waystone rolls are NOT in the log** (only map base + area level,
  i.e. base + ~tier). They are also not reliably exposed by any API.

---

## 4. Decisions locked in

- **Form factor:** Electron always-on-top overlay (user chose "native window/overlay").
- **Completion:** heuristic (few deaths + enough arena time) + per-run manual ✓/✗
  override (the honest truth source). Logs can't tell cleared vs abandoned.
- **Loot capture mechanism:** **clipboard `Ctrl+C` item text — NOT OCR.** PoE2
  supports hovering an item + Ctrl+C to copy full exact item text (this is what
  Exiled Exchange 2 uses). Exact, zero recognition errors, no native deps. OCR is
  only a *future fallback* for items that can't be hovered (e.g. tablets already
  socketed into a tower). User confirmed: **"давай просто из буфера"**.
- **Loadout granularity:** **tablets are sticky** (placed in towers, grind a region
  → capture occasionally); **waystone is per-map** (consumed each map → capture each
  map before opening). This is why a pre-map reminder is needed.
- **Reminder UX** (the thing the user asked to design) — passive clipboard watcher
  auto-classifies copied items by their `Item Class:` line (Waystone → stage as next
  map's waystone; Tablet → update sticky tablet set; everything else ignored, so
  price-checking random items doesn't pollute). Overlay state machine, glanceable:
  | Where (from log) | Overlay shows |
  |---|---|
  | Hideout, no waystone staged | 🟠 STAGE WAYSTONE — Ctrl+C (prominent, soft pulse) |
  | Waystone captured | 🟢 READY: T15 Strand, +87% rarity (+ tablet count) |
  | Map started (log) | ⚪ MAPPING: <waystone> · live timer · deaths |
  | Back to hideout | reset waystone (consumed) → 🟠 |
  If a map starts with no staged waystone → flash red + optional sound, and tag the
  run `⚠ no-loadout` (counted but excluded from strategy aggregates). Future opts:
  "lock loadout", "grinding a series" mode (don't reset waystone).
- **Guide is emergent** from the user's own stats; do not hardcode meta.
- **Earnings:** stash snapshot-diff around each run (the log gives exact run
  start/end) via the GGG session API + poe2scout prices — pending an API spike.

---

## 5. Data-source matrix (auto vs needs-input)

| Field | Source | Notes |
|---|---|---|
| Run time, deaths, boundaries | log | ✅ done |
| Map base + area level (~tier) | log | ✅ `Generating ... area "Map…"` |
| Atlas spec | log (noisy) / API | 🟡 P3; clean via API |
| Tablets (sticky) | **clipboard Ctrl+C** | per-loadout capture |
| Waystone (per-map) | **clipboard Ctrl+C** | capture before each open; reminder |
| Earnings / drops | **API** stash-diff + poe2scout | needs POESESSID; P2 |
| Input cost | poe2scout prices × loadout | P2 |

---

## 5b. Progress since the original handoff (2026-06-22)

Built and tested on the Windows box (Node v24.17.0 installed via winget; see the
project memory for the PATH/Electron-extract quirks). **101 assertions pass** via
`npm test` across 5 suites.

- **Item parser** `src/items.js` (+`scripts/test-items.js`) — parses real PoE2
  clipboard text for Waystones (tier, augmented props, mods, corrupted) and
  Tablets (implicit "Adds X to a Map", `N uses remaining`, mods). Real samples in
  `captured-items.txt`. `summarize()` gives glanceable labels.
- **Clipboard watcher** `src/clipboard.js` (+test) — passive ~500ms poll, ignores
  non-items, injectable for tests. `reset()` empties the OS clipboard *only if it
  still holds the cleared item* so re-copying the same item re-stages it.
- **Loadout + reminder state machine** `src/loadout.js` (+test) — stage waystone
  (per-map, consumed) + sticky tablets; phases 🟠stage→🟢ready→⚪mapping→🔴no-loadout;
  `key()` = strategy key. Wired into the overlay (loadout card, capture/clear/series
  buttons, red flash on map-open-with-no-waystone).
- **Economics** `src/economics.js` (+test) — price book → cost (waystone by tier;
  tablet amortized over `uses`), per-run net, **strategy cards ranked by net
  div/hour**. Manual revenue per run (P1). Sim input cost via the `Simulacrum`
  price key (settings field).
- **Tracker** now tags runs with `type`/`strategyKey`/`loadout` and exposes
  `allRuns`; overlay shows a Strategies section + per-run revenue input + net.

**Still log-only / sim-only for run *creation*:** the tracker still only opens
*Simulacrum* runs, so there's currently one "Simulacrum" strategy card. The next
step generalizes run-creation to all maps.

### Auto cost/earnings (P2) — spiked & partly built (2026-06-22)

API spike results are in the `poe2-apis` project memory. Summary:
- **poe2scout prices: WORK.** `src/prices.js` (+`test-prices.js`, verified live) —
  resolves current league, builds a currency→divine price map. PerPage≤250,
  PascalCase fields, prices in Exalted (convert via Divine's price). This powers
  both auto-cost and drop valuation.
- **GGG account API: PoE2 is OAuth-only.** Legacy POESESSID endpoints are PoE1-only;
  **no PoE2 stash endpoint exists** (so no auto stash-diff — live rucksack only).
  Sanctioned read: `GET /character/poe2/<name>` (has `rucksack` = loot bag).
- **`src/ggg-oauth.js`** (+`test-oauth.js`, RFC 7636 PKCE vector) — full PKCE
  Authorize-Code flow: authorize/token URLs, localhost callback server, code
  exchange, refresh. **`src/ggg-poe2.js`** — thin client, fetches RAW character
  JSON (we do NOT parse the rucksack yet — no real sample).
- Wired into the overlay: Settings → **GGG account** box (client_id, character,
  Connect / Disconnect / **Capture sample**). `ggg-capture-sample` writes the raw
  character JSON to userData for parser-building.

**BLOCKED ON:** the user obtaining a **GGG-registered OAuth client_id** (public/PKCE,
redirect `http://127.0.0.1:8080/callback`, scope `account:characters`). The
internal JWT they had is rejected by the public API.

**Earnings engine is already built:** `src/earnings.js` (+`test-earnings.js`) —
`RunEarnings`/`valueRun` diff a rucksack snapshot taken at run start against
current stacks (positive deltas + new stacks), value the gain via `prices.js`.
Format-agnostic: works on `[{apiId|name, count}]` stacks.

**The ONLY piece left for auto-earnings is a tiny adapter:** `extractStacks(characterJson)`
that pulls `[{apiId, name, count}]` out of the real `/character/poe2/<name>`
response. We deliberately haven't written it — no real sample yet (same discipline
as items.js). Once the user connects + clicks *Capture sample*, read the saved
`ggg-character-sample.json`, write `extractStacks`, then wire: snapshot rucksack at
map-open, poll every ~10–15s via `Poe2Client.getCharacter`, feed `RunEarnings`,
surface live net div/hour. (Method chosen: live rucksack; stash reconcile is
impossible — no PoE2 stash API.)

**Decision log (earnings method):** evaluated OCR/CV of inventory, clipboard
per-stack, packet sniffing, memory reading, internal JWT. User has lots of varied
currency + wants hands-off → OAuth rucksack is the clear fit (API returns all
stacks structurally; OCR gets *harder* with more currency types). User is emailing
GGG for a client_id.

## 6. IMMEDIATE NEXT STEP

Build the **exact item parser** — but we must NOT guess the format. Collect real
Steps 1–3 (item parser, clipboard watcher, loadout reminder) and the economics
engine are **DONE** (see §5b). The remaining step:

**Generalize `tracker.js` run-creation from sim-only to all map runs.** Today
`_onArea` only opens a run for `kind==='sim'`; a `kind==='map'` area just *closes*
the active run. Change it so every content instance is a run:
- On entering a `map` area, open a map run (seed-keyed, re-entrant like sim — a
  portal back to the same seed continues it; a different seed / sim / restart
  closes it). Record `type:'map'`, `mapBase` (from the area name, strip `Map`
  prefix), `areaLevel` (from the log), and attach the **loadout snapshot + strategy
  key** captured at map-open (the staged waystone + sticky tablets).
- Wiring note: in `main.js` the live `onLine` handler currently calls
  `tracker.process(ev)` **then** `loadout.onLocation(...)`. To attach the loadout
  to a newly-opened map run, either reorder (loadout first) or have the tracker
  read a `loadoutProvider` callback at run-open. The staged waystone is read
  *before* `onLocation` consumes it.
- Update `scripts/test-parser.js`: the existing "closed by map" assertion assumes
  a map only closes the sim run — once maps are runs too, `recentRuns[0]` becomes
  the map run. Re-verify against the real 731k-line `Client.txt` (`node
  scripts/analyze.js`) since today/league/all-time counts will now include maps.
- Completion heuristic stays sim-specific; maps don't use `completedGuess`.

Result: each distinct `(mapBase + loadout)` gets its own strategy card, ranked by
net div/hour. Atlas spec (P3) is not yet in the key.

---

## 7. Phase plan

- **P1 (log-only, no cookie):** all-maps run model + clipboard loadout capture +
  reminder + strategy cards with **manual** earnings entry. Fully usable ledger.
- **P2 (API):** spike `get-stash-items?realm=poe2` with the user's **POESESSID** +
  account name, and poe2scout prices. If it works → auto stash-diff per run = auto
  gross drops; auto-price the loadout = cost; net div/hour computed automatically.
  If it fails → stay on manual entry. **Open decision:** drop-diff granularity —
  dedicated **dump-tab** (precise, light API, needs the habit) vs **whole-stash**
  diff (no habit, heavier API / rate-limit risk) vs **session net-worth** (coarse).
- **P3:** read atlas spec automatically (log/API) so it isn't entered by hand;
  strategy comparison dashboard.

---

## 8. References

- poe2scout prices + API: https://poe2scout.com/
- Exiled Exchange 2 (PoE2 Ctrl+C item overlay, the clipboard pattern):
  https://kvan7.github.io/Exiled-Exchange-2/quick-start
- GGG developer docs (OAuth API, `account:stashes`): https://www.pathofexile.com/developer/docs/reference
- Legacy session stash read: `character-window/get-stash-items?league=<league>&tabs=1&tabIndex=<i>&accountName=<acc>&realm=poe2` with `POESESSID` cookie.
- Public stash tab API (trade *stream*, NOT your private stash): https://www.poewiki.net/wiki/Public_stash_tab_API

---

## 9. Notes / preferences

- Dev so far on macOS (Node 24, Electron 33). Moving to Windows for easier testing
  of clipboard capture + the live game.
- The user is a Python data engineer; this project is JS/Electron for the single
  native-overlay toolchain.
- Commit hygiene preference: **do NOT add AI co-authorship / "Generated with Claude"
  trailers** to commits or PRs.
- Memory file for this project: `~/.claude/memory/project_poe2_sim_tracker.md`.
