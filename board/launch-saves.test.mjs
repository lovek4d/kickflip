// [A launch pass saves each launch as it makes it](../docs/adr/2026-12-22-1438-a-launch-pass-saves-each-launch-as-it-makes-it.md)
// Launches and lands wait on slow work (a launch, tests, GitHub) before they save. Each test changes the board while
// that work runs and checks what the files hold after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { atOnce, unreadable } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { fakeGh, writeAccounts } from '../shared/fake-gh.mjs';
import { home } from '../shared/scratch-home.mjs';
import { at, boardWith, commit, failing, failingOnMain, finishWith, git, heldBoard, itemOf, onHome, onOrch, passing, read, record, scratchRepo, site, threadOf, write } from './board-fixture.mjs';
import { applyReviewAnswer } from './asks.mjs';
import { buildBoard } from './domain.mjs';
import { editItem } from './edit-item.mjs';
import { testHandBack } from './finish.mjs';
import { testTurn } from './test-runs.mjs';
import { placeIn } from './cards.mjs';
import { endLand, landTo } from './land-moves.mjs';
import { dropLand } from './land-state.mjs';
import { landingOf } from './landing-line.mjs';
import { holdingTurn, runningNow, waitingNow } from './turn-line.mjs';
import { readRecord, restartLander, markStopped, revive, tick } from './runs.mjs';
import { LANDERS, REBASES, saveRun, TRACKED } from './run-files.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

const TS = '2026-12-22T10:00:00.000Z';
const GONE = 2 ** 22 + 12345;
const orch = () => site('orch');
const data = (name) => site('orch', 'data', name);
const agent = (id) => at('waves', 'w', 'agents', `${id}.json`);
const dead = { kind: 'claude', model: 'opus', pid: GONE, log: 'x.log', relaunched: false };

// The orch board with tasks, their fields by id, each with its run's record, {<id>: record}, on a repo of its own.
function boardOf(items, records) {
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: Object.entries(items).map(([id, fields]) => ({ id, title: `feat: ${id}`, lane: 'progress', phase: 'building', ...fields })) });
  for (const [id, fields] of Object.entries(records)) write(agent(id), { label: 'Builder', kind: 'claude', model: 'opus', started: TS, worktree: { path: repo, branch: 'main', repo }, ...fields });
}
const items = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch()), { items: true })).items;
// Launches that answer a live process, the first running during first. → {launched: each launch's card, launch, startLand}
function launches(during) {
  const launched = [];
  const next = async (key) => {
    launched.push(key);
    if (launched.length === 1) await during();
    return { pid: process.pid, sessionId: `s${launched.length}`, log: path.join(at('kickflip', 'logs'), `${launched.length}.log`) };
  };
  return { launched, launch: ({ run }) => next(run.key), startLand: (_site, key) => next(key) };
}
const running = { session: { id: 's0', pid: GONE, log: 'x.log', at: '2026-12-22T10:00:01.000Z' } };

test('a decision stands only on the entry it was made on, and a launch is always kept', async (t) => {
  onHome(t);
  const now = { ...dead, pid: null };
  write(data(TRACKED), { 'w/A': now, 'w/B': now, 'w/C': now, 'w/D': now });
  await saveRun(orch(), TRACKED, 'w/A', now, { ...now, handedBack: true });
  await saveRun(orch(), TRACKED, 'w/B', dead, { ...dead, handedBack: true });
  await saveRun(orch(), TRACKED, 'w/C', dead, null);
  await saveRun(orch(), TRACKED, 'w/D', dead, { ...dead, pid: 7, relaunched: true });
  await saveRun(orch(), TRACKED, 'w/E', dead, { ...dead, pid: 8, relaunched: true });
  await saveRun(orch(), TRACKED, 'w/F', dead, { ...dead, handedBack: true });
  assert.deepEqual(read(data(TRACKED)), { 'w/A': { ...now, handedBack: true }, 'w/B': now, 'w/C': now, 'w/D': { ...dead, pid: 7, relaunched: true }, 'w/E': { ...dead, pid: 8, relaunched: 0 } });
});

test('a build stopped while the minute relaunches another stays stopped, and each launch is saved as it is made', async (t) => {
  onHome(t);
  boardOf({ A1: {}, A2: {}, A3: {} }, { A1: running, A2: running, A3: running });
  write(data(TRACKED), { 'w/A1': dead, 'w/A2': dead, 'w/A3': dead });
  let saved;
  const { launched, launch } = launches(() => markStopped(orch(), 'w/A2', 'build'));
  await revive(orch(), items, { launch: async (of) => { if (launched.length) saved = read(data(TRACKED))['w/A1']; return launch(of); } });
  assert.deepEqual(launched, ['w/A1', 'w/A3']);
  assert.deepEqual([saved.pid, saved.relaunched], [process.pid, true], 'the first is on file as the next starts');
  const { 'w/A2': stopped, 'w/A3': last } = read(data(TRACKED));
  assert.deepEqual([stopped.pid, stopped.handedBack, last.pid], [GONE, true, process.pid]);
});

// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
test("a minute's check that can't read a build's record or the list of builds relaunches nothing and keeps both; the next relaunches it once", async (t) => {
  onHome(t);
  t.mock.method(console, 'error', () => {});
  boardOf({ A1: {} }, { A1: running });
  write(data(TRACKED), { 'w/A1': dead });
  const { launched, launch } = launches(() => {});
  const b = await startBoard(t, { site: orch(), launch });
  await b.settled();
  const check = async () => { b.minute(); await b.settled(); };
  const kept = () => [read(agent('A1')), read(data(TRACKED))];
  const before = kept();
  for (const file of [agent('A1'), data(TRACKED), at('waves', 'w', 'wave.json')]) {
    await unreadable(file, check);
    assert.deepEqual([launched, kept()], [[], before], file);
  }
  await check();
  assert.deepEqual(launched, ['w/A1']);
});

test('a build that closes while the minute relaunches another is dropped, not relaunched', async (t) => {
  onHome(t);
  boardOf({ A1: {}, A2: {} }, { A1: running, A2: running });
  write(data(TRACKED), { 'w/A1': dead, 'w/A2': dead });
  const { launched, launch } = launches(() => write(agent('A2'), { ...read(agent('A2')), done: TS }));
  await revive(orch(), items, { launch });
  assert.deepEqual([launched, Object.keys(read(data(TRACKED)))], [['w/A1'], ['w/A1']]);
});

const verified = { done: TS, finished: { at: TS, text: 'Checked it.' } };
const waits = { land: { state: 'verified', since: TS } };
const lander = (relaunched) => ({ verified: TS, at: TS, pid: GONE, relaunched });
const landPass = async (io) => tick(orch(), await items(), io, []);

test('a land stopped while the pass starts another is not started', async (t) => {
  onHome(t);
  boardOf({ A1: waits, A2: waits }, { A1: verified, A2: verified });
  const io = launches(() => landTo(orch(), 'w/A2', 'failed', { reason: 'its land was stopped' }));
  await landPass(io);
  assert.deepEqual([io.launched, itemOf('A2').land.state], [['w/A1'], 'failed']);
  assert.deepEqual(Object.keys(read(data(LANDERS))), ['w/A1']);
});

test('a land the orchestrator restarts while the pass starts another counts its relaunches from none', async (t) => {
  onHome(t);
  boardOf({ A1: waits, A2: waits }, { A1: verified, A2: verified });
  write(data(LANDERS), { 'w/A2': lander(1) });
  const io = launches(() => restartLander(orch(), 'w/A2'));
  await landPass(io);
  assert.deepEqual([io.launched, read(data(LANDERS))['w/A2'].relaunched, itemOf('A2').land.state], [['w/A1', 'w/A2'], 0, 'verified']);
});

test('a rebase run stopped while the pass relaunches another stays stopped', async (t) => {
  onHome(t);
  const rebasing = { rebase_run: { pr: 5, base: 'main', conflict: 'a@main', at: TS } };
  boardOf({ A1: rebasing, A2: rebasing }, { A1: { ...running, label: 'Rebase' }, A2: { ...running, label: 'Rebase' } });
  const run = { conflict: 'a@main', at: TS, pid: GONE };
  write(data(REBASES), { 'w/A1': run, 'w/A2': run });
  const { launched, launch } = launches(() => markStopped(orch(), 'w/A2', 'build'));
  await landPass({ launch });
  assert.deepEqual(launched, ['w/A1']);
  assert.deepEqual([read(data(REBASES))['w/A1'].pid, read(data(REBASES))['w/A2']], [process.pid, run]);
});

// Card id's build started on repo, with one commit on its branch.
async function built(repo, id = 'A1') {
  const wave = read(at('waves', 'w', 'wave.json'));
  if (!wave.items.some((i) => i.id === id)) wave.items.push({ id, title: `feat: ${id}`, phase: 'ready' });
  write(at('waves', 'w', 'wave.json'), wave);
  assert.equal((await onOrch('builder', 'start', `w/${id}`, '--worktree', '--repo', repo)).code, 0);
  commit(at('kickflip', 'worktrees', 'orch', id), `${id}.txt`, 'built\n', `feat: ${id}\n\nRefs: ${id}`);
}
const asked = () => read(at('waves', 'w', 'wave.json')).items.filter((i) => i.from_ask);

// Each way a land's tests end, with what the task's cancel during them must not bring back.
const ENDS = { pass: passing, fail: (during) => ({ runTests: async () => { await during(); return failing().runTests(); } }), "fail on main's own failure": (during) => failingOnMain(['scan.test.mjs'], { same: false, during }) };
// How the task loses its land meanwhile, and what its thread then says.
const CANCELS = {
  'closed': { cancel: () => editItem(orch(), 'w/A1', (item) => { placeIn(item, 'done'); dropLand(item); }), says: 'Not landed: the task was closed while its build landed' },
  'sent back to Todo': { cancel: () => editItem(orch(), 'w/A1', (item) => { placeIn(item, 'todo'); dropLand(item); }), says: 'Not landed: the task was sent back while its build landed' },
  'sent back to its builder': { cancel: () => endLand(orch(), 'w/A1'), says: 'Not landed: the task was sent back while its build landed' },
  'stopped': { cancel: () => landTo(orch(), 'w/A1', 'failed', { reason: 'its land was stopped' }), says: 'Not landed: the task was stopped while its build landed' },
};
for (const [end, tests] of Object.entries(ENDS)) {
  for (const [how, { cancel, says }] of Object.entries(CANCELS)) {
    for (const held of [false, true]) {
      test(`a build ${how} during its land's tests stays so when they ${end}, and its thread says it didn't land${held ? ', on a board that waits for Merge' : ''}`, async (t) => {
        onHome(t);
        const repo = scratchRepo();
        if (held) heldBoard();
        await built(repo);
        const main = git(repo, 'rev-parse', 'main');
        let left;
        const r = await finishWith(tests(async () => {
          await cancel();
          left = itemOf();
        }));
        assert.equal(r.code, 0, r.err);
        assert.match(r.out, /not landed: .* was closed, sent back or stopped while its land ran/);
        assert.equal(git(repo, 'rev-parse', 'main'), main, 'main stays');
        assert.deepEqual([itemOf(), record().rerun, asked().length], [left, undefined, 0]);
        assert.deepEqual(threadOf().filter((m) => m.line === 'land-cancelled').map((m) => m.text), [says]);
      });
    }
  }
}

// [A build nobody wants any more leaves the test gate at once](../docs/adr/2026-12-23-1830-a-build-nobody-wants-any-more-leaves-the-test-gate-at-once.md)
for (const [how, { cancel, says }] of Object.entries(CANCELS)) {
  test(`a build ${how} while its land waits for a test turn leaves the line untested, with its branch as it was and no fault on its thread`, async (t) => {
    onHome(t);
    const repo = scratchRepo();
    await built(repo);
    const tip = git(repo, 'rev-parse', 'me/orch/a1');
    let left, tested = false;
    // The land is no part of #9's turn, which #9's own commands are inside.
    const apart = AsyncLocalStorage.snapshot();
    const r = await testTurn('#9', async () => {
      const landing = apart(() => finishWith(passing(() => { tested = true; })));
      const waits = Promise.withResolvers();
      const { renameSync } = fs;
      const mocked = t.mock.method(fs, 'renameSync', (from, to) => {
        renameSync(from, to);
        if (String(to).includes('landtest.queue')) waits.resolve(null);
      });
      await waits.promise;
      mocked.mock.restore();
      await cancel();
      left = itemOf();
      return landing;
    }, { say: () => {} });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([tested, git(repo, 'rev-parse', 'me/orch/a1'), itemOf(), record().rerun], [false, tip, left, undefined]);
    assert.deepEqual(threadOf().filter((m) => ['land-cancelled', 'land-failed', 'tests-stopped'].includes(m.line)).map((m) => m.text), [says]);
  });
}

// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
test("a land's wait that moves three times is one thread line, and its live status names the last place", async (t) => {
  onHome(t);
  await built(scratchRepo());
  const gate = () => /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const began = gate();
  const over = gate();
  const holder = holdingTurn('T-9', () => { began.resolve(); return over.promise; });
  await began.promise;
  // Three bumped entries ahead of the land, each of which leaves the line once the land waits right behind it.
  const leaves = new Map();
  const ahead = [];
  for (const card of ['T-1', 'T-2', 'T-3']) {
    const waits = gate();
    const words = new AbortController();
    ahead.push(assert.rejects(holdingTurn(card, () => assert.fail(`${card} never runs`), { first: true, signal: words.signal, onWait: () => waits.resolve() })));
    await waits.promise;
    leaves.set(waitingNow().at(-1).ticket, () => words.abort(new Error('left')));
  }
  let status;
  leaves.set(runningNow()[0].ticket, () => { status = landingOf(threadOf(), null, null); over.resolve(); });
  // An entry that waits watches the one it is behind, then its own.
  const { watch } = fs;
  let behind = null;
  t.mock.method(fs, 'watch', (file, ...rest) => {
    const ticket = path.basename(String(file));
    if (waitingNow().find((e) => e.key === 'w/A1')?.ticket === ticket) leaves.get(behind)?.();
    behind = ticket;
    return watch(file, ...rest);
  });
  const r = await finishWith(passing());
  assert.equal(r.code, 0, r.err);
  await Promise.all([holder, ...ahead]);
  assert.deepEqual(threadOf().filter((m) => m.line === 'test-waiting').map((m) => m.text), ["Waiting to test: 4th in line, after T-3's tests"]);
  assert.deepEqual(threadOf().filter((m) => m.live && m.waitFor).map((m) => m.waitFor), ["3rd in line, after T-2's tests", "2nd in line, after T-1's tests", "next, after T-9's tests"]);
  assert.equal(status.words, "Waiting to test · next, after T-9's tests");
});

test("two lands failing at once on the same red main file main's fix once, and both wait on it", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await built(repo, 'A1');
  await built(repo, 'A2');
  const lands = ['A1', 'A2'].map((id) => () => finishWith(failingOnMain(['scan.test.mjs'], { same: false }), { id }));
  for (const r of await atOnce(site('orch', 'main-fixes'), lands)) assert.equal(r.code, 0, r.err);
  assert.equal(asked().length, 1);
  const [fix] = asked();
  assert.deepEqual([itemOf('A1').deps, itemOf('A2').deps], [[fix.id], [fix.id]]);
  assert.deepEqual(read(data('main-fixes.json')), { [fix.from_ask]: { base: 'main', files: ['scan.test.mjs'] } });
  for (const id of ['A1', 'A2']) assert.ok(threadOf(id).some((m) => m.line === 'land-held-on-base'));
});

// A rebase run's whole test script, which fails, and closes the run's record first when closes.
for (const closes of [false, true]) {
  test(`a rebase run ${closes ? 'closed during its tests keeps its record as it closed' : 'still open after its tests keeps what they failed on'}`, async (t) => {
    onHome(t);
    const repo = scratchRepo();
    await built(repo);
    const tree = at('kickflip', 'worktrees', 'orch', 'A1');
    await editItem(orch(), 'w/A1', (item) => { item.rebase_run = { pr: 5, base: 'main', conflict: 'a@main', at: TS }; });
    const close = `node -e 'const fs = require("fs"); const f = process.argv[1]; fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f)), done: "${TS}" }))' '${agent('A1')}'\n`;
    write(path.join(tree, '.kickflip', 'test'), `#!/bin/sh\n${closes ? close : ''}echo "work breaks"\nexit 1\n`);
    git(tree, 'commit', '--quiet', '-am', 'test: it fails\n\nRefs: A1');
    git(repo, 'update-ref', 'refs/remotes/origin/me/orch/a1', 'main');
    const { log } = console;
    console.log = () => {};
    try { await testHandBack(orch(), 'w/A1'); } finally { console.log = log; }
    const after = await readRecord(agent('A1'));
    assert.deepEqual([after.done, /nothing was pushed/.test(after.failing)], closes ? [TS, false] : [undefined, true]);
  });
}

test("a rebase run's tests end once its task closes, and its record keeps no failure", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await built(repo);
  const tree = at('kickflip', 'worktrees', 'orch', 'A1');
  await editItem(orch(), 'w/A1', (item) => { item.rebase_run = { pr: 5, base: 'main', conflict: 'a@main', at: TS }; });
  const fifo = path.join(home, 'tests.fifo');
  execFileSync('mkfifo', [fifo]);
  // The script says it runs, then waits on a process of its own that never ends.
  write(path.join(tree, '.kickflip', 'test'), `#!/bin/sh\nexec 3>'${fifo}'\necho up >&3\n'${process.execPath}' -e 'setInterval(() => {}, 1000)'\n`);
  git(tree, 'commit', '--quiet', '-am', 'test: it hangs\n\nRefs: A1');
  git(repo, 'update-ref', 'refs/remotes/origin/me/orch/a1', 'main');
  const script = fs.createReadStream(fifo);
  const [up, gone] = [once(script, 'data'), once(script, 'end')];
  t.mock.method(console, 'log', () => {});
  const ended = assert.rejects(testHandBack(orch(), 'w/A1'), { message: /^not pushed: .* was closed, sent back or stopped while its build was tested$/, cancelled: 'closed' });
  await up;
  await editItem(orch(), 'w/A1', (item) => { placeIn(item, 'done'); });
  await Promise.all([ended, gone]);
  assert.equal((await readRecord(agent('A1'))).failing, undefined);
});

const held = { number: 5, title: 'T', author: 'ann', url: 'u', touches: [], asked: true, head: 'aaa', state: 'needs', text: 'One.', at: TS };

test('a review posted to GitHub leaves one held meanwhile for a newer commit, and replaces one of its own commit', async () => {
  const dir = path.join(home, 'fake-gh');
  const env = { PATH: `${fakeGh(dir)}:${process.env.PATH}` };
  writeAccounts(dir, { owner: 'token-owner' });
  write(at('kickflip', 'manifest.json'), { sites: { orch: { dir: orch(), port: 1, github: 'o/r', cmd: [process.execPath, '/skill/board/server.mjs', orch()] } } });
  write(data('incoming.json'), { at: 'x', repo: 'o/r', prs: [{ number: 5, title: 'T', author: 'ann', url: 'u', head: 'aaa', touches: [], asked: true }] });
  write(path.join(home, 'review.md'), 'One.\n');
  const post = () => boardWith(['--site', 'orch', 'review', 'post', '5', '--file', path.join(home, 'review.md'), '--read-at', TS], env);
  for (const [head, state] of [['bbb', 'needs'], ['aaa', 'posted']]) {
    write(data('reviews.json'), { 5: held });
    const [r] = await atOnce(data('reviews.json'), [post], () => write(data('reviews.json'), { 5: { ...held, head, at: '2099-01-01T00:00:00.000Z' } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([read(data('reviews.json'))[5].head, read(data('reviews.json'))[5].state], [head, state]);
  }
});

test("a Skip on a held review leaves one held meanwhile for a newer commit", async (t) => {
  onHome(t);
  const newer = { ...held, head: 'bbb', text: 'Two.', at: '2026-12-22T11:00:00.000Z' };
  write(data('reviews.json'), { 5: held });
  await atOnce(data('reviews.json'), [() => applyReviewAnswer(orch(), 5, 'skip')], () => write(data('reviews.json'), { 5: newer }));
  assert.deepEqual(read(data('reviews.json')), { 5: newer });
  await applyReviewAnswer(orch(), 5, 'skip');
  assert.deepEqual([read(data('reviews.json'))[5].state, read(data('reviews.json'))[5].text], ['posted', 'Two.']);
});
