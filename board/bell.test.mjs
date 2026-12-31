// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md):
// the owner's bell on a card (a card-bell tap) is its item's own bell field, each set and cancel the owner's line in its
// thread; the board server pushes once each time the task goes idle (bell-step.mjs bellStep; server.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { site, lines, read, write, board } from './board-fixture.mjs';
import { buildBoard, tapPlan, ownerActions } from './domain.mjs';
import { bellStep, summaryWaits } from './bell-step.mjs';
import { recordOwnerTap, remindItem } from './cards.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';

const items = () => read(site('audit', 'data', 'items.json')).items;
const item = (id) => items().find((it) => it.id === id);
const stored = (id) => [item(id).bell, item(id).remind_when];
const thread = (id) => {
  const file = site('audit', 'data', 'threads', `audit__${id}.jsonl`);
  return fs.existsSync(file) ? lines(file) : [];
};
const card = (id, extra = {}) => {
  const file = site('audit', 'data', 'items.json');
  write(file, { ...read(file), items: [...read(file).items, { id, title: `feat: ${id}`, lane: 'progress', ...extra }] });
};
const bell = (id, on) => recordOwnerTap(site('audit'), 'card-bell', { key: `audit/${id}`, on, sendId: `s-${id}-${on}` });
const bellLines = (id) => thread(id).filter((m) => m.command === 'belled' || m.command === 'unbelled').map((m) => [m.who, m.text, m.sendId]);

test("the owner's bell and a reminder stand side by side on a task, and the lit bell's tap takes off both, each the owner's line", async () => {
  card('B1');
  assert.ok(await bell('B1', true));
  assert.deepEqual(stored('B1'), [true, undefined]);
  assert.equal(await bell('B1', true), null, 'a second bell changes nothing');
  assert.ok(await bell('B1', false));
  assert.deepEqual(stored('B1'), [undefined, undefined]);
  assert.equal(await bell('B1', false), null, 'no bell or reminder, nothing to take off');
  card('B2', { remind_when: 'done' });
  assert.ok(await bell('B2', false), "the lit bell cancels the orchestrator's reminder too");
  assert.deepEqual(stored('B2'), [undefined, undefined]);
  card('B3', { remind_when: 'needs-you' });
  assert.ok(await bell('B3', true));
  assert.deepEqual(stored('B3'), [true, 'needs-you'], 'a bell leaves the reminder');
  await remindItem(site('audit'), 'audit/B3', { when: 'done', cancel: false });
  assert.deepEqual(stored('B3'), [true, 'done'], 'a reminder leaves the bell');
  assert.ok(await bell('B3', false));
  assert.deepEqual(stored('B3'), [undefined, undefined]);
  assert.deepEqual(bellLines('B1'), [['love', 'Bell on', 's-B1-true'], ['love', 'Bell off', 's-B1-false']]);
  assert.deepEqual(bellLines('B2'), [['love', 'Bell off', 's-B2-false']]);
});

test('a bell on a Done task changes nothing', async () => {
  card('B4', { lane: 'done', closed_at: '2026-11-20T00:00:00.000Z' });
  assert.equal(await bell('B4', true), null);
  assert.deepEqual(stored('B4'), [undefined, undefined]);
  assert.deepEqual(bellLines('B4'), []);
});

test('a bell stored as an every-stage reminder becomes the bell field, once', async () => {
  card('B5', { remind_when: 'every-stage' });
  card('B6', { remind_when: 'done' });
  const list = MIGRATIONS.filter((m) => m.id === 'bell-field');
  const said = [];
  assert.deepEqual(await runMigrations('board', { site: site('audit'), list, log: (l) => said.push(l), error: (...e) => assert.fail(e.join(' ')) }), ['bell-field']);
  assert.deepEqual([stored('B5'), stored('B6')], [[true, undefined], [undefined, 'done']]);
  assert.deepEqual(said, ['items.json: moved the bell of B5 to its own field']);
});

test("a card-bell tap is written to the item file with no event, refused with why when it changes nothing", () => {
  const tapCard = { key: 'w/A1', ref: '#1', kind: 'work', lane: 'progress' };
  assert.deepEqual(tapPlan(tapCard, 'card-bell', { key: 'w/A1', on: true }), [{ do: 'record', nothing: '#1 already has its bell or is done, so nothing changed.', stops: false }]);
  assert.deepEqual(tapPlan(tapCard, 'card-bell', { key: 'w/A1', on: false }), [{ do: 'record', nothing: '#1 has no bell or reminder, so nothing changed.', stops: false }]);
});

const summaryOf = (id) => item(id).bell_summary?.text;
const cli = (...args) => board(...args, '--site', 'audit');

test('a summary is kept with a thread line on a belled task, its refs written out, and alone with item summary', async () => {
  card('S1', { bell: true });
  const said = await cli('thread', 'audit/S1', '--text', 'Both fit.', '--summary', 'Pick a colour. Both fit beside {ref1}.', '--ref', '{"type":"pr","project":"acme/app","id":9}', '--ref', '{"type":"pr","project":"acme/app","id":9}');
  assert.notEqual(said.code, 0, 'a ref no placeholder names is refused');
  const kept = await cli('thread', 'audit/S1', '--text', 'Both fit.', '--summary', 'Pick a colour. Both fit beside {ref1}.', '--ref', '{"type":"pr","project":"acme/app","id":9}');
  assert.equal(kept.code, 0, kept.err);
  assert.equal(summaryOf('S1'), 'Pick a colour. Both fit beside acme/app#9.');
  assert.doesNotMatch(kept.out, /bell is on/);
  assert.equal(thread('S1').at(-1).text, 'Both fit.', 'the summary is no thread line');
  const alone = await cli('item', 'summary', 'audit/S1', '--text', 'It landed.');
  assert.equal(alone.code, 0, alone.err);
  assert.equal(summaryOf('S1'), 'It landed.');
  assert.ok(await bell('S1', false));
  assert.equal(summaryOf('S1'), undefined, 'the summary goes with the bell');
});

test('a line asks for the summary only on a belled task, and a task with no bell keeps none', async () => {
  card('S2', { bell: true });
  card('S3');
  const asked = await cli('thread', 'audit/S2', '--text', 'Looking.');
  assert.equal(asked.code, 0, 'a line with no summary goes through');
  assert.match(asked.out, /bell is on.*item summary audit\/S2 --text/);
  assert.doesNotMatch((await cli('thread', 'audit/S3', '--text', 'Looking.')).out, /bell/);
  const dropped = await cli('thread', 'audit/S3', '--text', 'Looking.', '--summary', 'Nothing yet.');
  assert.equal(dropped.code, 0, dropped.err);
  assert.match(dropped.out, /no bell, so its summary was not kept/);
  assert.equal(summaryOf('S3'), undefined);
  const refused = await cli('item', 'summary', 'audit/S3', '--text', 'Nothing yet.');
  assert.notEqual(refused.code, 0);
  assert.match(refused.err, /has no bell/);
  const comment = await cli('thread', 'audit/S2', '--text', 'Looks good.', '--who', 'Jamie', '--via', 'github', '--summary', 'Nothing yet.');
  assert.notEqual(comment.code, 0);
  assert.match(comment.err, /--summary goes with your own words/);
  assert.equal(summaryOf('S2'), undefined, "another person's comment writes no summary");
});

const at = (minute) => `2026-12-23T10:${String(minute).padStart(2, '0')}:00.000Z`;
const question = (id, minute = 0) => ({ id, topic: 'item:w/A1', question: `Question ${id}?`, options: [{ id: 'a', label: 'A' }], asked_at: at(minute) });
const START = { waits_on_owner: { on: 'implement', at: at(0) } };
const LANDED = { lane: 'done', closed_at: at(30), landed_sha: 'abc1234def' };
const grill = (minute, more = {}) => ({ grill: { kind: 'grill', started: at(minute), ...more } });
const wrote = (minute, text = 'Six questions.') => ({ ts: at(minute), who: 'claude', actor: { role: 'orchestrator' }, text });
const summed = (minute, text = 'Answer the questions. The plan is drafted.') => ({ bell_summary: { at: at(minute), text } });

// One belled task over the server's checks: check(minute, {item, agents, lines, asked, topic, out}) builds the board as
// it stands then and steps its bell. → the pushes' [title, body]; waits() the summary waits left open.
function following(first = {}) {
  let seen = first;
  let built;
  const check = (minute, { item: over = {}, agents = {}, lines: said = [], asked = [], topic = null, out = false, extra = [] } = {}) => {
    built = buildBoard({ now: Date.parse(at(minute)), owner: { items: asked }, events: [], working: {}, delivered: {}, topic, threads: { 'w/A1': said },
      files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [{ id: 'A1', title: 'Ship the bell', created: at(0), sorted_at: at(0), phase: 'discussing', lane: 'todo', bell: true, ...over }, ...extra] } }] });
    const step = bellStep(built.items, ownerActions(built), seen, { at: at(minute), out });
    seen = step.seen;
    check.last = step;
    return step.pushes.map((p) => [p.title, p.body]);
  };
  check.last = /** @type {any} */ (null);
  check.waits = () => summaryWaits(built.items, seen).map((w) => [w.key, w.kind, w.since]);
  check.seen = () => seen;
  return check;
}
const ANSWER = 'A1: Review question';

test('a grill that ends with questions pushes once, with the summary the orchestrator wrote after it', () => {
  const check = following();
  const asked = [question('q1', 5)];
  assert.deepEqual(check(4, { agents: grill(1) }), [], 'the grill runs');
  assert.deepEqual(check(5, { agents: grill(1), asked }), [], 'its question is up and it still runs');
  assert.deepEqual(check(6, { agents: grill(1, { done: at(6) }), asked }), [], 'its output waits on the orchestrator');
  assert.deepEqual(check.waits(), []);
  const answered = { agents: grill(1, { done: at(6) }), asked, lines: [wrote(8)], item: summed(8) };
  assert.deepEqual(check(9, answered), [[ANSWER, 'Answer the questions. The plan is drafted.']]);
  assert.deepEqual(check(10, answered), [], 'once');
  assert.deepEqual(check(11, { ...answered, asked: [...asked, question('q2', 11)] }), [], 'a changed count is the same idle stretch');
  assert.deepEqual(check(12, { ...answered, item: summed(12, 'A later one') }), [], 'so is a later summary');
  assert.deepEqual(check.waits(), []);
});

test('a question asked while a visual is drawn waits for it, and a summary written meanwhile is out of date', () => {
  const check = following();
  const asked = [question('q1', 2)];
  const visual = (more = {}) => ({ 'visual-1': { kind: 'visual', started: at(1), ...more } });
  assert.deepEqual(check(2, { agents: visual(), asked, item: summed(2), lines: [wrote(2)] }), []);
  assert.deepEqual(check(5, { agents: visual({ done: at(4) }), asked, item: summed(2), lines: [wrote(2), wrote(5)] }), []);
  assert.deepEqual(check.waits(), [['w/A1', 'summary', at(5)]], 'the summary from before the visual ended tells half');
  assert.deepEqual(check(6, { agents: visual({ done: at(4) }), asked, item: summed(6), lines: [wrote(2), wrote(5)] }), [[ANSWER, 'Answer the questions. The plan is drafted.']]);
});

test('a land with no summary opens one wait and pushes once its summary is written, which ends the bell', () => {
  const check = following();
  check(10, { item: { lane: 'progress' }, agents: { main: { kind: 'claude', started: at(5) } } });
  assert.deepEqual(check(31, { item: { ...LANDED, ...summed(9) } }), [], 'a summary from before the land does not tell it');
  assert.deepEqual(check.waits(), [['w/A1', 'summary', at(31)]]);
  assert.deepEqual(check(32, { item: LANDED }), []);
  assert.deepEqual(check.waits(), [['w/A1', 'summary', at(31)]], 'the same wait');
  assert.deepEqual(check(33, { item: { ...LANDED, ...summed(33, 'Nothing to do. The bell now rings once.') } }), [['A1 merged', 'Nothing to do. The bell now rings once.']]);
  assert.equal(check.last.pushes[0].unseen, true, 'Done goes only unseen');
  assert.deepEqual(check.seen(), {});
});

test("with the orchestrator out of usage or down, the board's plain words go at once and nothing follows", () => {
  const check = following();
  check(1, { agents: grill(1) });
  const idle = { asked: [question('q1', 2)] };
  assert.deepEqual(check(2, { ...idle, out: true }), [[ANSWER, 'Question q1?']]);
  assert.equal(Boolean(check.last.pushes[0].unseen), false, 'what needs the owner always goes');
  assert.deepEqual(check(3, idle), []);
  assert.deepEqual(check(4, { ...idle, item: summed(4) }), [], 'the late summary is no second push');
  assert.deepEqual(check.waits(), []);
  const lands = following();
  lands(10, { item: { lane: 'progress' }, agents: { main: { kind: 'claude', started: at(5) } } });
  assert.deepEqual(lands(31, { item: LANDED }), [], 'it waits while the orchestrator can write');
  assert.deepEqual(lands(32, { item: LANDED, out: true }), [['A1 merged', 'Ship the bell']], 'and goes plain once it cannot');
});

test('a question pushes once, as the question, though its task reads Action needed from In Progress', () => {
  const check = following();
  check(1, { agents: grill(1) });
  const asked = [question('q1', 2)];
  assert.deepEqual(check(3, { asked, item: summed(3) }), [[ANSWER, 'Answer the questions. The plan is drafted.']]);
  for (const lane of ['progress', 'review', 'todo']) {
    assert.deepEqual(check(4, { asked, item: { lane, ...summed(3) } }), [], `no second push in ${lane}`);
  }
  const started = following();
  started(1, { agents: grill(1) });
  assert.deepEqual(started(3, { asked, item: { lane: 'progress' }, out: true }), [[ANSWER, 'Question q1?']]);
});

test('a task queued, blocked, building, paused or left to a teammate pushes nothing', () => {
  const build = (more = {}) => ({ main: { kind: 'claude', started: at(5), ...more } });
  const cases = {
    'ready for a slot': { item: { phase: 'ready', ready_at: at(1) } },
    'blocked by another task': { item: { phase: 'ready', ready_at: at(1), deps: ['A2'] }, extra: [{ id: 'A2', title: 'Other', lane: 'progress' }] },
    'blocked until a date': { item: { phase: 'ready', ready_at: at(1), blocked_until: '2027-01-01T09:00' } },
    building: { item: { lane: 'progress' }, agents: build() },
    'a paused build': { item: { lane: 'progress' }, agents: build({ pause: { cause: 'usage', words: 'usage limit', asked: at(6), paused: at(7) } }) },
    'a discussion nobody asked anything in': { lines: [wrote(8)] },
  };
  for (const [name, state] of Object.entries(cases)) {
    const check = following();
    check(1, { agents: grill(1) });
    assert.deepEqual(check(9, { ...state, out: true }), [], name);
    assert.deepEqual(check.waits(), [], name);
  }
});

test('what the owner owes counts on a blocked task and on a paused build', () => {
  const asked = [question('q1', 2)];
  const paused = { main: { kind: 'claude', started: at(5), pause: { cause: 'usage', words: 'usage limit', asked: at(6), paused: at(7) } } };
  for (const state of [{ asked, item: { blocked_until: 'the API ships' } }, { asked, item: { lane: 'progress' }, agents: paused }]) {
    const check = following();
    check(1, { agents: grill(1) });
    assert.deepEqual(check(9, { ...state, out: true }).map(([, body]) => body), ['Question q1?']);
  }
});

test('each time it goes idle again it pushes again, needing a summary written since', () => {
  const check = following();
  check(1, { agents: grill(1) });
  assert.equal(check(3, { item: { ...START, ...summed(2) } }).length, 1);
  assert.deepEqual(check(5, { agents: grill(4), item: { ...START, ...summed(2) } }), []);
  assert.deepEqual(check(6, { item: { ...START, ...summed(2) } }), []);
  assert.deepEqual(check.waits(), [['w/A1', 'summary', at(6)]], 'the one already sent is used up');
  assert.deepEqual(check(7, { item: { ...START, ...summed(7, 'Tap Start.') } }), [['A1: Start', 'Tap Start.']]);
});

test("while the orchestrator works on the task its push waits, and taking it up on an idle task starts no new stretch", () => {
  const topic = { key: 'w/A1', since: at(2) };
  const check = following();
  check(1, { agents: grill(1) });
  assert.deepEqual(check(3, { item: { ...START, ...summed(3) }, topic }), []);
  assert.deepEqual(check.waits(), []);
  assert.equal(check(4, { item: { ...START, ...summed(3) } }).length, 1);
  assert.deepEqual(check(5, { item: { ...START, ...summed(3) }, topic: { key: 'w/A1', since: at(5) } }), []);
  assert.deepEqual(check(6, { item: { ...START, ...summed(6) } }), []);
});

test('a bell set on an idle task, and one stored in the shape before this one, push nothing for the state they are in', () => {
  for (const seen of [{}, { 'w/A1': { lane: 'todo', action: null, questions: [], message: '' } }]) {
    const check = following(seen);
    assert.deepEqual(check(1, { item: START, out: true }), []);
    assert.deepEqual(check(2, { item: START, out: true }), []);
    assert.deepEqual(check.waits(), []);
  }
  const off = following();
  assert.deepEqual(off(1, { item: { ...START, bell: false } }), []);
  assert.deepEqual(off.seen(), {}, 'only a belled task is followed');
});

// The owner knows the task they closed is done.
test("the owner's own Done ends the bell with no push, landed or not, and another close pushes that it is done", () => {
  for (const more of [{}, { landed_sha: 'abc1234def' }]) {
    const check = following();
    check(1, { item: START });
    assert.deepEqual(check(31, { item: { lane: 'done', closed_at: at(30), closed: { by: 'tap', at: at(30) }, ...more }, out: true }), []);
    assert.deepEqual([check.last.quiet, check.seen(), check.waits()], [['w/A1'], {}, []]);
  }
  const closed = following();
  assert.deepEqual(closed(31, { item: { lane: 'done', closed_at: at(30) }, out: true }), [['A1 is done', 'Ship the bell']]);
});

test('a task that goes from the owner straight to Done pushes both, the second with a summary of its own', () => {
  const check = following();
  check(1, { agents: grill(1) });
  assert.equal(check(3, { item: { ...START, ...summed(2) } }).length, 1);
  assert.deepEqual(check(31, { item: { ...LANDED, ...summed(4) } }), []);
  assert.deepEqual(check.waits(), [['w/A1', 'summary', at(31)]]);
});
