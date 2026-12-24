// [The orchestrator's line on a longer job reads working… until its answer](../docs/adr/2026-12-24-0246-the-orchestrators-line-on-a-longer-job-reads-working-until-its-answer.md)
// A line or reply posted with --keep reads working… on the thread and on its card, and each thing that ends it ends both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { addEvents, at as inHome, boardTurn, onHome, read, site, write } from './board-fixture.mjs';
import { ORCHESTRATOR, asActor, stampEnv } from './actor.mjs';
import { footerOf, withHub as hubOf } from './domain.mjs';
import { builtBoard } from './snapshot.mjs';
import { releaseKept, topicAfter } from './topic.mjs';
import { chromeInstalled, sharedChrome } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// withHub's JSDoc names only now of its options.
const withHub = (built, /** @type {any} */ hub) => hubOf(built, hub);
const orch = (...p) => site('orch', 'data', ...p);
const SINCE = '2026-10-24T00:00:00.000Z';
const PLANNER = stampEnv('planner', { key: 'w/A1', agent: 'grill', label: 'Grill planner' });
const ok = async (...args) => { const r = await boardTurn([...args, '--site', 'orch']); assert.equal(r.code, 0, r.err); return r; };
const message = (id, key = 'w/A1') => addEvents({ id, ts: new Date().toISOString(), kind: 'item-message', data: { key, text: `Message ${id}` } });
const topicAs = (name, flags = {}, key = 'w/A1') => asActor(ORCHESTRATOR, () => topicAfter(site('orch'), name, [key], flags, [key], new Date().toISOString()));

const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
  vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
}
const ui = context.BoardUI;
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const LIVE = /(working|thinking|waiting)…/;
// What the page reads on card key: each message's words with the live word in its footer, and the card's live word.
function shown(built, key = 'w/A1') {
  const thread = ui.threadMessages(built.threadViews[key]);
  const messages = thread.split(/(?=<div class="msg (?:claude|love))/).filter((m) => /^<div class="msg (?:claude|love)/.test(m))
    .map((m) => [textOf(/<div class="body[^"]*">(.*?)<\/div>/s.exec(m)[1]), LIVE.exec(m.slice(m.indexOf('msg-foot')))?.[0] ?? null]);
  const it = built.items.find((i) => i.key === key);
  return { messages, card: LIVE.exec(ui.workLines({ footer: footerOf(it), ...it }))?.[0] ?? null };
}
const page = async (hub = { listen: 'listening', busy: true }, key = 'w/A1') => shown(withHub(await builtBoard(site('orch')), hub), key);
const SAID = 'Checking how the hub asks each board.';
// The orch board with the owner's message m1 read on w/A1.
async function asked(t) {
  onHome(t);
  write(orch('delivered.json'), { since: SINCE, events: {} });
  write(orch('messages.json'), { since: SINCE, messages: {} });
  message('m1');
  await ok('inbox', 'read');
}
// And answered with a line that says what the orchestrator goes on to do.
async function kept(t) {
  await asked(t);
  await ok('thread', 'w/A1', '--text', SAID, '--keep');
}
const WORKING = { messages: [['Message m1', null], [SAID, 'working…']], card: 'working…' };
const QUIET = [['Message m1', null], [SAID, null]];

test("the owner's message reads thinking…, then the kept line reads working… with its card, until the answer", async (t) => {
  await asked(t);
  assert.deepEqual(await page(), { messages: [['Message m1', 'thinking…']], card: 'thinking…' });
  await ok('thread', 'w/A1', '--text', SAID, '--keep');
  assert.deepEqual(await page(), WORKING);
  const { items, threadViews } = await builtBoard(site('orch'));
  const line = threadViews['w/A1'].find((m) => m.text === SAID);
  assert.equal(line.keptAt, line.ts, 'counting from the line');
  assert.equal(items.find((i) => i.key === 'w/A1').workingSince, read(orch('topic.json')).kept_at);
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  assert.deepEqual(await page(), WORKING, 'a command that says nothing leaves it');
  await ok('thread', 'w/A1', '--text', 'It asks every minute.');
  assert.deepEqual((await page()).messages, [...QUIET, ['It asks every minute.', null]]);
  assert.doesNotMatch(String((await page()).card), /working|thinking/);
});

test('a reply with --keep reads working… on the reply, not on the message it answers', async (t) => {
  await asked(t);
  await ok('reply', 'm1', '--text', SAID, '--keep');
  assert.deepEqual(await page(), WORKING);
  await ok('reply', 'm1', '--text', 'It asks every minute.');
  assert.deepEqual((await page()).messages, [...QUIET, ['It asks every minute.', null]]);
});

test('a quick answer never reads working…', async (t) => {
  await asked(t);
  await ok('thread', 'w/A1', '--text', 'Every minute.');
  assert.deepEqual((await page()).messages, [['Message m1', null], ['Every minute.', null]]);
});

test('a second kept line takes working… from the first', async (t) => {
  await kept(t);
  await ok('thread', 'w/A1', '--text', 'Still on it.', '--keep');
  assert.deepEqual(await page(), { messages: [...QUIET, ['Still on it.', 'working…']], card: 'working…' });
});

test("a newer message of the owner's reads waiting…, then thinking… below the line that still reads working…, and a reply to one of two ends it", async (t) => {
  await kept(t);
  message('m2');
  assert.deepEqual(await page(), { messages: [...WORKING.messages, ['Message m2', 'waiting…']], card: 'working…' });
  message('m3');
  await ok('inbox', 'read');
  assert.deepEqual(await page(), { messages: [...WORKING.messages, ['Message m2', 'thinking…'], ['Message m3', 'thinking…']], card: 'working…' });
  await ok('reply', 'm2', '--text', 'Yes.');
  const { messages, card } = await page();
  assert.deepEqual(messages.filter(([, live]) => live), [['Message m3', 'thinking…']]);
  assert.equal(card, 'thinking…');
});

/** @type {Record<string, () => Promise<unknown>>} */
const ENDS = {
  'an agent it briefs there': () => topicAs('item brief'),
  "a build's own start there": () => asActor({ role: 'builder' }, () => topicAfter(site('orch'), 'builder start', ['w/A1'], {}, ['w/A1'], new Date().toISOString())),
  "a planner's own start there": () => asActor({ role: 'planner' }, () => topicAfter(site('orch'), 'builder start', ['w/A1'], { kind: 'grill' }, ['w/A1'], new Date().toISOString())),
  '--let-go': () => ok('item', 'set', 'w/A1', '--let-go'),
  'a line with --keep on another task': () => ok('thread', 'w/ENG-1', '--text', 'Reading this one.', '--keep'),
  "the turn's end": () => releaseKept(site('orch')),
};
for (const [what, end] of Object.entries(ENDS)) {
  test(`${what} ends working… on the line and the card, which stand as they are`, async (t) => {
    await kept(t);
    await end();
    const { messages, card } = await page();
    assert.deepEqual(messages, QUIET);
    assert.doesNotMatch(String(card), /working|thinking/);
  });
}

test('a --keep on another task moves working… there, and a plain command or line there leaves it', async (t) => {
  await kept(t);
  await ok('thread', 'w/ENG-1', '--text', 'Noted.');
  await ok('item', 'set', 'w/ENG-1', '--tag', 'ui');
  assert.deepEqual(await page(), WORKING);
  await ok('thread', 'w/ENG-1', '--text', 'Reading this one.', '--keep');
  assert.deepEqual(await page(undefined, 'w/ENG-1'), { messages: [['Noted.', null], ['Reading this one.', 'working…']], card: 'working…' });
});

test('an agent starting there, or a turn ending, leaves a message still unanswered: thinking… while it is the topic, else waiting…', async (t) => {
  await kept(t);
  message('m2');
  await ok('inbox', 'read');
  await ENDS["a build's own start there"]();
  assert.deepEqual((await page()).messages, [...QUIET, ['Message m2', 'thinking…']]);
  await ok('thread', 'w/A1', '--text', 'On that too.', '--keep');
  message('m4');
  await ok('inbox', 'read');
  await releaseKept(site('orch'));
  assert.deepEqual((await page()).messages.filter(([, live]) => live), [['Message m4', 'waiting…']]);
});

test("a planner's line under the kept one doesn't take it, and a start on another task leaves it", async (t) => {
  await kept(t);
  assert.equal((await boardTurn(['thread', 'w/A1', '--site', 'orch', '--text', 'Asked two questions.'], PLANNER)).code, 0);
  await asActor({ role: 'builder' }, () => topicAfter(site('orch'), 'builder start', ['w/ENG-1'], {}, ['w/ENG-1'], new Date().toISOString()));
  assert.deepEqual((await page()).messages, [...WORKING.messages, ['Asked two questions.', null]]);
});

test('it goes while the orchestrator is not listening or idle, and the shared build keeps it', async (t) => {
  await kept(t);
  const built = await builtBoard(site('orch'));
  for (const hub of [{ listen: 'deaf' }, { listen: 'asleep' }, { listen: 'listening', busy: false }]) {
    const { messages, card } = shown(withHub(built, hub));
    assert.deepEqual(messages, QUIET, JSON.stringify(hub));
    assert.doesNotMatch(String(card), /working|thinking/);
  }
  assert.deepEqual(shown(built), WORKING);
});

test('a line kept on a Done task reads working… on its card too, and a task closed after the line reads none', async (t) => {
  await kept(t);
  const wave = inHome('waves', 'w', 'wave.json');
  const close = (at) => { const file = read(wave); Object.assign(file.items.find((i) => i.id === 'A1'), { lane: 'done', closed_at: at }); write(wave, file); };
  close('2026-10-23T10:00:00.000Z');
  assert.deepEqual(await page(), WORKING);
  close(new Date(Date.now() + 1000).toISOString());
  assert.deepEqual((await page()).messages, QUIET);
});

const chrome = sharedChrome();
const pub = fileURLToPath(new URL('./public/', import.meta.url));
const cssOf = (file) => fs.readFileSync(file, 'utf8');
for (const theme of ['light', 'dark']) {
  test(`at 390px in ${theme}, working… is orange on the line and the card, thinking… is not, and nothing scrolls sideways`, { skip: !chromeInstalled }, async (t) => {
    await kept(t);
    message('m2');
    await ok('inbox', 'read');
    const built = await builtBoard(site('orch'));
    const it = built.items.find((i) => i.key === 'w/A1');
    // The page's own colours, the dark ones asked for whatever this machine is set to.
    const colors = cssOf(fileURLToPath(new URL('../shared/colors.css', import.meta.url))).replaceAll('(prefers-color-scheme: dark)', theme === 'dark' ? 'all' : 'not all');
    const file = path.join(tempDir('working-line-'), 'page.html');
    fs.writeFileSync(file, `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${colors}</style>
<style>${cssOf(`${pub}base.css`)}</style><style>${cssOf(`${pub}cards.css`)}</style><style>${cssOf(`${pub}threads.css`)}</style></head><body><i id="notice" style="color:var(--color-notice)"></i>
<div class="list"><details class="item" open><summary class="work"><span class="status ${it.lane}"></span><div class="title-wrap">${ui.workLines({ footer: footerOf(it), ...it })}</div></summary></details></div><div class="thread">${ui.threadMessages(built.threadViews['w/A1'])}</div>
<script>{ const color = (el) => getComputedStyle(el).color; const probe = document.createElement('pre'); probe.id = 'probe';
probe.textContent = JSON.stringify({ scroll: document.documentElement.scrollWidth, wide: [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > 390).map((el) => el.className), notice: color(document.getElementById('notice')), working: [...document.querySelectorAll('.working-now, .working-now .it-pulse')].map(color), thinking: [...document.querySelectorAll('.msg .thinking')].map(color) }); document.body.append(probe); }</script></body></html>`);
    const got = await chrome.probe(`file://${file}`, 390);
    assert.ok(got.scroll <= 390, `scrollWidth ${got.scroll}px: ${got.wide.join(', ')}`);
    assert.equal(got.working.length, 4, 'the words and the dot, on the card and on the line');
    assert.deepEqual([...new Set(got.working)], [got.notice]);
    assert.equal(got.thinking.length, 1);
    assert.notEqual(got.thinking[0], got.notice);
  });
}
