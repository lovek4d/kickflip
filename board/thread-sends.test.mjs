// The second button under a Todo card's thread box (public/app-threads.js), in the page's own code over a stubbed view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard } from './domain.mjs';

const NOW = Date.parse('2026-11-22T12:00:00Z');
const read = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8');

// Card w/A1 as the board server builds it, with the item fields and owner questions given.
const cardOf = (item, { owner = {} } = {}) => JSON.parse(JSON.stringify(buildBoard({ now: NOW, owner, files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [
  { id: 'A1', title: 'feat: one', lane: 'todo', ...item }, { id: 'B1', title: 'feat: blocker', lane: 'progress', phase: 'ready' }] } }] }).items.find((i) => i.key === 'w/A1')));

// The send buttons the page draws under card's thread box, with the outbox given: {Start?, Cancel?, Reply}, each its attributes.
function buttonsOf(card, outbox = []) {
  const context = vm.createContext({ document: { addEventListener() {} }, matchMedia: () => ({ matches: false }), location: { hostname: 'h', host: 'h' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController, CSS: { escape: (s) => s }, BoardAttach: { onChange: () => () => {} }, BoardDialogs: { hold: () => {} } });
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-order.js', 'ui-card-actions.js', 'ui-threads.js', 'ui-snapshot.js', 'app-sends.js']) vm.runInContext(read(file), context);
  let drawn = '';
  const at = { dataset: {}, insertAdjacentHTML: (_, html) => { drawn = html; }, remove() {} };
  const thread = { dataset: {}, querySelector: () => at, querySelectorAll: () => [] };
  // Whatever of the view the part takes as it loads, and doesn't use here, does nothing.
  const B = /** @type {any} */ (new Proxy({ $: () => thread, site: { root: '/' }, state: { board: { items: [card] }, threadCache: new Map() }, seen: {}, seenBefore: new Map(), store: { get: (_, or) => or }, links: {}, outbox: { outbox: () => outbox, clock: { add() {} } } },
    { get: (target, name) => (name in target ? target[name] : () => {}) }));
  context.BoardView = { part: (fn) => fn(B) };
  vm.runInContext(read('app-threads.js'), context);
  B.syncSends(card.key);
  return Object.fromEntries([...drawn.matchAll(/<button([^>]*)>([^<]+)</g)].map(([, attrs, label]) => [label, attrs]));
}
const labels = (card, outbox) => Object.keys(buttonsOf(card, outbox));
const ready = { phase: 'ready', size: 'small', notes: 'Build it.', ready_at: '2026-11-22T09:00:00Z' };
const question = { id: 'q1', topic: 'item:w/A1', question: 'Which way?', options: [{ id: 'A', label: 'One' }] };

test('a started task shows Cancel while a task, a time or the owner blocks it', () => {
  for (const [name, block] of /** @type {[string, object][]} */ ([['task', { deps: ['B1'] }], ['time', { block_time: '2026-11-23T12:00:00Z' }], ['condition', { blocked_until: 'the API ships' }], ['owner', { held: true }]])) {
    const card = cardOf({ ...ready, ...block });
    assert.deepEqual([card.blocked, card.ready], [true, false], name);
    assert.deepEqual(labels(card), ['Cancel', 'Reply'], name);
  }
});

test('a ready task with an action owed shows Cancel', () => {
  const card = cardOf(ready, { owner: { items: [question] } });
  assert.deepEqual([Boolean(card.action), card.ready], [true, false]);
  assert.deepEqual(labels(card), ['Cancel', 'Reply']);
});

test('a staged task shows Cancel, blocked or not, and a discussing one Start', () => {
  for (const block of [{}, { deps: ['B1'] }]) assert.deepEqual(labels(cardOf({ phase: 'staging', ...block })), ['Cancel', 'Reply']);
  for (const block of [{}, { deps: ['B1'] }]) assert.deepEqual(labels(cardOf({ phase: 'discussing', ...block })), ['Start', 'Reply']);
});

test("a blocked task's button follows a Start or a Cancel on its way, without Start's orange mark", () => {
  const tap = (fields) => ({ key: 'w/A1', sendId: 's1', ts: new Date(NOW).toISOString(), text: '', files: [], ...fields });
  const owed = cardOf({ phase: 'discussing', deps: ['B1'], waits_on_owner: { on: 'implement', at: '2026-11-22T09:00:00Z' } });
  assert.match(buttonsOf(owed).Start, /class="build resolves"/);
  const starting = buttonsOf(owed, [tap({ intent: 'build' })]);
  assert.deepEqual(Object.keys(starting), ['Cancel', 'Reply']);
  assert.match(starting.Cancel, /data-confirm="cancel"[^>]*disabled/);
  assert.doesNotMatch(starting.Cancel, /resolves/);
  const cancelling = buttonsOf(cardOf({ ...ready, deps: ['B1'] }), [tap({ kind: 'card-cancel' })]);
  assert.deepEqual(Object.keys(cancelling), ['Start', 'Reply']);
  assert.match(cancelling.Start, /data-intent="build"[^>]*disabled/);
});
