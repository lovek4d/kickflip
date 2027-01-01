// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// The turn commands: a command run in the line as the CLI in a process of its own, and the orchestrator's hand on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { at, boardWorktree as worktree, closeTask, home, launched, onHome, onOrch, read, scratchRepo, site, threadOf, write } from './board-fixture.mjs';
import { ORCHESTRATOR, asActor, stampEnv } from './actor.mjs';
import { passNews, takeNews } from './builder-news.mjs';
import { kickflipDir, ticketName, writeTicket } from './land-queue.mjs';
import { RANK } from './page-enums.mjs';
import { lineLines, moveEntry, reportLines, runInTurn, startEntry, stopHolder } from './turn.mjs';
import { holdingTurn, runningNow, waitingNow } from './turn-line.mjs';
import { audit, hubAudit } from '../shared/audit.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { ended, gate, nodeWrites, shAwaits, shWrites, until, untilTestEnds, writeWhole, written } from '../shared/test-helpers.mjs';

const CLI = fileURLToPath(new URL('./bin/board.mjs', import.meta.url));
const KEY = 'w/A1';
const BUILDER = { role: 'builder', run: { key: KEY, agent: 'main', label: 'Builder' } };
const orchestrator = (fn) => asActor(ORCHESTRATOR, fn);

// turn with words in dir, as the CLI. → {child, done: {code, out, err} once it ends, says(text): once its lines hold text}
function turn(t, words, { cwd = home, env = {}, on = [] } = {}) {
  const child = spawn(process.execPath, [CLI, ...on, 'turn', ...words], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { child.kill('SIGTERM'); });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const done = new Promise((resolve) => child.once('close', (code) => resolve({ code, out, err })));
  const says = (text) => new Promise((resolve, reject) => {
    const look = () => { if (err.includes(text)) resolve(err); };
    child.stderr.on('data', look);
    done.then(() => reject(new Error(`it ended without "${text}": ${err}`)));
    look();
  });
  return { child, says, done };
}
// The pids the script of run's command writes in the file name, once it has.
const pidsIn = async (name, run) => (await written(path.join(home, name), run.done)).trim().split(' ').map(Number);
// The running entry which picks, once it records what leads its command, a moment after that starts: a stop needs it.
async function leading(which) {
  let entry;
  await until(async () => { entry = (await runningNow()).find(which); return entry?.leader; }, "the command's leader was never recorded");
  return entry;
}
// The turn held in this process until its release.
/** @param {string} card @param {any} [ask] */
async function hold(card, ask) {
  const started = gate();
  const over = gate();
  const done = holdingTurn(card, async () => { started.resolve(); await over.promise; }, ask);
  await started.promise;
  return { release: () => { over.resolve(); return done; } };
}
// fn's entry in the line, once it waits there. → {done: as holdingTurn's answer}
/** @param {string} card @param {() => any} fn @param {any} [ask] */
async function queued(card, fn, ask) {
  const waits = gate();
  const done = holdingTurn(card, fn, { ...ask, onWait: () => waits.resolve() });
  await waits.promise;
  return { done };
}
async function building() {
  const repo = scratchRepo();
  launched('orch', KEY);
  const r = await onOrch('builder', 'start', KEY, '--worktree', '--repo', repo);
  assert.equal(r.code, 0, r.err);
  const wave = at('waves', 'w', 'wave.json');
  const stored = read(wave);
  stored.items.find((i) => i.id === 'A1').lane = 'progress';
  write(wave, stored);
}
const say = async (text) => assert.ok(await passNews(site('orch'), KEY, { from: 'orchestrator', text }), 'the build takes the words');

test('a command from any folder, with no task or board, has its own output and exit code, and frees the turn as it ends', async (t) => {
  onHome(t);
  const ran = await turn(t, ['--', process.execPath, '-e', 'console.log("out", ...process.argv.slice(1)); console.error("err"); process.exit(3)', '--', '--quiet', 'move']).done;
  assert.deepEqual([ran.code, ran.out], [3, 'out --quiet move\n'], 'its flags are its own');
  assert.match(ran.err, /^err$/m);
  assert.deepEqual(await runningNow(), []);
  const piped = await turn(t, ['--', 'echo one two | tr a-z A-Z']).done;
  assert.deepEqual([piped.code, piped.out], [0, 'ONE TWO\n'], 'one word alone is a shell line');
  const missing = await turn(t, ['--', '/no/such/command', 'x']).done;
  assert.equal(missing.code, 1);
  assert.match(missing.err, /couldn't start/);
  // A path is found from the folder the command runs in.
  const folder = path.join(home, 'from');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'here.sh'), '#!/bin/sh\necho "$1"\n', { mode: 0o755 });
  const beside = await turn(t, ['--', './here.sh', 'found'], { cwd: folder }).done;
  assert.deepEqual([beside.code, beside.out], [0, 'found\n']);
  assert.match((await turn(t, ['--', './not-here.sh', 'x'], { cwd: folder }).done).err, /couldn't start/);
  assert.deepEqual(await runningNow(), []);
});

// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
test('a command runs at once beside a land and waits only for a benchmark, saying so, and a command it starts waits for nothing', async (t) => {
  onHome(t);
  const land = await hold('T-9');
  assert.equal((await turn(t, ['--', 'echo beside']).done).out, 'beside\n');
  await land.release();
  const first = await hold('T-9', { kind: 'benchmark', check: true });
  const inner = `${process.execPath} ${CLI} turn -- echo inner`;
  const run = turn(t, ['--', inner]);
  await run.says("waiting: until T-9's benchmark ends\n");
  await first.release();
  const { code, out, err } = await run.done;
  assert.deepEqual([code, out], [0, 'inner\n'], err);
});

test('a benchmark waits its turn behind a land, is refused inside another command, and is never started twice', async (t) => {
  onHome(t);
  const land = await hold('T-9');
  const first = turn(t, ['--quiet', '--', 'echo measured']);
  await first.says("waiting: next, after T-9's tests\n");
  const second = await turn(t, ['--quiet', '--', 'echo measured']).done;
  assert.deepEqual([second.code, second.out], [1, '']);
  assert.match(second.err, /this benchmark is waiting already \(\w{4}\), since .*, so no second one starts/);
  const inside = await turn(t, ['--', `${process.execPath} ${CLI} turn --quiet -- echo never`]).done;
  assert.equal(inside.out, '');
  assert.match(inside.err, /a benchmark inside another command never runs alone/);
  await land.release();
  assert.equal((await first.done).out, 'measured\n');
  assert.equal((await turn(t, ['--quiet', '--', 'echo measured']).done).out, 'measured\n', 'one that has ended runs again');
});

// [A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
test('a command and a benchmark wait for a busy host in their turn; one run with --now, and one a running command starts, do not', async (t) => {
  onHome(t);
  const busy = () => write(at('kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  const [up, go] = ['command', 'go'].map((name) => path.join(home, name));
  const outer = turn(t, ['--', `${shWrites(up, 'up')}; ${shAwaits(go)}; ${process.execPath} ${CLI} turn -- echo inner`]);
  await written(up);
  busy();
  writeWhole(go, '');
  assert.equal((await outer.done).out, 'inner\n');
  for (const flags of [[], ['--quiet']]) {
    const run = turn(t, [...flags, '--', 'echo never']);
    await run.says('waiting: the host is busy');
    const small = await turn(t, ['--now', '--', 'echo small']).done;
    assert.deepEqual([small.code, small.out], [0, 'small\n']);
    run.child.kill('SIGTERM');
    assert.equal((await run.done).out, '');
  }
});

// [A busy host holds only heavy work](../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)
test("a benchmark of many runs takes a turn for each, so the owner's tap goes between two, and its first failed run is its last", async (t) => {
  onHome(t);
  const [up, go] = ['run-1', 'go'].map((name) => path.join(home, name));
  const run = turn(t, ['--quiet', '--runs', '3', '--', `echo run $KICKFLIP_BENCHMARK_RUN; if [ $KICKFLIP_BENCHMARK_RUN = 1 ]; then ${shWrites(up, 'up')}; ${shAwaits(go)}; else exit 4; fi`]);
  await written(up, run.done);
  const over = gate();
  const began = gate();
  const waits = gate();
  const tap = holdingTurn('T-9', async () => { began.resolve(); await over.promise; }, { kind: 'build', check: true, tap: true, onWait: () => waits.resolve() });
  await waits.promise;
  writeWhole(go, '');
  await began.promise;
  // Its first run had the line to itself, so only the second says it waits.
  await run.says('waiting: ');
  over.resolve();
  await tap;
  const { code, out, err } = await run.done;
  assert.deepEqual([code, out], [4, 'run 1\nrun 2\n']);
  assert.match(err, /^run 1 of 3: ran alone, /m);
  assert.match(err, /^run 2 of 3: the command exited 4$/m);
  for (const flags of [['--runs', '2'], ['--quiet', '--runs', '0']]) assert.equal((await turn(t, [...flags, '--', 'true']).done).code, 2);
});

test('a benchmark still running at its limit is stopped, and told to split into runs', async (t) => {
  onHome(t);
  const up = path.join(home, 'limited');
  const cutoff = () => written(up);
  await assert.rejects(runInTurn(null, [`${shWrites(up, 'up')}; sleep 600`], { quiet: true, dir: home }, { cutoff }), /^Error: stopped after 10m 0s, the longest a benchmark holds the turn: .* --runs <n>/);
  assert.deepEqual(await runningNow(), []);
});

test('a benchmark says it ran alone, with its times, or names what ran beside it', async (t) => {
  onHome(t);
  const alone = await turn(t, ['--quiet', '--', 'true']).done;
  assert.match(alone.err.trimEnd().split('\n').at(-1), /^ran alone, .+ to .+, \d+s$/);
  const [up, go] = ['benchmark', 'go'].map((name) => path.join(home, name));
  const run = turn(t, ['--quiet', '--', `${shWrites(up, 'up')}; ${shAwaits(go)}`]);
  await written(up);
  const beside = await turn(t, ['--now', '--', 'echo beside']).done;
  assert.deepEqual([beside.code, beside.out], [0, 'beside\n']);
  writeWhole(go, '');
  assert.match((await run.done).err.trimEnd().split('\n').at(-1), /^not alone, so its numbers may be off: .+'s command ran beside it \(/);
  assert.equal((await turn(t, ['--now', '--quiet', '--', 'true']).done).code, 2);
});

test("a builder's command writes its waits on its task's live line, and new words end it, waiting or running", async (t) => {
  onHome(t);
  await building();
  const env = stampEnv('builder', BUILDER.run);
  const opts = { cwd: worktree(), env, on: ['--site', 'orch'] };
  assert.equal((await turn(t, ['--', 'true'], opts).done).code, 0);
  assert.match(threadOf().filter((m) => m.kind === 'status').at(-1).text, /its command ended/);
  const first = await hold('T-9', { kind: 'benchmark', check: true });
  const waiting = turn(t, ['--', 'echo never'], opts);
  await waiting.says('waiting: ');
  assert.ok(threadOf().some((m) => /waiting: until T-9's benchmark ends/.test(m.text)), 'its task says what it waits for');
  await say('Make it a button');
  const left = await waiting.done;
  assert.deepEqual([left.code, left.out], [75, '']);
  assert.match(left.err, /^stopped: new words arrived, no result\./m);
  await first.release();
  // The builder reads the words before its next command, as its hook has it do: words still unread would stop that one too.
  assert.match((await takeNews(site('orch'), KEY)).join('\n'), /Make it a button/);

  const running = turn(t, ['--quiet', '--', `sleep 600 & ${shWrites(path.join(home, 'running'), '$$ $!')}; wait`], opts);
  const pids = await pidsIn('running', running);
  await say('And make it blue');
  const stopped = await running.done;
  assert.equal(stopped.code, 75);
  assert.doesNotMatch(stopped.err, /ran alone/);
  await ended(pids);
  assert.deepEqual(await runningNow(), []);
});

// [A closing task stops its tests](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
test("a task's close ends its builder's running command", async (t) => {
  onHome(t);
  await building();
  const running = turn(t, ['--', `${shWrites(path.join(home, 'running'), '$$')}; sleep 600`], { cwd: worktree(), env: stampEnv('builder', BUILDER.run), on: ['--site', 'orch'] });
  const pids = await pidsIn('running', running);
  const closed = await closeTask('orch', KEY, { text: 'Closed without landing.' });
  assert.equal(closed.code, 0, closed.err);
  const { code, err } = await running.done;
  assert.equal(code, 1);
  assert.match(err, /^stopped: its task closed, no result$/m);
  await ended(pids);
});

test("a stop ends a child of the holder's child, says who and why on its task, and the next in line starts", async (t) => {
  onHome(t);
  await building();
  // The brackets are a shell of their own, whose child the sleep is.
  const run = turn(t, ['--quiet', '--', `(sleep 600 & ${shWrites(path.join(home, 'stopped'), '$$ $!')}; wait); echo after`], { cwd: worktree(), env: stampEnv('builder', BUILDER.run), on: ['--site', 'orch'] });
  const pids = await pidsIn('stopped', run);
  await leading((e) => e.kind === 'benchmark');
  const next = await queued('T-9', async () => 'ran');
  const { lines } = await orchestrator(() => stopHolder('it hangs'));
  assert.match(lines[0], /'s benchmark stopped by orchestrator: it hangs$/);
  const stopped = await run.done;
  assert.ok(stopped.code > 0);
  assert.match(stopped.err, /^stopped by orchestrator: it hangs$/m);
  await ended(pids);
  assert.equal(await next.done, 'ran');
  assert.match(threadOf().findLast((m) => m.line === 'run-stopped').text, /'s benchmark stopped by orchestrator: it hangs$/);
});

test('a stop with an id ends that command beside the line, and leaves the holder', async (t) => {
  onHome(t);
  const land = await hold('T-9');
  const run = turn(t, ['--', `${shWrites(path.join(home, 'beside'), '$$')}; sleep 600`]);
  const pids = await pidsIn('beside', run);
  const { id } = await leading((e) => e.beside);
  await assert.rejects(orchestrator(() => stopHolder('why', { id: 'none' })), /nothing running has the id none/);
  await orchestrator(() => stopHolder('it hangs', { id }));
  assert.match((await run.done).err, /^stopped by orchestrator: it hangs$/m);
  await ended(pids);
  assert.deepEqual((await runningNow()).map((e) => e.card), ['T-9']);
  await land.release();
});

// [One way to stop everything a run started](../docs/adr/2026-12-24-1210-one-way-to-stop-everything-a-run-started.md)
test('what a benchmark left running as it ended is stopped before the next in line starts', async (t) => {
  onHome(t);
  const go = path.join(home, 'go-on');
  // The one left is in a process group of its own by the time it writes its pid.
  const write = 'setpgrp(0, 0); my $f = shift; open(F, ">", "$f.part"); print F $$; close(F); rename("$f.part", $f); exec @ARGV';
  const run = turn(t, ['--quiet', '--', `perl -e '${write}' '${path.join(home, 'left')}' sleep 600 & ${shAwaits(go)}`]);
  const [left] = await pidsIn('left', run);
  const next = await queued('T-9', async () => pidAlive(left));
  writeWhole(go, '');
  assert.equal((await run.done).code, 0);
  assert.equal(await next.done, false, 'nothing of the command was left as the next started');
});

// [A heavy command ends with the process that runs it](../docs/adr/2026-12-24-1745-a-heavy-command-ends-with-the-process-that-runs-it.md)
// Each command writes its own pid, its child's and its keeper's.
const holds = (name) => `sleep 600 & ${shWrites(path.join(home, name), '$$ $! $PPID')}`;
test('a turn killed as its command starts, or later, by any signal, ends the command, its child and their keeper', async (t) => {
  onHome(t);
  // The command kills its own turn, its keeper's parent, as the first thing it does.
  const early = turn(t, ['--', `${holds('early')}; kill -KILL $(ps -o ppid= -p $PPID); wait`]);
  await early.done;
  await ended(await pidsIn('early', early));
  for (const signal of /** @type {NodeJS.Signals[]} */ (['SIGKILL', 'SIGTERM', 'SIGHUP'])) {
    const run = turn(t, ['--', `${holds(signal)}; wait`]);
    const pids = await pidsIn(signal, run);
    run.child.kill(signal);
    await run.done;
    await ended(pids);
  }
  assert.deepEqual(await runningNow(), [], 'the turn is free');
});

// The command is node's, which has its handler before it says it is ready.
// [A test signals only a command that has its handler](../docs/adr/2026-12-30-1831-a-test-signals-only-a-command-that-has-its-handler.md)
test("Ctrl-C reaches the command as itself, and the turn waits for its answer", async (t) => {
  onHome(t);
  const ready = path.join(home, 'interrupted');
  const command = `process.on('SIGINT', () => { console.log('half done'); process.exit(7); }); ${nodeWrites(ready, 'process.pid')}; ${untilTestEnds()}`;
  const run = turn(t, ['--', process.execPath, '-e', command]);
  await written(ready, run.done);
  run.child.kill('SIGINT');
  const { code, out } = await run.done;
  assert.deepEqual([code, out], [7, 'half done\n']);
});

// [The system says whether a run is alive](../docs/adr/2026-12-25-0621-the-system-says-whether-a-run-is-alive.md)
test('a killed turn holds the line until its keeper has stopped the command, and a command that outlives both holds nothing', async (t) => {
  onHome(t);
  const run = turn(t, ['--', `${holds('kept')}; wait`]);
  const pids = await pidsIn('kept', run);
  const keeper = pids[2];
  // Frozen, the keeper stops nothing until it goes on.
  process.kill(keeper, 'SIGSTOP');
  run.child.kill('SIGKILL');
  await ended([run.child.pid]);
  assert.deepEqual([(await runningNow()).length, pidAlive(pids[0])], [1, true]);
  process.kill(keeper, 'SIGCONT');
  await ended(pids);
  assert.deepEqual(await runningNow(), []);

  const both = turn(t, ['--', `${holds('unkept')}; wait`]);
  const left = await pidsIn('unkept', both);
  t.after(() => { for (const pid of left) { try { process.kill(pid, 'SIGKILL'); } catch { /* it has ended */ } } });
  // The turn frozen first, it can't stop the command as its keeper ends.
  both.child.kill('SIGSTOP');
  process.kill(left[2], 'SIGKILL');
  both.child.kill('SIGKILL');
  await ended([both.child.pid, left[2]]);
  assert.deepEqual([await runningNow(), pidAlive(left[0])], [[], true]);
});

test("an older kickflip's entry, which names no hold, goes by its process's pid and its keeper's", async (t) => {
  onHome(t);
  const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await once(gone, 'exit');
  // The queue's folders are made by a first entry.
  await (await hold('T-0')).release();
  const running = path.join(kickflipDir(), 'landtest.running');
  const ticket = ticketName(1).replace(/\d+$/, String(gone.pid));
  const entry = { id: 'dead', card: 'T-1', kind: 'command', queued: 1, started: 1 };
  writeTicket(running, ticket, { ...entry, keeper: process.pid });
  assert.deepEqual((await runningNow()).map((e) => e.id), ['dead']);
  writeTicket(running, ticket, { ...entry, keeper: gone.pid });
  assert.deepEqual(await runningNow(), []);
});

test("a stop names a land's, a check's and a build's own stop and ends nothing, and leaves a reused pid alone", async (t) => {
  onHome(t);
  await assert.rejects(orchestrator(() => stopHolder('why')), /nothing holds the turn/);
  for (const [kind, own] of Object.entries({ land: /land stop w\/A1/, check: /agent stop w\/A1/, build: /Kill on its task/ })) {
    const run = await hold('T-1', { kind, site: site('orch'), key: KEY });
    await assert.rejects(orchestrator(() => stopHolder('why')), own);
    assert.equal((await runningNow()).length, 1);
    await run.release();
  }
  const over = gate();
  const led = gate();
  const run = holdingTurn('T-1', async (own) => { await own.leads(process.pid); led.resolve(); await over.promise; }, { kind: 'command' });
  await led.promise;
  // The process that has the pid now started a day after the command did.
  const later = new Date(Date.now() + 86_400_000).toUTCString().replace(',', '').replace(/^(\w+) (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $5 $4');
  await assert.rejects(orchestrator(() => stopHolder('why', { ps: () => `${process.pid} ${later}\n` })), /ended already/);
  assert.equal((await runningNow())[0].stopped, undefined);
  over.resolve();
  await run;
});

test("an orchestrator moves any board's entry or starts it now, a builder is refused, and an ended entry is refused by name", async (t) => {
  onHome(t);
  await building();
  const first = await hold('T-0');
  const order = [];
  const runs = [];
  for (const [card, ask] of /** @type {[string, any][]} */ ([['T-1', {}], ['T-2', { site: site('orch'), key: KEY }], ['T-3', {}]])) {
    runs.push((await queued(card, async () => { order.push(card); }, { kind: 'benchmark', check: true, ...ask })).done);
  }
  const ids = Object.fromEntries((await waitingNow()).map((e) => [e.card, e.id]));
  const id = (card) => ids[card];
  for (const act of [() => moveEntry(id('T-3'), { first: true }), () => startEntry(id('T-3')), () => stopHolder('why')]) await assert.rejects(asActor(BUILDER, act), /is an orchestrator's/);
  await orchestrator(() => moveEntry(id('T-2'), { first: true }));
  assert.equal(threadOf().findLast((m) => m.line === 'land-moved-first').text, "T-2's benchmark moved first in line by orchestrator");
  await orchestrator(() => moveEntry(id('T-3'), { before: id('T-1') }));
  assert.deepEqual((await waitingNow()).map((e) => e.card), ['T-2', 'T-3', 'T-1']);
  const listed = await lineLines();
  assert.match(listed[0], /^running: T-0's tests \(\w{4}\), since /);
  assert.match(listed[1], /^1\. Orch T-2's benchmark \(\w{4}\), waiting \d+s, placed by hand$/);
  const gone = id('T-1');
  await orchestrator(() => startEntry(gone));
  await runs[0];
  assert.deepEqual(order, ['T-1'], 'it runs beside the holder');
  await assert.rejects(orchestrator(() => moveEntry(gone, { first: true })), new RegExp(`T-1's benchmark \\(${gone}\\) ended already`));
  await assert.rejects(orchestrator(() => startEntry('none')), /nothing in the line has the id none/);
  runs.push((await queued('/orch main', () => {}, { kind: 'build', check: true, id: 'main', onYield() {} })).done);
  await assert.rejects(orchestrator(() => moveEntry('main', { first: true })), /goes after all other work unless the owner starts it/);
  assert.match((await lineLines()).at(-1), /^3\. .*main's build \(main\), waiting \d+s, after all other work$/);
  runs.push((await queued('T-4', () => {}, { id: 'forced', first: RANK.forced })).done);
  await assert.rejects(orchestrator(() => moveEntry('forced', { first: true })), /is on Force run, which goes first already/);
  await assert.rejects(orchestrator(() => moveEntry(id('T-3'), { before: 'forced' })), /is on Force run, which nothing goes before/);
  await first.release();
  await Promise.all(runs);
  assert.deepEqual(order, ['T-1', 'T-2', 'T-3']);
});

test('the report counts each kind, its waits, what ran beside the line, and how long the host sat with work waiting', async (t) => {
  onHome(t);
  const now = Date.now();
  const minute = (m) => new Date(now - (60 - m) * 60_000).toISOString();
  const ran = (kind, queued, started, ended, beside = false) => audit(hubAudit(), { call: 'turn', key: undefined, result: 'ran', reason: '', inputs: { id: 'x', card: 'T', kind, queued: minute(queued), started: started === null ? null : minute(started), ended: minute(ended), beside, behind: [] } }, { now: new Date(minute(ended)) });
  ran('land', 0, 0, 10);
  ran('land', 5, 12, 20);
  ran('command', 10, 13, 14, true);
  ran('command', 15, 21, 30);
  // One that left the line before its turn waited too, but not once anything held it.
  ran('build', 32, null, 35);
  const machine = (call, result, m) => audit(hubAudit(), { call, result, reason: '' }, { now: new Date(minute(m)) });
  // Busy since before the day reported on, then once more, still on.
  machine('machine-busy', 'busy', 60 - 25 * 60);
  machine('machine-reading', 'busy', 60 - 24 * 60 + 5);
  machine('machine-eased', 'normal', 60 - 24 * 60 + 10);
  machine('machine-reading', 'normal', 40);
  machine('machine-busy', 'busy', 55);
  for (const [kind, m] of [['test', 2], ['test', 4], ['build', 1]]) audit(hubAudit(), { call: 'busy-wait', result: 'started', reason: '', inputs: { kind, from: minute(50), ended: minute(50 + Number(m)) } }, { now: new Date(minute(55)) });
  assert.deepEqual(await reportLines(1, now), [
    'command: 2 ran · waited 4m 30s median, 6m 0s longest · 1 beside the line',
    'land: 2 ran · waited 3m 30s median, 7m 0s longest · 0 beside the line',
    'the host sat 6m 0s with work waiting and nothing holding the turn',
    'the host was busy 15m 0s, in 2 spells',
    'held by the busy host, build: 1 · waited 1m 0s median, 1m 0s longest',
    'held by the busy host, test: 2 · waited 3m 0s median, 4m 0s longest',
  ]);
});
