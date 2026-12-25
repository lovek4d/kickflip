// [A split only splits, and each switch does its own half](../docs/adr/2026-12-25-0240-a-split-only-splits-and-each-switch-does-its-own-half.md):
// once every slice of a Parent in Done is closed, its ticket closes with the Close switch on; with it off nothing moves,
// since the owner's Done closes a Parent and its ticket together.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { recordOwnerTap } from './cards.mjs';
import { closeCard } from './close.mjs';
import { runTicketRetries } from '../hub/ticket-retry.mjs';
import { issueEdit, issueEditRun } from '../shared/fake-gh.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

const at = '2026-12-01T10:00:00.000Z';
const done = { lane: 'done', phase: 'closed', closed_at: at, lane_at: at };
const open = { lane: 'review', lane_at: at, nothing_landed_at: at };
const parent = { id: 'A1', title: 'feat: whole', ticket: '#10', ticket_created: true, ...done };
const slice = (id, more) => ({ id, title: `feat: ${id}`, split: true, parent: 't/A1', ...more });

// A board over items, its issues open and mine, with a gh that refuses each close while gh.refuses.
function board(items, { close = false } = {}) {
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
    }
    const closed = edits.some(([kind, n]) => kind === 'close' && String(n) === argv[2]);
    if (argv[1] === 'view') return { status: 0, stdout: JSON.stringify({ state: closed ? 'CLOSED' : 'OPEN', assignees: [{ login: 'me' }] }) };
    return issueEditRun(argv) ?? { status: 0, stdout: argv[0] === 'api' ? 'me\n' : '' };
  };
  const item = (id) => JSON.parse(fs.readFileSync(data('items.json'), 'utf8')).items.find((it) => it.id === id);
  const thread = (id) => { try { return fs.readFileSync(data('threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
  return {
    site, data, gh, edits, item, settings,
    texts: (id) => thread(id).filter((m) => m.line || m.kind === 'move').map((m) => m.line ?? m.text),
    close: (id) => closeCard(site, `t/${id}`, 'land', { text: 'Landed.' }, { run }),
    check: async () => { const failed = []; await runTicketRetries([{ dir: site, route: 'shop', files: [] }], failed, { run }); return failed; },
  };
}

test("with Close off, a split's last slice moves neither its Parent nor its ticket", async () => {
  const b = board([parent, slice('S1', done), slice('S2', open)]);
  await b.close('S2');
  assert.deepEqual([b.item('A1').lane, b.texts('A1'), b.edits, await b.check()], ['done', [], [], []]);
});

test('with Close on, a slice still reopened keeps its Parent\'s ticket open', async () => {
  const b = board([parent, slice('S1', done), slice('S2', open)], { close: true });
  await recordOwnerTap(b.site, 'card-reopen', { key: 't/S1' });
  await b.close('S2');
  assert.deepEqual(b.edits, []);
  await b.close('S1');
  assert.deepEqual(b.edits, [['close', 10, 'COMPLETED']]);
});

test("with Close on, a Parent that is itself a slice closes its own Parent's ticket too", async () => {
  const b = board([parent, slice('B1', { ...done, ticket: '#11', ticket_created: true }), { ...slice('C1', open), parent: 't/B1' }], { close: true });
  await b.close('C1');
  assert.deepEqual(b.edits.map(([, n]) => n), [11, 10]);
});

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

test('a close a failed read stopped, or the tracker refused, is dropped at the check once the Close switch is off', async () => {
  const b = board([parent, slice('S1', open)], { close: true });
  b.gh.refuses = true;
  await b.close('S1');
  b.settings(false);
  await unreadable(b.data('items.json'), async () => assert.equal((await b.check()).length, 1));
  b.gh.refuses = false;
  await b.check();
  assert.deepEqual([b.item('A1').lane, b.texts('A1'), b.edits], ['done', ['ticket-failed'], []]);
  assert.deepEqual(JSON.parse(fs.readFileSync(b.data('split-closes.json'), 'utf8')), {});
});
