// [Every close goes through one place, which stores why](../docs/adr/2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md)
// What may close a task, what each close stores, and what waits for the owner's Done instead. The hub's poll of PRs and
// pushed branches is hub/github.test.mjs's and hub/try-pull.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { itemOf, onHome, question, read, site, threadOf, wave, write, at } from './board-fixture.mjs';
import { placeIn, recordOwnerTap, setItem, shownCard } from './cards.mjs';
import { closeCard, waitForDone } from './close.mjs';
import { CLOSES, mergedBefore } from './close-cause.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { passOwnerCheck } from './owner-step.mjs';

const KEY = 'w/A1';
const orch = () => site('orch');
const waveFile = () => at('waves', 'w', 'wave.json');
const cards = (...items) => write(waveFile(), { ...wave(), items });
const card = (fields) => cards({ id: 'A1', title: 'feat: one', lane: 'progress', phase: 'building', ...fields });
const autoClose = (on) => write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_close: on });
const ask = () => write(site('orch', 'data', 'owner.json'), { topics: [], items: [question('q1', { topic: `item:${KEY}` })] });
const OFF = /The Close switch is off on this board, so Done is the owner's/;
const ON_SWITCH = Object.keys(CLOSES).filter((by) => CLOSES[by].onSwitch);

for (const by of Object.keys(CLOSES)) {
  test(`a close by ${by} puts the task in Done and stores that cause at the time it closed; a reopen takes it off`, async (t) => {
    onHome(t);
    // Built, so the reopen takes it to In Review.
    card({ branch: 'me/a1' });
    autoClose(true);
    await closeCard(orch(), KEY, by, { text: 'Finished.' });
    const { lane, closed, closed_at } = itemOf();
    assert.deepEqual([lane, closed.by], ['done', by]);
    assert.ok(Math.abs(Date.parse(closed.at) - Date.parse(closed_at)) < 1000);
    await recordOwnerTap(orch(), 'card-reopen', { key: KEY });
    assert.deepEqual([itemOf().lane, itemOf().closed], ['review', undefined]);
  });
}

test('a close that names no cause, or one the list lacks, is refused and changes nothing', async (t) => {
  onHome(t);
  card();
  const before = fs.readFileSync(waveFile(), 'utf8');
  await assert.rejects(closeCard(orch(), KEY, /** @type {any} */ (undefined), { text: 'x' }), /a close names what closes the task/);
  await assert.rejects(closeCard(orch(), KEY, 'finished', { text: 'x' }), /"finished" is nothing that closes a task/);
  await assert.rejects(closeCard(orch(), KEY, 'toString', { text: 'x' }), /"toString" is nothing that closes a task/);
  await assert.rejects(setItem(orch(), KEY, { close: 'finished', text: 'x' }), /"finished" is nothing that closes a task/);
  assert.throws(() => placeIn({ lane: 'review' }, 'done'), /a close names what closes the task/);
  assert.equal(fs.readFileSync(waveFile(), 'utf8'), before);
});

for (const by of ON_SWITCH) {
  test(`a close by ${by} is refused with Auto close off, and with it on leaves the line naming the switch`, async (t) => {
    onHome(t);
    card();
    const before = fs.readFileSync(waveFile(), 'utf8');
    for (const on of [undefined, false]) {
      autoClose(on);
      await assert.rejects(closeCard(orch(), KEY, by, { text: 'Finished.' }), OFF);
    }
    assert.equal(fs.readFileSync(waveFile(), 'utf8'), before);
    autoClose(true);
    await closeCard(orch(), KEY, by, { text: 'Finished.' });
    assert.ok(threadOf().some((m) => m.line === 'switch-closed'));
  });
}

test("the owner's Done, a land, a merge, a passed check and an issue closed upstream need no Auto close, and name no switch", async (t) => {
  onHome(t);
  autoClose(false);
  for (const by of ['tap', 'land', 'merge', 'check', 'issue']) {
    card();
    write(site('orch', 'data', 'threads', 'w__A1.jsonl'), '');
    await closeCard(orch(), KEY, by, { text: 'Finished.' });
    assert.equal(itemOf().closed.by, by);
    assert.equal(threadOf().some((m) => m.line === 'switch-closed'), false);
  }
});

test('an open question refuses a close unless its cause answers for the owner', async (t) => {
  onHome(t);
  autoClose(true);
  for (const [by, { takesQuestions }] of Object.entries(CLOSES)) {
    card();
    ask();
    const closing = closeCard(orch(), KEY, by, { text: 'Finished.' });
    if (takesQuestions) await closing; else await assert.rejects(closing, /has an open question q1/, by);
    assert.equal(itemOf().lane === 'done', Boolean(takesQuestions), by);
  }
});

test("a task already Done keeps its cause, until the owner's Done or its step's end closes what still held it", async (t) => {
  onHome(t);
  const landed = async () => {
    card();
    await closeCard(orch(), KEY, 'land', { text: 'Landed.', landed: 'abc1234', ownerStep: 'Try it', check: 'tag o/r v*' });
    assert.deepEqual([itemOf().lane, itemOf().closed.by, (await shownCard(orch(), KEY)).lane], ['done', 'land', 'review']);
  };
  await landed();
  await closeCard(orch(), KEY, 'merge', { text: 'Merged.' });
  assert.equal(itemOf().closed.by, 'land');
  await recordOwnerTap(orch(), 'card-done', { key: KEY });
  assert.equal(itemOf().closed.by, 'tap');
  await landed();
  await passOwnerCheck(orch(), KEY, 'tag o/r v*', 'v1 is tagged');
  assert.equal(itemOf().closed.by, 'check');
  await landed();
  await setItem(orch(), KEY, { ownerStep: '' });
  assert.deepEqual([itemOf().closed.by, (await shownCard(orch(), KEY)).lane], ['step', 'done']);
});

test("work that ended without landing waits In Review, says why, and closes on the owner's Done", async (t) => {
  onHome(t);
  autoClose(false);
  card({ lane: 'review', phase: undefined, prs: [{ number: 7, repo: 'o/r' }] });
  await waitForDone(orch(), KEY, ['prs-unmerged', { prs: 'o/r#7' }]);
  const waits = await shownCard(orch(), KEY);
  assert.deepEqual([itemOf().lane, itemOf().closed, waits.lane, waits.action?.label], ['review', undefined, 'review', 'Done']);
  assert.equal(threadOf().at(-1).text, 'o/r#7 closed without merging, so this task waits for your Done');
  await recordOwnerTap(orch(), 'card-done', { key: KEY });
  assert.deepEqual([itemOf().lane, itemOf().closed.by, itemOf().nothing_landed_at], ['done', 'tap', undefined]);
  await assert.rejects(waitForDone(orch(), KEY, ['prs-unmerged', { prs: 'o/r#7' }]), /already Done, so it waits for no Done/);
});

test('a merge counts as before the task was handed over only when every merge was', () => {
  const item = { handed_over_at: '2026-12-20T10:00:00.000Z' };
  const [old, late] = [{ at: '2026-12-19T10:00:00Z' }, { at: '2026-12-21T10:00:00Z' }];
  assert.deepEqual([[old], [old, old], [old, late], [late], [{ at: null }], []].map((merged) => mergedBefore(item, merged)), [true, true, false, false, false, false]);
  assert.equal(mergedBefore({}, [old]), false, 'a task whose handover the board never stored closes on its merge');
});

test("the closes migration gives each Done task its cause, the archive's included, and brings none back open", async (t) => {
  onHome(t);
  const day = (n) => `2026-12-0${n}T10:00:00.000Z`;
  cards(
    { id: 'A1', title: 'feat: one', lane: 'done', closed_at: day(1), owner_closed: true },
    { id: 'A2', title: 'feat: two', lane: 'done', closed_at: day(2) },
    { id: 'A3', title: 'feat: three', lane: 'review' },
    { id: 'A4', title: 'feat: four', lane: 'done', closed_at: day(3), closed: { by: 'land', at: day(3) } },
  );
  const archive = site('orch', 'data', 'done-archive.json');
  write(archive, { cards: [
    { key: 'w/B1', file: 'w', closed_at: day(4), item: { id: 'B1', title: 'feat: old', lane: 'done', closed_at: day(4) } },
    { key: 'w/B2', file: 'w', closed_at: day(5), item: { id: 'B2', title: 'feat: older', lane: 'done', closed_at: day(5), owner_closed: true } },
  ] });
  const list = MIGRATIONS.filter((m) => m.id === 'closes');
  assert.deepEqual(await runMigrations('board', { site: orch(), list, log: () => {} }), ['closes']);
  const look = (item) => [item.lane, item.closed, item.owner_closed];
  assert.deepEqual(read(waveFile()).items.map(look), [
    ['done', { by: 'tap', at: day(1) }, undefined], ['done', { by: 'earlier', at: day(2) }, undefined], ['review', undefined, undefined], ['done', { by: 'land', at: day(3) }, undefined],
  ]);
  assert.deepEqual(read(archive).cards.map((c) => look(c.item)), [['done', { by: 'earlier', at: day(4) }, undefined], ['done', { by: 'tap', at: day(5) }, undefined]]);
  const after = () => fs.readFileSync(waveFile(), 'utf8') + fs.readFileSync(archive, 'utf8');
  const once = after();
  await list[0].run({ site: orch() });
  assert.equal(after(), once);
});
