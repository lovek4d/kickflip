// The board commands that report on what the board kept: figures and waits history. Both read files alone, no card.
import path from 'node:path';
import { UsageError } from './command-flags.mjs';
import { on, oneOf, value } from './command-record.mjs';
import { readJSON, readWaitsRecords } from './files.mjs';
import { listBoards } from '../hub/boards.mjs';
import { localDay } from '../shared/retention.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function dayFlag(name, given) {
  if (!DAY.test(given) || Number.isNaN(Date.parse(given))) throw new UsageError(`figures --${name} takes a date such as 2026-12-18, not "${given}"`);
  return given;
}

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const REPORT_COMMANDS = {
  // [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)
  figures: {
    says: "Where the time of each task that closed went (waiting on the owner, agents working, in a queue), where each land's went (waiting to test, testing, landing) with its retests by why and how it ended, the hand-backs' own tests, and what the board's agent runs and its orchestrator came to, by day or week: how many runs, their cost, working time, tokens and how they ended, by role, and the orchestrator's cost as an estimate, then the jumps, slow taps and freezes on the owner's devices. The last 7 days by default, or the last 4 weeks by week.",
    more: "The runs are in all and by role. The orchestrator's cost is estimated from its tokens. The devices' lines are by kind, page and device.",
    flags: {
      since: value('the first day, YYYY-MM-DD', { value: '<date>' }),
      until: value('the last day, YYYY-MM-DD; today by default', { value: '<date>' }),
      by: oneOf(['day', 'week'], 'day by default; a week starts on Monday'),
      all: on('every board on this hub, and their total', { more: 'With no --site needed.' }),
      json: on('the figures as JSON'),
    },
    read: true,
    noStore: true,
    run: async (site, _, f) => {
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
    },
  },
  // docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md
  'waits history': {
    says: "Audits the orchestrator's waits: per kind, the count and the median and longest wait to pickup and to clear, then each wait left 15 minutes or more unpicked, worst first.",
    more: "The records keep each wait's open and clear for 30 days. Intake (a task stuck in New) comes first.",
    flags: { since: value('a date (local midnight) or ISO time', { value: '<date>' }), kind: value('one wait kind', { value: '<k>' }) },
    read: true,
    noStore: true,
    run: async (site, _, f) => {
      const { waitsHistory, waitsHistoryLines } = await import('./waits-audit.mjs');
      // A bare date is the host's local midnight.
      const from = f.since === undefined ? null : Date.parse(DAY.test(f.since) ? `${f.since}T00:00` : f.since);
      if (Number.isNaN(from)) throw new UsageError(`waits history --since takes a date or an ISO time, not "${f.since}"`);
      if (!site) throw new UsageError('waits history needs --site <route>');
      const log = await readWaitsRecords(site);
      const open = (await readJSON(path.join(site, 'data', 'orchestrator-waits.json'), {})).waits || [];
      return { lines: waitsHistoryLines(waitsHistory(log, { from, kind: f.kind ?? null, open, now: new Date() })) };
    },
  },
};
