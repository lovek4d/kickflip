// [A split's ticket waits for Done unless the Close switch is on](../docs/adr/2026-12-23-0156-a-splits-ticket-waits-for-done-unless-the-close-switch-is-on.md):
// once every slice of a split is closed, its Parent's ticket closes with the Close switch on, and with it off the Parent
// comes back to In Review for the owner's Done, which closes it.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { recordOwnerTap, setItem, shownCard } from './cards.mjs';
import { runTicketRetries } from '../hub/ticket-retry.mjs';
import { issueEdit, issueEditRun } from '../shared/fake-gh.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const at = '2026-12-01T10:00:00.000Z';
const done = { lane: 'done', phase: 'closed', closed_at: at, lane_at: at };
const open = { lane: 'review', lane_at: at, nothing_landed_at: at };
const parent = { id: 'A1', title: 'feat: whole', ticket: '#10', ticket_created: true, ...done };
const slice = (id, more) => ({ id, title: `feat: ${id}`, split: true, parent: 't/A1', ...more });

// A board over items, its issues open and mine unless issues[n] says otherwise, with a gh that refuses each close while
// gh.refuses.
function board(items, { close = false, issues = {} } = {}) {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  const site = path.join(home, 'site');
  const data = (...p) => path.join(site, 'data', ...p);
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  const settings = (auto_close) => write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 't', tickets: { source: 'github' }, auto_close });
  settings(close);
  write(data('items.json'), { repo: 'o/r', items });
  const gh = { refuses: false };
  const edits = [];
  const run = async (cmd, argv) => {
    const edit = issueEdit(argv);
    if (edit) {
      if (gh.refuses) return { status: 1, stdout: '', stderr: 'HTTP 502' };
      edits.push(edit);
      if (edit[0] === 'close') issues[edit[1]] = { ...issues[edit[1]], state: 'CLOSED' };
    }
    if (argv[1] === 'view') return { status: 0, stdout: JSON.stringify({ state: 'OPEN', assignees: [{ login: 'me' }], ...issues[argv[2]] }) };
    return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'me\n' : '' };
  };
  const item = (id) => JSON.parse(fs.readFileSync(data('items.json'), 'utf8')).items.find((it) => it.id === id);
  const thread = (id) => { try { return fs.readFileSync(data('threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
  return {
    site, data, gh, edits, issues, item, settings,
    lane: async (id) => (await shownCard(site, `t/${id}`)).lane,
    texts: (id) => thread(id).filter((m) => m.line || m.kind === 'move').map((m) => m.line ?? m.text),
    close: (id) => setItem(site, `t/${id}`, { done: true, force: true, text: 'Landed.' }, { run }),
    // The owner's Done, as recordOwnerTap closes it, with this gh.
    tapDone: (id) => setItem(site, `t/${id}`, { done: true, force: true, ownerDone: true, ownerClosed: true, text: 'Marked done', who: 'love', command: 'done' }, { run }),
    check: async () => { const failed = []; await runTicketRetries([{ dir: site, route: 'shop', files: [] }], failed, { run }); return failed; },
  };
}
const BACK = 'Moved to In Review: every task it split into is done, and your Done closes its ticket';

test("with Close off, a split's last slice brings its Parent back to In Review once, its ticket untouched, and the owner's Done closes it", async () => {
  const b = board([parent, slice('S1', done), slice('S2', open), { id: 'W1', title: 'feat: waiter', lane: 'todo', phase: 'backlog', deps: ['A1'] }]);
  await b.close('S2');
  assert.deepEqual([b.item('A1').lane, await b.lane('A1'), b.edits, b.texts('A1')], ['review', 'review', [], [BACK]]);
  const card = await shownCard(b.site, 't/A1');
  assert.deepEqual([card.waitsOn, card.finished], ['owner', true], "it waits on the owner's Done and blocks no task");
  assert.equal((await shownCard(b.site, 't/W1')).blocked, false);
  // A slice reopened and closed again, and the hub's check, add nothing.
  await recordOwnerTap(b.site, 'card-reopen', { key: 't/S2' });
  await b.close('S2');
  assert.deepEqual(await b.check(), []);
  assert.deepEqual([b.texts('A1'), b.edits], [[BACK], []]);
  await b.tapDone('A1');
  assert.deepEqual([b.item('A1').lane, b.edits], ['done', [['close', 10, 'COMPLETED']]]);
  // Its ticket is closed now, so a slice closed again leaves it Done.
  await recordOwnerTap(b.site, 'card-reopen', { key: 't/S2' });
  await b.close('S2');
  assert.equal(b.item('A1').lane, 'done');
});

test('with Close off, a slice still reopened keeps its Parent Done', async () => {
  const b = board([parent, slice('S1', done), slice('S2', open)]);
  await recordOwnerTap(b.site, 'card-reopen', { key: 't/S1' });
  await b.close('S2');
  assert.equal(b.item('A1').lane, 'done');
  await b.close('S1');
  assert.equal(b.item('A1').lane, 'review');
});

for (const [name, item, issues] of /** @type {[string, any, any][]} */ ([
  ['with no ticket', { ...parent, ticket: undefined }, {}],
  ['whose ticket is closed already', parent, { 10: { state: 'CLOSED' } }],
  ["whose ticket is someone else's, which Done would leave open", { ...parent, ticket_created: undefined }, { 10: { assignees: [{ login: 'them' }] } }],
])) {
  test(`with Close off, a Parent ${name} stays Done`, async () => {
    const b = board([item, slice('S1', open)], { issues });
    await b.close('S1');
    assert.deepEqual([b.item('A1').lane, b.texts('A1'), b.edits, await b.check()], ['done', [], [], []]);
  });
}

test("with Close off, a pulled Parent's Done closes its issue as completed, not as won't do", async () => {
  const b = board([{ ...parent, ticket_created: undefined, ticket_pulled: true }, slice('S1', open)]);
  await b.close('S1');
  await b.tapDone('A1');
  assert.deepEqual(b.edits, [['close', 10, 'COMPLETED']]);
});

for (const close of [true, false]) {
  test(`with Close ${close ? 'on' : 'off'}, a Parent that is itself a slice ${close ? "closes its own Parent's ticket too" : "is open for its own Parent until the owner's Done"}`, async () => {
    const b = board([parent, slice('B1', { ...done, ticket: '#11', ticket_created: true }), { ...slice('C1', open), parent: 't/B1' }], { close });
    await b.close('C1');
    if (close) return assert.deepEqual(b.edits.map(([, n]) => n), [11, 10]);
    assert.deepEqual([b.item('B1').lane, b.item('A1').lane], ['review', 'done']);
    await b.tapDone('B1');
    assert.deepEqual([b.item('A1').lane, b.edits.map(([, n]) => n)], ['review', [11]]);
    await b.tapDone('A1');
    assert.deepEqual(b.edits.map(([, n]) => n), [11, 10]);
  });
}

test("with Close on, a ticket the tracker won't close closes on a later check, with one line for the refusal", async () => {
  const b = board([parent, slice('S1', open)], { close: true });
  b.gh.refuses = true;
  await b.close('S1');
  await b.check();
  await b.check();
  assert.deepEqual([b.item('A1').lane, b.texts('A1'), b.edits], ['done', ['ticket-failed'], []]);
  b.gh.refuses = false;
  await b.check();
  await b.check();
  assert.deepEqual([b.texts('A1'), b.edits.length], [['ticket-failed', 'ticket-closed'], 1]);
});

test('a close a failed read stopped, or the tracker refused, ends as the Close switch says at the check', async () => {
  const b = board([parent, slice('S1', open)], { close: true });
  b.gh.refuses = true;
  await b.close('S1');
  b.settings(false);
  await unreadable(b.data('items.json'), async () => assert.equal((await b.check()).length, 1));
  await b.check();
  assert.deepEqual([b.item('A1').lane, b.texts('A1'), b.edits], ['review', ['ticket-failed', BACK], []]);
  await b.check();
  assert.deepEqual(b.texts('A1'), ['ticket-failed', BACK]);
});
