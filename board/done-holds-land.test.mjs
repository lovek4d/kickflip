// [A task asked for Done owes nothing about its build](../docs/adr/2026-12-31-1524-a-task-asked-for-done-owes-nothing-about-its-build.md):
// against a running board server (served-build.mjs), so what lands, or resumes a builder, is what the board would.
import { command, passes, servedBuild } from './served-build.mjs';
import { eventLogText } from '../shared/test-helpers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ok = async (...args) => { const r = await command(...args); assert.equal(r.code, 0, r.err); return r.out; };
const verify = () => ok('builder', 'verified', 's/L1');
const askDone = () => ok('thread', 's/L1', '--text', 'Closing it unmerged: tap Done.', '--close');
const block = (until) => ok('item', 'set', 's/L1', '--blocked-until', until);
let sends = 0;
const tap = async (s, body) => {
  const res = await fetch(`${s.board.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 's/L1', sendId: `s${++sends}`, ...body }) });
  assert.equal(res.status, 200, await res.clone().text());
  await passes(s.board);
};
// The owner writes, and the orchestrator answers. Its first write after the message only tells it of it.
const writes = async (s) => {
  await tap(s, { kind: 'item-message', text: 'Yes, close it.' });
  const { id } = JSON.parse(eventLogText(s.site).trim().split('\n').at(-1));
  const reply = () => command('reply', id, '--text', 'Noted.');
  if ((await reply()).code) assert.equal((await reply()).code, 0);
  await passes(s.board);
};
const waits = (s) => JSON.parse(fs.readFileSync(path.join(s.site, 'data', 'orchestrator-waits.json'), 'utf8')).waits;
const held = (s, kind) => waits(s).find((w) => w.kind === kind)?.next;
const HELD = /^Its land is held since you asked for Done on it: builder verified s\/L1 lands it, builder resume s\/L1 .* sends it back/;
const onMain = (s) => fs.existsSync(path.join(s.repo, 'built.txt'));
const landedBy = async (s, n) => {
  await passes(s.board);
  assert.equal(s.lands.length, n, 'the board starts its land');
  await s.lands.at(-1).ended;
  await passes(s.board);
  assert.deepEqual([s.item().lane, onMain(s), s.item().done_asked], ['done', true, undefined]);
};

// A verified build a block holds, asked for Done, and unblocked.
async function verifiedThenAsked(t) {
  const s = await servedBuild(t);
  await block('the API ships');
  await verify();
  await askDone();
  await block('');
  await passes(s.board);
  return s;
}

test("a verified build asked for Done doesn't land, the owner's message releases nothing, and builder verified lands it", async (t) => {
  const s = await verifiedThenAsked(t);
  assert.deepEqual([s.lands.length, onMain(s)], [0, false]);
  assert.deepEqual(waits(s), [], 'nothing is owed while the ask stands');

  await writes(s);
  assert.deepEqual([s.lands.length, onMain(s)], [0, false]);
  assert.match(held(s, 'checking'), HELD);

  assert.match(await verify(), /ready to land/);
  await landedBy(s, 1);
});

test("a check that fails after the ask resumes no builder until builder resume sends it back", async (t) => {
  const s = await servedBuild(t, { hold: true, broken: true, open: true });
  await ok('builder', 'done', 's/L1', '--summary', 'Built it.', '--text', 'Checked it.', '--calls', '1');
  await s.testing;
  await askDone();
  s.release();
  await s.lands[0].ended;
  await passes(s.board);
  assert.deepEqual([s.launches.length, s.item().land.state], [0, 'failed']);

  await writes(s);
  assert.equal(s.launches.length, 0);
  assert.match(held(s, 'stale'), HELD);

  await ok('builder', 'resume', 's/L1', '--text', 'Fix the test.');
  await s.launched;
  assert.deepEqual([s.launches.length, s.item().done_asked], [1, undefined]);
});

test('a land running as the ask comes leaves main as it was, and waits held', async (t) => {
  const s = await servedBuild(t, { hold: true });
  await verify();
  await s.testing;
  await askDone();
  s.release();
  await s.lands[0].ended;
  await passes(s.board);
  assert.deepEqual([s.lands.length, onMain(s), s.item().land.state, s.launches.length], [1, false, 'verified', 0]);
  assert.equal(s.thread().filter((m) => m.line === 'land-cancelled').length, 1);

  await writes(s);
  assert.equal(s.lands.length, 1);
  await verify();
  await landedBy(s, 2);
});

test("the owner's Merge lands a build that was asked for Done", async (t) => {
  const s = await servedBuild(t);
  const config = path.join(s.site, 'board.json');
  fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, 'utf8')), auto_merge: false }));
  await verify();
  await passes(s.board);
  await s.lands[0].ended;
  await askDone();
  await passes(s.board);
  assert.deepEqual([onMain(s), typeof s.item().done_asked], [false, 'string']);

  await tap(s, { kind: 'card-merge' });
  for (let n = 0; n < 100 && s.item().lane !== 'done'; n++) await passes(s.board);
  assert.deepEqual([s.item().lane, onMain(s), s.item().done_asked], ['done', true, undefined]);
});

test("the owner's Done closes a held build, leaving nothing held", async (t) => {
  const s = await verifiedThenAsked(t);
  await tap(s, { kind: 'card-done' });
  assert.deepEqual([s.item().lane, s.item().done_asked, s.lands.length, onMain(s)], ['done', undefined, 0, false]);
});
