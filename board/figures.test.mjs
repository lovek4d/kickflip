// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md):
// the figures command, over a period, by day or week, for one board or all, as text and as JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { at, board, site, write } from './board-fixture.mjs';

const tokens = { input: 1000, output: 2000, cache_read: 1_000_000, cache_write: 0 };
// Noon local time, so a run's local day is the day written here.
const run = (day, extra = {}) => ({ log: `builder-A1-${day}.log`, role: 'builder', kind: 'claude', model: 'opus', started: new Date(`${day}T11:00:00`).toISOString(), ended: new Date(`${day}T12:00:00`).toISOString(),
  ms: 3_600_000, cost: 1.5, tokens, end: 'finished', ...extra });
const PERIOD = ['--since', '2026-12-07', '--until', '2026-12-15'];

function boards() {
  write(at('kickflip', 'manifest.json'), { sites: Object.fromEntries(['orch', 'audit'].map((route, i) => [route, { dir: site(route), port: i + 1, cmd: ['node', '/x/board/server.mjs'] }])) });
  // 2026-12-07 and 2026-12-14 are Mondays.
  write(site('audit', 'data', 'agents', 'A1.json'), { label: 'Builder', runs: [run('2026-12-06'), run('2026-12-08'), run('2026-12-14', { cost: null, tokens: null, ms: null, end: 'crashed', why: 'no result' })] });
  write(site('audit', 'data', 'agents', 'A1@grill.json'), { label: 'Grill', runs: [run('2026-12-14', { role: 'grill', cost: 0.5 })] });
  write(site('audit', 'data', 'orchestrator-usage.json'), { days: { '2026-12-14': { calls: 3, cost: 2.25, unpriced: 0, tokens }, '2026-12-16': { calls: 9, cost: 9, unpriced: 0, tokens } } });
  write(at('waves', 'w', 'agents', 'A1.json'), { label: 'Builder', runs: [run('2026-12-15', { cost: 4 })] });
}
async function json(...args) {
  const r = await board('figures', ...PERIOD, '--json', ...args);
  assert.equal(r.code, 0, r.err);
  return JSON.parse(r.out);
}

test("figures prints each day's runs and the orchestrator's estimate, an unknown cost counted apart", async () => {
  boards();
  const r = await board('--site', 'audit', 'figures', ...PERIOD);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `audit, 2026-12-07 to 2026-12-15
2026-12-08
  runs: 1 run · $1.50 · 1 h 0 m working · 1M tokens (2K written) · 1 finished
    builder: 1 run · $1.50 · 1 h 0 m working · 1M tokens (2K written) · 1 finished
2026-12-14
  runs: 2 runs · $0.50 and 1 of unknown cost · 1 h 0 m working · 1M tokens (2K written) · 1 finished, 1 crashed
    builder: 1 run · $0.00 and 1 of unknown cost · 0 s working · 0 tokens (0 written) · 1 crashed
    grill: 1 run · $0.50 · 1 h 0 m working · 1M tokens (2K written) · 1 finished
  orchestrator: about $2.25 (estimate) · 3 calls · 1M tokens (2K written)
total
  runs: 3 runs · $2.00 and 1 of unknown cost · 2 h 0 m working · 2M tokens (4K written) · 2 finished, 1 crashed
    builder: 2 runs · $1.50 and 1 of unknown cost · 1 h 0 m working · 1M tokens (2K written) · 1 finished, 1 crashed
    grill: 1 run · $0.50 · 1 h 0 m working · 1M tokens (2K written) · 1 finished
  orchestrator: about $2.25 (estimate) · 3 calls · 1M tokens (2K written)
`);
});

test('figures --json holds every day of the period, and --by week its weeks from Monday, cut to the period', async () => {
  boards();
  const daily = await json('--site', 'audit');
  assert.deepEqual([daily.since, daily.until, daily.by, daily.boards.map((b) => b.board), daily.boards[0].periods.length], ['2026-12-07', '2026-12-15', 'day', ['audit'], 9]);
  const { runs, orchestrator } = daily.boards[0].periods.find((p) => p.from === '2026-12-14');
  assert.deepEqual([runs.count, runs.cost, runs.cost_unknown, runs.ends, Object.keys(runs.by_role)], [2, 0.5, 1, { finished: 1, failed: 0, stopped: 0, crashed: 1 }, ['builder', 'grill']]);
  assert.deepEqual(orchestrator, { estimate: true, calls: 3, cost: 2.25, cost_unknown: 0, tokens });
  const weekly = await json('--site', 'audit', '--by', 'week');
  assert.deepEqual(weekly.boards[0].periods.map((p) => [p.from, p.to, p.runs.count]), [['2026-12-07', '2026-12-13', 1], ['2026-12-14', '2026-12-15', 2]]);
});

test('figures --all reads every board, with their total', async () => {
  boards();
  const all = await json('--all');
  assert.deepEqual(all.boards.map((b) => [b.board, b.total.runs.count, b.total.runs.cost]), [['orch', 1, 4], ['audit', 3, 2]]);
  assert.deepEqual([all.total.runs.count, all.total.runs.cost, all.total.orchestrator.cost], [4, 6, 2.25]);
  const text = await board('figures', ...PERIOD, '--all');
  assert.match(text.out, /\nall boards\n {2}runs: 4 runs · \$6\.00 and 1 of unknown cost/);
});

// [The page records its jumps, slow taps and freezes](../docs/adr/2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md)
test("figures ends with the jumps, slow taps and freezes on the owner's devices, by kind, page and device", async () => {
  const event = (day, extra = {}) => JSON.stringify({ kind: 'jump', size: 854, at: new Date(`${day}T12:00:00`).toISOString(), page: 'board', device: 'iPhone', build: 'b1', ...extra });
  const freeze = { kind: 'freeze', size: 420, page: 'hub', device: 'Mac', cause: { file: 'slow.js', fn: 'renderThread', ms: 380 } };
  write(at('kickflip', 'jank-2026-12-08.jsonl'), [event('2026-12-08', { sheet: 'readerSheet' }), event('2026-12-08', { sheet: 'readerSheet', size: 120 }), event('2026-12-08', { kind: 'tap', size: 240 })].join('\n'));
  // The hub got the last one the day after the period.
  write(at('kickflip', 'jank-2026-12-16.jsonl'), [event('2026-12-15', freeze), event('2026-12-16')].join('\n'));
  const stuck = { kind: 'stuck', size: 347, why: ['slid', 'view'], left: ['view'] };
  write(at('kickflip', 'jank-2026-12-11.jsonl'), [event('2026-12-11', stuck), event('2026-12-11', { ...stuck, size: 68, page: 'hub', why: ['slid'], left: [] })].join('\n'));
  boards();
  const r = await board('--site', 'orch', 'figures', ...PERIOD);
  assert.equal(r.out.slice(r.out.indexOf('your devices')), `your devices, 2026-12-07 to 2026-12-15
2026-12-08
  jank: 2 jumps, 1 slow tap
    jump · board under readerSheet · iPhone: 2, largest 854 px
    slow tap · board · iPhone: 1, largest 240 ms
2026-12-11
  jank: 2 stuck pages
    stuck page · board · iPhone: 1, largest 347 px, slid and view wrong, view not repaired
    stuck page · hub · iPhone: 1, largest 68 px, slid wrong, repaired
2026-12-15
  jank: 1 freeze
    freeze · hub · Mac: 1, largest 420 ms in slow.js renderThread
total
  jank: 2 jumps, 1 slow tap, 1 freeze, 2 stuck pages
    jump · board under readerSheet · iPhone: 2, largest 854 px
    freeze · hub · Mac: 1, largest 420 ms in slow.js renderThread
    stuck page · board · iPhone: 1, largest 347 px, slid and view wrong, view not repaired
    slow tap · board · iPhone: 1, largest 240 ms
    stuck page · hub · iPhone: 1, largest 68 px, slid wrong, repaired
`);
  const { devices } = await json('--all');
  assert.deepEqual([devices.periods.length, devices.total.jank.jump, devices.total.jank.tap, devices.total.jank.freeze], [9, 2, 1, 1]);
  assert.deepEqual(devices.total.jank.by[1], { kind: 'freeze', page: 'hub', sheet: null, device: 'Mac', count: 1, worst: JSON.parse(event('2026-12-15', freeze)) });
});

test('figures takes the last 7 days by default, and refuses a period or board it cannot read', async () => {
  boards();
  const r = await board('--site', 'audit', 'figures', '--until', '2026-12-13');
  assert.match(r.out, /^audit, 2026-12-07 to 2026-12-13\n/);
  const weeks = await board('--site', 'audit', 'figures', '--until', '2026-12-13', '--by', 'week');
  assert.match(weeks.out, /^audit, 2026-11-16 to 2026-12-13\n/);
  assert.equal((await board('--site', 'orch', 'figures', '--until', '2026-11-01')).out, 'orch, 2026-10-26 to 2026-11-01\n  no figures\n');
  for (const [args, why] of /** @type {[string[], RegExp][]} */ ([
    [['--site', 'audit', '--since', 'monday'], /figures --since takes a date such as 2026-12-18, not "monday"/],
    [['--site', 'audit', '--since', '2026-12-15', '--until', '2026-12-14'], /--since 2026-12-15 is after --until 2026-12-14/],
    [['--site', 'audit', '--by', 'month'], /figures --by takes day or week, not "month"/],
    [[], /figures needs --site <route>, or --all for every board/],
  ])) {
    const bad = await board('figures', ...args);
    assert.equal(bad.code, 2);
    assert.match(bad.err, why);
  }
});
