'use strict';

/**
 * Headless verification / CLI report.
 *
 *   node scripts/analyze.js <path-to-Client.txt> [--league=YYYY-MM-DD] [--char=Name]
 *
 * Backfills the whole log through the parser + tracker and prints the detected
 * character, the full Simulacrum run table, and today/league/all-time aggregates.
 * No Electron required — this is how we sanity-check parsing on any machine.
 */

const fs = require('fs');
const readline = require('readline');
const { parseLine } = require('../src/parser');
const { Tracker } = require('../src/tracker');

function arg(name, def) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
}

const logPath = process.argv[2];
if (!logPath) {
  console.error('usage: node scripts/analyze.js <Client.txt> [--league=YYYY-MM-DD] [--char=Name]');
  process.exit(1);
}

const leagueArg = arg('league', null);
const leagueStart = leagueArg ? new Date(leagueArg + 'T00:00:00').getTime() : null;
const charArg = arg('char', null);

function fmtDur(ms) {
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}
function fmtTs(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function main() {
  // Pass 1: collect parsed events and tally level-up character names.
  const events = [];
  const charCounts = new Map();
  let total = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(logPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    total++;
    const ev = parseLine(line);
    if (!ev) continue;
    events.push(ev);
    if (ev.type === 'levelup') charCounts.set(ev.char, (charCounts.get(ev.char) || 0) + 1);
  }

  let character = charArg;
  if (!character && charCounts.size) {
    character = [...charCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }

  const tracker = new Tracker({ character });
  for (const ev of events) tracker.process(ev);

  const lastTs = tracker.lastEventTs || Date.now();
  const snap = tracker.snapshot({ now: lastTs, leagueStart });

  console.log('='.repeat(72));
  console.log(`Log: ${logPath}`);
  console.log(`Lines: ${total.toLocaleString()}   Parsed events: ${events.length.toLocaleString()}`);
  console.log(`Character: ${character || '(unknown)'}  ${snap.ascendancy || ''} ${snap.level ? 'lvl ' + snap.level : ''}`);
  if (leagueStart) console.log(`League start: ${fmtTs(leagueStart)}`);
  console.log('='.repeat(72));

  console.log('\nSIMULACRUM RUNS (chronological):');
  console.log(
    ['#', 'start', 'active', 'wall', 'trips', 'deaths', 'end', 'est✓'].join('\t')
  );

  // Decorate every run (recent = all) for the full chronological table.
  const full = tracker.snapshot({ now: lastTs, leagueStart, recent: tracker.runs.length });
  full.recentRuns
    .slice()
    .reverse()
    .forEach((r, i) => {
      console.log(
        [
          i + 1,
          fmtTs(r.startTs),
          fmtDur(r.activeMs),
          fmtDur(r.wallMs),
          r.entries,
          r.deaths,
          r.active ? 'ACTIVE' : r.endReason,
          r.completed ? 'yes' : 'no',
        ].join('\t')
      );
    });

  const line = (label, a) =>
    console.log(
      `${label.padEnd(12)} runs=${a.count}  est-completed=${a.completed}  deaths=${a.deaths}  ` +
        `avgActive=${fmtDur(a.avgActiveMs)}  avgDeaths=${a.avgDeaths}`
    );

  console.log('\nAGGREGATES:');
  line('Today', snap.today);
  line('This league', snap.league);
  line('All-time', snap.allTime);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
