// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
// The orchestrator has at most one topic, the card it works on: its commands on a card take it, its thread line, reply or
// notes release it (unless --keep), and only the topic reads thinking…, grey once the turn that took it has ended.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { board, boardWith, home, site, write } from './board-fixture.mjs';
import { buildBoard, withHub as hubOf, footerOf } from './domain.mjs';
import { fixedDate } from '../shared/fixed-clock.mjs';
// withHub's JSDoc names only now and prompts of its options.
const withHub = (built, /** @type {any} */ hub) => hubOf(built, hub);

const topicFile = () => site('orch', 'data', 'topic.json');
const topic = () => (fs.existsSync(topicFile()) ? JSON.parse(fs.readFileSync(topicFile(), 'utf8')) : {});
const ok = async (...args) => { const r = await board(...args, '--site', 'orch'); assert.equal(r.code, 0, r.err); return r; };
const PLANNER = { KICKFLIP_ACTOR: JSON.stringify({ role: 'planner', run: { key: 'w/A1', agent: 'grill', label: 'Grill planner' } }) };

test("the orchestrator's command on a card takes it, and a later one on another card takes that one instead", async () => {
  const before = new Date().toISOString();
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  assert.equal(topic().key, 'w/A1');
  assert.ok(topic().since >= before);
  const since = topic().since;
  await ok('item', 'set', 'w/A1', '--untag', 'ui');
  assert.deepEqual(topic(), { key: 'w/A1', since }, 'taking the topic again keeps its since');
  await ok('item', 'set', 'w/ENG-1', '--tag', 'ui');
  assert.equal(topic().key, 'w/ENG-1', 'one topic: the new card takes it from the old');
});

test('its thread line, reply or notes on the topic release it in the same write; --keep keeps it', async () => {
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
  assert.deepEqual(topic(), {}, 'notes release it');
});

test("a line on another card releases nothing, and someone else's line or a planner's write never touches the topic", async () => {
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  const held = topic();
  assert.equal((await boardWith(['thread', 'w/A1', '--site', 'orch', '--text', 'Asked two questions.'], PLANNER)).code, 0);
  assert.deepEqual(topic(), held, "a planner's line keeps the orchestrator's topic");
  await ok('thread', 'w/A1', '--who', 'pete', '--via', 'slack', '--text', 'Any news?');
  assert.deepEqual(topic(), held, "a line brought in from someone else keeps it");
  await ok('item', 'set', 'w/ENG-1', '--tag', 'ui');
  await ok('thread', 'w/A1', '--text', 'Late word on A1.');
  assert.equal(topic().key, 'w/ENG-1', 'a line on another card leaves the topic where it is');
});

test('item set --working "<what>" takes the card with what it does, and --working "" releases it', async () => {
  const set = await ok('item', 'set', 'w/A1', '--working', 'Drafting the report');
  assert.equal(set.out, 'A1: working: Drafting the report\n');
  assert.equal(topic().text, 'Drafting the report');
  const cleared = await ok('item', 'set', 'w/A1', '--working', '');
  assert.equal(cleared.out, 'A1: working cleared\n');
  assert.deepEqual(topic(), {});
});

const at = (minute) => new Date(Date.parse('2026-12-10T10:00:00.000Z') + minute * 60000).toISOString();
const ITEMS = [{ id: 'A1', title: 'One', created: at(0), lane: 'progress', phase: 'ready' }, { id: 'A2', title: 'Two', created: at(0), lane: 'review' }];
/** @param {{topic?: object, watcher?: object, events?: object[], working?: object, delivered?: object}} o */
const built = ({ topic: held = null, watcher = { since: at(0) }, events = [], working = {}, delivered = {} } = {}) => buildBoard({
  now: Date.parse(at(30)), owner: {}, events, threads: {}, working, delivered, actedOn: {}, topic: held, watcher,
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: ITEMS } }],
});
const live = (/** @type {any} */ b) => Object.fromEntries(b.items.map((/** @type {any} */ i) => [i.key, i.working ? { since: i.workingSince, ...(i.background ? { background: true } : {}), ...(i.workingWord ? { word: i.workingWord } : {}) } : null]));

test('only the topic reads thinking, from when it was taken, and a card with no topic reads none whatever it was handed', () => {
  const message = { id: 'm1', ts: at(1), kind: 'item-message', data: { key: 'w/A2', text: 'Look?' } };
  const handed = { events: [message], working: { m1: at(2) }, delivered: { since: at(0), events: { m1: at(2) } } };
  assert.deepEqual(live(built(handed)), { 'w/A1': null, 'w/A2': null }, 'a handover alone reads no thinking');
  assert.deepEqual(live(built({ ...handed, topic: { key: 'w/A1', since: at(3) } })), { 'w/A1': { since: at(3) }, 'w/A2': null });
  assert.deepEqual(live(built({ topic: { key: 'w/A1', since: at(3), text: 'Drafting' } }))['w/A1'], { since: at(3), word: 'working… Drafting' });
});

test("the owner's handed message reads thinking in the thread only while its card is the topic", () => {
  const message = { id: 'm1', ts: at(1), kind: 'item-message', data: { key: 'w/A2', text: 'Look?' } };
  const handed = { events: [message], working: { m1: at(2) }, delivered: { since: at(0), events: { m1: at(2) } } };
  const state = (/** @type {any} */ b) => b.threadViews['w/A2'].find((/** @type {any} */ m) => m.eventId === 'm1');
  assert.equal(state(built(handed)).state, 'waiting', 'handed but not the topic');
  assert.deepEqual([state(built({ ...handed, topic: { key: 'w/A2', since: at(3) } })).state, state(built({ ...handed, topic: { key: 'w/A2', since: at(3) } })).since], ['working', at(3)]);
  assert.equal(state(built({ ...handed, topic: { key: 'w/A1', since: at(3) } })).state, 'waiting', 'another card is the topic');
  assert.equal(state(built({ ...handed, topic: { key: 'w/A2', since: at(0) }, working: {}, delivered: { since: at(5) } })).state, 'waiting', 'a message not yet handed over reads waiting on the topic too');
  const background = { ...handed, topic: { key: 'w/A2', since: at(3) }, watcher: { since: at(10) } };
  assert.deepEqual([state(built(background)).state, state(built(background)).background], ['working', true], 'the card and its thread read the same background');
  const idle = withHub(built({ ...handed, topic: { key: 'w/A2', since: at(3) } }), { listen: 'listening', busy: false });
  assert.deepEqual([state(idle).state, state(idle).background], ['working', true], 'so does an idle session');
});

test("a topic held past its turn's end reads background thinking, grey, until it is released or another card is taken", () => {
  const held = { key: 'w/A1', since: at(3) };
  assert.deepEqual(live(built({ topic: held, watcher: { since: at(10) } }))['w/A1'], { since: at(3), background: true }, 'the watcher listening again ends the turn');
  assert.deepEqual(live(built({ topic: held, watcher: { since: at(0), exited_at: at(5), woke_at: at(5) } }))['w/A1'], { since: at(3), background: true }, 'a wake ends it too');
  assert.deepEqual(live(built({ topic: held, watcher: { since: at(0), exited_at: at(5), woke_at: at(2) } }))['w/A1'], { since: at(3) });
  const idle = withHub(built({ topic: held }), { listen: 'listening', busy: false });
  assert.deepEqual(live(idle)['w/A1'], { since: at(3), background: true }, 'an idle session reads it in the background');
  assert.deepEqual(live(withHub(built({ topic: held }), { listen: 'stopped' }))['w/A1'], { since: at(3), background: true }, 'so does a watcher not listening');
});

const NOW = Date.parse(at(12));
const context = vm.createContext({ Date: fixedDate(() => NOW), location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const workLines = (/** @type {any} */ it) => ui.workLines({ footer: footerOf({ blockedBy: [], ...it }), ...it });

test('the topic card reads thinking… or working… <what> in blue, and grey in the background', () => {
  const it = { kind: 'work', key: 'w/A1', id: 'A1', ref: 'A1', title: 'One', lane: 'progress', pr: null, prs: [], deps: [], blockedBy: [], working: true, workingSince: at(0) };
  assert.match(workLines(it), /<div class="line3 sub agent"><span class="thinking" data-since="[^"]+" data-word="thinking…">.*thinking… \(12m\)<\/span><\/div>/s);
  assert.match(workLines({ ...it, workingWord: 'working… Drafting <the> report' }), /<span class="thinking" data-since="[^"]+" data-word="working… Drafting &lt;the&gt; report">.*working… Drafting &lt;the&gt; report \(12m\)<\/span>/s);
  assert.match(workLines({ ...it, background: true }), /<div class="line3 sub agent"><span class="thinking background" data-since="[^"]+" data-word="thinking…">.*thinking… \(12m\)<\/span><\/div>/s);
  assert.match(workLines({ ...it, waits: [{ kind: 'reply', since: at(1) }], background: true }), /class="thinking background"/, 'on a card waiting on the orchestrator too');
});
