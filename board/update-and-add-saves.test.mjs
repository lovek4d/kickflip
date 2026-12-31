// Updating a task (setItem) and adding one (addItem, fileAsk) each save once, in an edit that checks what the command
// relied on against the task as it is
// ([Adding and updating a task saves once](../docs/adr/2026-12-22-1440-adding-and-updating-a-task-saves-once.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { atOnce } from '../shared/test-helpers.mjs';
import { at, onHome, question, read, site, STARTED, threadOf, write } from './board-fixture.mjs';
import { fileAsk } from './asks.mjs';
import { addItem, recordOwnerTap, setItem } from './cards.mjs';
import { closeCard } from './close.mjs';
import { editItem } from './edit-item.mjs';
import { planAgain } from './questions.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

const TS = '2026-12-22T10:00:00.000Z';
const KEY = 'w/A1';
const orch = () => site('orch');
const file = () => at('waves', 'w', 'wave.json');
const stored = (id = 'A1') => read(file()).items.find((it) => it.id === id);
const seed = (fields = {}, ...others) => write(file(), { title: 'W', repo: 'o/r', items: [{ id: 'A1', title: 'feat: one', lane: 'todo', ...fields }, ...others.map((id) => ({ id, title: `feat: ${id}`, lane: 'todo' }))] });
const owner = (...items) => write(site('orch', 'data', 'owner.json'), { topics: [], items });
const onGitHub = () => write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), tickets: { source: 'github' } });
const thread = () => (fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')) ? threadOf() : []);
const staged = { phase: 'staging', staged_at: TS, size: 'small', plan: 'a1.md' };
const notes = () => write(at('waves', 'w', 'a1.md'), '# A1\n');

// gh, whose issue create runs meanwhile first: what happens to the task while its update waits on GitHub.
const gitHub = (meanwhile = async () => {}) => ({
  run: async (cmd, argv) => {
    if (argv[1] !== 'create') return { status: 1, stderr: `no fake for ${cmd} ${argv.join(' ')}` };
    await meanwhile();
    return { status: 0, stdout: 'https://github.com/o/r/issues/7\n' };
  },
});

// How many times the item file has been saved, each save a rename onto it.
function savesOf(t) {
  const rename = t.mock.method(fs.promises, 'rename');
  const target = fs.realpathSync(file());
  return () => rename.mock.calls.filter((c) => c.arguments[1] === target).length;
}

// The task as another save left it while the update waited for the lock.
const waited = (changes, fields, ...others) => atOnce(file(), [() => setItem(orch(), KEY, changes)], () => seed(fields, ...others));

test('two updates to different parts of one task at once both stay', async (t) => {
  onHome(t);
  seed();
  await atOnce(file(), [
    () => setItem(orch(), KEY, { title: 'feat: renamed' }),
    () => setItem(orch(), KEY, { next: 'Look at it' }),
    () => setItem(orch(), KEY, { size: 'small' }),
    () => recordOwnerTap(orch(), 'card-hold', { key: KEY, hold: true }),
  ]);
  const { title, next, size, held } = stored();
  assert.deepEqual([title, next, size, held], ['feat: renamed', 'Look at it', 'small', true]);
});

test('blockers added at once all stay, and one taken off meanwhile stays off', async (t) => {
  onHome(t);
  seed({ deps: ['B1'] }, 'B1', 'B2', 'B3');
  const tap = (dep, on) => () => recordOwnerTap(orch(), 'card-block', { key: KEY, dep, on });
  await atOnce(file(), [tap('w/B2', true), tap('w/B3', true), tap('w/B1', false)]);
  assert.deepEqual([...stored().deps].sort(), ['B2', 'B3']);
});

test('--blocked-by keeps a blocker added while it waited', async (t) => {
  onHome(t);
  seed({ deps: ['B1'] }, 'B1', 'B2', 'B3');
  await waited({ deps: 'B2' }, { deps: ['B1', 'B3'] }, 'B1', 'B2', 'B3');
  assert.deepEqual(stored().deps, ['B2', 'B3']);
});

test('a task closed while its update waits on GitHub stays closed, with the update on it', async (t) => {
  onHome(t);
  onGitHub();
  seed({ phase: 'backlog' });
  await setItem(orch(), KEY, { newTicket: true }, gitHub(() => editItem(orch(), KEY, (item) => { Object.assign(item, { lane: 'done', phase: 'closed', closed_at: TS }); })));
  const { lane, phase, closed_at, ticket, ticket_created } = stored();
  assert.deepEqual([lane, phase, closed_at, ticket, ticket_created], ['done', 'closed', TS, '#7', true]);
});

test('a task cancelled while its ready mark waits on GitHub stays cancelled, and the refusal names the ticket made', async (t) => {
  onHome(t);
  onGitHub();
  notes();
  seed(staged);
  await assert.rejects(
    setItem(orch(), KEY, { phase: 'ready', text: 'Checked.' }, gitHub(() => recordOwnerTap(orch(), 'card-cancel', { key: KEY }))),
    (/** @type {any} */ e) => {
      assert.equal(e.message, "w/A1 reads backlog now, not staging: the owner's Cancel or another change came in while it was being marked ready, so it stays as it is. Its ticket #7 was already made and stays: link it with item set w/A1 --ticket #7");
      return true;
    },
  );
  assert.deepEqual([stored().phase, stored().ready_at, stored().ticket], ['backlog', undefined, undefined]);
  assert.deepEqual(thread().map((m) => m.command), ['cancelled']);
});

test('an update refused on the task as first read makes no ticket', async (t) => {
  onHome(t);
  onGitHub();
  seed({ ...staged, size: undefined });
  let made = 0;
  await assert.rejects(setItem(orch(), KEY, { phase: 'ready', text: 'Checked.' }, gitHub(async () => { made += 1; })), /^Error: w\/A1 has no size; |w\/A1 has no size; /);
  assert.equal(made, 0);
});

test('a ready mark refuses a task asked a question while it waited', async (t) => {
  onHome(t);
  notes();
  seed(staged);
  owner();
  await assert.rejects(atOnce(file(), [() => setItem(orch(), KEY, { phase: 'ready', text: 'Checked.' })], () => owner(question('q1', { asked_at: TS }))),
    /w\/A1 has an open question q1; it is ready once the owner has answered it/);
  assert.equal(stored().phase, 'staging');
});

test('an agent\'s close refuses a task asked a question while it waited', async (t) => {
  onHome(t);
  seed();
  owner();
  await assert.rejects(atOnce(file(), [() => closeCard(orch(), KEY, 'land', { text: 'Finished.' })], () => owner(question('q1', { asked_at: TS }))), /w\/A1 has an open question q1 with no answer yet/);
  assert.equal(stored().lane, 'todo');
});

for (const [name, changes] of Object.entries({ "a build's start": { start: true }, 'a verified build': { mergeReady: { branch: 'b' } }, 'a build with nothing to land': { nothingLanded: true, clearNext: true }, 'a Next': { next: 'Look' } })) {
  test(`${name} leaves a task closed meanwhile Done`, async (t) => {
    onHome(t);
    seed({ phase: 'ready' });
    const closed = { lane: 'done', phase: 'closed', closed_at: TS };
    await assert.rejects(waited(changes, closed), /w\/A1 was closed while this ran, so it stays Done/);
    assert.deepEqual(stored(), { id: 'A1', title: 'feat: one', ...closed, ...STARTED });
  });
}

test("a build's start leaves a task cancelled meanwhile in its conversation", async (t) => {
  onHome(t);
  seed({ phase: 'ready' });
  await assert.rejects(waited({ start: true }, { phase: 'backlog' }), /w\/A1 reads backlog now, not ready/);
  assert.deepEqual([stored().lane, stored().phase], ['todo', 'backlog']);
});

test("a build's start refuses a blocker added meanwhile", async (t) => {
  onHome(t);
  seed({ phase: 'ready' }, 'B1');
  await assert.rejects(waited({ start: true }, { phase: 'ready', deps: ['B1'] }, 'B1'), /w\/A1 is blocked by w\/B1; start it once that is done/);
  assert.equal(stored().lane, 'todo');
});

test("a phase set leaves a task the owner staged meanwhile staged", async (t) => {
  onHome(t);
  seed({ phase: 'discussing' });
  await assert.rejects(waited({ phase: 'discussing' }, { phase: 'staging', staged_at: TS }), /w\/A1 reads staging now, not discussing/);
  assert.deepEqual([stored().phase, stored().briefs], ['staging', undefined]);
});

test("a grill's request talks its task over and owes its brief in the same save", async (t) => {
  onHome(t);
  seed({ phase: 'backlog' });
  const saves = savesOf(t);
  await planAgain(orch(), KEY, 'grill');
  assert.deepEqual([stored().phase, stored().briefs.map((b) => b.kind)], ['discussing', ['grill']]);
  assert.equal(saves(), 1);
});

test('a task added as others change its file keeps every one', async (t) => {
  onHome(t);
  seed();
  const add = (title) => () => addItem(orch(), 'w', { title, phase: 'discussing', notes: 'Words.' });
  await atOnce(file(), [add('feat: two'), () => editItem(orch(), KEY, (item) => { item.size = 'small'; })]);
  await Promise.all([add('feat: three')(), add('feat: four')(), add('feat: five')()]);
  assert.equal(stored().size, 'small');
  assert.deepEqual(read(file()).items.map((it) => it.title).sort(), ['feat: five', 'feat: four', 'feat: one', 'feat: three', 'feat: two']);
  assert.deepEqual(read(file()).items.slice(1).map((it) => it.id), ['T-1', 'T-2', 'T-3', 'T-4']);
});

test('asks filed at once are each a task', async (t) => {
  onHome(t);
  seed();
  const ids = ['e1', 'e2', 'e3'];
  write(site('orch', 'data', 'events.jsonl'), ids.map((id) => JSON.stringify({ id, ts: TS, kind: 'ask', data: { text: `Ask ${id}` } }) + '\n').join(''));
  await Promise.all([...ids.map((id) => fileAsk(orch(), id)), editItem(orch(), KEY, (item) => { item.size = 'small'; })]);
  assert.deepEqual(read(file()).items.slice(1).map((it) => it.from_ask).sort(), ids);
  assert.equal(stored().size, 'small');
});

test('a task added under a name taken while it waited is refused, and leaves no notes', async (t) => {
  onHome(t);
  seed();
  await assert.rejects(atOnce(file(), [() => addItem(orch(), 'w/B1', { title: 'feat: two', phase: 'discussing', notes: 'Words.' })], () => seed({}, 'B1')), /item file "w" already has an item "B1"/);
  assert.deepEqual(read(file()).items.map((it) => it.title), ['feat: one', 'feat: B1']);
  assert.equal(fs.existsSync(at('waves', 'w', 'b1-notes.md')), false);
});

test('a staged split is saved once, whole, before its lines', async (t) => {
  onHome(t);
  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_start: true });
  seed(staged);
  const saves = savesOf(t);
  const { key } = await addItem(orch(), 'w', { title: 'feat: slice', notes: 'Slice.', parent: KEY, split: true, phase: 'staging', intake: true, filed: true });
  assert.equal(saves(), 1);
  const slice = stored(key.split('/')[1]);
  const lines = threadOf(slice.id);
  assert.deepEqual(lines.map((m) => m.command), ['created-from', 'staged']);
  assert.deepEqual([lines.at(-1).ts, slice.staged_at], [slice.created, slice.created]);
});
