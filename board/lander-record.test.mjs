// A lander runs on its own record, agents/<id>@lander.json, beside the build it lands: its start, progress and done,
// with no --agent, act on that record, and the builder's own record stays as the build left it, so a later resume
// finds the builder
// ([A lander keeps its own record, and a direct land refuses unread news](../docs/adr/2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, site, write, read, onOrch, onHome, launched, record, itemOf, threadOf } from './board-fixture.mjs';
import { settleLand } from './land-moves.mjs';
import * as store from './store.mjs';

const lander = () => read(at('waves', 'w', 'agents', 'A1@lander.json'));
// A1's build, handed back with a call and verified, as builder verified leaves one waiting to land.
function verifiedBuild() {
  const worktree = at('kickflip', 'worktrees', 'orch', 'A1');
  fs.mkdirSync(path.join(worktree, '.git'), { recursive: true });
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: one', lane: 'progress', land: { state: 'verified', since: '2026-12-14T11:30:00.000Z' } }] });
  const build = {
    label: 'Builder', kind: 'claude', model: 'opus', started: '2026-12-14T10:00:00.000Z', done: '2026-12-14T11:00:00.000Z', handed_back: '2026-12-14T11:00:00.000Z',
    session: { id: 'sess-b', pid: 1, log: 'builder-A1.log', at: '2026-12-14T10:00:01.000Z' }, calls: [{ at: '2026-12-14T10:30:00.000Z', text: 'Kept the name' }],
    verified: { at: '2026-12-14T11:30:00.000Z' }, summary: 'Built it.', worktree: { path: worktree, branch: 'A1', repo: at('repo') },
  };
  write(at('waves', 'w', 'agents', 'A1.json'), build);
  // The board launched the lander, under its own record's claim.
  launched('orch', 'w/A1', 'lander');
  return build;
}

test("a lander's start, progress and done act on its own record, which keeps the build's worktree and verification, and the builder's record stays as it was", async () => {
  const build = verifiedBuild();
  const started = await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander', '--phase', 'landing', '--progress', 'taking up the verified build');
  assert.equal(started.code, 0, started.err);
  assert.deepEqual(record(), build);
  assert.deepEqual([lander().label, lander().done, lander().worktree, lander().verified], ['Lander', undefined, build.worktree, build.verified]);
  assert.equal(threadOf().filter((m) => m.kind === 'status').at(-1).text, 'Verifying: taking up the verified build');

  assert.equal((await onOrch('builder', 'progress', 'w/A1', '--phase', 'landing', 'rebasing onto main')).code, 0);
  assert.equal(threadOf().filter((m) => m.kind === 'status').at(-1).run, lander().started);
  const done = await onOrch('builder', 'done', 'w/A1', '--next', 'Land it again');
  assert.equal(done.code, 0, done.err);
  assert.equal(typeof lander().done, 'string');
  assert.deepEqual(record(), build);
  assert.equal(itemOf().next, 'Land it again');
});

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test("a lander's own start keeps the model and thinking level it was launched with, not the build's model", async (t) => {
  onHome(t);
  verifiedBuild();
  await store.recordSession(site('orch'), 'w/A1', 'sess-l', 2, 'lander', 'lander-A1.log', { model: 'sonnet', effort: 'low' });
  const started = await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander');
  assert.equal(started.code, 0, started.err);
  assert.deepEqual([lander().label, lander().model, lander().effort, record().model], ['Lander', 'sonnet', 'low', 'opus']);
});

test("a resume after the land resumes the builder's own record and session, not the lander's", async () => {
  const build = verifiedBuild();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander')).code, 0);
  write(at('waves', 'w', 'agents', 'A1@lander.json'), { ...lander(), done: '2026-12-14T12:00:00.000Z', handed_back: '2026-12-14T12:00:00.000Z', session: { id: 'sess-l', pid: 2, at: '2026-12-14T11:59:00.000Z' } });
  const resumed = await onOrch('builder', 'resume', 'w/A1', '--text', 'Rename the button');
  assert.equal(resumed.code, 0, resumed.err);
  assert.deepEqual([record().label, record().session.id, record().rerun?.text], ['Builder', build.session.id, 'Rename the button']);
  assert.equal(lander().rerun, undefined);
});

// [One run holds a card at a time](../docs/adr/2026-12-15-2245-one-run-holds-a-card-at-a-time.md)
// A build whose lander handed back, resumed by builder resume: the land pass's landable leaves it out while the rerun
// waits, and once the board server has taken the rerun and its builder runs, though that builder's record started before
// the lander's; its own hand-back lists it again.
async function resumedAfterLand() {
  verifiedBuild();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Lander')).code, 0);
  write(at('waves', 'w', 'agents', 'A1@lander.json'), { ...lander(), done: '2026-12-14T12:00:00.000Z', handed_back: '2026-12-14T12:00:00.000Z', session: { id: 'sess-l', pid: 2, at: '2026-12-14T11:59:00.000Z' } });
  assert.equal((await onOrch('builder', 'resume', 'w/A1', '--text', 'Fix the red CI')).code, 0);
}
const landing = async () => (await store.landable(site('orch'))).filter((c) => c.key === 'w/A1').map((c) => c.skip);

test('a builder resumed after its land keeps a lander off the card until it hands back', async (t) => {
  onHome(t);
  await resumedAfterLand();
  assert.deepEqual([itemOf().land.state, await landing()], ['fixing', []]);
  await (await store.takeRerun(site('orch'), 'w/A1')).resumed(true);
  assert.deepEqual([record().done, record().started < lander().started], [undefined, true], 'the resumed record keeps its older start');
  assert.deepEqual(await landing(), [], 'no lander beside the resumed builder');
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), done: '2026-12-14T13:00:00.000Z', handed_back: '2026-12-14T13:00:00.000Z' });
  await settleLand(site('orch'), 'w/A1');
  assert.deepEqual(await landing(), [null]);
});

test("a lander's builder done names the resumed builder holding the card as main, and tells it to stop while that run lives", async (t) => {
  onHome(t);
  await resumedAfterLand();
  await (await store.takeRerun(site('orch'), 'w/A1')).resumed(true);
  // A lander launched beside it all the same, open on its own record.
  write(at('waves', 'w', 'agents', 'A1@lander.json'), { ...lander(), started: '2026-12-14T13:00:00.000Z', done: undefined, handed_back: undefined, session: undefined });
  const holding = (since) => write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), session: { ...record().session, pid: process.pid, at: since } });
  holding(new Date().toISOString());
  // A lander's done takes no --summary: the build's own done gives it.
  const done = (agent) => onOrch('builder', 'done', 'w/A1', '--agent', agent, ...(agent === 'main' ? ['--summary', 'Built it.'] : []), '--text', 'Checked it.');
  const stop = 'one run holds a card at a time, so stop with builder done w/A1 --next "<what happens next>" and leave the card to that run';
  const live = await done('lander');
  assert.deepEqual([live.code, live.err], [1, `builder done would finish w/A1 while its Builder (agent main, pid ${process.pid}) still runs on it; ${stop}\n`]);
  // The lander's launch claim lives (verifiedBuild), so the builder's done names it.
  const builder = await done('main');
  assert.deepEqual([builder.code, builder.err], [1, `builder done would finish w/A1 while its Lander (agent lander) still runs on it; ${stop}\n`]);
  // The record's pid is a later program's now: this process started after the session it records, so it holds nothing.
  holding(new Date(performance.timeOrigin - 60_000).toISOString());
  const later = await done('lander');
  assert.equal(later.err, 'builder done would finish w/A1 while agent main is still open; run builder done w/A1 --agent main first\n');
  const { pid: _, ...gone } = record().session;
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), session: gone });
  const left = await done('lander');
  assert.deepEqual([left.code, left.err], [1, 'builder done would finish w/A1 while agent main is still open; run builder done w/A1 --agent main first\n']);
});
