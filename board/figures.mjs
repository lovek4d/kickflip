// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)
// What the boards' figures come to over a period, by local day or by week, for one board or several: the report the
// figures command prints. Each of FIGURES is one figure, {name, rows, sum, lines}: rows(site) is everything the board
// keeps of it, each row with the local day it counts on; sum(rows) is what rows come to, as the JSON holds it; and
// lines(sum) says that in text, its first line after the figure's name. A new figure is one more entry: the period, the
// boards and both outputs are this module's.
import fs from 'node:fs/promises';
import path from 'node:path';
import { itemSources, readJSON } from './files.mjs';
import { ranFor } from './hub-lines.mjs';
import { storedUsage } from './orchestrator-usage.mjs';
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
    const dir = path.join(source.dir, 'agents');
    for (const name of (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json'))) {
      const record = await readJSON(path.join(dir, name), null).catch(() => null);
      for (const run of /** @type {RunFigures[]} */ (record?.runs ?? [])) {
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

const FIGURES = [RUNS, ORCHESTRATOR];

const dateOf = (day, plus = 0) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d + plus); };
export const dayAfter = (day, days) => localDay(dateOf(day, days));
// The first day of the period by that day is in: itself, or its week's Monday.
const startOf = (day, by) => (by === 'day' ? day : dayAfter(day, -((dateOf(day).getDay() + 6) % 7)));

// What each figure comes to for rows, {<figure>: its rows}, kept to those the days from and to take in.
const sumsOf = (rows, from, to) => Object.fromEntries(FIGURES.map((f) => [f.name, f.sum(rows[f.name].filter((r) => r.day >= from && r.day <= to))]));

// The report over period's days, since and until among them: each board's figures by day or week, oldest first, and
// their total, then all boards' total. A week cut by since or until counts only the days inside.
/** @param {Board[]} boards @param {Period} period */
export async function figuresReport(boards, { since, until, by }) {
  const starts = [];
  for (let start = startOf(since, by); start <= until; start = dayAfter(start, by === 'day' ? 1 : 7)) starts.push(start);
  const all = Object.fromEntries(FIGURES.map((f) => [f.name, []]));
  const read = [];
  for (const { route, dir } of boards) {
    const rows = Object.fromEntries(await Promise.all(FIGURES.map(async (f) => [f.name, await f.rows(dir)])));
    for (const f of FIGURES) all[f.name].push(...rows[f.name]);
    read.push({ board: route,
      periods: starts.map((start) => {
        const from = start < since ? since : start;
        const end = by === 'day' ? start : dayAfter(start, 6);
        const to = end > until ? until : end;
        return { from, to, ...sumsOf(rows, from, to) };
      }),
      total: sumsOf(rows, since, until) });
  }
  return { since, until, by, boards: read, total: sumsOf(all, since, until) };
}

// The figures of one stretch of days as text under its heading, and nothing for one with none.
function linesOf(heading, sums) {
  const lines = FIGURES.flatMap((f) => f.lines(sums[f.name]).map((line, i) => (i ? `    ${line}` : `  ${f.name}: ${line}`)));
  return lines.length ? [heading, ...lines] : [];
}
const span = ({ from, to }) => (from === to ? from : `${from} to ${to}`);

// A report as text: each board's days or weeks that hold a figure and its total, then the total of several boards.
export function figuresLines({ since, until, boards, total: sum }) {
  const lines = boards.flatMap(({ board, periods, total: sums }) => {
    const held = [...periods.flatMap((p) => linesOf(span(p), p)), ...linesOf('total', sums)];
    return [`${board}, ${span({ from: since, to: until })}`, ...(held.length ? held : ['  no figures'])];
  });
  return boards.length > 1 ? [...lines, ...linesOf('all boards', sum)] : lines;
}
