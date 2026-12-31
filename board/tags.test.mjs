// docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: a card carries several tags in its item file, set with
// item set --tag/--untag or the owner's Tags row (a card-tag tap), each change a line in its thread. Tags stay on
// the board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { site, lines, read, write, board, STARTED } from './board-fixture.mjs';
import { tapPlan, buildBoard, orchestratorWaits, threadOf, DONE_FIELDS } from './domain.mjs';
import { tagName, retagged, archiveTag, readArchivedTags, recordOwnerTap } from './cards.mjs';

const items = () => read(site('audit', 'data', 'items.json')).items;
const item = (id) => items().find((it) => it.id === id);
const thread = (id) => {
  const file = site('audit', 'data', 'threads', `audit__${id}.jsonl`);
  return fs.existsSync(file) ? lines(file) : [];
};
const card = (id, extra = {}) => {
  const file = site('audit', 'data', 'items.json');
  write(file, { ...read(file), items: [...read(file).items, { id, title: `feat: ${id}`, lane: 'todo', phase: 'discussing', ...extra }] });
};
const set = (id, ...args) => board('item', 'set', `audit/${id}`, '--site', 'audit', ...args);

test('a tag name is trimmed with its spaces collapsed; an empty one, one with a comma or one past 48 characters is refused', () => {
  assert.equal(tagName('  dark   mode '), 'dark mode');
  assert.throws(() => tagName('  '), /a tag needs a name/);
  assert.throws(() => tagName('a,b'), /a tag takes no comma/);
  assert.equal(tagName('x'.repeat(48)), 'x'.repeat(48));
  assert.throws(() => tagName('x'.repeat(49)), /48 characters at most/);
});

test('retagged adds tags a card lacks and drops the ones named, matching a tag whatever its case, in the order added', () => {
  assert.deepEqual(retagged([], { add: ['phone', 'perf'] }), ['phone', 'perf']);
  assert.deepEqual(retagged(['phone'], { add: ['Phone', 'sidebar'] }), ['phone', 'sidebar'], 'a tag differing only in case is the same tag');
  assert.deepEqual(retagged(['phone', 'perf'], { drop: ['PERF', 'docs'] }), ['phone']);
  assert.deepEqual(retagged(undefined, {}), []);
});

test('item set --tag adds tags to a card and --untag takes them off, each with a Tagged or Untagged line in its thread', async () => {
  card('G1');
  const r = await set('G1', '--tag', 'phone, perf');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(item('G1').tags, ['phone', 'perf']);
  assert.deepEqual(thread('G1').filter((m) => m.command === 'tagged').map((m) => m.text), ['Tagged phone', 'Tagged perf']);
  assert.equal((await set('G1', '--untag', 'phone', '--tag', 'sidebar')).code, 0);
  assert.deepEqual(item('G1').tags, ['perf', 'sidebar']);
  assert.deepEqual(thread('G1').filter((m) => m.command === 'untagged').map((m) => m.text), ['Untagged phone']);
  // The last tag off leaves no tags field.
  assert.equal((await set('G1', '--untag', 'perf,sidebar')).code, 0);
  assert.equal('tags' in item('G1'), false);
});

test('item set --tag works on a Done card, refuses a bad name or a change that changes nothing, and goes with other flags', async () => {
  card('D1', { lane: 'done', closed_at: '2026-11-20T00:00:00.000Z' });
  assert.equal((await set('D1', '--tag', 'legacy')).code, 0);
  assert.deepEqual(item('D1').tags, ['legacy']);
  const same = await set('D1', '--tag', 'Legacy');
  assert.notEqual(same.code, 0);
  assert.match(same.err, /already carries every tag named/);
  const none = await set('D1', '--untag', 'docs');
  assert.notEqual(none.code, 0);
  assert.match(none.err, /carries none of the tags named/);
  assert.match((await set('D1', '--tag', 'x'.repeat(49))).err, /48 characters at most/);
  card('G2');
  const both = await set('G2', '--tag', 'phone', '--title', 'feat: renamed');
  assert.equal(both.code, 0, both.err);
  assert.deepEqual([item('G2').tags, item('G2').title], [['phone'], 'feat: renamed']);
});

test("the owner's card-tag tap is written to the item file with no event, refused with why when it changes nothing", () => {
  const tapCard = { key: 'w/A1', ref: '#1', kind: 'work', lane: 'done', tags: ['phone'] };
  assert.deepEqual(tapPlan(tapCard, 'card-tag', { key: 'w/A1', tag: 'perf', on: true }), [{ do: 'record', nothing: '#1 already carries the tag perf, so nothing changed.', stops: false }]);
  assert.deepEqual(tapPlan(tapCard, 'card-tag', { key: 'w/A1', tag: 'perf', on: false }), [{ do: 'record', nothing: '#1 doesn’t carry the tag perf, so nothing changed.', stops: false }]);
});

test("a built card carries its item file's tags, a Done one included, and none as an empty list", () => {
  const built = buildBoard({ fromWaves: false, files: [{ slug: 's', itemFile: { items: [
    { id: 'S1', title: 'One', tags: ['phone', 'perf'] }, { id: 'S2', title: 'Two' }] } }] });
  assert.deepEqual(built.items.map((i) => i.tags), [['phone', 'perf'], []]);
  assert.ok(DONE_FIELDS.includes('tags'), 'a slimmed Done card keeps its tags');
});

// docs/adr/2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md
test("archiving a tag writes the board's data/tags.json whatever the tag's case, restoring takes it out, and a change that changes nothing is false", async () => {
  const dir = site('audit');
  assert.deepEqual(await readArchivedTags(dir), []);
  assert.equal(await archiveTag(dir, ' Phone ', true), true);
  assert.equal(await archiveTag(dir, 'phone', true), false, 'the same tag in any case is archived already');
  assert.deepEqual(read(site('audit', 'data', 'tags.json')), { archived: ['Phone'] });
  assert.equal(await archiveTag(dir, 'perf', false), false);
  assert.equal(await archiveTag(dir, 'PHONE', false), true);
  assert.deepEqual(await readArchivedTags(dir), []);
  assert.throws(() => archiveTag(dir, 'a,b', true), /takes no comma/);
});

test("a tag-archive tap is written to data/tags.json with no event, refused with why when it changes nothing", () => {
  const tapCard = { key: 'w/A1', ref: '#1', kind: 'work', lane: 'done' };
  assert.deepEqual(tapPlan(tapCard, 'tag-archive', { key: 'w/A1', tag: 'perf', on: true }), [{ do: 'record', nothing: 'The tag perf is already archived, so nothing changed.', stops: false }]);
  assert.deepEqual(tapPlan(tapCard, 'tag-archive', { key: 'w/A1', tag: 'perf', on: false }), [{ do: 'record', nothing: 'The tag perf is already restored, so nothing changed.', stops: false }]);
});

test("a built board lists its archived tags and each card its own tags that are archived, a Done card's too", () => {
  const built = buildBoard({ fromWaves: false, archivedTags: ['Perf'], files: [{ slug: 's', itemFile: { items: [
    { id: 'S1', title: 'One', tags: ['phone', 'perf'] }, { id: 'S2', title: 'Two' }] } }] });
  assert.deepEqual(built.archivedTags, ['Perf']);
  assert.deepEqual(built.items.map((i) => i.archivedTags), [['perf'], []]);
  assert.ok(DONE_FIELDS.includes('archivedTags'));
  assert.deepEqual(buildBoard({ fromWaves: false, files: [] }).archivedTags, []);
});

// docs/adr/2026-12-02-0800-a-tag-archive-tap-records-its-send-id-in-the-thread-of-the-card-it-came-from.md
test("a tag-archive tap writes an Archived tag or Restored tag line in the thread of the card it came from, carrying its sendId", async () => {
  card('G9', { tags: ['phone'] });
  assert.ok(await recordOwnerTap(site('audit'), 'tag-archive', { key: 'audit/G9', tag: 'Phone', on: true, sendId: 's-arch' }));
  assert.equal(await recordOwnerTap(site('audit'), 'tag-archive', { key: 'audit/G9', tag: 'phone', on: true, sendId: 's-again' }), false);
  assert.ok(await recordOwnerTap(site('audit'), 'tag-archive', { key: 'audit/G9', tag: 'phone', on: false, sendId: 's-rest' }));
  assert.deepEqual(thread('G9').filter((m) => m.command?.startsWith('tag-')).map((m) => [m.who, m.command, m.text, m.sendId]),
    [['love', 'tag-archived', 'Archived tag Phone', 's-arch'], ['love', 'tag-restored', 'Restored tag phone', 's-rest']]);
});

// docs/adr/2026-12-05-0214-triage-tags-a-new-task-only-with-a-live-tag-that-obviously-fits.md: the intake wait lists the board's live tags with cards that
// carry each, item triage and item add put on only those, and the orchestrator's Tagged line says so.
const intakeNext = (tagged, { archivedTags = [], data = {} } = /** @type {any} */ ({})) => orchestratorWaits(buildBoard({
  now: Date.parse('2026-11-15T07:01:00Z'), events: [{ id: 'a1', ts: '2026-11-15T07:00:00Z', kind: 'ask', data: { text: 'Fix the header', ...data } }], prs: {}, owner: {}, archivedTags,
  files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'T-1', title: 'Fix the header', created: '2026-11-15T07:00:01Z', lane: 'todo', from_ask: 'a1', ...(data.quick ? STARTED : {}) }, ...tagged] } }],
})).find((w) => w.kind === 'intake').next;
const carrier = (id, tags, extra = {}) => ({ id, title: `feat: ${id}`, lane: 'todo', phase: 'discussing', tags, ...extra });

test("a New task's intake wait lists the live tags, most carried first, each with the titles of a few cards that carry it", () => {
  const next = intakeNext([
    carrier('T-2', ['perf']),
    carrier('T-3', ['Phone', 'old'], { lane: 'done', closed_at: '2026-11-10T00:00:00Z' }),
    ...['T-4', 'T-5', 'T-6'].map((id) => carrier(id, ['phone'])),
  ], { archivedTags: ['Old'] });
  assert.match(next, / Tags \(add --tag <name>, repeatable, only when one obviously fits a tag the owner made; most tasks get none\): "phone" \(on "feat: T-4", "feat: T-5", "feat: T-6"\); "perf" \(on "feat: T-2"\)\.$/);
  assert.doesNotMatch(next, /"old"/, 'an archived tag is never listed');
  assert.match(intakeNext([carrier('T-2', ['perf'])], { data: { quick: true } }), /the owner tapped Start.* Tags \(add --tag/, "a Start ask's triage lists them too");
});

test('an intake wait on a board with no live tag says nothing about tags', () => {
  assert.doesNotMatch(intakeNext([carrier('T-2', ['old'])], { archivedTags: ['old'] }), /Tags \(|--tag/);
  assert.doesNotMatch(intakeNext([]), /Tags \(|--tag/);
});

const askEvent = async (id) => {
  fs.appendFileSync(site('audit', 'data', 'events.jsonl'), `${JSON.stringify({ id, ts: '2026-11-15T07:00:00Z', kind: 'ask', data: { text: 'Fix the header' } })}\n`);
  return (await import('./store.mjs')).fileAsk(site('audit'), id);
};
const triage = (key, ...args) => board('item', 'triage', key, '--title', 'fix(board): the header', '--phase', 'discussing', '--summary', 'The header.', '--site', 'audit', ...args);
const tagLines = (key) => thread(key.split('/')[1]).filter((m) => m.command === 'tagged').map((m) => [m.who, m.text]);

test("item triage --tag puts the board's own tags on the task, spelled as the board has them, each a Tagged line", async () => {
  card('C1', { tags: ['Triage Phone'] });
  card('C2', { tags: ['triage perf'] });
  const key = await askEvent('tg1');
  const r = await triage(key, '--tag', 'triage phone', '--tag', 'triage perf');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(item(key.split('/')[1]).tags, ['Triage Phone', 'triage perf']);
  assert.deepEqual(tagLines(key), [['claude', 'Tagged Triage Phone'], ['claude', 'Tagged triage perf']]);
});

test('item triage --tag refuses a tag no card carries and an archived one, leaving the task New', async () => {
  card('C3', { tags: ['triage shelved'] });
  await archiveTag(site('audit'), 'triage shelved', true);
  const key = await askEvent('tg2');
  for (const name of ['triage invented', 'triage shelved']) {
    const r = await triage(key, '--tag', name);
    assert.notEqual(r.code, 0);
    assert.match(r.err, new RegExp(`"${name}" is no live tag on this board`));
  }
  const t = item(key.split('/')[1]);
  assert.deepEqual([t.phase, t.tags, t.title], [undefined, undefined, 'Fix the header']);
  const folded = await board('item', 'triage', key, '--fold-into', 'audit/C3', '--tag', 'triage shelved', '--site', 'audit');
  assert.match(folded.err, /--fold-into closes the task into another; it takes only --text/);
});

test('item add --tag files a task with live tags, refuses any other, and goes with no --ask', async () => {
  card('C4', { tags: ['add phone'] });
  const add = (...args) => board('item', 'add', 'audit', '--title', 'fix(board): filed', '--notes', 'Notes.', '--parent', 'audit/C4', '--phase', 'discussing', '--text', 'Filed.', '--site', 'audit', ...args);
  const refused = await add('--tag', 'add invented');
  assert.match(refused.err, /"add invented" is no live tag on this board/);
  const before = items().length;
  const r = await add('--tag', 'Add Phone');
  assert.equal(r.code, 0, r.err);
  assert.equal(items().length, before + 1);
  const filed = items().at(-1);
  assert.deepEqual(filed.tags, ['add phone']);
  assert.deepEqual(tagLines(`audit/${filed.id}`), [['claude', 'Tagged add phone']]);
  const asked = await board('item', 'add', 'audit', '--ask', 'Do it', '--by', 'builder', '--parent', 'audit/C4', '--tag', 'add phone', '--site', 'audit');
  assert.match(asked.err, /drop --tag/);
});

test("a Tagged line the orchestrator wrote reads by Orchestrator; the owner's and an Untagged line don't", () => {
  const line = (who, command, ts) => ({ ts, who, command, text: `${command} phone` });
  const msgs = threadOf('w/A1', { lines: [line('claude', 'tagged', '2026-11-15T07:00:00Z'), line('love', 'tagged', '2026-11-15T07:01:00Z'), line('claude', 'untagged', '2026-11-15T07:02:00Z')] });
  assert.deepEqual(msgs.map((m) => m.by), ['Orchestrator', undefined, undefined]);
});
