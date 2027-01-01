import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addPrototype } from './store.mjs';
import { hubAddress } from '../shared/hub-call.mjs';
import { closeTask, home, at, site, write, read, run, board, question, designPath, recordPrototype, addPrototypeQuestion, addConfirm, prototypeRefusal, record, addEvents, itemOf, threadOf, boardsManifest } from './board-fixture.mjs';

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
  assert.equal((await closeTask('orch', 'w/ENG-1', { by: 'tap', text: 'Done.' })).code, 0);
  write(path.join(home, 'card.json'), question('q-done', { topic: 'item:w/ENG-1' }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'card.json'))).code, 0);
  const added = read(site('orch', 'data', 'owner.json')).items;
  assert.deepEqual(added.map((q) => q.id), ['q1', 'q2', 'q4', 'q5', 'q-merged', 'q-done']);
  assert.ok(added.every((q) => !Number.isNaN(Date.parse(q.asked_at))));
});

// [An install's address is made when it is used](../docs/adr/2026-12-31-2359-an-installs-address-is-made-when-it-is-used.md)
test('a question’s full address of one of the hub’s own pages is stored without a host', async () => {
  boardsManifest();
  await recordPrototype();
  // The fixture's commands know their hub by port 1.
  assert.equal((await addPrototypeQuestion(hubAddress('/orch/prototype-site.html?q=q1', 1))).code, 0);
  write(path.join(home, 'q.json'), question('q2', { url: hubAddress('/audit/notes.html', 1) }));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  assert.deepEqual(read(site('orch', 'data', 'owner.json')).items.map((q) => q.url), ['prototype-site.html?q=q1', '/audit/notes.html']);
});

// docs/adr/2026-12-31-2340-a-prototypes-options-are-one-page.md
test('prototype add records a topic and prints the one file to write and its format; list shows it and rm drops it, keeping the file', async () => {
  const r = await board('prototype', 'add', 'hub-moon', '--site', 'orch', '--title', 'Hub moon', '--card', 'w/A1', '--option', 'A:Moon with hover text', '--option', 'B:Moon with tap bubble');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.deepEqual(r.out.split('\n').slice(0, 4), ['prototype hub-moon recorded for A1', 'page prototype-hub-moon.html', `file ${designPath('hub-moon')}`, 'The file draws every option, as one page:']);
  for (const want of ['export function render(stage, kit)', 'kit.onOption((key) =>', '#stage[data-option="B"]', 'starts as a plain page']) assert.ok(r.out.includes(want), want);
  const [record] = read(site('orch', 'data', 'prototypes.json')).prototypes;
  assert.deepEqual({ ...record, at: undefined }, { id: 'hub-moon', topic: 'hub-moon', title: 'Hub moon', card: 'w/A1', options: [{ key: 'A', label: 'Moon with hover text' }, { key: 'B', label: 'Moon with tap bubble' }], design: 'design.js', scripts: 'none', at: undefined });
  const sun = await board('prototype', 'add', 'hub-sun', '--site', 'orch', '--title', 'Hub sun', '--option', 'A:Sun', '--board-scripts');
  assert.equal(sun.code, 0);
  assert.ok(sun.out.includes("the board page's own stylesheets and scripts") && !sun.out.includes('plain page'), sun.out);
  assert.equal(read(site('orch', 'data', 'prototypes.json')).prototypes[1].scripts, 'board');
  assert.equal((await board('prototype', 'rm', 'hub-sun', '--site', 'orch')).code, 0);
  assert.equal((await board('prototype', 'list', '--site', 'orch')).out, 'hub-moon · Hub moon · A: Moon with hover text, B: Moon with tap bubble · w/A1\n');
  write(designPath('hub-moon'), 'export function render() {}');
  assert.equal((await board('prototype', 'rm', 'hub-moon', '--site', 'orch')).code, 0);
  assert.equal((await board('prototype', 'list', '--site', 'orch')).out, 'no prototypes recorded\n');
  assert.ok(fs.existsSync(designPath('hub-moon')));
});

test('prototype add refuses a bad topic, key or label, no options, a repeated key, an unknown card, a recorded topic and a hand-written page', async () => {
  await recordPrototype('taken');
  write(site('orch', 'public', 'prototype-old.html'), '<p>Hand-written</p>');
  const before = read(site('orch', 'data', 'prototypes.json'));
  const refusals = [
    [['Bad_Topic', '--option', 'A:Keep'], 'a prototype topic uses only a-z, 0-9 and "-", not "Bad_Topic"'],
    [['t', '--option', 'a:Keep'], '--option takes KEY:"Label" with KEY one capital letter, not "a:Keep"'],
    [['t', '--option', 'AB:Keep'], '--option takes KEY:"Label" with KEY one capital letter, not "AB:Keep"'],
    [['t', '--option', 'A:A. Keep'], '--option A\'s label starts with "A. "; the pill shows the label alone, so drop the letter'],
    [['t', '--option', 'A: '], '--option A\'s label must be non-empty text'],
    [['t'], 'prototype add needs an --option KEY:"Label" for each option'],
    [['t', '--option', 'A:Keep', '--option', 'A:Drop'], '--option A is given twice'],
    [['t', '--option', 'A:Keep', '--card', 'w/Z9'], 'item file "w" has no item "Z9"'],
    [['taken', '--option', 'A:Keep'], 'prototype taken is already recorded; run prototype rm taken first, or pick another topic'],
    [['old', '--option', 'A:Keep'], 'public/prototype-old.html is a hand-written page that questions may link; pick another topic'],
  ];
  for (const [args, line] of refusals) {
    assert.deepEqual(await board('prototype', 'add', ...args, '--site', 'orch', '--title', 'T'), { code: 1, out: '', err: line + '\n' }, line);
  }
  const old = await board('prototype', 'add', 't', '--take', 'A:Keep', '--site', 'orch', '--title', 'T');
  assert.equal(old.code, 2);
  assert.match(old.err, /--take/, 'the flag of the word before is no flag');
  assert.deepEqual(read(site('orch', 'data', 'prototypes.json')), before);
});

// docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md
test('prototype adds of different topics at once all survive, and the same topic twice is refused', async () => {
  const orch = site('orch');
  const add = (topic) => addPrototype(orch, { topic, title: topic, options: ['A:Keep'] });
  const recorded = () => read(site('orch', 'data', 'prototypes.json')).prototypes;
  await Promise.all([add('par-a'), add('par-b'), add('par-c')]);
  assert.deepEqual(recorded().map((p) => [p.id, p.topic]).sort(), [['par-a', 'par-a'], ['par-b', 'par-b'], ['par-c', 'par-c']]);
  const twice = await Promise.allSettled([add('same'), add('same')]);
  assert.deepEqual(twice.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(twice.find((r) => r.status === 'rejected').reason.message, 'prototype same is already recorded; run prototype rm same first, or pick another topic');
  assert.equal(recorded().filter((p) => p.topic === 'same').length, 1);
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
test("question resolve ends a prototype round nobody answered, on a card that stays discussing", async () => {
  await recordPrototype();
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'discussing', '--text', 'Its shape is open.')).code, 0);
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  assert.equal((await add(question('r1', { topic: 'item:w/A1', url: 'prototype-site.html?q=r1' }))).code, 0);
  write(path.join(home, 'brief.md'), 'Draw it.');
  assert.equal((await board('item', 'brief', 'w/A1', '--site', 'orch', '--kind', 'prototype', '--file', path.join(home, 'brief.md'))).code, 0);
  assert.equal((await board('question', 'resolve', 'r1', '--site', 'orch', '--note', 'Moot: you chose another shape.')).code, 0);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].resolved, 'Moot: you chose another shape.');
  assert.equal(itemOf().phase, 'discussing');
});

test('question resolve on a prototype question with a pick resolves it, and one a note resolved is left as it is', async () => {
  await recordPrototype();
  assert.equal((await addPrototypeQuestion()).code, 0);
  const file = site('orch', 'data', 'owner.json');
  const fresh = read(file);
  const resolve = () => board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Picked A.');
  addEvents({ id: 'answer-q1-noted', ts: '2026-10-23T10:00:00Z', kind: 'owner-answer', data: { id: 'q1', choice: 'A', note: 'Bigger' } });
  assert.equal((await resolve()).code, 0);
  assert.equal(read(file).items[0].resolved, 'Picked A.');
  addEvents({ id: 'answer-q1-note', ts: '2026-10-23T10:40:00Z', kind: 'owner-answer', data: { id: 'q1', choice: null, note: 'Make it blue' } });
  const noted = { ...fresh, items: [{ ...fresh.items[0], resolved: 'Answered with a note', resolved_at: '2026-10-23T10:40:01Z' }] };
  write(file, noted);
  assert.equal((await resolve()).code, 0);
  assert.deepEqual(read(file), noted);
});

// [Whatever an agent hands back ends the request it answers](../docs/adr/2026-12-26-1030-whatever-an-agent-hands-back-ends-the-request-it-answers.md)
test("the orchestrator's question add ends no request of the owner's, a round of it or not, and its question resolve does", async () => {
  await recordPrototype();
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  const resolved = (id) => read(site('orch', 'data', 'owner.json')).items.find((q) => q.id === id).resolved;
  for (const { id, kind, next } of [
    { id: 'asked', kind: 'prototype-request', next: question('r1', { url: 'prototype-site.html?q=r1', round_of: 'asked' }) },
    { id: 'deeper', kind: 'grill-more', next: question('r2') },
  ]) {
    assert.equal((await add(question(id))).code, 0);
    addEvents({ id: `r-${id}`, ts: '2026-10-23T10:00:00Z', kind, data: { key: 'w/A1', question: id, note: 'More' } });
    const added = await add(next);
    assert.equal(added.code, 0, added.err);
    assert.equal(resolved(id), undefined, id);
    assert.deepEqual(await board('question', 'resolve', id, '--site', 'orch', '--note', 'Answered in the thread.'), { code: 0, out: `question ${id} resolved\n`, err: '' });
    assert.equal(resolved(id), 'Answered in the thread.');
  }
});

// docs/adr/2026-11-13-2030-question-resolve-takes-close-so-implement-never-flashes.md
test('question resolve --close or --implement resolves the question, writes the note to the thread and marks the card waiting', async () => {
  const add = async (id) => { write(path.join(home, 'q.json'), question(id, { topic: 'item:w/A1' })); assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0); };
  const resolved = () => read(site('orch', 'data', 'owner.json')).items.map((q) => q.resolved);
  await add('qc');
  assert.equal((await board('question', 'resolve', 'qc', '--site', 'orch', '--note', 'Close it.', '--close')).code, 0);
  assert.deepEqual(resolved(), ['Close it.']);
  assert.equal(itemOf().waits_on_owner.on, 'close');
  // The fixture's card is ready, so the question staged it, with its line.
  assert.deepEqual(threadOf().map((l) => l.text), ['1 question added', 'Marked as staged', 'Close it.']);
  // Only a card with no Start owes one.
  assert.equal((await board('item', 'set', 'w/A1', '--site', 'orch', '--phase', 'discussing', '--text', 'Its scope is open.')).code, 0);
  await add('qi');
  assert.equal((await board('question', 'resolve', 'qi', '--site', 'orch', '--note', 'Build it.', '--implement')).code, 0);
  assert.equal(itemOf().waits_on_owner.on, 'implement');
  await add('qb');
  assert.equal((await board('question', 'resolve', 'qb', '--site', 'orch', '--note', 'x', '--close', '--implement')).code, 2);
  assert.deepEqual(resolved(), ['Close it.', 'Build it.', undefined]);
});

// An old question stored on a board topic, from before every question sat on a task.
test('question resolve --close on a question with no card refuses and leaves it open', async () => {
  write(site('orch', 'data', 'owner.json'), { topics: [{ id: 'site', title: 'Site' }], items: [question('qs', { topic: 'site' })] });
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

test('question add with round_of is numbered as the next prototype round of the question it names, and leaves that one as it is', async () => {
  await recordPrototype();
  await recordPrototype('next');
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });
  assert.equal((await add(on('plain'))).code, 0);
  const file = site('orch', 'data', 'owner.json');
  for (const [q, err] of [
    [on('r1', { url: 'prototype-site.html?q=r1', round_of: 'nope' }), 'question r1.round_of names no question "nope" in owner.json'],
    [on('r1', { url: 'prototype-site.html?q=r1', round_of: 'plain', topic: 'item:w/ENG-1' }), 'question r1.round_of names plain on topic item:w/A1; a round stays on its question\'s topic, item:w/ENG-1'],
    [on('r1', { round_of: 'plain' }), 'question r1.round_of needs a url on a recorded prototype, prototype-<topic>.html?q=r1'],
  ]) assert.deepEqual(await add(q), { code: 1, out: '', err: err + '\n' });
  assert.deepEqual(read(file).items.map((q) => q.id), ['plain']);

  const first = await add(on('r1', { url: 'prototype-site.html?q=r1', round_of: 'plain' }));
  assert.deepEqual(first.out.split('\n').slice(1), ['']);
  addConfirm('r1', false);
  const second = await add(on('r2', { url: 'prototype-next.html?q=r2', round_of: 'r1-confirm' }));
  assert.deepEqual(second.out.split('\n').slice(1), ['']);
  const items = read(file).items;
  assert.deepEqual(items.map((q) => [q.id, q.round ?? null, q.round_of ?? null, q.resolved ?? null]), [
    ['plain', null, null, null], ['r1', 1, 'plain', null], ['r1-confirm', 1, null, null], ['r2', 2, 'r1-confirm', null]]);
});

test('question add with reask_of asks a resolved question again on its topic, resolving the old one again as asked again', async () => {
  const add = async (q) => { write(path.join(home, 'q.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json')); };
  const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });
  assert.equal((await add([on('old'), on('live')])).code, 0);
  const file = site('orch', 'data', 'owner.json');
  for (const [q, err] of [
    [on('new', { reask_of: 'nope' }), 'question new.reask_of names no question "nope" in owner.json'],
    [on('new', { reask_of: 'old', topic: 'item:w/ENG-1' }), 'question new.reask_of names old on topic item:w/A1; a re-ask stays on its question\'s topic, item:w/ENG-1'],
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
  const unrecorded = 'question q1.url names prototype-site.html, which is not a recorded prototype; record it with board.mjs prototype add site --title "…" --option A:"…", then write its file';
  const page = site('orch', 'public', 'prototype-site.html');
  write(page, '<script src="prototype-switcher.js"></script><script>PrototypeSwitcher.mount({prototypeOptions: {A: "Keep", B: "Drop"}, render(key) {}});</script>');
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

test('question add refuses options that are not the recorded ones in order, and a prototype with no file yet, naming the option for one with a file per option', async () => {
  await recordPrototype('site', ['A:Keep', 'B:Drop'], false);
  const swapped = [{ id: 'B', label: 'Drop' }, { id: 'A', label: 'Keep', recommended: true }];
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: swapped }), 'question q1.options ids B, A must be a non-empty subset of the prototype\'s options in prototype-site.html, in their order: A, B');
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: [{ id: 'C', label: 'Other' }] }), 'question q1.options ids C must be a non-empty subset of the prototype\'s options in prototype-site.html, in their order: A, B');
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: [{ id: 'A', label: 'Keep' }, { id: 'A', label: 'Again' }] }), 'question q1 has two options with id "A"');
  prototypeRefusal(await addPrototypeQuestion(undefined, { options: [] }), 'question q1.options must be a non-empty array');
  const lone = { options: [{ id: 'A', label: 'Keep' }] };
  prototypeRefusal(await addPrototypeQuestion(undefined, lone), `question q1.url prototype site has no file yet; write ${designPath('site')}`);
  const records = site('orch', 'data', 'prototypes.json');
  const { prototypes: [{ design, ...before }] } = read(records);
  const optionPath = (key) => path.join(path.dirname(designPath('site')), `${key}.js`);
  write(records, { prototypes: [before] });
  write(optionPath('A'), 'export function render() {}');
  prototypeRefusal(await addPrototypeQuestion(undefined, lone), `question q1.url option B has no file yet; write ${optionPath('B')}`);
  write(records, { prototypes: [{ ...before, design }] });
  write(designPath('site'), 'export function render() {}');
  const url = 'prototype-site.html?variant=B&q=q1#top';
  const result = await addPrototypeQuestion(url);
  assert.equal(result.code, 0, result.err);
  assert.equal(read(site('orch', 'data', 'owner.json')).items[0].url, url);
});

test('a prototype question accepts a non-empty subset of the prototype\'s options in their recorded order', async () => {
  await recordPrototype('site', ['A:Keep', 'B:Drop', 'C:Change', 'D:Wait']);
  for (const [n, ids] of [['one', ['A']], ['last', ['D']], ['some', ['B', 'D']]]) {
    write(path.join(home, 'q.json'), question(n, { url: `prototype-site.html?q=${n}`, options: ids.map((id) => ({ id, label: `Option ${id}` })) }));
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
  for (const q of [on('moon', 'item:w/A1', 'site'), on('elsewhere', 'item:w/ENG-1', 'site'), on('different', 'item:w/A1', 'other')]) assert.deepEqual((await add(q)).out.split('\n').slice(1), ['']);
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
});

test('resolving a question records when', async () => {
  write(path.join(home, 'q.json'), question('q1'));
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
  assert.equal((await board('question', 'resolve', 'q1', '--site', 'orch', '--note', 'Kept it.')).code, 0);
  const owner = read(site('orch', 'data', 'owner.json'));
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
  await ok('item', 'add', 'w/B2', '--phase', 'discussing', '--text', 'First.', '--parent', 'w/A1', '--title', 'feat: two');
  await ok('item', 'add', 'w/C3', '--phase', 'discussing', '--text', 'First.', '--parent', 'w/A1', '--title', 'feat: three');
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

test('question move writes a Questions added line on the task the question arrives on, and none when it was already there', async () => {
  const move = async (...args) => { const r = await board('question', 'move', ...args, '--site', 'orch'); assert.equal(r.code, 0, r.err); };
  await board('item', 'add', 'w/B2', '--parent', 'w/A1', '--title', 'feat: two', '--site', 'orch');
  write(site('orch', 'data', 'owner.json'), { topics: [], items: [question('q1', { topic: 'item:w/A1' }), question('q2', { topic: 'item:w/A1' }), question('q3', { topic: 'item:w/B2' })] });
  const added = (id) => threadOf(id).filter((m) => m.line === 'questions-added').map(({ text, link, questions }) => ({ text, link, questions }));

  await move('q1,q2', '--to', 'w/A1');
  assert.equal(fs.existsSync(site('orch', 'data', 'threads', 'w__A1.jsonl')), false, 'no line, so no thread yet');

  await move('q3', '--to', 'w/A1');
  assert.deepEqual(added('A1'), [{ text: '1 question added', link: 'questions.html#q3', questions: ['q3'] }]);
});

// docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md
test("each batch of questions published on a card stores one Questions added line in its thread, holding its ids and linking to its first", async () => {
  write(path.join(home, 'q.json'), [question('qa', { topic: 'item:w/A1' }), question('qb', { topic: 'item:w/A1' }), question('qc', { topic: 'item:w/ENG-1' })]);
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

test("on a task with a visual or prototype, question add takes a question only with a url or no_page, whatever its words", async () => {
  const add = async (q) => { write(path.join(home, 'v.json'), q); return await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'v.json')); };
  const on = (id, extra = {}) => question(id, { topic: 'item:w/A1', ...extra });
  const words = 'The visual and the prototype show four fixes.';
  // A task with no page needs neither.
  assert.equal((await add(on('v0', { context: words }))).code, 0);
  // Placed before the prototype recorded below, which is then the newer page.
  const visual = { ts: '2026-10-23T10:00:00Z', who: 'claude', kind: 'visual', text: 'Four fixes', link: 'visuals/A1/four-fixes.html' };
  fs.mkdirSync(path.dirname(site('orch', 'data', 'threads', 'w__A1.jsonl')), { recursive: true });
  fs.appendFileSync(site('orch', 'data', 'threads', 'w__A1.jsonl'), JSON.stringify(visual) + '\n');
  const refused = await add(on('v1', { context: 'Four fixes are left.' }));
  assert.equal(refused.code, 1);
  assert.match(refused.err, /question v1 has no url and its task has a page: set url to visuals\/A1\/four-fixes\.html so the sheet links it, or, if it isn't about that page, add "no_page": true/);
  assert.equal((await add(on('v2'))).code, 1);
  assert.equal((await add(on('v3', { no_page: false }))).code, 1);
  assert.match((await add(on('v4', { no_page: 'yes' }))).err, /question v4\.no_page must be true or false/);
  assert.equal((await add(on('v5', { context: words, no_page: true }))).code, 0);
  fs.mkdirSync(site('orch', 'public', 'visuals', 'A1'), { recursive: true });
  fs.writeFileSync(site('orch', 'public', 'visuals', 'A1', 'four-fixes.html'), '<p>Four fixes</p>');
  assert.equal((await add(on('v6', { context: words, url: 'visuals/A1/four-fixes.html' }))).code, 0);
  // The refusal names the newest page, a prototype recorded after the visual included.
  assert.equal((await board('prototype', 'add', 'look', '--site', 'orch', '--title', 'Look', '--card', 'w/A1', '--option', 'A:Keep')).code, 0);
  assert.match((await add(on('v7'))).err, /set url to prototype-look\.html\?q=v7 so/);
});

test('question add refuses a visuals url whose page the board does not serve', async () => {
  write(path.join(home, 'q.json'), question('v1', { topic: 'item:w/A1', url: 'visuals/A1/report.html' }));
  const r = await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'));
  assert.equal(r.code, 1);
  assert.match(r.err, /question v1\.url names visuals\/A1\/report\.html, which the board does not serve: no file at .*report\.html/);
  write(site('orch', 'public', 'visuals', 'A1', 'report.html'), '<p>Report</p>');
  assert.equal((await board('question', 'add', '--site', 'orch', '--file', path.join(home, 'q.json'))).code, 0);
});
