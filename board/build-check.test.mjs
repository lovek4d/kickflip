// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)
// builder done with a judgment call against a running board server (served-build.mjs): the check its land pass starts is
// the real `land run`, whose tests this file holds or lets end.
import { command, git, passes, servedBuild } from './served-build.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cardName, shownCard } from './cards.mjs';
import { runningHandBack } from './land-marker.mjs';

const done = () => command('builder', 'done', 's/L1', '--summary', 'Built it.', '--calls', '1');
const card = (b) => shownCard(b.site, 's/L1');
// The waits the card has on the orchestrator that it owes, by kind.
const owed = async (b) => (await card(b)).waits.filter((w) => w.owed !== null).map((w) => w.kind);
const ok = (r) => { assert.equal(r.code, 0, r.err); return r.out; };
// Kills the check the land pass started, with its tests.
async function kill(check) {
  process.kill(-check.pid, 'SIGKILL');
  await check.ended;
}

test('builder done ends before any test runs, and the card reads that it is being checked, owed to nobody', async (t) => {
  const b = await servedBuild(t, { hold: true, open: true });
  assert.match(ok(await done()), /^handed off: the board checks [0-9a-f]{7} next/m);
  assert.deepEqual([typeof b.record().done, typeof b.record().handed_back], ['string', 'string'], "the builder's record closed");
  await b.testing;
  const { state, check } = b.item().land;
  assert.deepEqual([state, check.commit], ['checking', git(b.worktree, 'rev-parse', 'HEAD')]);
  const shown = await card(b);
  assert.deepEqual([shown.landLine.words, shown.landLine.tone, shown.phase], ['Verifying · quick check · .kickflip/test', 'live', 'verifying']);
  assert.deepEqual(await owed(b), []);
  const early = await command('builder', 'verified', 's/L1');
  assert.equal(early.code, 1);
  assert.match(early.err, /the board is still checking the build/);
  b.release();
  await b.lands[0].ended;
});

test('a check that passes wakes the orchestrator to verify the calls, and the verified build then lands', async (t) => {
  const b = await servedBuild(t, { open: true });
  ok(await done());
  await b.testing;
  await b.lands[0].ended;
  await passes(b.board);
  assert.deepEqual([b.item().land, b.item().next, await owed(b)], [undefined, "Verify the builder's judgment calls", ['calls']]);
  assert.deepEqual([b.lands.length, b.tests.length, b.launches], [1, 1, []]);
  const [run] = b.item().hand_back_tests;
  assert.equal((await card(b)).waits[0].since, run.ended, 'owed from the pass, not the hand-off');
  ok(await command('builder', 'verified', 's/L1'));
  await passes(b.board);
  await b.lands[1].ended;
  assert.equal(b.item().lane, 'done');
});

test('a check that fails resumes the builder once with the failing tests, and wakes nobody', async (t) => {
  const b = await servedBuild(t, { broken: true, open: true });
  ok(await done());
  await b.launched;
  await b.lands[0].ended;
  await passes(b.board);
  assert.deepEqual([b.launches.map((l) => l.resume), b.lands.length], [['sess-b'], 1]);
  assert.match(b.launches[0].prompt, /its check failed\. Carry on in /);
  assert.match(b.launches[0].prompt, /its check failed: tests failed in /);
  assert.deepEqual([b.item().land.state, b.item().land.from, b.record().done, b.record().verified], ['fixing', 'check', undefined, undefined]);
  assert.deepEqual(b.thread().filter((m) => m.line === 'builder-rerun').map((m) => /^Resumed: its check failed: \S/.test(m.text)), [true], "the repo's own test script names no test, so its line says why it failed");
  assert.deepEqual(await owed(b), []);
});

// [A failure's line says why, with the whole error folded under it](../docs/adr/2026-12-24-1000-a-failures-line-says-why-with-the-whole-error-folded.md)
test("a check that fails on a build the board can't resume says why, with the failing tests folded under it", async (t) => {
  const b = await servedBuild(t, { broken: true, open: true });
  const { session: { id, ...unnamed }, ...record } = b.record();
  fs.writeFileSync(path.join(b.site, 'data', 'agents', 'L1.json'), JSON.stringify({ ...record, session: unnamed }));
  ok(await done());
  await b.testing;
  await b.lands[0].ended;
  const line = b.thread().find((m) => m.line === 'check-failed');
  assert.match(line.text, /^Quick check failed: tests failed in .*$/);
  assert.ok(line.fold && line.detail.startsWith(line.reason) && line.detail.includes('\n'), line.detail);
  assert.equal(b.item().land.reason, line.reason);
});

test("a resume during the check ends its tests:the builder keeps the build and the check's end writes nothing", async (t) => {
  const b = await servedBuild(t, { hold: true, open: true });
  ok(await done());
  await b.testing;
  ok(await command('builder', 'resume', 's/L1', '--text', 'Rename the button'));
  await b.launched;
  await b.board.settled();
  const [before, lines] = [b.item().land, b.thread().length];
  assert.deepEqual([before.state, before.from], ['fixing', 'orchestrator']);
  // Nothing lets the held tests go: the check stops them itself.
  assert.deepEqual(await b.lands[0].ended, { code: 0, signal: null });
  assert.deepEqual([b.item().land, b.record().done, b.thread().length], [before, undefined, lines]);
  assert.equal(b.launches.length, 1);
});

test('a check whose process is killed starts again once, and the second kill is a fault the lander command checks anew', async (t) => {
  const b = await servedBuild(t, { hold: true, open: true });
  ok(await done());
  await b.testing;
  const again = b.nextTest();
  await kill(b.lands[0]);
  await passes(b.board);
  await again;
  assert.equal(b.item().land.state, 'checking');
  await kill(b.lands[1]);
  await passes(b.board);
  assert.deepEqual([b.lands.length, b.item().land.state, b.item().land.reason], [2, 'failed', 'its check stopped twice before it finished']);
  assert.deepEqual([(await card(b)).landLine.words, await owed(b)], ['Quick check failed: its check stopped twice before it finished', ['stale']]);
  assert.equal(b.thread().filter((m) => m.line === 'exited-twice').length, 1);

  const third = b.nextTest();
  ok(await command('lander', 's/L1'));
  await passes(b.board);
  await third;
  b.release();
  await b.lands[2].ended;
  await passes(b.board);
  assert.deepEqual([b.item().land, await owed(b)], [undefined, ['calls']]);
});

test('two builder done give one check', async (t) => {
  const b = await servedBuild(t, { hold: true, open: true });
  const codes = (await Promise.all([done(), done()])).map((r) => r.code);
  assert.ok(codes.includes(0), codes.join());
  await b.testing;
  await done();
  await passes(b.board);
  b.release();
  await b.lands[0].ended;
  await passes(b.board);
  assert.deepEqual([b.lands.length, b.tests.length, await owed(b)], [1, 1, ['calls']]);
});

test('a commit made in the worktree during the check has the board check the new one, whatever the first came to', async (t) => {
  const b = await servedBuild(t, { hold: true, open: true });
  ok(await done());
  await b.testing;
  fs.writeFileSync(path.join(b.worktree, 'more.txt'), 'more\n');
  git(b.worktree, 'add', '-A');
  git(b.worktree, 'commit', '--quiet', '-m', 'feat: more');
  b.release();
  await b.lands[0].ended;
  assert.equal(b.item().land?.state, 'checking', 'the first says nothing of the new commit');
  await passes(b.board);
  await b.lands[1].ended;
  await passes(b.board);
  assert.deepEqual([b.lands.length, b.item().land, await owed(b)], [2, undefined, ['calls']]);
});

test("a rebase run's builder done still tests in its own command, and words passed to it meanwhile refuse it, delivering them, its record open", async (t) => {
  const b = await servedBuild(t, { hold: true, open: true });
  const file = path.join(b.site, 'data', 'agents', 'L1.json');
  fs.writeFileSync(file, JSON.stringify({ ...b.record(), label: 'Rebase', session: { ...b.record().session, pid: process.pid } }));
  const finish = () => command('builder', 'done', 's/L1');
  const finishing = finish();
  await Promise.race([b.testing, finishing.then((r) => assert.fail(`ended before its tests: ${r.err}`))]);
  assert.equal(b.record().done, undefined, 'its command waits for its tests');
  const name = await cardName(b.site, 's/L1');
  assert.equal(await runningHandBack(name), true, 'its hand-back reads as running');
  ok(await command('builder', 'resume', 's/L1', '--text', 'Rename the button'));
  b.release();
  const refused = await finishing;
  assert.equal(refused.code, 1, refused.out);
  assert.equal(await runningHandBack(name), false, 'a refused one reads as ended');
  assert.match(refused.err, /New on s\/L1 while you build: the orchestrator wrote: Rename the button\n/);
  const { done: closed, handed_back } = b.record();
  assert.deepEqual([closed, handed_back, b.item().land], [undefined, undefined, undefined]);
  assert.match(ok(await finish()), /^handed back: Next "Verify the builder's judgment calls"$/m);
  await passes(b.board);
  assert.deepEqual([b.lands.length, b.item().land, await owed(b)], [0, undefined, ['calls']]);
});

test('builder done refuses uncommitted changes at once, with the build still its builder\'s', async (t) => {
  const b = await servedBuild(t, { open: true });
  fs.writeFileSync(path.join(b.worktree, 'more.txt'), 'more\n');
  const refused = await done();
  assert.equal(refused.code, 1);
  assert.match(refused.err, /has uncommitted changes; commit them there first/);
  assert.deepEqual([b.record().done, b.item().land, b.lands.length], [undefined, undefined, 0]);
});
