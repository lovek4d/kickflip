import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addPrototype, readPrototypes } from './store.mjs';
import { unpickedPrototype } from './questions.mjs';
import { home, at, site, write, read, run, board, question, takePath, recordPrototype, addPrototypeQuestion, addConfirm, prototypeRefusal, record, addEvents, itemOf, threadOf } from './board-fixture.mjs';

test('question add appends valid questions and rejects the whole file otherwise', async () => {
  const drawn = (more = {}) => ({ id: 'A', label: 'Keep', diagram: [[{ text: 'Hub' }, { text: 'Board', tone: 'info', to: [0] }], [{ text: 'Owner', tone: 'success' }]], practice: ['One place to change.'], ...more });
  await recordPrototype();
  write(path.join(home, 'q.json'), [question('q1', { url: 'prototype-site.html?q=q1' }), question('q2', { topic: 'item:w/A1', urgent: true, url: 'https://linear.app/x/issue/INT-1', options: [drawn(), { id: 'B', label: 'Drop' }] }), question('q4', { topic: 'item:w/ENG-1', suggested: { option: 'B', task: '#186', answer: 'Drop it.' } }), question('q5', { topic: 'item:w/ENG-1', suggested: { option: 'A', reason: 'The repo already has it.' } })]);
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  assert.deepEqual(read(site('orch', 'data', 'owner.json')).items.map((q) => [q.id, q.url]), [['q1', 'prototype-site.html?q=q1'], ['q2', 'https://linear.app/x/issue/INT-1'], ['q4', undefined], ['q5', undefined]]);
  assert.deepEqual(read(site('orch', 'data', 'owner.json')).items[1].options[0], drawn());
  assert.deepEqual(read(site('orch', 'data', 'owner.json')).items[2].suggested, { option: 'B', task: '#186', answer: 'Drop it.' });
  assert.deepEqual(read(site('orch', 'data', 'owner.json')).items[3].suggested, { option: 'A', reason: 'The repo already has it.' });

  const rejected = [
    [question('q1')],
    [question('q3', { topic: 'nowhere' })],
    [question('q3', { topic: 'item:w/Z9' })],
    [question('q3', { topic: 'item:ask:e9' })],
    [question('q3', { options: [] })],
    [question('q3', { options: [{ id: 'A', label: 'Keep', recommend: true }] })],
    [question('q3', { options: [{ id: 'A', label: 'X', recommended: true }, { id: 'B', label: 'Y', recommended: true }] })],
    [question('q3', { options: [{ id: 'A', label: 'X', existing: true }, { id: 'B', label: 'Y', existing: true }] })],
    [question('q3', { options: [{ id: 'A', label: 'X', existing: 'yes' }] })],
    [question('q3'), question('q3')],
    [question('q3', { suggested: { option: 'C', task: '#186', answer: 'Keep.' } })],
    [question('q3', { suggested: { option: 'A', answer: 'Keep.' } })],
    [question('q3', { suggested: { option: 'A', task: '#186' } })],
    [question('q3', { suggested: { option: 'A' } })],
    [question('q3', { suggested: { option: 'A', task: '#186', answer: 'Keep.', why: 'x' } })],
    [question('q3', { suggested: { option: 'A', task: '#186', answer: 'Keep.', reason: '' } })],
    [question('q3', { url: '/orch/prototype-site.html' })],
    [question('q3', { url: 'notes.html' })],
    [question('q3', { options: [drawn({ practice: undefined })] })],
    [question('q3', { options: [drawn({ diagram: undefined })] })],
    [question('q3', { options: [drawn({ diagram: [] })] })],
    [question('q3', { options: [drawn({ diagram: [[{ text: 'A' }, { text: 'B' }, { text: 'C' }, { text: 'D' }, { text: 'E' }]] })] })],
    [question('q3', { options: [drawn({ diagram: [[{ text: ' ' }]] })] })],
    [question('q3', { options: [drawn({ diagram: [[{ text: 'A', tone: 'red' }]] })] })],
    [question('q3', { options: [drawn({ diagram: [[{ text: 'A', to: [1] }], [{ text: 'B' }]] })] })],
    [question('q3', { options: [drawn({ diagram: [[{ text: 'A', to: [0] }]] })] })],
    [question('q3', { options: [drawn({ diagram: [[{ text: 'A', shape: 'round' }]] })] })],
    [question('q3', { options: [drawn({ practice: [] })] })],
  ];
  for (const file of rejected) {
    write(path.join(home, 'bad.json'), file);
    assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'bad.json'))).code, 1, JSON.stringify(file));
  }
  assert.deepEqual(read(site('orch', 'data', 'owner.json')).items.map((q) => q.id), ['q1', 'q2', 'q4', 'q5']);

  const onCard = async (id) => {
    write(path.join(home, 'card.json'), question(id, { topic: 'item:w/A1' }));
    return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'card.json'));
  };
  const merged = read(at('waves', 'w', 'wave.json'));
  Object.assign(merged.items[0], { lane: 'done', lane_at: '2026-10-23T10:00:00Z', closed_at: '2026-10-23T10:00:00Z', prs: [{ number: 5, merged_at: '2026-10-23T10:00:00Z' }] });
  write(at('waves', 'w', 'wave.json'), merged);
  assert.equal((await onCard('q-merged')).code, 0);
  assert.equal((await board('item', 'set', 'w/ENG-1', '--site', 'orch', '--done', '--force', '--text', 'Done.')).code, 0);
  write(path.join(home, 'card.json'), question('q-done', { topic: 'item:w/ENG-1' }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'card.json'))).code, 0);
  const added = read(site('orch', 'data', 'owner.json')).items;
  assert.deepEqual(added.map((q) => q.id), ['q1', 'q2', 'q4', 'q5', 'q-merged', 'q-done']);
  assert.ok(added.every((q) => !Number.isNaN(Date.parse(q.asked_at))));
});

test('prototype add records a topic and prints the take files to write; list shows it and rm drops it, keeping the files', async () => {
  const r = await board('prototype', 'add', 'hub-moon', '--site', 'orch', '--title', 'Hub moon', '--card', 'w/A1', '--take', 'A:Moon with hover text', '--take', 'B:Moon with tap bubble');
  assert.deepEqual(r, { code: 0, err: '', out: ['prototype hub-moon recorded for A1', 'page prototype-hub-moon.html', `take A ${takePath('hub-moon', 'A')}`, `take B ${takePath('hub-moon', 'B')}`, ''].join('\n') });
  const [record] = read(site('orch', 'data', 'prototypes.json')).prototypes;
  assert.deepEqual({ ...record, at: undefined }, { id: 'hub-moon', topic: 'hub-moon', title: 'Hub moon', card: 'w/A1', takes: [{ key: 'A', label: 'Moon with hover text' }, { key: 'B', label: 'Moon with tap bubble' }], at: undefined });
  assert.equal((await board('prototype', 'list', '--site', 'orch')).out, 'hub-moon · Hub moon · A: Moon with hover text, B: Moon with tap bubble · w/A1\n');
  write(takePath('hub-moon', 'A'), 'export function render() {}');
  assert.equal((await board('prototype', 'rm', 'hub-moon', '--site', 'orch')).code, 0);
  assert.equal((await board('prototype', 'list', '--site', 'orch')).out, 'no prototypes recorded\n');
  assert.ok(fs.existsSync(takePath('hub-moon', 'A')));
});

test('prototype add refuses a bad topic, key or label, no takes, a repeated key, an unknown card, a recorded topic and a hand-written page', async () => {
  await recordPrototype('taken');
  write(site('orch', 'public', 'prototype-old.html'), '<p>Hand-written</p>');
  const before = read(site('orch', 'data', 'prototypes.json'));
  const refusals = [
    [['Bad_Topic', '--take', 'A:Keep'], 'a prototype topic uses only a-z, 0-9 and "-", not "Bad_Topic"'],
    [['t', '--take', 'a:Keep'], '--take takes KEY:"Label" with KEY one capital letter, not "a:Keep"'],
    [['t', '--take', 'AB:Keep'], '--take takes KEY:"Label" with KEY one capital letter, not "AB:Keep"'],
    [['t', '--take', 'A:A. Keep'], '--take A\'s label starts with "A. "; the take pill shows the label alone, so drop the letter'],
    [['t', '--take', 'A: '], '--take A\'s label must be non-empty text'],
    [['t'], 'prototype add needs a --take KEY:"Label" for each take'],
    [['t', '--take', 'A:Keep', '--take', 'A:Drop'], '--take A is given twice'],
    [['t', '--take', 'A:Keep', '--card', 'w/Z9'], 'item file "w" has no item "Z9"'],
    [['taken', '--take', 'A:Keep'], 'prototype taken is already recorded; run prototype rm taken first, or pick another topic'],
    [['old', '--take', 'A:Keep'], 'public/prototype-old.html is a hand-written page that questions may link; pick another topic'],
  ];
  for (const [args, line] of refusals) {
    assert.deepEqual(await board('prototype', 'add', ...args, '--site', 'orch', '--title', 'T'), { code: 1, out: '', err: line + '\n' }, line);
  }
  assert.deepEqual(read(site('orch', 'data', 'prototypes.json')), before);
});

// docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md
test('prototype adds of different topics at once all survive, the same topic twice is refused, and a record from before ids still reads', async () => {
  const orch = site('orch');
  const add = (topic) => addPrototype(orch, { topic, title: topic, takes: ['A:Keep'] });
  const recorded = () => read(site('orch', 'data', 'prototypes.json')).prototypes;
  await Promise.all([add('par-a'), add('par-b'), add('par-c')]);
  assert.deepEqual(recorded().map((p) => [p.id, p.topic]).sort(), [['par-a', 'par-a'], ['par-b', 'par-b'], ['par-c', 'par-c']]);
  const twice = await Promise.allSettled([add('same'), add('same')]);
  assert.deepEqual(twice.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(twice.find((r) => r.status === 'rejected').reason.message, 'prototype same is already recorded; run prototype rm same first, or pick another topic');
  assert.equal(recorded().filter((p) => p.topic === 'same').length, 1);
  write(site('orch', 'data', 'prototypes.json'), JSON.stringify({ prototypes: [{ topic: 'old', title: 'Old', takes: [{ key: 'A', label: 'Keep' }] }, ...recorded()] }));
  assert.equal((await readPrototypes(orch)).find((p) => p.topic === 'old').id, 'old');
  await add('par-d');
  assert.equal(recorded().find((p) => p.topic === 'old').id, 'old');
  assert.equal((await board('prototype', 'rm', 'old', '--site', 'orch')).code, 0);
  assert.deepEqual(recorded().map((p) => p.topic).sort(), ['par-a', 'par-b', 'par-c', 'par-d', 'same']);
});

test('prototype rm refuses while an open question links the prototype', async () => {
  await recordPrototype();
  assert.equal((await addPrototypeQuestion()).code, 0);
  assert.deepEqual(await board('prototype', 'rm', 'site', '--site', 'orch'), { code: 1, out: '', err: 'prototype site backs open question q1; resolve it first\n' });
  addConfirm('q1', true);
  for (const id of ['q1', 'q1-confirm']) assert.equal((await board('question', 'resolve', id, '--site', 'orch', '--note', 'Picked A.')).code, 0);
  assert.equal((await board('prototype', 'rm', 'site', '--site', 'orch')).code, 0);
});

// docs/adr/2026-12-04-0200-a-moot-note-ends-a-prototype-round-unpicked.md
test("question resolve ends a prototype round no pick settled: the question is marked moot and the prototyping card goes back to discussing, buildable", async () => {
  await recordPrototype();
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  assert.equal((await add(question('r1', { topic: 'item:w/A1', url: 'prototype-site.html?q=r1' }))).code, 0);
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'prototyping')).code, 0);
  // The owner's note with no take asked for another round, which the question in the second one is.
  addEvents({ id: 'answer-r1', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'r1', choice: null, note: 'Neither' } });
  const file = site('orch', 'data', 'owner.json');
  const first = read(file);
  write(file, { ...first, items: [{ ...first.items[0], resolved: 'Answered with a note', resolved_at: '2026-10-23T10:00:01Z' }] });
  assert.equal((await add(question('r2', { topic: 'item:w/A1', url: 'prototype-site.html?q=r2', round_of: 'r1' }))).code, 0);
  assert.equal((await unpickedPrototype(site('orch'), 'w/A1')).id, 'r1');

  assert.equal((await board('question', 'resolve', 'r2', '--site', 'orch', '--note', 'Moot: you chose another shape.')).code, 0);
  const second = read(file).items.find((q) => q.id === 'r2');
  assert.deepEqual([second.resolved, Date.parse(second.moot_at) <= Date.parse(second.resolved_at)], ['Moot: you chose another shape.', true]);
  assert.equal(await unpickedPrototype(site('orch'), 'w/A1'), null);
  assert.equal(itemOf().phase, 'discussing');
});

test('question resolve on a prototype question a pick settled marks nothing moot, and one a note resolved is left as it is', async () => {
  await recordPrototype();
  assert.equal((await addPrototypeQuestion()).code, 0);
  const file = site('orch', 'data', 'owner.json');
  const fresh = read(file);
  const resolve = () => board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Picked A.');
  addEvents({ id: 'answer-q1-noted', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A', note: 'Bigger' } });
  assert.equal((await resolve()).code, 0);
  assert.deepEqual([read(file).items[0].resolved, read(file).items[0].moot_at], ['Picked A.', undefined]);
  addEvents({ id: 'answer-q1-note', ts: '2026-10-23T10:40:00Z', kind: 'owner-answer', data: { id: 'q1', choice: null, note: 'Make it blue' } });
  const noted = { ...fresh, items: [{ ...fresh.items[0], resolved: 'Answered with a note', resolved_at: '2026-10-23T10:40:01Z' }] };
  write(file, noted);
  assert.equal((await resolve()).code, 0);
  assert.deepEqual(read(file), noted);
});

// docs/adr/2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md
test('question resolve refuses a question the owner asked a prototype of; the round naming it in round_of resolves it', async () => {
  await recordPrototype();
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  assert.equal((await add(question('asked', { topic: 'item:w/A1' }))).code, 0);
  addEvents({ id: 'r-asked', ts: '2026-10-23T10:00:00Z', kind: 'prototype-request', data: { key: 'w/A1', question: 'asked', note: '' } });
  assert.deepEqual(await board('question', 'resolve', 'asked', '--site', 'orch', '--note', 'Answered in the thread.'),
    { code: 1, out: '', err: 'asked waits on the prototype the owner asked for; question add with round_of asked resolves it\n' });
  assert.equal((await add(question('r1', { topic: 'item:w/A1', url: 'prototype-site.html?q=r1', round_of: 'asked' }))).code, 0);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].resolved, 'Followed by prototype round 1');
});

// docs/adr/2026-11-15-1100-grill-more-hands-its-question-to-the-grill.md
test("question resolve refuses a question the owner sent to the grill with Grill more; the grill's next question add resolves it", async () => {
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  assert.equal((await add(question('deeper', { topic: 'item:w/A1' }))).code, 0);
  addEvents({ id: 'g-deeper', ts: '2026-10-23T10:00:00Z', kind: 'grill-more', data: { key: 'w/A1', question: 'deeper', note: 'More' } });
  assert.deepEqual(await board('question', 'resolve', 'deeper', '--site', 'orch', '--note', 'Answered in the thread.'),
    { code: 1, out: '', err: "deeper waits on the grill the owner sent it to; the grill's next question add resolves it\n" });
  assert.equal((await add(question('next', { topic: 'item:w/A1' }))).code, 0);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].resolved, 'Followed by next');
});

// docs/adr/2026-11-13-2030-question-resolve-takes-close-so-implement-never-flashes.md
test('question resolve --close or --implement resolves the question, writes the note to the thread and marks the card waiting', async () => {
  const add = async (id) => { write(path.join(home, 'q.json'), question(id, { topic: 'item:w/A1' })); assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0); };
  const resolved = () => read(site('orch', 'data', 'owner.json')).items.map((q) => q.resolved);
  await add('qc');
  assert.equal((await board('question', 'resolve', 'qc', '--site', 'orch', '--note', 'Close it.', '--close')).code, 0);
  assert.deepEqual(resolved(), ['Close it.']);
  assert.equal(itemOf().waits_on_owner.on, 'close');
  assert.deepEqual(threadOf().map((l) => l.text), ['1 question added', 'Close it.']);
  await add('qi');
  assert.equal((await board('question', 'resolve', 'qi', '--site', 'orch', '--note', 'Build it.', '--implement')).code, 0);
  assert.equal(itemOf().waits_on_owner.on, 'implement');
  await add('qb');
  assert.equal((await board('question', 'resolve', 'qb', '--site', 'orch', '--note', 'x', '--close', '--implement')).code, 2);
  assert.deepEqual(resolved(), ['Close it.', 'Build it.', undefined]);
});

test('question resolve --close on a question with no card refuses and leaves it open', async () => {
  write(path.join(home, 'q.json'), question('qs'));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  assert.equal((await board('question', 'resolve', 'qs', '--site', 'orch', '--note', 'x', '--close')).code, 1);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].resolved, undefined);
});

test('question add refuses a question text past the briefLine limit, naming its length, and takes one at the limit', async () => {
  const add = async (text) => { write(path.join(home, 'long.json'), question('q9', { question: text })); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'long.json')); };
  const refused = await add('x'.repeat(101));
  assert.equal(refused.code, 1);
  assert.match(refused.err, /question q9\.question runs to 101 characters, past 100; .*context/);
  assert.equal((await add('x'.repeat(100))).code, 0);
});

test('question add with round_of starts the next prototype round on the question it answers, resolving that one as followed by the round', async () => {
  await recordPrototype();
  await recordPrototype('next');
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });
  assert.equal((await add(on('plain'))).code, 0);
  const file = site('orch', 'data', 'owner.json');
  for (const [q, err] of [
    [on('r1', { url: 'prototype-site.html?q=r1', round_of: 'nope' }), 'question r1.round_of names no question "nope" in owner.json'],
    [on('r1', { url: 'prototype-site.html?q=r1', round_of: 'plain', topic: 'site' }), 'question r1.round_of names plain on topic item:w/A1; a round stays on its question\'s topic, site'],
    [on('r1', { round_of: 'plain' }), 'question r1.round_of needs a url on a recorded prototype, prototype-<topic>.html?q=r1'],
  ]) assert.deepEqual(await add(q), { code: 1, out: '', err: err + '\n' });
  assert.deepEqual(read(file).items.map((q) => q.id), ['plain']);

  const first = await add(on('r1', { url: 'prototype-site.html?q=r1', round_of: 'plain' }));
  assert.deepEqual(first.out.split('\n').slice(1), ['resolved: plain', '']);
  addConfirm('r1', false);
  const second = await add(on('r2', { url: 'prototype-next.html?q=r2', round_of: 'r1-confirm' }));
  assert.deepEqual(second.out.split('\n').slice(1), ['resolved: r1-confirm', '']);
  const items = read(file).items;
  assert.deepEqual(items.map((q) => [q.id, q.round ?? null, q.resolved ?? null]), [
    ['plain', null, 'Followed by prototype round 1'], ['r1', 1, null], ['r1-confirm', 1, 'Followed by prototype round 2'], ['r2', 2, null]]);
});

test('question add with reask_of asks a resolved question again on its topic, resolving the old one again as asked again', async () => {
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });
  assert.equal((await add([on('old'), on('live')])).code, 0);
  const file = site('orch', 'data', 'owner.json');
  for (const [q, err] of [
    [on('new', { reask_of: 'nope' }), 'question new.reask_of names no question "nope" in owner.json'],
    [on('new', { reask_of: 'old', topic: 'site' }), 'question new.reask_of names old on topic item:w/A1; a re-ask stays on its question\'s topic, site'],
    [on('new', { reask_of: 'live' }), 'question new.reask_of names live, which is not resolved; only a resolved question is asked again'],
  ]) assert.deepEqual(await add(q), { code: 1, out: '', err: err + '\n' });
  write(file, { ...read(file), items: read(file).items.map((q) => (q.id === 'old' ? { ...q, resolved: 'Picked A', resolved_at: '2026-10-23T10:00:00Z' } : q)) });
  const out = await add(on('new', { reask_of: 'old' }));
  assert.equal(out.code, 0, out.err);
  assert.deepEqual(out.out.split('\n').slice(1), ['resolved: old', '']);
  const items = read(file).items;
  assert.deepEqual(items.map((q) => [q.id, q.resolved ?? null, q.reask_of ?? null]), [['old', 'Asked again as new', null], ['live', null, null], ['new', null, 'old']]);
  assert.ok(items[0].resolved_at > '2026-10-23T10:00:00Z');
});

test('question add follows a pick with a note as it follows any answered question on the card', async () => {
  await recordPrototype();
  const file = site('orch', 'data', 'owner.json');
  const add = (id) => addPrototypeQuestion(`prototype-site.html?q=${id}`, { id, topic: 'item:w/A1' });
  assert.equal((await add('q1')).code, 0);
  addEvents({ id: 'answer-q1', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A', note: 'Bigger' } });
  const second = await add('q2');
  assert.equal(second.code, 0, second.err);
  assert.deepEqual(second.out.trim().split('\n').slice(1), ['resolved: q1']);
  assert.deepEqual(read(file).items.map((q) => q.resolved ?? null), ['Followed by q2', null]);
});

test('question add refuses a prototype url naming a hand-written or unrecorded page, relative or absolute, or missing its ?q=, and takes an absolute url to a recorded one', async () => {
  const unrecorded = 'question q1.url names prototype-site.html, which is not a recorded prototype; record it with board.mjs prototype add site --title "…" --take A:"…", then write its take files';
  const page = site('orch', 'public', 'prototype-site.html');
  write(page, '<script src="prototype-switcher.js"></script><script>PrototypeSwitcher.mount({takes: {A: "Keep", B: "Drop"}, render(take) {}});</script>');
  prototypeRefusal(await addPrototypeQuestion(), unrecorded);
  fs.rmSync(page);
  prototypeRefusal(await addPrototypeQuestion('https://example.com/orch/prototype-site.html?q=q1'), unrecorded);
  await recordPrototype();
  for (const url of ['prototype-site.html#q=q1', 'prototype-site.html?q=other#q=q1']) {
    prototypeRefusal(await addPrototypeQuestion(url), 'question q1.url must be prototype-site.html?q=q1 so the pill can pick');
  }
  const result = await addPrototypeQuestion('https://example.com/orch/prototype-site.html?q=q1');
  assert.equal(result.code, 0, result.err);
});

test('question add refuses options that are not the recorded takes in order, and a take with no file yet', async () => {
  await recordPrototype('site', ['A:Keep', 'B:Drop'], false);
  const swapped = [{ id: 'B', label: 'Drop' }, { id: 'A', label: 'Keep', recommended: true }];
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: swapped }), 'question q1.options ids B, A must be a non-empty subset of prototype-site.html\'s takes, in take order: A, B');
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: [{ id: 'C', label: 'Other' }] }), 'question q1.options ids C must be a non-empty subset of prototype-site.html\'s takes, in take order: A, B');
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: [{ id: 'A', label: 'Keep' }, { id: 'A', label: 'Again' }] }), 'question q1 has two options with id "A"');
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: [] }), 'question q1.options must be a non-empty array');
  write(takePath('site', 'A'), 'export function render() {}');
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: [{ id: 'A', label: 'Keep' }] }), `question q1.url take B has no file yet; write ${takePath('site', 'B')}`);
  write(takePath('site', 'B'), 'export function render() {}');
  const url = 'prototype-site.html?variant=B&q=q1#top';
  const result = await addPrototypeQuestion(url);
  assert.equal(result.code, 0, result.err);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].url, url);
});

test('a prototype question accepts a non-empty subset of takes in their recorded order', async () => {
  await recordPrototype('site', ['A:Keep', 'B:Drop', 'C:Change', 'D:Wait']);
  for (const [n, ids] of [['one', ['A']], ['last', ['D']], ['some', ['B', 'D']]]) {
    write(path.join(home, 'q.json'), question(n, { url: `prototype-site.html?q=${n}`, options: ids.map((id) => ({ id, label: `Take ${id}` })) }));
    const r = await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(read(site('orch', 'data', 'owner.json')).items.at(-1).options.map((o) => o.id), ids);
  }
});

test('a question re-asked on the same topic with the same prototype resolves the unresolved one it replaces', async () => {
  await recordPrototype();
  await recordPrototype('other');
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  const on = (id, topic, page) => question(id, { topic, url: `prototype-${page}.html?q=${id}` });
  write(site('orch', 'data', 'owner.json'), { topics: [{ id: 'site', title: 'Site' }], items: [{ ...on('done', 'item:w/A1', 'site'), resolved: 'Picked A.', resolved_at: '2026-10-23T00:00:00Z' }] });
  for (const q of [on('moon', 'item:w/A1', 'site'), on('elsewhere', 'site', 'site'), on('different', 'item:w/A1', 'other')]) assert.deepEqual((await add(q)).out.split('\n').slice(1), ['']);
  const r = await add(on('moon-2', 'item:w/A1', 'site'));
  assert.deepEqual(r, { code: 0, err: '', out: 'question moon-2 added on A1\nreplaced: moon\n' });
  const owner = read(site('orch', 'data', 'owner.json')).items;
  assert.deepEqual(owner.map((q) => [q.id, q.resolved ?? null]), [['done', 'Picked A.'], ['moon', 'Replaced by moon-2'], ['elsewhere', null], ['different', null], ['moon-2', null]]);
  assert.ok(!Number.isNaN(Date.parse(owner[1].resolved_at)));
});

test('question add leaves non-prototype urls unchanged', async () => {
  const url = 'https://example.com/design.html?next=prototype-site.html#q=other';
  const result = await addPrototypeQuestion(url);
  assert.equal(result.code, 0, result.err);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].url, url);
});

test('question add saves none of a batch when a prototype question is invalid', async () => {
  write(path.join(home, 'q.json'), [question('first'), question('q1', { url: 'prototype-site.html' })]);
  prototypeRefusal(await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')), 'question q1.url must be prototype-site.html?q=q1 so the pill can pick');
});

test('question add on a card follows answered questions with the first new question, preserving other states and topics', async () => {
  await recordPrototype();
  const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });
  const prototype = (id, extra = {}) => on(id, { url: `prototype-site.html?q=${id}`, ...extra });
  const file = site('orch', 'data', 'owner.json');
  write(file, { topics: [{ id: 'site', title: 'Site' }], items: [
    on('answered'), prototype('answered-prototype'), prototype('open-prototype'), on('open'),
    prototype('replied'), prototype('resolved', { resolved: 'Already settled', resolved_at: '2026-10-24T00:00:00Z' }),
    on('other-card', { topic: 'item:w/ENG-1' }), prototype('declared', { topic: 'site' }),
    on('reopened', { resolved: 'Earlier answer', resolved_at: '2026-10-22T00:00:00Z' }),
  ] });
  addEvents(...['answered', 'answered-prototype', 'replied', 'resolved', 'other-card', 'declared', 'reopened'].map((id) =>
    ({ id: `answer-${id}`, ts: '2026-10-23T11:00:00Z', kind: 'owner-answer', data: { id, choice: 'A' } })));
  assert.equal((await board('reply', 'answer-replied', '--site', 'orch', '--text', 'Acted on it.')).code, 0);
  const before = fs.readFileSync(file, 'utf8');
  const add = (qs) => run('board.mjs', ['question', 'add', '--site', 'orch', '--file', '-'], JSON.stringify(qs));
  const refused = await add([prototype('first'), question('invalid', { options: [] })]);
  assert.equal(refused.code, 1);
  assert.equal(refused.out, '');
  assert.equal(fs.readFileSync(file, 'utf8'), before);

  const r = await add([prototype('first'), on('second')]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out.trim().split('\n').slice(1), [
    'replaced: open-prototype', 'replaced: replied', 'resolved: answered', 'resolved: answered-prototype', 'resolved: reopened',
  ]);
  const items = read(file).items;
  for (const id of ['answered', 'answered-prototype', 'reopened']) {
    const q = items.find((q) => q.id === id);
    assert.equal(q.resolved, 'Followed by first');
    assert.ok(Date.parse(q.resolved_at) <= Date.now());
  }
  for (const id of ['open-prototype', 'replied']) assert.equal(items.find((q) => q.id === id).resolved, 'Replaced by first');
  const original = JSON.parse(before).items;
  for (const id of ['open', 'resolved', 'other-card', 'declared']) {
    assert.deepEqual(items.find((q) => q.id === id), original.find((q) => q.id === id));
  }
  const declared = await add(on('declared-next', { topic: 'site' }));
  assert.equal(declared.code, 0, declared.err);
  assert.deepEqual(declared.out.trim().split('\n').slice(1), []);
  assert.deepEqual(read(file).items.find((q) => q.id === 'declared'), original.find((q) => q.id === 'declared'));
});

test('a new topic takes questions, and resolving one records when', async () => {
  assert.equal((await board('topic', 'add', 'plan', '--site', 'orch', '--title', 'Plan', '--summary', 'The next wave.')).code, 0);
  write(path.join(home, 'q.json'), question('q1', { topic: 'plan' }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  assert.equal((await board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Kept it.')).code, 0);
  const owner = read(site('orch', 'data', 'owner.json'));
  assert.deepEqual(owner.topics.at(-1), { id: 'plan', title: 'Plan', summary: 'The next wave.' });
  assert.equal(owner.items[0].resolved, 'Kept it.');
  assert.ok(Date.parse(owner.items[0].resolved_at) <= Date.now());
  assert.equal((await board('question', 'resolve', 'q9', '--site', 'orch', '--note', 'x')).code, 1);
});

test('resolving a question leaves a missing or empty push queue alone', async () => {
  const queue = at('kickflip', 'push', 'queue.json');
  write(site('orch', 'data', 'owner.json'), { items: [question('q1')] });
  assert.equal((await board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Settled')).code, 0);
  assert.equal(fs.existsSync(queue), false);
  const empty = '{"items":[]}\n';
  write(queue, empty);
  assert.equal((await board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Still settled')).code, 0);
  assert.equal(fs.readFileSync(queue, 'utf8'), empty);
});

test('question move puts a merged question on one card, resolves the duplicates there, and blocks and relates the other cards in order', async () => {
  const ok = async (...args) => assert.equal((await board(...args, '--site', 'orch')).code, 0);
  const move = (...args) => board('question', 'move', ...args, '--site', 'orch');
  await ok('item', 'add', 'w/B2', '--phase', 'grilling', '--relate', 'w/A1', '--title', 'feat: two');
  await ok('item', 'add', 'w/C3', '--phase', 'grilling', '--relate', 'w/A1', '--title', 'feat: three');
  const file = site('orch', 'data', 'owner.json');
  write(file, { topics: [], items: ['A1', 'B2', 'C3'].map((c, i) => question(`q${i + 1}`, { topic: `item:w/${c}` })) });
  assert.equal((await move('q9', '--to', 'w/A1')).err, 'no question "q9" in owner.json\n');
  assert.equal((await move('q1', '--to', 'w/Z9')).code, 1);
  assert.equal((await move('q1', '--to', 'w/A1', '--block', 'w/A1')).err, 'question move names a task twice\n');
  addEvents({ id: 'answer-q3', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'q3', choice: 'A' } });
  assert.equal((await move('q2,q3', '--to', 'w/A1')).err, 'q3 is answered; question move takes open questions\n');
  assert.deepEqual(read(file).items.map((q) => q.topic), ['item:w/A1', 'item:w/B2', 'item:w/C3']);

  const moved = await move('q2,q1', '--to', 'w/A1', '--block', 'w/B2,w/C3');
  assert.equal(moved.code, 0, moved.err);
  const [q1, q2] = read(file).items;
  assert.equal(q2.topic, 'item:w/A1');
  assert.equal(q1.resolved, "Duplicate of A1's question q2");
  const items = read(at('waves', 'w', 'wave.json')).items;
  const card = (id) => items.find((it) => it.id === id);
  assert.deepEqual([card('B2').deps, card('C3').deps], [['w/A1'], ['w/B2']]);
  assert.deepEqual([card('B2').related, card('C3').related], [['w/A1'], ['w/A1']]);
});

// docs/adr/2026-11-06-0100-a-grills-questions-appear-together-once-the-grill-is-done.md
test("question add on a card with a planner running stages its questions; the planner's done publishes them together", async () => {
  const owner = site('orch', 'data', 'owner.json');
  const add = async (...ids) => { write(path.join(home, 'q.json'), ids.map((id) => question(id, { topic: 'item:w/A1' }))); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'grill')).code, 0);
  const staged = await add('q1', 'q2');
  assert.equal(staged.code, 0, staged.err);
  assert.match(staged.out, /staged/);
  assert.match(staged.out, /grill/);
  assert.deepEqual(read(owner).items, []);
  assert.equal((await add('q1')).code, 1);
  assert.equal((await add('q3')).code, 0);
  assert.equal((await board('--site', 'orch', 'builder', 'done', 'w/A1', '--next', 'x')).code, 0);
  // docs/adr/2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md: a grill's wait on the orchestrator first.
  assert.deepEqual(read(owner).items, []);
  assert.equal((await board('question', 'publish', 'w/A1', '--site', 'orch')).code, 0);
  assert.deepEqual(read(owner).items.map((q) => q.id), ['q1', 'q2', 'q3']);
  assert.equal(new Set(read(owner).items.map((q) => q.asked_at)).size, 1);
  assert.match((await add('q4')).out, /added/);
  assert.deepEqual(read(owner).items.map((q) => q.id), ['q1', 'q2', 'q3', 'q4']);
});

test("a planner that is stopped or abandoned publishes the questions staged on its card", async () => {
  const owner = site('orch', 'data', 'owner.json');
  write(path.join(home, 'q.json'), question('q1', { topic: 'item:w/A1' }));
  assert.equal((await board('--site', 'orch', 'builder', 'start', 'w/A1', '--kind', 'prototype')).code, 0);
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  assert.deepEqual(read(owner).items, []);
  // Closing the card abandons its planner.
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--done', '--text', 'Dropped: no longer wanted.')).code, 0);
  assert.deepEqual(read(owner).items.map((q) => q.id), ['q1']);
  assert.equal(typeof read(at('waves', 'w', 'agents', 'A1.json')).done, 'string');
});

// docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md
test("each batch of questions published on a card stores one Questions added line in its thread, holding its ids and linking to its first", async () => {
  write(path.join(home, 'q.json'), [question('qa', { topic: 'item:w/A1' }), question('qb', { topic: 'item:w/A1' }), question('qc', { topic: 'item:w/ENG-1' }), question('qd')]);
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  const added = (id) => threadOf(id).filter((m) => m.line === 'questions-added').map(({ who, kind, text, link, questions }) => ({ who, kind, text, link, questions }));
  assert.deepEqual(added('A1'), [{ who: 'claude', kind: 'hub', text: '2 questions added', link: 'questions.html#qa', questions: ['qa', 'qb'] }]);
  assert.deepEqual(added('ENG-1'), [{ who: 'claude', kind: 'hub', text: '1 question added', link: 'questions.html#qc', questions: ['qc'] }]);
  write(path.join(home, 'q.json'), question('qe', { topic: 'item:w/A1' }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  assert.deepEqual(added('A1').map((m) => [m.link, m.questions]), [['questions.html#qa', ['qa', 'qb']], ['questions.html#qe', ['qe']]]);
});

test('question add refuses an option labelled only by codes with no detail, and takes one with a detail or a plain label', async () => {
  const add = async (options) => { write(path.join(home, 'codes.json'), question('q9', { options })); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'codes.json')); };
  for (const label of ['L4', 'L4 and L1', 'B2 and C3 and D4']) {
    const refused = await add([{ id: 'A', label }, { id: 'B', label: 'Drop' }]);
    assert.equal(refused.code, 1);
    assert.match(refused.err, new RegExp(`question q9\\.options\\[0\\]\\.label "${label}" is only codes.*say what each one is`));
  }
  assert.equal((await add([{ id: 'A', label: 'L4 and L1', detail: 'L4 (the badge) and L1 (the header)' }, { id: 'B', label: 'Drop' }])).code, 0);
  write(path.join(home, 'codes.json'), question('q8', { options: [{ id: 'A', label: 'Take B2 of the badge' }, { id: 'B', label: 'All four' }] }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'codes.json'))).code, 0);
});

test("question add refuses a question whose context names the card's visual or prototype with no url, and takes one that links it", async () => {
  await recordPrototype('look', ['A:Keep'], true);
  const add = async (q) => { write(path.join(home, 'v.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'v.json')); };
  const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });
  assert.equal((await add(on('v0', { context: 'The visual shows four fixes.' }))).code, 0);
  const visual = { ts: new Date().toISOString(), who: 'claude', kind: 'visual', text: 'Four fixes', link: 'visuals/A1/four-fixes.html' };
  fs.mkdirSync(path.dirname(site('orch', 'data', 'threads', 'w__A1.jsonl')), { recursive: true });
  fs.appendFileSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), JSON.stringify(visual) + '\n');
  const refused = await add(on('v1', { context: 'The visual shows four fixes.' }));
  assert.equal(refused.code, 1);
  assert.match(refused.err, /question v1 names the card's visual in its context but has no url; set url to visuals\/A1\/four-fixes\.html/);
  assert.equal((await add(on('v2', { context: 'See four-fixes.html.' }))).code, 1);
  fs.mkdirSync(site('orch', 'public', 'visuals', 'A1'), { recursive: true });
  fs.writeFileSync(site('orch', 'public', 'visuals', 'A1', 'four-fixes.html'), '<p>Four fixes</p>');
  assert.equal((await add(on('v3', { context: 'The visual shows four fixes.', url: 'visuals/A1/four-fixes.html' }))).code, 0);
  assert.equal((await add(on('v4', { context: 'Four fixes are left: the badge, the header, the footer and the toast.' }))).code, 0);
});

test('question add refuses a visuals url whose page the board does not serve', async () => {
  write(path.join(home, 'q.json'), question('v1', { topic: 'item:w/A1', url: 'visuals/A1/report.html' }));
  const r = await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'));
  assert.equal(r.code, 1);
  assert.match(r.err, /question v1\.url names visuals\/A1\/report\.html, which the board does not serve: no file at .*report\.html/);
  write(site('orch', 'public', 'visuals', 'A1', 'report.html'), '<p>Report</p>');
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
});
