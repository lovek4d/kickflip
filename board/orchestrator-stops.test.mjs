// #290: the orchestrator stops the board's own runs, and a bump orders the land queue
// (docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import readline from 'node:readline';
import { home, at, site, write, read, lines, board } from './board-fixture.mjs';
import { eventLog, fakePs, until } from '../shared/test-helpers.mjs';
import { reviveBuilders } from './runs.mjs';
import { holdingLandLock, moveQueuedLand, landQueue } from './land-queue.mjs';
import { buildBoard } from './domain.mjs';
import { BY_OWNER, stoppedWords } from './stop-words.mjs';
import { briefsDue } from './briefs-due.mjs';
import { stallCard, stopAgent, stopLand } from './stop.mjs';
import { asksOf, owe, withAsks } from './todo-phase.mjs';
import { launchOf } from './planner-runs.mjs';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const kick = (...p) => at('kickflip', ...p);

// What ps answers in this file: the processes of each fakeRun, as fakePs rows.
const procs = [];
const ps = fakePs(procs);

// A run as the board starts one: a detached process (its own group) whose land, run in it (nested) or as the run itself,
// starts a detached suite in a group of its own, as test-runs.mjs nodeTests does. Its processes join procs while the
// test runs, each started when the run was. → {root, land, suite}
async function fakeRun(t, { nested = false } = {}) {
  const script = path.join(home, 'run.mjs');
  write(script, [
    "import { spawn } from 'node:child_process';",
    'const [role] = process.argv.slice(2);',
    "if (role === 'agent') spawn(process.execPath, [process.argv[1], 'land'], { stdio: ['ignore', 'inherit', 'ignore'] });",
    "else { const suite = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' }); console.log(JSON.stringify({ land: process.pid, suite: suite.pid })); }",
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  const start = Math.floor(Date.now() / 1000) * 1000;
  const root = spawn(process.execPath, [script, nested ? 'agent' : 'land'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const [line] = await once(readline.createInterface({ input: root.stdout }), 'line');
  const pids = { root: root.pid, ...JSON.parse(line) };
  const rows = [
    { pid: pids.root, ppid: process.pid, pgid: pids.root, args: `node run.mjs ${nested ? 'agent' : 'land'}`, start },
    ...(nested ? [{ pid: pids.land, ppid: pids.root, pgid: pids.root, args: 'node run.mjs land', start }] : []),
    { pid: pids.suite, ppid: pids.land, pgid: pids.suite, args: 'node -e setInterval(() => {}, 1000)', start },
  ];
  procs.push(...rows);
  t.after(() => {
    for (const pid of Object.values(pids)) try { process.kill(pid, 'SIGKILL'); } catch {}
    for (const row of rows) procs.splice(procs.indexOf(row), 1);
  });
  return pids;
}

const now = () => new Date().toISOString();
const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const thread = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? lines(site('orch', 'data', 'threads', 'w__A1.jsonl')) : []);
// board.mjs run in process with this file's ps, and a grace with no end, so a stop returns only once all it stopped
// is gone. → {code, out, err}
async function cli(...args) {
  const { main } = await import('./bin/board.mjs');
  const env = { HOME: process.env.HOME, KICKFLIP_HUB_PORT: process.env.KICKFLIP_HUB_PORT };
  Object.assign(process.env, { HOME: home, KICKFLIP_HUB_PORT: '1' });
  const out = [];
  const err = [];
  const { log, error } = console;
  console.log = (...a) => out.push(`${a.join(' ')}\n`);
  console.error = (...a) => err.push(`${a.join(' ')}\n`);
  try { return { code: await main(['--site', 'orch', ...args], { ps, grace: Infinity }), out: out.join(''), err: err.join('') }; } finally {
    Object.assign(console, { log, error });
    for (const [name, value] of Object.entries(env)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

test("the orchestrator's agent stop stops the card's headless builder with everything under it, marks its record, and says so in the status word's own words", async (t) => {
  const run = await fakeRun(t, { nested: true });
  setA1({ lane: 'progress' });
  const started = new Date(Date.now() - 60_000).toISOString();
  write(recordFile(), { started, kind: 'claude', model: 'opus', session: { id: 's1', pid: run.root, at: now() } });
  const r = await cli('agent', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: build stopped by orchestrator\n/);
  assert.match(r.out, new RegExp(`stopped ${run.root} `));
  assert.match(r.out, new RegExp(`stopped ${run.suite} `));
  assert.ok(![run.root, run.land, run.suite].some(alive), 'the builder and its suite are gone');
  const record = read(recordFile());
  assert.equal(record.stopped.run, 'build');
  assert.ok(record.stopped.at >= started);
  assert.equal(record.done, undefined, 'the record stays open, so the task stays In Progress');
  assert.deepEqual(thread().map((l) => [l.who, l.text]), [['claude', 'build stopped by orchestrator']]);
  // Nothing left to stop.
  const again = await cli('agent', 'stop', 'w/A1');
  assert.equal(again.code, 1);
  assert.match(again.err, /^A1's builder isn't running/);
});

test('agent stop names its run land while the builder is landing, and refuses a run the board did not launch, a planner too', async (t) => {
  const run = await fakeRun(t);
  // A stop fails the land, so each stop that reads it gets one running again.
  const landRuns = () => setA1({ lane: 'progress', land: { state: 'landing', since: now(), run: { pid: run.land } } });
  landRuns();
  write(recordFile(), { started: now(), kind: 'claude', session: { pid: run.root, at: now() } });
  const r = await cli('agent', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: merge stopped by orchestrator\n/);
  assert.equal(read(recordFile()).stopped.run, 'land');

  write(recordFile(), { started: now(), kind: 'claude' });
  const session = await cli('agent', 'stop', 'w/A1');
  assert.equal(session.code, 1);
  assert.match(session.err, /^A1's builder wasn't launched by the board/);

  write(recordFile(), { started: now(), kind: 'grill' });
  const planner = await cli('agent', 'stop', 'w/A1');
  assert.equal(planner.code, 1);
  assert.match(planner.err, /^A1's grill wasn't launched by the board/);

  // A pid that has since been reused: its process started more than a minute before the session was recorded.
  const other = await fakeRun(t);
  landRuns();
  write(recordFile(), { started: now(), kind: 'claude', session: { pid: other.root, at: new Date(Date.now() + 10 * 60_000).toISOString() } });
  const reused = await cli('agent', 'stop', 'w/A1');
  assert.equal(reused.code, 0, "its own process is gone, so the stop keeps the board from relaunching it");
  assert.equal(read(recordFile()).stopped.run, 'land');
  assert.ok(alive(other.root), 'the process that has its pid now goes on');
});

// [Every agent is a row in one table, and one command stops any of them](../docs/adr/2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)
// What a test calls in process reads the scratch home, as cli's commands do.
const onHome = (t) => { const { HOME } = process.env; process.env.HOME = home; t.after(() => { process.env.HOME = HOME; }); };
const besideFile = (agent) => at('waves', 'w', 'agents', `A1@${agent}.json`);
const a1 = () => read(waveFile()).items.find((i) => i.id === 'A1');
const running = (kind, pid, fields = {}) => ({ label: 'Builder', kind, started: now(), session: { id: 's1', pid, at: now() }, ...fields });
/** @param {string} kind @param {any[]} [asks] */
const asked = (kind, asks =[{ text: 'Which way does it fold?' }]) => ({ kind, at: '2026-11-05T10:00:00.000Z', ...withAsks(kind, asks), brief: { heading: `Brief for ${kind} round 1`, text: 'Ask about the fold.', at: '2026-11-05T10:01:00.000Z' } });

for (const [kind, called] of Object.entries({ grill: 'grill', prototype: 'prototype', reader: 'reader' })) {
  test(`agent stop stops a ${kind} with everything it started, and what it was asked is the orchestrator's again, for a new brief or an answer`, async (t) => {
    const run = await fakeRun(t, { nested: true });
    setA1({ lane: 'todo', phase: 'discussing', talked_at: now() });
    write(besideFile(`${kind}-1`), running(kind, run.root, { beside: true, brief: asked(kind) }));
    const r = await cli('agent', 'stop', 'w/A1');
    assert.equal(r.code, 0, r.err);
    assert.ok(r.out.startsWith(`A1: ${called} stopped by orchestrator\n`), r.out);
    assert.match(r.out, new RegExp(`brief it again with item_brief w/A1 --kind ${kind}, or answer it in the thread`));
    assert.ok(![run.root, run.land, run.suite].some(alive), 'it and what it started are gone');
    const record = read(besideFile(`${kind}-1`));
    assert.deepEqual([record.stopped.run, record.stopped.at], [called, record.done]);
    assert.deepEqual(thread().map((l) => l.text), [`${called} stopped by orchestrator`]);

    // Owed again with no brief, so the board launches nothing from the one it ran on.
    const [owed, ...more] = a1().briefs;
    assert.deepEqual([owed.kind, owed.brief, asksOf(owed).map((a) => a.text), owed.stopped, more], [kind, undefined, ['Which way does it fold?'], true, []]);
    const card = () => buildBoard({ fromWaves: true, now: Date.now(), files: [{ slug: 'w', agents: { A1: { [`${kind}-1`]: record } }, itemFile: read(waveFile()) }] }).items.find((i) => i.key === 'w/A1');
    assert.deepEqual(briefsDue([card()]), []);
    const waits = card().waits.filter((w) => ['brief', 'run', 'unasked', 'unplaced'].includes(w.kind));
    assert.deepEqual(waits.map((w) => w.kind), ['brief'], 'it waits once, as the request');
    assert.match(waits[0].next, new RegExp(`^You stopped its ${kind} agent.*item_brief w/A1 --kind ${kind} .*or answer it in the thread`));

    assert.equal((await cli('thread', 'w/A1', '--text', 'Reading on first', '--keep')).code, 0);
    assert.equal(a1().briefs.length, 1, 'a line that says it is at work answers nothing');
    const answer = await cli('thread', 'w/A1', '--text', 'It folds down');
    assert.equal(answer.code, 0, answer.err);
    assert.ok(answer.out.includes(`this line ended the ${kind} request you stopped, "Which way does it fold?": if it is still wanted, brief it again with item_brief w/A1 --kind ${kind} --file <draft.md>; a line with --keep leaves such a request owed\n`), answer.out);
    assert.doesNotMatch((await cli('thread', 'w/A1', '--text', 'And stays down')).out, /this line ended/);
    assert.deepEqual([a1().briefs, a1().phase], [undefined, 'discussing']);
  });
}

test('agent stop stops a skill and a helper each with everything it started, and owes nobody a brief', async (t) => {
  onHome(t);
  for (const [agent, called, fields] of /** @type {[string, string, any][]} */ ([['reader-1', '/teach', { kind: 'reader', beside: true, brief: { kind: 'reader', skill: 'teach', brief: { at: now() } } }], ['tests', 'helper tests', { kind: 'helper', label: 'tests', task: 'Write them', writes: true }]])) {
    const run = await fakeRun(t);
    write(besideFile(agent), running(fields.kind, run.root, fields));
    const r = await cli('agent', 'stop', 'w/A1');
    assert.equal(r.code, 0, r.err);
    assert.ok(r.out.startsWith(`A1: ${called} stopped by orchestrator\n`), r.out);
    assert.ok(![run.root, run.suite].some(alive));
    assert.equal(typeof read(besideFile(agent)).done, 'string');
    assert.equal(a1().briefs, undefined);
  }
  const { waitHelper } = await import('./helpers.mjs');
  const { lines: said } = await waitHelper(site('orch'), 'w/A1', { name: 'tests', alive: () => false });
  assert.match(said[0], /^helper tests was stopped by the orchestrator/);
});

test('with several agents running agent stop stops none and names each, and --agent stops one while the rest go on', async (t) => {
  const build = await fakeRun(t);
  const grill = await fakeRun(t);
  const helper = await fakeRun(t);
  setA1({ lane: 'progress' });
  write(recordFile(), running('claude', build.root));
  write(besideFile('grill-1'), running('grill', grill.root, { beside: true, brief: asked('grill') }));
  write(besideFile('tests'), running('helper', helper.root, { label: 'tests', task: 'Write them' }));
  const each = 'agent stop w/A1 --agent main (builder), agent stop w/A1 --agent grill-1 (grill), agent stop w/A1 --agent tests (helper tests)';
  const many = await cli('agent', 'stop', 'w/A1');
  assert.deepEqual([many.code, many.err], [1, `A1 has several agents running, so say which to stop: ${each}\n`]);
  const none = await cli('agent', 'stop', 'w/A1', '--agent', 'reader-1');
  assert.deepEqual([none.code, none.err], [1, `A1 has no agent reader-1 running: stop one with ${each}\n`]);
  assert.ok([build.root, grill.root, helper.root].every(alive));

  assert.equal((await cli('agent', 'stop', 'w/A1', '--agent', 'grill-1')).code, 0);
  assert.deepEqual([build.root, grill.root, helper.root].map(alive), [true, false, true]);
  assert.deepEqual([read(recordFile()).stopped, read(recordFile()).done], [undefined, undefined], 'the builder goes on');

  assert.equal((await cli('agent', 'stop', 'w/A1', '--agent', 'main')).code, 0);
  assert.deepEqual([build.root, helper.root].map(alive), [false, true]);
  assert.equal(read(recordFile()).stopped.run, 'build');
  assert.equal(read(besideFile('tests')).stopped, undefined, 'the helper goes on');
});

test('a planner ps gives no answer for is left as it was, and an owner asking again makes the request theirs', async (t) => {
  onHome(t);
  const run = await fakeRun(t);
  write(besideFile('grill-1'), running('grill', run.root, { beside: true, brief: asked('grill') }));
  await assert.rejects(stopAgent(site('orch'), 'w/A1', { ps: () => null }), /ps gave no answer, so nothing was stopped/);
  assert.equal(read(besideFile('grill-1')).done, undefined);
  assert.ok(alive(run.root));
  assert.equal((await cli('agent', 'stop', 'w/A1')).code, 0);
  const item = a1();
  owe(item, 'grill', { text: 'And its colour?' }, now(), { event: 'e2' });
  const [{ stopped, ask, asks, tap, requests }, ...more] = item.briefs;
  assert.deepEqual([stopped, ask, asks.map((a) => a.text), more], [undefined, undefined, ['Which way does it fold?', 'And its colour?'], []], 'both requests stay');
  assert.deepEqual([tap, requests], [true, [{ event: 'e2' }]]);
});

test("ps's one answer finds a planner's process, so it stops even when ps then gives none", async (t) => {
  onHome(t);
  const run = await fakeRun(t);
  write(besideFile('grill-1'), running('grill', run.root, { beside: true, brief: asked('grill') }));
  let looks = 0;
  const once = (argv) => (argv.some((a) => a.includes('lstart')) && ++looks > 1 ? null : ps(argv));
  await stopAgent(site('orch'), 'w/A1', { agent: 'grill-1', ps: once, grace: Infinity });
  assert.deepEqual([looks, alive(run.root)], [1, false]);
});

test("a planner's request is back before its processes stop, so a stop that ends partway loses none", async (t) => {
  onHome(t);
  const run = await fakeRun(t);
  write(besideFile('grill-1'), running('grill', run.root, { beside: true, brief: asked('grill') }));
  let owedAtStop = null;
  await stopAgent(site('orch'), 'w/A1', { grace: Infinity, ps: (argv) => { if (argv.includes('-A')) owedAtStop ??= a1().briefs; return ps(argv); } });
  assert.deepEqual(owedAtStop?.map((b) => [b.kind, b.stopped]), [['grill', true]]);
});

for (const kind of ['grill', 'reader', 'prototype']) {
  test(`a ${kind} asked for while one ran keeps its request beside the stopped one's, and its agent launches from both`, async (t) => {
    onHome(t);
    const run = await fakeRun(t);
    setA1({ briefs: [{ kind, at: '2026-11-05T10:05:00.000Z', tap: true, ...withAsks(kind, [{ text: 'And its colour?', files: [{ path: '/f.png' }] }]) }] });
    write(besideFile(`${kind}-1`), running(kind, run.root, { beside: true, brief: asked(kind) }));
    assert.equal((await cli('agent', 'stop', 'w/A1')).code, 0);
    const [owed, ...more] = a1().briefs;
    assert.deepEqual([owed.asks.map((a) => a.text), owed.stopped, owed.tap, more], [['Which way does it fold?', 'And its colour?'], undefined, true, []]);
    const launched = launchOf('w/A1', kind, 'opus', owed);
    if (kind === 'prototype') assert.equal(launched.asks.length, 2);
    else assert.deepEqual([launched.text, launched.files], ['Which way does it fold?\n\nAnd its colour?', [{ path: '/f.png' }]]);
    const said = await cli('thread', 'w/A1', '--text', 'Reading on');
    assert.doesNotMatch(said.out, /this line ended/, 'a request the owner made since is no stopped one');
    assert.equal(a1().briefs.length, 1);
  });
}

test("the line that ends an owner's stopped Prototype tap says so", async (t) => {
  const run = await fakeRun(t);
  write(besideFile('prototype-1'), running('prototype', run.root, { beside: true, brief: { ...asked('prototype', [{ text: 'Show it folded' }, { question: 'q1', note: 'Bigger' }]), tap: true } }));
  assert.equal((await cli('agent', 'stop', 'w/A1')).code, 0);
  assert.match((await cli('thread', 'w/A1', '--text', 'No need')).out, /this line ended the owner's prototype request you stopped, "Show it folded" and "Bigger": .*--keep/);
});

test("a planner whose process table can't be read still stops, with its request given back", async (t) => {
  onHome(t);
  const run = await fakeRun(t);
  write(besideFile('grill-1'), running('grill', run.root, { beside: true, brief: asked('grill') }));
  const { lines: said } = await stopAgent(site('orch'), 'w/A1', { ps: (argv) => (argv.includes('-A') ? null : ps(argv)), grace: Infinity });
  assert.equal(alive(run.root), false);
  assert.ok(said.some((l) => /process table|ps gave no answer/.test(l)), said.join('\n'));
  assert.equal(a1().briefs[0].stopped, true);
});

// ps with no answer to the looks fails names, each numbered from 1: a look asks when pids started, and the read of the
// whole process table is none.
const failing = (fails) => {
  let looks = 0;
  return (argv) => (argv.some((a) => a.includes('lstart')) && fails(++looks) ? null : ps(argv));
};
for (const [what, stop] of /** @type {[string, (runner: any) => Promise<any>][]} */ ([
  ['agent stop', (runner) => stopAgent(site('orch'), 'w/A1', runner)],
  ['item stall', (runner) => stallCard(site('orch'), 'w/A1', 'Crashed twice', runner)],
])) {
  for (const [when, noAnswer] of /** @type {[string, any][]} */ ([
    ['at all', () => null],
    ['at the first look', failing((look) => look === 1)],
  ])) {
    test(`${what} on a build stops nothing and changes nothing when ps gives no answer ${when}, and works run again`, async (t) => {
      onHome(t);
      const run = await fakeRun(t);
      setA1({ lane: 'progress' });
      write(recordFile(), running('claude', run.root));
      const before = [read(recordFile()), read(waveFile()), thread()];
      await assert.rejects(stop({ ps: noAnswer, grace: Infinity }), /ps gave no answer, so nothing was stopped; run it again/);
      assert.deepEqual([read(recordFile()), read(waveFile()), thread()], before);
      assert.ok(alive(run.root));
      await stop({ ps, grace: Infinity });
      assert.deepEqual([alive(run.root), read(recordFile()).stopped.run], [false, 'build']);
    });
  }

  for (const [when, later] of /** @type {[string, any][]} */ ([
    ['a later look', failing((look) => look > 1)],
    ['the process table', (argv) => (argv.includes('-A') ? null : ps(argv))],
  ])) {
    test(`${what} on a build its first look found stops it when ps gives no answer for ${when}`, async (t) => {
      onHome(t);
      const run = await fakeRun(t);
      setA1({ lane: 'progress' });
      write(recordFile(), running('claude', run.root));
      const { lines: said } = await stop({ ps: later, grace: Infinity });
      assert.deepEqual([alive(run.root), read(recordFile()).stopped.run], [false, 'build']);
      assert.equal(said.some((l) => /process table couldn't be read/.test(l)), when === 'the process table', said.join('\n'));
    });
  }
}

test("a claim whose pid a later program has is signalled by no stop, and neither is one ps can't answer for", async (t) => {
  onHome(t);
  const run = await fakeRun(t);
  setA1({ lane: 'progress' });
  const claim = (agent, at) => write(site('orch', 'data', 'launches', encodeURIComponent('w/A1~lander')), { owner: run.root, pid: run.root, agent, at });
  const earlier = new Date(Date.now() - 60_000).toISOString();
  claim(true, earlier);
  await assert.rejects(stopAgent(site('orch'), 'w/A1', { ps }), /builder isn't running/);
  claim(true, now());
  await assert.rejects(stopAgent(site('orch'), 'w/A1', { ps: () => null }), /ps gave no answer, so nothing was stopped/);
  setA1({ land: { state: 'checking', since: now() } });
  claim(false, earlier);
  const { lines: said } = await stopLand(site('orch'), 'w/A1', { by: BY_OWNER, ps });
  assert.deepEqual([alive(run.root), said.filter((l) => /^stopped \d/.test(l))], [true, []]);
});

test("item stall and land stop on the pass's land change nothing when ps gives no answer", async (t) => {
  onHome(t);
  const run = await fakeRun(t);
  setA1({ lane: 'progress', land: { state: 'landing', since: now(), run: { pid: run.land } } });
  write(kick('landing', 'A1'), { pid: run.land, at: now() });
  const before = read(waveFile());
  for (const noAnswer of [() => null, (argv) => (argv.includes('pgid=') ? null : ps(argv))]) {
    await assert.rejects(stallCard(site('orch'), 'w/A1', 'Its suite hangs', { ps: noAnswer }), /ps gave no answer, so nothing was stopped/);
    await assert.rejects(stopLand(site('orch'), 'w/A1', { ps: noAnswer }), /ps gave no answer, so nothing was stopped/);
  }
  assert.deepEqual([read(waveFile()), alive(run.land)], [before, true]);
});

test("item stall stops the build's helpers with it, and leaves a planner beside it running", async (t) => {
  const [build, helper, grill] = [await fakeRun(t), await fakeRun(t), await fakeRun(t)];
  setA1({ lane: 'progress' });
  write(recordFile(), running('claude', build.root));
  write(besideFile('tests'), running('helper', helper.root, { label: 'tests', task: 'Write them' }));
  write(besideFile('grill-1'), running('grill', grill.root, { beside: true, brief: asked('grill') }));
  const r = await cli('item', 'stall', 'w/A1', '--reason', 'Crashed twice');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([build.root, helper.root, grill.root].map(alive), [false, false, true]);
  assert.equal(read(besideFile('tests')).stopped.run, 'build');
});

test('the old name answers with the new one, its --skill and its help too', async () => {
  for (const args of [['builder', 'stop', 'w/A1'], ['builder', 'stop', 'w/A1', '--skill'], ['builder', 'stop', '--help']]) {
    const r = await cli(...args);
    assert.equal(r.code, 2);
    assert.match(r.err, /^builder stop is now agent stop: agent stop <file>\/<id>/);
  }
});

test("land stop on the Merge tap's land stops it and its suite, takes it out of the land queue, and the card's Merge shows again", async (t) => {
  const run = await fakeRun(t);
  setA1({ merge_ready: { branch: 'A1', at: '2026-11-05T10:00:00.000Z', tapped: '2026-11-05T11:00:00.000Z' }, land: { state: 'landing', since: now(), run: { pid: run.land } } });
  write(kick('landing', 'A1'), { pid: run.land, at: now(), merge: true });
  write(kick('land.queue', `${String(Date.now()).padStart(15, '0')}-000000-${run.land}`), { card: 'A1' });
  const r = await cli('land', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: merge stopped by orchestrator\n/);
  assert.ok(![run.land, run.suite].some(alive), 'the land and its suite are gone');
  assert.equal(fs.existsSync(kick('landing', 'A1')), false);
  assert.deepEqual(fs.readdirSync(kick('land.queue')), []);
  const item = read(waveFile()).items.find((i) => i.id === 'A1');
  assert.ok(item.merge_ready.stopped > item.merge_ready.tapped);
  assert.equal(item.land.state, 'verified', "it waits for the owner's Merge again");
  assert.deepEqual(thread().map((l) => l.text), ['merge stopped by orchestrator']);
  const again = await cli('land', 'stop', 'w/A1');
  assert.equal(again.code, 1);
  assert.match(again.err, /^A1 has no land running/);
});

// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
test("land stop and item stall on a land the pass started stop its process and its suite, and the land reads failed, so no pass starts it again", async (t) => {
  const build = { started: '2026-11-05T08:00:00.000Z', done: '2026-11-05T09:00:00.000Z', handed_back: '2026-11-05T09:00:00.000Z', kind: 'claude', session: { id: 's1', at: '2026-11-05T08:00:01.000Z' }, finished: { at: '2026-11-05T09:00:00.000Z', text: 'Built it.' }, worktree: { path: home } };
  for (const command of [['land', 'stop', 'w/A1'], ['item', 'stall', 'w/A1', '--reason', 'Its suite hangs']]) {
    const run = await fakeRun(t);
    setA1({ lane: 'progress', land: { state: 'landing', since: now(), run: { pid: run.land } } });
    write(recordFile(), build);
    write(kick('landing', 'A1'), { pid: run.land, at: now() });
    const r = await cli(...command);
    assert.equal(r.code, 0, r.err);
    assert.ok(![run.land, run.suite].some(alive), 'the land and its suite are gone');
    assert.equal(fs.existsSync(kick('landing', 'A1')), false);
    const { land } = read(waveFile()).items.find((i) => i.id === 'A1');
    assert.deepEqual([land.state, land.reason], ['failed', 'its merge was stopped'], command.join(' '));
    assert.equal(read(recordFile()).rerun, undefined, 'its builder is not resumed');
  }
  assert.deepEqual(thread().map((l) => l.text), ['merge stopped by orchestrator', 'stalled by orchestrator: Its suite hangs']);
});

test("land stop on a headless builder's land stops that builder, and refuses a land that is fast-forwarding main or runs in a session the board did not launch", async (t) => {
  const run = await fakeRun(t, { nested: true });
  setA1({ lane: 'progress', land: { state: 'landing', since: now(), run: { pid: run.land } } });
  write(recordFile(), { started: now(), kind: 'claude', session: { pid: run.root, at: now() } });
  write(kick('landing', 'A1'), { pid: run.land, at: now() });
  write(kick('land.lock'), { card: 'A1', pid: run.land, at: now() });
  const locked = await cli('land', 'stop', 'w/A1');
  assert.equal(locked.code, 1);
  assert.match(locked.err, /^A1 is fast-forwarding main now/);
  assert.ok(alive(run.land));
  fs.rmSync(kick('land.lock'));

  write(recordFile(), { started: now(), kind: 'claude' });
  const session = await cli('land', 'stop', 'w/A1');
  assert.equal(session.code, 1);
  assert.match(session.err, /^A1's land runs in a session the board didn't launch/);

  write(recordFile(), { started: now(), kind: 'claude', session: { pid: run.root, at: now() } });
  const r = await cli('land', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1: merge stopped by orchestrator\n/);
  assert.ok(![run.root, run.land, run.suite].some(alive), 'the builder, its land and its suite are gone');
  assert.equal(read(recordFile()).stopped.run, 'land');
  const { land } = read(waveFile()).items.find((i) => i.id === 'A1');
  assert.deepEqual([land.state, land.reason], ['failed', 'its run was stopped']);
});

// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md
test('a bump orders the land queue: a bumped land goes ahead of the ones asked before it, the bumped in ask order, and a running land is never stopped', async (t) => {
  const old = process.env.HOME;
  process.env.HOME = home;
  const order = [];
  // #1 holds the lock until the bump is made, however long a loaded host takes to queue the rest.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const holding = Promise.withResolvers();
  const lands = [holdingLandLock('#1', () => { holding.resolve(null); return held.then(() => order.push('#1')); })];
  // A failed assertion still lets every land through, so none is left waiting.
  t.after(async () => {
    release();
    await Promise.all(lands);
    process.env.HOME = old;
  });
  // Of asks made together, the first whose hold the system has given it may take a free lock, whatever their order.
  await holding.promise;
  for (const card of ['#2', '#3', '#4', '#5']) {
    lands.push(holdingLandLock(card, async () => { order.push(card); }, { site: '/s', key: `w/${card.slice(1)}`, first: ['#3', '#5'].includes(card) }));
  }
  await until(async () => (await landQueue()).length === 5, 'every land is queued');
  // Read outside any board, each queued land names its board.
  assert.deepEqual((await landQueue()).map((q) => [q.card, q.running, Boolean(q.first)]), [['#1', true, false], ['s #3', false, true], ['s #5', false, true], ['s #2', false, false], ['s #4', false, false]]);
  // The orchestrator's bump of a land already waiting moves it ahead of the unbumped, among the bumped by when it was
  // asked for; #1 keeps running.
  assert.equal(await moveQueuedLand('/s', 'w/4', true), 1);
  assert.equal(await moveQueuedLand('/s', 'w/9', true), 0);
  release();
  await Promise.all(lands);
  assert.deepEqual(order, ['#1', '#3', '#4', '#5', '#2']);
});

test('item bump moves a queued land first with a thread line, and land queue lists the queue', async (t) => {
  write(kick('land.queue', `${'1'.padStart(15, '0')}-000000-${process.pid}`), { card: 'B9', site: site('first-by-name'), key: 'w/B9', first: null });
  write(kick('land.queue', `${'2'.padStart(15, '0')}-000001-${process.pid}`), { card: 'A1', site: site('orch'), key: 'w/A1', first: null });
  write(kick('land.lock'), { card: 'C3', pid: process.pid, at: now() });
  const before = await cli('land', 'queue');
  assert.equal(before.code, 0, before.err);
  assert.equal(before.out, 'C3 landing now\n1. B9\n2. A1\n');
  const bumped = await cli('item', 'bump', 'w/A1');
  assert.equal(bumped.code, 0, bumped.err);
  assert.equal(bumped.out, 'A1 bumped: its land moved first\n');
  assert.deepEqual(eventLog(site('orch')).slice(-1).map((e) => [e.kind, e.data.key]), [['card-bump', 'w/A1']]);
  assert.deepEqual(thread().map((l) => l.text), ['merge moved first by orchestrator']);
  assert.equal((await cli('land', 'queue')).out, 'C3 landing now\n1. A1 (bumped)\n2. B9\n');
  fs.rmSync(kick('land.lock'));
  fs.rmSync(kick('land.queue'), { recursive: true });
  assert.equal((await board('--site', 'orch', 'land', 'queue')).out, 'no land queued\n');
  // A bump with no land queued is the board's bump alone.
  assert.equal((await board('--site', 'orch', 'item', 'bump', 'w/A1')).out, 'A1 bumped\n');
});

test('one function words every stop, and a stopped build reads it as its status, waiting on the orchestrator from the stop', async () => {
  assert.equal(stoppedWords('land'), 'merge stopped by orchestrator');
  assert.equal(stoppedWords('build'), 'build stopped by orchestrator');
  const started = '2026-11-05T10:00:00.000Z';
  const stop = '2026-11-05T10:20:00.000Z';
  const card = (record, alive = { 'w/A1': true }) => buildBoard({
    fromWaves: true, now: Date.parse('2026-11-05T10:21:00.000Z'), alive,
    files: [{ slug: 'w', agents: { A1: { main: record } }, itemFile: { items: [{ id: 'A1', title: 'One', lane: 'progress' }] } }],
  }).items[0];
  const stopped = card({ kind: 'claude', started, stopped: { run: 'build', at: stop } });
  assert.deepEqual([stopped.lane, stopped.builder.stopped, stopped.builder.alive, stopped.builder.stale, stopped.builder.silentSince], ['progress', 'build stopped by orchestrator', false, true, stop]);
  assert.deepEqual([stopped.waits[0].kind, stopped.waits[0].since], ['stale', stop]);
  // A build started again after the stop reads as it runs.
  const restarted = card({ kind: 'claude', started: '2026-11-05T10:20:30.000Z', stopped: { run: 'build', at: stop } });
  assert.deepEqual([restarted.builder.stopped, restarted.builder.alive], [null, true]);
});

test("a held card's stopped land reads merge stopped by orchestrator in In Review until the next Merge tap", async () => {
  const card = (merge_ready) => buildBoard({
    fromWaves: true, branch: 'main',
    files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'A1', title: 'One', branch: 'A1', merge_ready }] } }],
    threads: { 'w/A1': [{ ts: '2026-11-05T11:01:00.000Z', who: 'claude', text: 'merge stopped by orchestrator' }] },
  }).items[0];
  const stopped = card({ branch: 'A1', at: '2026-11-05T10:00:00.000Z', tapped: '2026-11-05T11:00:00.000Z', stopped: '2026-11-05T11:01:00.000Z' });
  assert.deepEqual([stopped.lane, stopped.merging, stopped.action?.kind], ['review', false, 'merge']);
  assert.deepEqual(stopped.landStopped, { words: 'merge stopped by orchestrator', at: '2026-11-05T11:01:00.000Z' });
  assert.equal(card({ branch: 'A1', at: '2026-11-05T10:00:00.000Z', tapped: '2026-11-05T11:02:00.000Z', stopped: '2026-11-05T11:01:00.000Z' }).landStopped, null);
});

test('the server never relaunches a build the orchestrator stopped: it stays tracked, handed back', async () => {
  const launch = async () => assert.fail('a stopped build is not relaunched');
  const handBack = async () => assert.fail('a stop writes its own thread line');
  const tracked = { 'w/A': { model: 'opus', pid: 7, relaunched: false } };
  const next = await reviveBuilders(tracked, new Set(['w/A']), { launch, handBack, look: async () => ({ alive: false, limited: null }), stopped: new Set(['w/A']) });
  assert.deepEqual(next, { 'w/A': { ...tracked['w/A'], handedBack: true } });
});

// docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
test("item stall stops the card's run with everything under it, keeps its record open and stopped, flags the card with the reason and says so in its thread", async (t) => {
  const run = await fakeRun(t, { nested: true });
  setA1({ lane: 'progress', land: { state: 'fixing', since: now(), from: 'land', reason: 'tests failed' } });
  write(recordFile(), { started: new Date(Date.now() - 60_000).toISOString(), kind: 'claude', session: { id: 's1', pid: run.root, at: now() }, worktree: { path: '/w/A1' } });
  const r = await cli('item', 'stall', 'w/A1', '--reason', 'Crashed twice on the same test');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^A1 stalled: Crashed twice on the same test\n/);
  assert.match(r.out, new RegExp(`stopped ${run.root} `));
  assert.ok(![run.root, run.land, run.suite].some(alive), 'the builder and its suite are gone');
  const record = read(recordFile());
  assert.deepEqual([record.stopped.run, record.done, record.worktree.path], ['build', undefined, '/w/A1']);
  const item = read(waveFile()).items.find((i) => i.id === 'A1');
  assert.deepEqual([item.lane, item.stalled.reason, typeof item.stalled.at], ['progress', 'Crashed twice on the same test', 'string']);
  assert.equal(item.land.state, 'failed', 'no builder is fixing its land');
  assert.deepEqual(thread().map((l) => [l.who, l.text]), [['claude', 'stalled by orchestrator: Crashed twice on the same test']]);

  // A run already gone has nothing to stop; the card is flagged all the same.
  setA1({ stalled: undefined });
  write(recordFile(), { started: now(), kind: 'claude' });
  const gone = await cli('item', 'stall', 'w/A1', '--reason', 'Gone twice');
  assert.equal(gone.code, 0, gone.err);
  assert.equal(gone.out, 'A1 stalled: Gone twice\n');
  assert.equal(read(recordFile()).stopped.run, 'build');
  assert.equal(read(waveFile()).items.find((i) => i.id === 'A1').stalled.reason, 'Gone twice');

  setA1({ stalled: undefined });
  const waiting = await cli('item', 'stall', 'w/A1', '--reason', 'rerun once the host is quiet');
  assert.equal(waiting.code, 1);
  assert.match(waiting.err, /--blocked-until/);
  assert.equal(read(waveFile()).items.find((i) => i.id === 'A1').stalled, undefined);

  const bare = await cli('item', 'stall', 'w/A1');
  assert.equal(bare.code, 1);
  assert.match(bare.err, /--reason/);
});
