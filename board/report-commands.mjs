// The board commands that report on what the board kept (commands.mjs COMMANDS): figures and waits history. Both read
// files alone, no card.
import path from 'node:path';
import { UsageError } from './command-flags.mjs';
import { readJSON, readWaitsRecords } from './files.mjs';
import { listBoards } from '../hub/boards.mjs';
import { localDay } from '../shared/retention.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function dayFlag(name, value) {
  if (!DAY.test(value) || Number.isNaN(Date.parse(value))) throw new UsageError(`figures --${name} takes a date such as 2026-12-18, not "${value}"`);
  return value;
}

export const REPORT_COMMANDS = {
  // [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)
  figures: [[], ['since', 'until', 'by', 'all', 'json'], async (site, _, f) => {
    const { dayAfter, figuresLines, figuresReport } = await import('./figures.mjs');
    const by = f.by ?? 'day';
    if (by !== 'day' && by !== 'week') throw new UsageError(`figures --by takes day or week, not "${f.by}"`);
    if (!site && !f.all) throw new UsageError('figures needs --site <route>, or --all for every board');
    const until = f.until === undefined ? localDay(new Date()) : dayFlag('until', f.until);
    // With no --since: the last 7 days, or with --by week the last 4 weeks.
    const since = f.since === undefined ? dayAfter(until, by === 'day' ? -6 : -27) : dayFlag('since', f.since);
    if (since > until) throw new UsageError(`figures --since ${since} is after --until ${until}`);
    const report = await figuresReport(f.all ? listBoards() : [{ route: path.basename(site), dir: site }], { since, until, by });
    return { lines: f.json ? [JSON.stringify(report, null, 2)] : figuresLines(report) };
  }],
  // docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md
  'waits history': [[], ['since', 'kind'], async (site, _, f) => {
    const { waitsHistory, waitsHistoryLines } = await import('./waits-audit.mjs');
    // A bare date is the host's local midnight.
    const from = f.since === undefined ? null : Date.parse(DAY.test(f.since) ? `${f.since}T00:00` : f.since);
    if (Number.isNaN(from)) throw new UsageError(`waits history --since takes a date or an ISO time, not "${f.since}"`);
    if (!site) throw new UsageError('waits history needs --site <route>');
    const log = await readWaitsRecords(site);
    const open = (await readJSON(path.join(site, 'data', 'orchestrator-waits.json'), {})).waits || [];
    return { lines: waitsHistoryLines(waitsHistory(log, { from, kind: f.kind ?? null, open, now: new Date() })) };
  }],
};
