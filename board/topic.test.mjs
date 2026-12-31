// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
// docs/adr/2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md
// The orchestrator has at most one topic, the card it works on: its commands on a card take it, its answer there releases
// it (unless --keep), a command that would take another card first is refused, and only the topic reads thinking….
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { at as at_, boardTurn, home, lines, question, read, site, write } from './board-fixture.mjs';
import { ORCHESTRATOR, asActor } from './actor.mjs';
import { topicAfter, unansweredTopic } from './topic.mjs';
import { buildBoard, withHub as hubOf, footerOf } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';
// withHub's JSDoc names only now of its options.
const withHub = (built, /** @type {any} */ hub) => hubOf(built, hub);

const topicFile = () => site('orch', 'data', 'topic.json');
const topic = () => (fs.existsSync(topicFile()) ? JSON.parse(fs.readFileSync(topicFile(), 'utf8')) : {});
const ok = async (...args) => { const r = await boardTurn([...args, '--site', 'orch']); assert.equal(r.code, 0, r.err); return r; };
const PLANNER = { KICKFLIP_ACTOR: JSON.stringify({ role: 'planner', run: { key: 'w/A1', agent: 'grill', label: 'Grill planner' } }) };

const refused = async (...args) => { const r = await boardTurn([...args, '--site', 'orch']); assert.equal(r.code, 1, r.out); return r.err; };
const tagsOf = (id) => read(at_('waves', 'w', 'wave.json')).items.find((i) => i.id === id).tags;
const changeCard = (id, fields) => { const file = at_('waves', 'w', 'wave.json'); const wave = read(file); Object.assign(wave.items.find((i) => i.id === id), fields); write(file, wave); };

test("the orchestrator's command on a card takes it, and one that would take another is refused until this one is answered", async () => {
  const before = new Date().toISOString();
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  assert.equal(topic().key, 'w/A1');
  assert.ok(topic().since >= before);
  const since = topic().since;
  await ok('item', 'set', 'w/A1', '--untag', 'ui');
  assert.deepEqual(topic(), { key: 'w/A1', since }, 'taking the topic again keeps its since');

  const said = await refused('item', 'set', 'w/ENG-1', '--tag', 'ui');
  assert.match(said, /A1 has no answer yet.*thread w\/A1 --text/s);
  assert.equal(tagsOf('ENG-1'), undefined, 'the refused command wrote nothing');
  await refused('inbox', 'read', 'w/ENG-1');
  await refused('thread', 'w/ENG-1', '--text', 'Still on it.', '--keep');
  assert.deepEqual(topic(), { key: 'w/A1', since });

  await ok('thread', 'w/A1', '--text', 'Checking ENG-1 first, back after.');
  await ok('item', 'set', 'w/ENG-1', '--tag', 'ui');
  assert.equal(topic().key, 'w/ENG-1', 'answered, so the new card is taken');
});

test('a topic held with --keep stays while other commands act, and its next words from the owner owe an answer again', async () => {
  await ok('thread', 'w/A1', '--text', 'Waiting on a test, more after.', '--keep');
  const { key, kept } = topic();
  assert.deepEqual({ key, kept }, { key: 'w/A1', kept: true });
  await ok('item', 'set', 'w/ENG-1', '--tag', 'ui');
  assert.deepEqual(tagsOf('ENG-1'), ['ui'], 'the other command acts');
  assert.equal(topic().key, 'w/A1', 'without taking its card');
  await ok('inbox', 'read', 'w/A1');
  assert.equal(topic().kept, undefined);
  await refused('item', 'set', 'w/ENG-1', '--untag', 'ui');
  await ok('thread', 'w/A1', '--text', 'Here it is.');
  assert.deepEqual(topic(), {});
});

test('a topic whose card closed under it, or left the board, holds nothing back; one taken once Done still owes its answer', async () => {
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  changeCard('A1', { lane: 'done', closed_at: new Date(Date.now() + 1000).toISOString() });
  await ok('item', 'set', 'w/ENG-1', '--tag', 'ui');
  assert.equal(topic().key, 'w/ENG-1', 'a land closed the topic');
  await ok('thread', 'w/ENG-1', '--text', 'Done.');

  changeCard('A1', { closed_at: '2026-10-23T10:00:00.000Z' });
  write(topicFile(), { key: 'w/A1', since: '2026-10-23T11:00:00.000Z' });
  await refused('item', 'set', 'w/ENG-1', '--untag', 'ui');

  write(topicFile(), { key: 'w/GONE', since: '2026-10-23T11:00:00.000Z' });
  await ok('item', 'set', 'w/ENG-1', '--untag', 'ui');
  assert.equal(topic().key, 'w/ENG-1');
});

test('folding the topic into another task takes that task: the topic is what was sorted', async () => {
  const ask = { id: 'a1', ts: '2026-10-23T10:00:00Z', kind: 'ask', data: { text: 'Fix it' } };
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify(ask) + '\n');
  const file = at_('waves', 'w', 'wave.json');
  const wave = read(file);
  write(file, { ...wave, items: [...wave.items, { id: 'T-1', title: 'Fix it', from_ask: 'a1', created: ask.ts }] });
  await ok('inbox', 'read', 'w/T-1');
  assert.equal(topic().key, 'w/T-1');
  await ok('item', 'triage', 'w/T-1', '--fold-into', 'w/A1');
  assert.equal(topic().key, 'w/A1');
});

test('a brief, a question to the owner and a command that carries words to the thread answer the topic', async () => {
  write(path.join(home, 'notes.md'), 'The plan.');
  await ok('item', 'notes', 'w/A1', '--heading', 'Plan', '--file', path.join(home, 'notes.md'));
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  write(path.join(home, 'q.json'), question('q1'));
  await ok('question', 'add', '--file', path.join(home, 'q.json'));
  assert.deepEqual(topic(), {}, 'a question on it');
  changeCard('A1', { phase: 'staging', size: 'small' });
  await ok('question', 'resolve', 'q1', '--note', 'Settled');
  assert.equal(topic().key, 'w/A1');
  await ok('item', 'set', 'w/A1', '--phase', 'ready', '--text', 'Checked against the board.');
  assert.deepEqual(topic(), {}, 'the ready line says what was checked');
  for (const name of ['item brief', 'builder answer', 'builder defer', 'item reopen', 'item review']) {
    write(topicFile(), { key: 'w/A1', since: '2026-10-23T11:00:00.000Z' });
    await asActor(ORCHESTRATOR, () => topicAfter(site('orch'), name, ['w/A1'], { text: 'Why.' }, ['w/A1']));
    assert.deepEqual(topic(), {}, name);
  }
});

test('its thread line or reply on the topic releases it in the same write, --keep keeps it, and notes alone answer nothing', async () => {
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  await ok('thread', 'w/A1', '--text', 'Still on it.', '--keep');
  assert.equal(topic().key, 'w/A1', '--keep keeps it');
  await ok('thread', 'w/A1', '--text', 'Done.');
  assert.deepEqual(topic(), {}, 'a line releases it');

  await ok('item', 'set', 'w/A1', '--untag', 'ui');
  fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id: 'm1', ts: new Date().toISOString(), kind: 'item-message', data: { key: 'w/A1', text: 'Where is it?' } }) + '\n');
  await ok('reply', 'm1', '--text', 'Here it is.');
  assert.deepEqual(topic(), {}, "a reply to the owner's message on it releases it");

  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  write(path.join(home, 'notes.md'), 'What I found.');
  await ok('item', 'notes', 'w/A1', '--heading', 'Findings', '--file', path.join(home, 'notes.md'));
  assert.equal(topic().key, 'w/A1', 'the owner reads no line for notes, so one is still owed');
  await refused('item', 'set', 'w/ENG-1', '--tag', 'ui');
});

test("a line on another card releases nothing, and someone else's line or a planner's write never touches the topic", async () => {
  write(path.join(home, 'notes.md'), 'The plan.');
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  const held = topic();
  assert.equal((await boardTurn(['thread', 'w/A1', '--site', 'orch', '--text', 'Asked two questions.'], PLANNER)).code, 0);
  assert.deepEqual(topic(), held, "a planner's line keeps the orchestrator's topic");
  assert.equal((await boardTurn(['item', 'notes', 'w/ENG-1', '--site', 'orch', '--heading', 'Plan', '--file', path.join(home, 'notes.md')], PLANNER)).code, 0, "and a planner's command on another card is not refused");
  await ok('thread', 'w/A1', '--who', 'pete', '--via', 'slack', '--text', 'Any news?');
  assert.deepEqual(topic(), held, "a line brought in from someone else keeps it");
  await ok('thread', 'w/ENG-1', '--text', 'Word on ENG-1.');
  assert.deepEqual(topic(), held, 'a line on another card leaves the topic where it is');
});

test('the answer the turn end waits on is the held topic, unless its line said --keep', async () => {
  // The audit board keeps its items beside its data, so this process reads them without the test's HOME.
  const owed = async () => (await unansweredTopic(site('audit')))?.key ?? null;
  const run = async (...args) => { const r = await boardTurn([...args, '--site', 'audit']); assert.equal(r.code, 0, r.err); };
  assert.equal(await owed(), null);
  await run('item', 'set', 'audit/A1', '--tag', 'ui');
  assert.equal(await owed(), 'audit/A1');
  await run('thread', 'audit/A1', '--text', 'Still on it.', '--keep');
  assert.equal(await owed(), null);
});

test('item set --let-go releases the card', async () => {
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  assert.equal((await ok('item', 'set', 'w/A1', '--let-go')).out, 'A1: let go\n');
  assert.deepEqual(topic(), {});
});

// docs/adr/2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md
const deliveredFile = () => site('orch', 'data', 'delivered.json');
// The stored state of the owner's message or ask id (messages.mjs).
const messagesFile = () => site('orch', 'data', 'messages.json');
const stored = (id) => read(messagesFile()).messages[id];
const sent = (id, kind, data) => fs.appendFileSync(site('orch', 'data', 'events.jsonl'), JSON.stringify({ id, ts: new Date().toISOString(), kind, data }) + '\n');

// The fixture's own ask e1 was sent before this, so no read hands it over.
const SINCE = '2026-10-24T00:00:00.000Z';
const filed = (id, ask) => {
  const file = at_('waves', 'w', 'wave.json');
  const wave = read(file);
  write(file, { ...wave, items: [...wave.items, { id, title: 'Fix it', from_ask: ask, lane: 'todo', created: new Date().toISOString() }] });
};

// docs/adr/2026-12-30-2250-a-set-that-only-links-takes-no-task-up.md
const relatedOf = (id) => read(at_('waves', 'w', 'wave.json')).items.find((i) => i.id === id).related;
const addCard = (id) => {
  const file = at_('waves', 'w', 'wave.json');
  const wave = read(file);
  write(file, { ...wave, items: [...wave.items, { id, title: 'feat: more' }] });
};

test('a set that only links takes no task up, so links on one task after another go through', async () => {
  addCard('B2');
  await ok('item', 'set', 'w/A1', '--relate', 'ENG-1');
  await ok('item', 'set', 'w/ENG-1', '--relate', 'B2');
  await ok('item', 'set', 'w/B2', '--unrelate', 'ENG-1');
  await ok('item', 'set', 'w/ENG-1', '--related', 'B2');
  assert.deepEqual(topic(), {});
  assert.deepEqual(relatedOf('ENG-1'), ['w/B2']);
  assert.equal(fs.existsSync(site('orch', 'data', 'acted-on.json')), false, 'no task reads acted on');
});

test('a set that only links goes through while another task owes an answer, and leaves that one as it was', async () => {
  addCard('B2');
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  const held = topic();
  await ok('item', 'set', 'w/ENG-1', '--relate', 'B2');
  assert.deepEqual(relatedOf('ENG-1'), ['w/B2']);
  assert.deepEqual(topic(), held);
});

test("a set that only links takes up none of its task's messages", async () => {
  addCard('B2');
  write(deliveredFile(), { since: SINCE, events: {} });
  sent('m1', 'item-message', { key: 'w/ENG-1', text: 'Where is it?' });
  await ok('item', 'set', 'w/ENG-1', '--relate', 'B2');
  assert.equal(fs.existsSync(messagesFile()), false, 'the message still waits');
});

test('a set with a link and any other change still takes its task', async () => {
  addCard('B2');
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  assert.match(await refused('item', 'set', 'w/ENG-1', '--relate', 'B2', '--title', 'feat: linked'), /A1 has no answer yet/);
  assert.equal(relatedOf('ENG-1'), undefined);
  await ok('thread', 'w/A1', '--text', 'Done.');
  await ok('item', 'set', 'w/ENG-1', '--relate', 'B2', '--title', 'feat: linked');
  assert.equal(topic().key, 'w/ENG-1');
});

test("a read of every card takes the first it hands over, and that card's messages are taken up then", async () => {
  write(deliveredFile(), { since: SINCE, events: { old: '2026-10-23T10:00:00.000Z' } });
  sent('old', 'item-message', { key: 'w/A1', text: 'Long ago' });
  sent('m1', 'item-message', { key: 'w/A1', text: 'First' });
  sent('m2', 'item-message', { key: 'w/A1', text: 'Second' });
  sent('n1', 'item-message', { key: 'w/ENG-1', text: 'Elsewhere' });
  await ok('inbox', 'read');
  assert.equal(topic().key, 'w/A1');
  const { taken, read: handed } = stored('m1');
  assert.equal(taken, handed, 'thought about from its handover');
  assert.equal(stored('m2').taken, taken, 'taken up together');
  assert.equal(stored('n1').taken, null, 'the other card still waits');
  assert.equal(stored('old'), undefined, 'a message handed over before this read is none of its');

  // Its place stays while other lines arrive and when the reply lands.
  assert.equal((await boardTurn(['thread', 'w/A1', '--site', 'orch', '--text', 'Asked two questions.'], PLANNER)).code, 0);
  await ok('reply', 'm1', '--text', 'Both done.');
  assert.equal(stored('m1').taken, taken);
});

test('answering one read task takes the oldest other with unanswered words, so one always reads thinking', async () => {
  write(deliveredFile(), { since: SINCE, events: {} });
  sent('m1', 'item-message', { key: 'w/A1', text: 'First' });
  sent('n1', 'item-message', { key: 'w/ENG-1', text: 'Elsewhere' });
  await ok('inbox', 'read');
  assert.equal(stored('n1').taken, null);
  const before = new Date().toISOString();
  await ok('thread', 'w/A1', '--text', 'Done.');
  assert.equal(topic().key, 'w/ENG-1');
  assert.ok(stored('n1').taken >= before, 'taken up as it becomes the topic');
  await ok('thread', 'w/ENG-1', '--text', 'Done too.');
  assert.deepEqual(topic(), {});
});

test('a message read in an earlier turn still takes the topic at its turn, and one answered without taking its card takes none', async () => {
  write(deliveredFile(), { since: SINCE, events: {} });
  sent('m1', 'item-message', { key: 'w/A1', text: 'First' });
  sent('n1', 'item-message', { key: 'w/ENG-1', text: 'Elsewhere' });
  await ok('inbox', 'read');
  write(site('orch', 'data', 'watcher.json'), { since: new Date().toISOString(), last_wake: new Date(Date.now() + 1).toISOString() });
  await ok('thread', 'w/A1', '--text', 'Done.');
  assert.equal(topic().key, 'w/ENG-1', 'a wake since the read ends no message');
  await ok('thread', 'w/ENG-1', '--text', 'Done too.');
  assert.deepEqual(topic(), {});

  sent('m2', 'item-message', { key: 'w/A1', text: 'Again' });
  await ok('inbox', 'read');
  await ok('thread', 'w/ENG-1', '--text', 'Both are fine.');
  await ok('thread', 'w/A1', '--text', 'Done.');
  assert.deepEqual(topic(), {}, 'its line already answered ENG-1');
});

test('a read leaves a held topic alone, and one with nothing unread changes nothing', async () => {
  write(deliveredFile(), { since: SINCE, events: {} });
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  const held = topic();
  sent('n1', 'item-message', { key: 'w/ENG-1', text: 'Elsewhere' });
  await ok('inbox', 'read');
  assert.deepEqual(topic(), held);
  assert.equal(stored('n1').taken, null);
  await ok('inbox', 'read');
  assert.deepEqual(topic(), held);

  await ok('thread', 'w/A1', '--text', 'Waiting on a test.', '--keep');
  sent('n2', 'item-message', { key: 'w/ENG-1', text: 'And?' });
  await ok('inbox', 'read');
  const { kept_at: keptAt, ...kept } = topic();
  assert.deepEqual(kept, { ...held, kept: true }, 'held on purpose');
  sent('m1', 'item-message', { key: 'w/A1', text: 'Well?' });
  await ok('inbox', 'read');
  const { since, ...owed } = topic();
  assert.deepEqual(owed, { key: 'w/A1', kept_at: keptAt }, "the owner's words on the kept card owe an answer again");
  assert.ok(since > keptAt && stored('m1').taken > keptAt, 'thought about from their read, and drawn below the kept line');
});

test("another person's words take no topic in a read of every card", async () => {
  write(deliveredFile(), { since: SINCE, events: {} });
  sent('s1', 'item-message', { key: 'w/A1', text: 'Any news?', slack: { by: 'pete', ts: '1', channel: 'C1' } });
  await ok('inbox', 'read');
  assert.deepEqual(topic(), {});
  assert.equal(stored('s1').taken, null);
});

test("a read takes a new ask's task, which its triage sorts without a refusal", async () => {
  write(deliveredFile(), { since: SINCE, events: {} });
  sent('a1', 'ask', { text: 'Fix it' });
  filed('T-1', 'a1');
  await ok('inbox', 'read');
  assert.equal(topic().key, 'w/T-1');
  await ok('item', 'triage', 'w/T-1', '--title', 'fix: it', '--phase', 'discussing');
  assert.equal(topic().key, 'w/T-1');
  await ok('thread', 'w/T-1', '--text', 'Looking.');
  assert.deepEqual(topic(), {});
});

test('after a read, another task is refused until the answer, but the triage of another New ask passes and waits its turn', async () => {
  write(deliveredFile(), { since: SINCE, events: {} });
  sent('m1', 'item-message', { key: 'w/A1', text: 'First' });
  sent('a2', 'ask', { text: 'And this' });
  filed('T-2', 'a2');
  await ok('inbox', 'read');
  const held = topic();
  assert.equal(held.key, 'w/A1');
  assert.match(await refused('item', 'set', 'w/ENG-1', '--tag', 'ui'), /A1 has no answer yet/);
  await ok('item', 'triage', 'w/T-2', '--title', 'fix: that', '--phase', 'discussing');
  assert.deepEqual(topic(), held, 'still thinking about A1');
  assert.equal(stored('a2').taken, null,'the New task still waits');
  await ok('thread', 'w/A1', '--text', 'Done.');
  assert.equal(topic().key, 'w/T-2');
});

// docs/adr/2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md
test("the orchestrator's line or reply on a card with words it hasn't read is refused, naming the read, and goes through after it", async () => {
  write(deliveredFile(), { since: '2026-10-23T09:00:00.000Z', events: { m0: '2026-10-23T10:00:00.000Z' } });
  sent('m0', 'item-message', { key: 'w/A1', text: 'Which blue?' });
  sent('m1', 'item-message', { key: 'w/A1', text: 'The dark one, and bigger' });
  const why = /^A1 has a message you haven't read: run inbox read w\/A1, then answer it together with this$/m;
  assert.match(await refused('thread', 'w/A1', '--text', 'Dark or light?'), why);
  assert.match(await refused('reply', 'm0', '--text', 'Dark or light?'), why);
  assert.equal(fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')), false, 'nothing posted');
  await ok('thread', 'w/ENG-1', '--text', 'Another card is free to answer.');
  await ok('thread', 'w/A1', '--who', 'pete', '--via', 'slack', '--text', 'Any news?');
  assert.equal((await boardTurn(['thread', 'w/A1', '--site', 'orch', '--text', 'Asked two questions.'], PLANNER)).code, 0, "nor is a planner's line held");
  await ok('inbox', 'read', 'w/A1');
  await ok('reply', 'm0', '--text', 'Dark and bigger it is.');
  await ok('thread', 'w/A1', '--text', 'Done.');
});

test('a line that answers a card never taken takes its messages up before the line', async () => {
  write(deliveredFile(), { since: SINCE, events: {} });
  sent('n1', 'item-message', { key: 'w/ENG-1', text: 'Elsewhere' });
  sent('p1', 'item-message', { key: 'w/A1', text: 'Which blue?' });
  await ok('inbox', 'read');
  assert.equal(stored('p1').taken, null, 'ENG-1 is the topic');
  await ok('thread', 'w/A1', '--text', 'The dark one.');
  const line = lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).at(-1);
  const { read: handed, taken } = stored('p1');
  assert.ok(taken >= handed && taken <= line.ts);
});

test("a reply to an answer or an ask is on its question's or its task's card: it takes the message up and releases the topic", async () => {
  const wave = read(at_('waves', 'w', 'wave.json'));
  write(at_('waves', 'w', 'wave.json'), { ...wave, items: [...wave.items, { id: 'T-9', title: 'Asked', from_ask: 'a9', phase: 'discussing', lane: 'todo', created: '2026-10-23T10:00:00Z' }] });
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [question('q9', { resolved: 'Answered', resolved_at: '2026-10-23T10:00:00Z' })] });
  sent('a9', 'ask', { text: 'Fix it' });
  sent('o9', 'owner-answer', { id: 'q9', choice: 'A' });
  for (const [id, key] of [['o9', 'w/A1'], ['a9', 'w/T-9']]) {
    write(deliveredFile(), { since: '2026-10-23T09:00:00.000Z', events: { a9: at(0), o9: at(0) } });
    write(messagesFile(), { since: at(0), messages: Object.fromEntries(['a9', 'o9'].map((m) => [m, { read: at(0), taken: null, answered: null }])) });
    write(topicFile(), { key, since: at(1) });
    await ok('reply', id, '--text', 'Done.');
    assert.equal(stored(id).taken, at(1), 'when the card was taken');
    // Answering the answer's task turns to the ask's, read and not yet answered.
    assert.equal(topic().key, id === 'o9' ? 'w/T-9' : undefined, key);
  }
});

const at = (minute) => new Date(Date.parse('2026-12-10T10:00:00.000Z') + minute * 60000).toISOString();
const ITEMS = [{ id: 'A1', title: 'One', created: at(0), lane: 'progress', phase: 'ready' }, { id: 'A2', title: 'Two', created: at(0), lane: 'review' }];
/** @param {{topic?: object, watcher?: object, events?: object[], delivered?: object}} o */
const built = ({ topic: held = null, watcher = { since: at(0) }, events = [], delivered = {} } = {}) => buildBoard({
  now: Date.parse(at(30)), owner: {}, events, threads: {}, delivered, actedOn: {}, topic: held, watcher,
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: ITEMS } }],
});
const live = (/** @type {any} */ b) => Object.fromEntries(b.items.map((/** @type {any} */ i) => [i.key, i.working ? { since: i.workingSince } : null]));

test('only the topic reads thinking, from when it was taken, and a card with no topic reads none whatever it was handed', () => {
  const message = { id: 'm1', ts: at(1), kind: 'item-message', data: { key: 'w/A2', text: 'Look?' } };
  const handed = { events: [message], delivered: { since: at(0), events: { m1: at(2) } } };
  assert.deepEqual(live(built(handed)), { 'w/A1': null, 'w/A2': null }, 'a handover alone reads no thinking');
  assert.deepEqual(live(built({ ...handed, topic: { key: 'w/A1', since: at(3) } })), { 'w/A1': { since: at(3) }, 'w/A2': null });});

test("the owner's handed message reads thinking in the thread only while its card is the topic", () => {
  const message = { id: 'm1', ts: at(1), kind: 'item-message', data: { key: 'w/A2', text: 'Look?' } };
  const handed = { events: [message], delivered: { since: at(0), events: { m1: at(2) } } };
  const state = (/** @type {any} */ b) => b.threadViews['w/A2'].find((/** @type {any} */ m) => m.eventId === 'm1');
  assert.equal(state(built(handed)).state, 'waiting', 'handed but not the topic');
  assert.deepEqual([state(built({ ...handed, topic: { key: 'w/A2', since: at(3) } })).state, state(built({ ...handed, topic: { key: 'w/A2', since: at(3) } })).since], ['working', at(3)]);
  assert.equal(state(built({ ...handed, topic: { key: 'w/A1', since: at(3) } })).state, 'waiting', 'another card is the topic');
  assert.equal(state(built({ ...handed, topic: { key: 'w/A2', since: at(0) }, delivered: { since: at(5) } })).state, 'waiting', 'a message not yet handed over reads waiting on the topic too');
  const idle = state(withHub(built({ ...handed, topic: { key: 'w/A2', since: at(3) } }), { listen: 'listening', busy: false }));
  assert.deepEqual([idle.state, idle.since], ['waiting', undefined], 'an idle session thinks about nothing, so the message reads waiting');
});

test('the topic reads thinking until its answer, whatever the watcher does, and nothing while the session is idle or not listening', () => {
  const held = { key: 'w/A1', since: at(3) };
  const thinking = { since: at(3) };
  assert.deepEqual(live(built({ topic: held, watcher: { since: at(10) } }))['w/A1'], thinking, 'the watcher started again');
  assert.deepEqual(live(built({ topic: held, watcher: { since: at(0), exited_at: at(5), woke_at: at(5) } }))['w/A1'], thinking, 'a wake since');
  assert.deepEqual(live(withHub(built({ topic: held }), { listen: 'listening', busy: true }))['w/A1'], thinking);
  const off = (/** @type {any} */ hub) => { const it = /** @type {any} */ (withHub(built({ topic: held }), hub).items.find((i) => i.key === 'w/A1')); return [it.working, it.workingSince]; };
  assert.deepEqual(off({ listen: 'listening', busy: false }), [false, null]);
  assert.deepEqual(off({ listen: 'stopped' }), [false, null]);
});

const NOW = Date.parse(at(12));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const workLines = (/** @type {any} */ it) => ui.workLines({ footer: footerOf({ blockedBy: [], ...it }), ...it });

test('the topic card reads thinking…, on a card waiting on the orchestrator too', () => {
  const it = { kind: 'work', key: 'w/A1', id: 'A1', ref: 'A1', title: 'One', lane: 'progress', pr: null, prs: [], deps: [], blockedBy: [], working: true, workingSince: at(0) };
  assert.match(workLines(it), /<div class="line3 sub agent"><span class="thinking" data-since="[^"]+" data-word="thinking…">.*thinking… \(12m\)<\/span><\/div>/s);
  assert.match(workLines({ ...it, waits: [{ kind: 'reply', since: at(1) }] }), /<span class="thinking" data-since/);
});
