// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
// The board server's half of the logs a page holds: what each gained since a place, the watch that hears one grow, and
// the signals that tell the pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { tempDir } from '../shared/temp-dir.mjs';

process.env.HOME = tempDir('logs-since-');
const { logsDir, stepsSince } = await import('../shared/run-log.mjs');
const { activitySince, growing } = await import('./run-read.mjs');
const { answerLogs } = await import('./logs-since.mjs');
const { grownLogs } = await import('./grown-logs.mjs');
const { pageSignals } = await import('./page-signals.mjs');

const home = process.env.HOME;
fs.mkdirSync(logsDir(), { recursive: true });
const logFile = (name) => path.join(logsDir(), name);
const line = (e) => `${JSON.stringify(e)}\n`;
const say = (text) => line({ type: 'assistant', timestamp: '2026-12-31T10:00:00.000Z', message: { content: [{ type: 'text', text }] } });
const result = (size) => line({ type: 'user', content: 'x'.repeat(size) });
const said = (answer) => answer.steps.map((s) => s.text);
const claude = (name, over = false) => /** @type {[string, {kind: string, over: boolean}]} */ ([name, { kind: 'claude', over }]);

test("a run's activity is what its logs gained since a place, over each of its logs, and its newest steps with no place or one no longer in it", async () => {
  fs.writeFileSync(logFile('a.log'), say('one') + say('two'));
  const first = await activitySince([claude('a.log')]);
  assert.deepEqual([said(first), first.whole, first.logs, first.live], [['one', 'two'], true, 1, true]);
  assert.deepEqual(await activitySince([claude('a.log')], first.at), { at: first.at, steps: [], whole: false, logs: 1, live: true }, 'nothing new says only that');
  fs.appendFileSync(logFile('a.log'), say('three'));
  fs.writeFileSync(logFile('b.log'), say('four'));
  const logs = [claude('a.log', true), claude('b.log')];
  const more = await activitySince(logs, first.at);
  assert.deepEqual([said(more), more.whole, more.logs], [['three', 'four'], false, 2], 'a resumed run goes on in its next log');
  assert.deepEqual(more.steps.map((s) => s.id.split(':')[0]), ['0', '1']);
  assert.deepEqual(growing(logs, more.at), [{ file: logFile('b.log'), kind: 'claude', from: fs.statSync(logFile('b.log')).size }], 'only a log still written is watched');
  fs.writeFileSync(logFile('b.log'), say('5'));
  const anew = await activitySince(logs, more.at);
  assert.deepEqual([said(anew).at(-1), anew.whole], ['5', true], 'a log replaced since is read whole');
  assert.deepEqual(await activitySince([claude('gone.log', true)], first.at), { gone: true, logs: 1, live: false });
  fs.writeFileSync(logFile('long.log'), Array.from({ length: 450 }, (_, i) => say(`s${i}`)).join(''));
  const long = await activitySince([claude('a.log', true), claude('long.log')], more.at.replace(/^1:.*/, '1:0'));
  assert.deepEqual([long.steps.length, said(long)[0], long.whole], [200, 's250', true], 'the newest 200, in place of what came before');
});

test('one request reads what every log a page holds gained, each answer in its place, and refuses a list it cannot read', async () => {
  const site = path.join(home, 'site');
  fs.mkdirSync(path.join(site, 'data', 'try'), { recursive: true });
  fs.writeFileSync(logFile('run.log'), say('hello'));
  fs.writeFileSync(logFile('script-1.log'), 'a\nb\nc');
  const watched = [];
  const watching = { watch: (logs) => watched.push(...logs.map((l) => path.basename(l.file))), drop: () => {}, close: () => {} };
  const built = async () => ({ items: [{ key: 'w/A' }], cardRuns: { 'w/A': { r1: { notes: null, told: [], logs: [claude('run.log')] } } } });
  const ask = (held) => answerLogs('/api/logs', new URLSearchParams({ held: typeof held === 'string' ? held : JSON.stringify(held) }), { site, home, built, watching });
  const [status, first] = await ask({ runs: [['w/A', 'r1', null], ['w/A', 'nope', null], ['constructor', 'x', null]], builds: [['w/A', null, null, false], ['w/none', null, null, true]], scripts: [['script-1.log', null, true], ['../x.log', null, true]] });
  assert.equal(status, 200);
  assert.deepEqual([first.runs.map((r) => r && said(r)), first.builds], [[['hello'], null, null], [null, null]]);
  assert.deepEqual(first.scripts, [{ text: 'a\nb\nc', start: 0, line: 4, size: 5 }, null]);
  assert.deepEqual([...new Set(watched)].sort(), ['run.log', 'script-1.log']);
  fs.appendFileSync(logFile('script-1.log'), 'c\nd\n');
  const [, next] = await ask({ runs: [['w/A', 'r1', first.runs[0].at]], scripts: [['script-1.log', first.scripts[0].line, false]] });
  assert.deepEqual([next.runs[0].steps, next.scripts[0]], [[], { text: 'cc\nd\n', start: 4, line: 9, size: 9 }]);
  for (const bad of ['{', 'null', '{"runs":1}', { runs: [1] }, { runs: Array(61).fill(['w/A', 'r1', null]) }]) assert.equal((await ask(bad))[0], 400, JSON.stringify(bad));
  const before = (byte) => answerLogs('/api/log', new URLSearchParams({ file: 'script-1.log', before: byte }), { site, home, built, watching });
  assert.deepEqual(await before('4'), [200, { text: 'a\nb\n', start: 0, line: 4, size: 9 }]);
  assert.equal((await before('x'))[0], 400);
});

// The watch in a test's hands, its timers mocked: write(file, text) writes as an agent does and tells the watch, look()
// has what is due read and answers once those reads end, and heard() is how often a log grew. during() runs once, as the
// first read ends.
function watchedLogs(t, during = () => {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const watchers = new Map();
  t.mock.method(fs, 'watch', (/** @type {string} */ file) => {
    if (!fs.existsSync(file)) throw new Error('ENOENT');
    const watcher = Object.assign(new EventEmitter(), { close: () => watchers.delete(file) });
    watchers.set(file, watcher);
    return watcher;
  });
  let grew = 0;
  let reads = [];
  let first = true;
  /** @type {typeof stepsSince} */
  const read = (...at) => {
    const reading = stepsSince(...at).then((got) => { if (first) { first = false; during(); } return got; });
    reads.push(reading);
    return reading;
  };
  const logs = grownLogs(() => { grew++; }, { read });
  t.after(() => logs.close());
  return {
    logs,
    heard: () => grew,
    write(file, text) { fs.appendFileSync(file, text); watchers.get(file)?.emit('change', 'change'); },
    async look() {
      t.mock.timers.tick(100);
      const due = reads;
      reads = [];
      await Promise.all(due);
      await new Promise(setImmediate);
    },
  };
}

test("a watched log says it grew once a step is in it, not for a tool's result, and an output for any bytes, until it is dropped", async (t) => {
  const [live, out] = [logFile('live.log'), logFile('out.log')];
  for (const file of [live, out]) fs.writeFileSync(file, '');
  const { logs, heard, write, look } = watchedLogs(t);
  logs.watch([{ file: live, kind: 'claude', from: 0 }, { file: out, output: true, from: 0 }, { file: logFile('none.log'), from: 0 }]);
  write(live, say('one'));
  write(live, say('two'));
  await look();
  assert.equal(heard(), 1, 'a burst of steps, once');
  write(live, result(2000));
  await look();
  assert.equal(heard(), 1, 'a tool’s result is nothing a page shows');
  write(out, 'partial');
  await look();
  assert.equal(heard(), 2, 'output');
  logs.drop(out);
  write(out, 'more');
  await look();
  assert.equal(heard(), 2, 'a dropped log is silent');
  write(live, say('three'));
  await look();
  assert.equal(heard(), 3, 'the next step');
});

test('a step written while its log is being read is told of too', async (t) => {
  const file = logFile('during.log');
  fs.writeFileSync(file, '');
  const { logs, heard, write, look } = watchedLogs(t, () => write(file, say('one')));
  logs.watch([{ file, kind: 'claude', from: 0 }]);
  write(file, result(2000));
  await look();
  assert.equal(heard(), 0);
  await look();
  assert.equal(heard(), 1);
});

test('a write is heard while its writer holds the file open', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let grew = false;
  const file = logFile('held.log');
  const fd = fs.openSync(file, 'w');
  t.after(() => fs.closeSync(fd));
  const logs = grownLogs(() => { grew = true; });
  t.after(() => logs.close());
  logs.watch([{ file, output: true, from: 0 }]);
  // The system is asked for the watch as the event loop next waits, so the first writes may come before it.
  while (!grew) {
    fs.writeSync(fd, 'x');
    await new Promise(setImmediate);
    t.mock.timers.tick(100);
  }
});

// A page's stream that keeps what it was sent.
function page(signals) {
  const heard = [];
  let gone = () => {};
  signals.stream({ on: (_, fn) => { gone = fn; } }, { writeHead: () => {}, write: (text) => heard.push([...text.matchAll(/^event: (\w+)$/gm)].map((m) => m[1])) });
  heard.length = 0;
  return { heard, close: () => gone() };
}

test('ten changes in a second make one send after the first, which goes at once; a grown log shares it, and a quiet board runs no timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  const pass = (ms) => { clock += ms; t.mock.timers.tick(ms); };
  let left = 0;
  const signals = pageSignals({ gap: 1000, now: () => new Date(0), left: () => { left++; } });
  signals.signal('change');
  const { heard, close } = page(signals);
  signals.signal('change');
  assert.deepEqual(heard, [['change']], 'at once, and nothing from before the page came');
  for (let i = 0; i < 9; i++) { pass(50); signals.signal('change'); signals.signal('grew'); }
  assert.equal(heard.length, 1);
  pass(1000);
  assert.deepEqual(heard, [['change'], ['change', 'grew']]);
  pass(10_000);
  assert.equal(heard.length, 2, 'nothing changed, nothing sent');
  signals.signal('grew');
  assert.deepEqual(heard[2], ['grew'], 'the first after a quiet spell goes at once');
  signals.signal('change');
  close();
  pass(2000);
  assert.deepEqual([heard.length, left], [3, 1], 'no page, no send');
});
