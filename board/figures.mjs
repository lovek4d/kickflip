// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)
// What the boards' figures, and the owner's devices', come to over a period, by local day or by week, for one board or
// several: the report the figures command prints. Each of FIGURES is one figure, {name, rows, sum, lines}: rows(site)
// is everything the board keeps of it, each row with the local day it counts on; sum(rows) is what rows come to, as the
// JSON holds it; and lines(sum, whole) says that in text, its first line after the figure's name, whole for the total of
// all the days. A new figure is one more entry: the period, the boards and both outputs are this module's.
import { itemSources } from './files.mjs';
import { ranFor } from './hub-lines.mjs';
import { LAND_ENDS } from './land-state.mjs';
import { handBackRows, landRows } from './land-times.mjs';
import { storedUsage } from './orchestrator-usage.mjs';
import { agentRecords, taskRows } from './task-times.mjs';
import { readJank } from '../hub/jank.mjs';
import { localDay } from '../shared/retention.mjs';

/** @typedef {import('./stored.d.ts').RunFigures} RunFigures */
/** @typedef {import('./stored.d.ts').Tokens} Tokens */
/** @typedef {{route: string, dir: string}} Board */
/** @typedef {{since: string, until: string, by: 'day' | 'week'}} Period */

const ENDS = ['finished', 'failed', 'stopped', 'crashed'];
const total = (list) => list.reduce((sum, n) => sum + n, 0);
/** @param {Tokens[]} list @returns {Tokens} */
const tokensOf = (list) => ({ input: total(list.map((t) => t.input)), output: total(list.map((t) => t.output)),
  cache_read: total(list.map((t) => t.cache_read)), cache_write: total(list.map((t) => t.cache_write)) });

const dollars = (n) => `$${n.toFixed(2)}`;
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const tokenWords = (t) => `${compact.format(t.input + t.output + t.cache_read + t.cache_write)} tokens (${compact.format(t.output)} written)`;
const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Every ended run on the board's records, on the day it ended.
async function runRows(site) {
  const rows = [];
  for (const source of await itemSources(site)) {
    for (const { record } of await agentRecords(source.dir)) {
      for (const run of record?.runs ?? []) {
        const at = run.ended ?? run.started;
        if (at) rows.push({ ...run, day: localDay(new Date(at)) });
      }
    }
  }
  return rows;
}

// An unknown cost is counted apart, never as zero.
/** @param {RunFigures[]} runs */
const runTotals = (runs) => ({
  count: runs.length,
  cost: total(runs.map((r) => r.cost ?? 0)), cost_unknown: runs.filter((r) => r.cost === null).length,
  ms: total(runs.map((r) => r.ms ?? 0)),
  tokens: tokensOf(runs.flatMap((r) => r.tokens ?? [])),
  ends: Object.fromEntries(ENDS.map((end) => [end, runs.filter((r) => r.end === end).length])),
});
const runWords = (t) => [
  counted(t.count, 'run'), dollars(t.cost) + (t.cost_unknown ? ` and ${t.cost_unknown} of unknown cost` : ''), `${ranFor(t.ms)} working`, tokenWords(t.tokens),
  ENDS.filter((end) => t.ends[end]).map((end) => `${t.ends[end]} ${end}`).join(', '),
].join(' · ');

const RUNS = {
  name: 'runs',
  rows: runRows,
  sum: (rows) => ({ ...runTotals(rows), by_role: Object.fromEntries([...new Set(rows.map((r) => r.role))].sort().map((role) => [role, runTotals(rows.filter((r) => r.role === role))])) }),
  lines: (sum) => (sum.count ? [runWords(sum), ...Object.entries(sum.by_role).map(([role, t]) => `${role}: ${runWords(t)}`)] : []),
};

const ORCHESTRATOR = {
  name: 'orchestrator',
  rows: async (site) => Object.entries((await storedUsage(site)).days ?? {}).map(([day, used]) => ({ ...used, day })),
  sum: (rows) => ({ estimate: true, calls: total(rows.map((r) => r.calls)), cost: total(rows.map((r) => r.cost)),
    cost_unknown: total(rows.map((r) => r.unpriced)), tokens: tokensOf(rows.map((r) => r.tokens)) }),
  lines: (sum) => (sum.calls ? [[`about ${dollars(sum.cost)} (estimate)${sum.cost_unknown ? ` and ${counted(sum.cost_unknown, 'call')} with no known price` : ''}`, counted(sum.calls, 'call'), tokenWords(sum.tokens)].join(' · ')] : []),
};

// [Each task keeps when it waited on the owner](../docs/adr/2026-12-20-2045-each-task-keeps-when-it-waited-on-the-owner.md)
// In text a task is under the day or week it closed in, and not again under the total.
const splitWords = (t) => [`${ranFor(t.ms)} in all`, `${ranFor(t.owner_ms)} waiting on you`, `${ranFor(t.agents_ms)} agents working`, `${ranFor(t.queue_ms)} in a queue`].join(' · ');
const TASKS = {
  name: 'tasks',
  rows: taskRows,
  sum: (rows) => ({ count: rows.length, ...Object.fromEntries(['ms', 'owner_ms', 'agents_ms', 'queue_ms'].map((k) => [k, total(rows.map((r) => r[k]))])),
    by_task: rows.map(({ day, ...task }) => task).sort((a, b) => a.closed.localeCompare(b.closed)) }),
  lines: (sum, whole) => (sum.count ? [`${counted(sum.count, 'task')} closed · ${splitWords(sum)}`, ...(whole ? [] : sum.by_task.map((t) => `${t.key} ${t.title}: ${splitWords(t)}`))] : []),
};

// [Every land keeps its times](../docs/adr/2026-12-22-0610-every-land-keeps-its-times.md)
// A retest is any test run whose why isn't first: retests holds how many ran for each why (stored.d.ts LandTry). In text a
// land is under the day or week it ended in, and not again under the total.
const RETESTS = { 'base-moved': 'after the base branch moved', 'tests-failed': 'after failing tests', stopped: 'after a stopped run', 'build-changed': 'after the build changed' };
const countsOf = (words, list) => Object.fromEntries(Object.keys(words).map((k) => [k, list.filter((x) => x === k).length]));
const countWords = (words, counts) => Object.keys(words).filter((k) => counts[k]).map((k) => `${counts[k]} ${words[k]}`).join(', ');
const landTotals = (rows) => {
  const why = rows.flatMap((r) => r.why);
  return { ...Object.fromEntries(['ms', 'waited_ms', 'tested_ms', 'landing_ms'].map((k) => [k, total(rows.map((r) => r[k]))])),
    test_runs: why.length, retests: countsOf(RETESTS, why) };
};
const landWords = (t) => {
  const again = countWords(RETESTS, t.retests);
  return [`${ranFor(t.ms)} in all`, `${ranFor(t.waited_ms)} waiting to test`, `${ranFor(t.tested_ms)} testing`, `${ranFor(t.landing_ms)} landing`,
    `${counted(t.test_runs, 'test run')}${again ? `, ${counted(total(Object.values(t.retests)), 'retest')} (${again})` : ''}`].join(' · ');
};
const LANDS = {
  name: 'lands',
  rows: landRows,
  sum: (rows) => ({ count: rows.length, ...landTotals(rows), ends: countsOf(LAND_ENDS, rows.map((r) => r.end)),
    by_land: rows.map(({ key, title, ended, end, ...row }) => ({ key, title, ended, end, ...landTotals([row]) })).sort((a, b) => a.ended.localeCompare(b.ended)) }),
  lines: (sum, whole) => (sum.count ? [`${counted(sum.count, 'land')} · ${landWords(sum)} · ${countWords(LAND_ENDS, sum.ends)}`,
    ...(whole ? [] : sum.by_land.map((l) => `${l.key} ${l.title}: ${landWords(l)} · ${LAND_ENDS[l.end]}`))] : []),
};
// A hand-back's own tests, which are no land's.
const RESULTS = { passed: 'passed', failed: 'failed' };
const HAND_BACKS = {
  name: 'hand-backs',
  rows: handBackRows,
  sum: (rows) => ({ count: rows.length, waited_ms: total(rows.map((r) => r.waited_ms)), tested_ms: total(rows.map((r) => r.tested_ms ?? 0)),
    results: countsOf(RESULTS, rows.map((r) => r.result)), unfinished: rows.filter((r) => r.tested_ms === null).length }),
  lines: (sum) => (sum.count ? [[counted(sum.count, 'test run'), `${ranFor(sum.waited_ms)} waiting to test`, `${ranFor(sum.tested_ms)} testing`,
    [countWords(RESULTS, sum.results), sum.unfinished ? `${sum.unfinished} unfinished` : ''].filter(Boolean).join(', ')].join(' · ')] : []),
};

// [The page records its jumps, slow taps and freezes](../docs/adr/2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md)
// By kind, page (with the sheet open on it) and device, the most frequent first, each with its largest event whole.
const JANK_KINDS = { jump: ['jump', 'px'], tap: ['slow tap', 'ms'], freeze: ['freeze', 'ms'], stuck: ['stuck page', 'px'] };
// What was wrong with a stuck page, and whether the repair put it right, where that could be read.
const repairWords = ({ why, left }) => `, ${why.join(' and ')} wrong, ${!left ? 'repair not read' : left.length ? `${left.join(' and ')} not repaired` : 'repaired'}`;
const JANK = {
  name: 'jank',
  rows: (since) => readJank(since).map((e) => ({ ...e, day: localDay(new Date(e.at)) })),
  sum: (rows) => {
    const groups = Object.groupBy(rows, (e) => JSON.stringify([e.kind, e.page, e.sheet, e.device]));
    return {
      ...Object.fromEntries(Object.keys(JANK_KINDS).map((kind) => [kind, rows.filter((e) => e.kind === kind).length])),
      by: Object.values(groups).map((events) => {
        const { day, ...worst } = events.reduce((a, b) => (b.size > a.size ? b : a));
        return { kind: worst.kind, page: worst.page, sheet: worst.sheet ?? null, device: worst.device, count: events.length, worst };
      }).sort((a, b) => b.count - a.count || b.worst.size - a.worst.size),
    };
  },
  lines: (sum) => (sum.by.length ? [
    Object.entries(JANK_KINDS).filter(([kind]) => sum[kind]).map(([kind, [word]]) => counted(sum[kind], word)).join(', '),
    ...sum.by.map((g) => `${JANK_KINDS[g.kind][0]} · ${g.page}${g.sheet ? ` under ${g.sheet}` : ''} · ${g.device}: ${g.count}, largest ${g.worst.size} ${JANK_KINDS[g.kind][1]}${g.worst.cause ? ` in ${[g.worst.cause.file, g.worst.cause.fn].filter(Boolean).join(' ')}` : ''}${g.worst.why ? repairWords(g.worst) : ''}`),
  ] : []),
};

const FIGURES = [TASKS, LANDS, HAND_BACKS, RUNS, ORCHESTRATOR];
// What the hub keeps of the owner's devices, on no board: rows(since) reads it from that local day on.
const DEVICE_FIGURES = [JANK];

const dateOf = (day, plus = 0) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d + plus); };
export const dayAfter = (day, days) => localDay(dateOf(day, days));
// The first day of the period by that day is in: itself, or its week's Monday.
const startOf = (day, by) => (by === 'day' ? day : dayAfter(day, -((dateOf(day).getDay() + 6) % 7)));

// What each figure comes to for rows, {<figure>: its rows}, kept to those the days from and to take in.
const sumsOf = (figures, rows, from, to) => Object.fromEntries(figures.map((f) => [f.name, f.sum(rows[f.name].filter((r) => r.day >= from && r.day <= to))]));

// The report over period's days, since and until among them: each board's figures by day or week, oldest first, and
// their total, then all boards' total, and the same of the owner's devices, whichever boards are asked for. A week cut
// by since or until counts only the days inside.
/** @param {Board[]} boards @param {Period} period */
export async function figuresReport(boards, { since, until, by }) {
  const starts = [];
  for (let start = startOf(since, by); start <= until; start = dayAfter(start, by === 'day' ? 1 : 7)) starts.push(start);
  const over = (figures, rows) => ({
    periods: starts.map((start) => {
      const from = start < since ? since : start;
      const end = by === 'day' ? start : dayAfter(start, 6);
      const to = end > until ? until : end;
      return { from, to, ...sumsOf(figures, rows, from, to) };
    }),
    total: sumsOf(figures, rows, since, until),
  });
  const all = Object.fromEntries(FIGURES.map((f) => [f.name, []]));
  const read = [];
  for (const { route, dir } of boards) {
    const rows = Object.fromEntries(await Promise.all(FIGURES.map(async (f) => [f.name, await f.rows(dir)])));
    for (const f of FIGURES) all[f.name].push(...rows[f.name]);
    read.push({ board: route, ...over(FIGURES, rows) });
  }
  const devices = over(DEVICE_FIGURES, Object.fromEntries(DEVICE_FIGURES.map((f) => [f.name, f.rows(since)])));
  return { since, until, by, boards: read, total: sumsOf(FIGURES, all, since, until), devices };
}

// The figures of one stretch of days as text under its heading, and nothing for one with none.
function linesOf(figures, heading, sums, whole = false) {
  const lines = figures.flatMap((f) => f.lines(sums[f.name], whole).map((line, i) => (i ? `    ${line}` : `  ${f.name}: ${line}`)));
  return lines.length ? [heading, ...lines] : [];
}
const span = ({ from, to }) => (from === to ? from : `${from} to ${to}`);

// A report as text: each board's days or weeks that hold a figure and its total, then the total of several boards, then
// the owner's devices when they hold any.
export function figuresLines({ since, until, boards, total: sum, devices }) {
  const days = span({ from: since, to: until });
  const heldOf = (figures, { periods, total: sums }) => [...periods.flatMap((p) => linesOf(figures, span(p), p)), ...linesOf(figures, 'total', sums, true)];
  const lines = boards.flatMap((b) => {
    const held = heldOf(FIGURES, b);
    return [`${b.board}, ${days}`, ...(held.length ? held : ['  no figures'])];
  });
  const onDevices = heldOf(DEVICE_FIGURES, devices);
  return [...lines, ...(boards.length > 1 ? linesOf(FIGURES, 'all boards', sum, true) : []), ...(onDevices.length ? [`your devices, ${days}`, ...onDevices] : [])];
}
