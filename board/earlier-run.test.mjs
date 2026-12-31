// [A due launch is the board's until it fails, and the failure is stored](../docs/adr/2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md)
// A handed-back build marked to resume whose earlier run's process still lives, kept up by a sleep it left behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { at, itemOf, onHome, read, scratchRepo, site, threadOf, write } from './board-fixture.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { markRerun } from './build-resume.mjs';
import { landingAlone } from './land-marker.mjs';
import { launchState, newsBuild, tick } from './runs.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { stallCard, stopBuild } from './stop.mjs';
import { cardName } from './cards.mjs';
import { ps as livePs } from '../hub/live.mjs';

const KEY = 'w/A1';
const MINUTE = 60_000;
const orch = () => site('orch');
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const record = () => read(recordFile());
const logFile = () => at('kickflip', 'logs', 'run.log');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const items = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch()), { items: true })).items;
const RESULT = { type: 'result', subtype: 'success', result: 'Handed back.' };

// The run: a process of its own group that left a sleep in the background, its log ending on last, written quiet ms ago.
// → {pid, sleep: the sleep's pid, pass(): one launch pass, launched, logged}
// handed false is a record closed with no hand-back, as a stop leaves it.
/** @param {any} t @param {{last?: any, quiet?: number, kind?: string, handed?: boolean}} [run] */
async function board(t, { last = RESULT, quiet = 2 * MINUTE, kind = 'claude', handed = true } = {}) {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress', phase: 'building' }] });
  const child = spawn('/bin/sh', ['-c', 'sleep 300 & echo $!; wait'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = once(child, 'exit');
  t.after(async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it ended */ } await exited; });
  const [out] = await once(child.stdout, 'data');
  write(logFile(), `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's0' })}\n${JSON.stringify(last)}\n`);
  const now = Date.now();
  const ago = (ms) => new Date(now - ms).toISOString();
  fs.utimesSync(logFile(), new Date(now - quiet), new Date(now - quiet));
  write(recordFile(), { label: 'Builder', kind, model: 'opus', started: ago(60 * MINUTE), done: ago(quiet), ...(handed ? { handed_back: ago(quiet) } : { stopped: { run: 'build', at: ago(quiet) } }),
    worktree: { path: repo, branch: 'main', repo }, session: { id: 's0', pid: child.pid, log: 'run.log', at: new Date(now + 1000).toISOString() } });
  // The claim its launch settled, which its process holds.
  write(path.join(orch(), 'data', 'launches', encodeURIComponent(`${KEY}~main`)), { owner: child.pid, pid: child.pid, agent: true });
  await markRerun(orch(), KEY, await newsBuild(orch(), KEY), { from: 'orchestrator', text: 'Go on' });
  const [launched, logged] = [[], []];
  const launch = async ({ resume, log }) => { launched.push(resume); return { pid: process.pid, sessionId: 's0', log }; };
  const pass = async () => { const built = await items(); return tick(orch(), built, { launch, log: (e) => logged.push(e) }, launchesDue(built, await launchState(orch()))); };
  return { pid: child.pid, sleep: Number(String(out).trim()), pass, launched, logged };
}

test('a handed-back run a background sleep keeps alive is ended with it, and the resume launches in the same pass with no wait', async (t) => {
  const b = await board(t);
  await b.pass();
  assert.deepEqual([alive(b.pid), alive(b.sleep), b.launched], [false, false, ['s0']]);
  assert.deepEqual(b.logged.map((e) => [e.call, e.result]), [['end-run', 'ended'], ['rerun', 'resumed']]);
  assert.equal(record().rerun, undefined);
  assert.deepEqual((await items()).find((i) => i.key === KEY).waits.filter((w) => w.kind === 'resuming'), []);
});

const WRITING = { type: 'assistant', message: { content: [] } };
for (const [what, run] of Object.entries({ 'is still writing': { last: WRITING }, 'wrote its result seconds ago': { quiet: 5000 }, 'is a Codex one': { kind: 'codex', last: { type: 'turn.completed' } } })) {
  test(`a handed-back run that ${what} is finished, so its resume ends it and waits on nothing`, async (t) => {
    const b = await board(t, run);
    await b.pass();
    assert.deepEqual([alive(b.pid), alive(b.sleep)], [false, false]);
    assert.deepEqual(b.logged.map((e) => [e.call, e.result])[0], ['end-run', 'ended']);
    assert.equal(record().rerun?.waits_on, undefined);
  });
}

for (const [what, run] of Object.entries({ 'is still writing': { last: WRITING }, 'wrote its result seconds ago': { quiet: 5000 } })) {
  test(`a run with no hand-back that ${what} is left, and its mark names it`, async (t) => {
    const b = await board(t, { ...run, handed: false });
    assert.equal((await b.pass()).refused, true, 'the next minute tries again');
    assert.deepEqual([alive(b.pid), alive(b.sleep), b.launched], [true, true, []]);
    assert.equal(record().rerun.waits_on, b.pid);
    assert.ok(record().done);
  });
}

test("a finished run is ended while its hand-back's land runs, and the land goes on", async (t) => {
  const b = await board(t);
  // The land's process is this test's own, which the board started and the run didn't.
  await landingAlone(await cardName(orch(), KEY), b.pass);
  assert.deepEqual([alive(b.pid), b.launched], [false, ['s0']]);
});

for (const [what, mark] of Object.entries({ land: (card, pid) => write(at('kickflip', 'landing', card), { pid, at: new Date().toISOString() }), 'hand-back': (card, pid) => write(at('kickflip', 'handing', card, String(pid)), '') })) {
  test(`a finished run with a ${what} under it in its own process tree is left`, async (t) => {
    const b = await board(t);
    mark(encodeURIComponent(await cardName(orch(), KEY)), b.sleep);
    assert.equal((await b.pass()).refused, true);
    assert.deepEqual([alive(b.pid), alive(b.sleep), b.launched, record().rerun.waits_on], [true, true, [], b.pid]);
  });
}

test('a Codex run still up keeps its record and its name on the mark, no new build opens over it, and a stop ends it', async (t) => {
  const b = await board(t, { kind: 'codex', last: { type: 'turn.completed' }, handed: false });
  const { started } = record();
  for (const _ of ['a pass', 'the next']) assert.equal((await b.pass()).refused, true);
  assert.deepEqual([record().started, record().session.pid, record().rerun.waits_on, b.launched], [started, b.pid, b.pid, []]);
  assert.deepEqual(b.logged.map((e) => [e.call, e.result]), [['end-run', 'left']]);
  await stopBuild(orch(), KEY);
  assert.deepEqual([alive(b.pid), record().rerun], [false, undefined]);
});

test('a new build in place of one with no session opens no record while another process holds the launch claim', async (t) => {
  const b = await board(t, { kind: 'codex' });
  const { started } = record();
  const claim = path.join(orch(), 'data', 'launches', encodeURIComponent(`${KEY}~main`));
  write(claim, { owner: process.pid, pid: process.pid, agent: true });
  assert.equal((await b.pass()).refused, true);
  assert.deepEqual([record().started, record().rerun.text, b.launched], [started, 'Go on', []]);
  assert.deepEqual(b.logged.map((e) => [e.call, e.result]), [['end-run', 'ended'], ['rerun', 'claimed elsewhere']]);
});

for (const [what, ps] of Object.entries({ 'ps gives no answer': () => null, "the run's processes can't be read": (argv) => (argv.includes('-A') ? null : livePs(argv)) })) {
  test(`a stop when ${what} stops nothing, says so and leaves the resume, and a second stop ends both`, async (t) => {
    const b = await board(t, { quiet: 5000 });
    for (const stop of [() => stopBuild(orch(), KEY, { ps }), () => stallCard(orch(), KEY, 'Its packages are broken', { ps })]) {
      await assert.rejects(stop(), /ps gave no answer, so nothing was stopped; run it again/);
      assert.deepEqual([alive(b.pid), alive(b.sleep), record().rerun.text, itemOf('A1').stalled], [true, true, 'Go on', undefined]);
    }
    const { lines } = await stopBuild(orch(), KEY);
    assert.match(lines[0], /its waiting resume and its last run, still going$/);
    assert.deepEqual([alive(b.pid), record().rerun], [false, undefined]);
  });
}

test('a stall with a resume waiting ends the run still going too', async (t) => {
  const b = await board(t, { quiet: 5000 });
  const { lines } = await stallCard(orch(), KEY, 'Its packages are broken');
  assert.ok(lines.some((l) => l.startsWith(`stopped ${b.pid} `)));
  assert.deepEqual([alive(b.pid), alive(b.sleep), record().rerun], [false, false, undefined]);
});

test("a stop with a resume waiting ends the run still going too, and says both", async (t) => {
  const b = await board(t, { quiet: 5000 });
  const { lines } = await stopBuild(orch(), KEY);
  assert.equal(lines[0], 'A1: build stopped by orchestrator: its waiting resume and its last run, still going');
  assert.ok(lines.some((l) => l.startsWith(`stopped ${b.pid} `)));
  assert.deepEqual([alive(b.pid), alive(b.sleep), record().rerun, itemOf('A1').lane], [false, false, undefined, 'progress']);
  assert.equal(threadOf('A1').at(-1).line, 'run-stopped');
});
