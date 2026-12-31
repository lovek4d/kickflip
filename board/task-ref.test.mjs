// [Another board's task is always drawn from a stored ref](../docs/adr/2026-12-24-2040-another-boards-task-is-always-drawn-from-a-stored-ref.md)
// Another board's task as a line stores it and the page draws it. Boards orch and audit share a repo; notes has its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { at, boardsManifest, lines, onHome, read, site, wave, write } from './board-fixture.mjs';
import { setItem } from './cards.mjs';
import { waitLines } from './finish.mjs';
import { testReport } from './run-lines.mjs';
import { markPaused } from './runs.mjs';
import { builtBoard } from './snapshot.mjs';
import { drawnRef, taskRef, tasksDrawn, whose } from './task-ref.mjs';
import { holdingTurn, lineLocked, nameOf, placeEntry, waitingNow } from './turn-line.mjs';
import { fillRefs, longForm } from '../shared/refs.mjs';

const PAGE = fs.readFileSync(new URL('./public/app.html', import.meta.url), 'utf8');
const context = vm.createContext({ Date, location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443', protocol: 'https:', origin: 'https://mac.ts.net' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
for (const [, file] of PAGE.matchAll(/src="\/_hub\/app\/((?:ui|ui-[\w-]+|draft-box)\.js)"/g)) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;

const gate = () => /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
const visible = (html) => html.replace(/<[^>]*>/g, '').replaceAll('&#39;', "'");
const links = (html) => [...html.matchAll(/<a [^>]*?href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], visible(m[2])]);

// The boards, orch's w/A1 with ticket #1987 when ticketed, and audit's own audit/A1 in progress.
function boards(t, { ticketed = false } = {}) {
  onHome(t);
  boardsManifest();
  const manifest = read(at('kickflip', 'manifest.json'));
  for (const route of ['orch', 'audit']) manifest.sites[route].github = 'o/shared';
  manifest.sites.notes.github = 'o/notes';
  write(at('kickflip', 'manifest.json'), manifest);
  write(site('notes', 'board.json'), { title: 'Notes', items: 'data/items.json', slug: 'notes' });
  write(site('notes', 'data', 'items.json'), wave());
  write(site('orch', 'board.json'), { title: 'Orch', items: 'waves', ...(ticketed ? { tickets: { source: 'github' } } : {}) });
  write(at('waves', 'w', 'wave.json'), { title: 'W', items: [{ id: 'A1', title: 'feat: one', phase: 'ready', ...(ticketed ? { ticket: '#1987' } : {}) }] });
  write(site('audit', 'data', 'items.json'), { title: 'A', items: ['A1', 'A2'].map((id) => ({ id, title: `feat: ${id}`, lane: 'progress' })) });
}
// An open build on audit/A1.
const building = () => write(site('audit', 'data', 'agents', 'A1.json'), { label: 'Builder', kind: 'claude', started: new Date().toISOString() });
// The turn held for card on the board at route until its release.
async function held(card, route, key) {
  const [started, over] = [gate(), gate()];
  const done = holdingTurn(card, async () => { started.resolve(); await over.promise; }, { site: site(route), key });
  await started.promise;
  return { release: () => { over.resolve(); return done; } };
}
// audit/A1's land queued in the line with its wait lines, as finish.mjs queues one. said resolves on each wait it says.
async function auditLand() {
  const wait = waitLines(site('audit'), 'audit/A1', 'test-waiting', await testReport(site('audit'), 'audit/A1', { phase: 'landing' }));
  const says = [gate(), gate()];
  let n = 0;
  const done = holdingTurn('A1', async () => {}, { site: site('audit'), key: 'audit/A1', onWait: async (who, words) => { await wait.onWait(who, words); says[n++]?.resolve(); }, onTurn: wait.over });
  await says[0].promise;
  return { done, moved: says[1].promise };
}
const thread = () => lines(site('audit', 'data', 'threads', 'audit__A1.jsonl'));
// audit/A1's thread as audit's page draws it.
async function page() {
  const built = await builtBoard(site('audit'));
  return ui.threadMessages(built.threadViews['audit/A1'], ui.linkContext(built.items, 'audit/A1'));
}
const HUB_LINK = ['/orch/#selectedCard=w%2FA1', 'Orch #1987'];

test("a land waiting behind another board's task names it by its board and ticket, and its link opens it there", async (t) => {
  boards(t, { ticketed: true });
  const first = await held('#1987', 'orch', 'w/A1');
  const land = await auditLand();
  const line = thread().find((m) => m.line === 'test-waiting');
  assert.deepEqual([line.text, line.waitFor], ["Waiting to test: next, after {ref1}'s tests", "next, after {ref1}'s tests"]);
  assert.deepEqual(line.refs, [{ type: 'task', route: 'orch', key: 'w/A1', ref: '#1987', board: 'Orch' }]);
  const html = await page();
  assert.ok(visible(html).includes("Waiting to test: next, after Orch #1987's tests"), visible(html));
  assert.deepEqual(links(html).filter(([, words]) => /1987/.test(words)), [HUB_LINK]);
  await first.release();
  await land.done;
});

test("one with no ticket is named by its id, which never links the reading board's own task of that id", async (t) => {
  boards(t);
  const first = await held('A1', 'orch', 'w/A1');
  const land = await auditLand();
  const html = await page();
  assert.ok(visible(html).includes("after Orch A1's tests"), visible(html));
  assert.deepEqual(links(html), [['/orch/#selectedCard=w%2FA1', 'Orch A1']]);
  await first.release();
  await land.done;
});

test("a land behind its own board's task names it as the board does, linked to its card", async (t) => {
  boards(t);
  const first = await held('A2', 'audit', 'audit/A2');
  const land = await auditLand();
  const line = thread().find((m) => m.line === 'test-waiting');
  assert.deepEqual([line.text, line.refs], ["Waiting to test: next, after A2's tests", undefined]);
  assert.deepEqual(links(await page()), [['#selectedCard=audit%2FA2', 'A2']]);
  await first.release();
  await land.done;
});

test("a move in the line while it waits keeps the line and names who is ahead now", async (t) => {
  boards(t, { ticketed: true });
  building();
  const first = await held('#1987', 'orch', 'w/A1');
  const ahead = gate();
  const second = holdingTurn('A1', async () => {}, { site: site('notes'), key: 'notes/A1', first: true, onWait: () => ahead.resolve() });
  await ahead.promise;
  const land = await auditLand();
  // audit/A1's live status line, whose words follow each move.
  const status = async () => {
    const { items } = await builtBoard(site('audit'));
    return visible(ui.workLines(items.find((i) => i.key === 'audit/A1'), { links: ui.linkContext(items) }));
  };
  assert.match(await status(), /Verifying · waiting to test · 2nd in line, after Notes A1's tests/);
  await lineLocked(async () => placeEntry((await waitingNow()).find((e) => e.key === 'audit/A1'), null));
  await land.moved;
  assert.equal(thread().filter((m) => m.line === 'test-waiting').length, 1);
  assert.match(await status(), /Verifying · waiting to test · next, after Orch #1987's tests/);
  await first.release();
  await Promise.all([second, land.done]);
});

test('one stored ref reads as its own card on its board, and by its board on any other, of its repo or not', (t) => {
  boards(t, { ticketed: true });
  const line = { ts: '2026-12-24T10:00:00Z', who: 'claude', kind: 'hub', line: 'handed-to', text: 'Handed to {ref1}', refs: [taskRef(site('orch'), 'w/A1', '#1987')] };
  const items = { orch: [{ key: 'w/A1', file: 'w', id: 'A1', kind: 'work', ref: '#1990', lane: 'todo', repo: 'o/shared' }], audit: [{ key: 'audit/A1', file: 'audit', id: 'A1', kind: 'work', ref: '#1987', lane: 'todo', repo: 'o/shared' }], notes: [{ key: 'notes/A1', file: 'notes', id: 'A1', kind: 'work', ref: 'A1', lane: 'todo', repo: 'o/notes' }] };
  const drawn = (route) => links(ui.threadMessages([tasksDrawn(site(route)).line(line)], ui.linkContext(items[route], null)));
  assert.deepEqual(drawn('orch'), [['#selectedCard=w%2FA1', '#1990']], 'its number now');
  assert.deepEqual(drawn('audit'), [HUB_LINK]);
  assert.deepEqual(drawn('notes'), [HUB_LINK]);
});

test("a renamed board's task opens at its new route, and a closed board's is named with no link", (t) => {
  boards(t);
  const ref = taskRef(site('orch'), 'w/A1', 'A1');
  fs.renameSync(site('orch'), site('hub'));
  fs.symlinkSync('hub', site('orch'));
  const manifest = read(at('kickflip', 'manifest.json'));
  const { orch, ...rest } = manifest.sites;
  write(at('kickflip', 'manifest.json'), { ...manifest, sites: { ...rest, hub: { ...orch, dir: site('hub') } } });
  assert.deepEqual([tasksDrawn(site('audit')).ref(ref).shown, tasksDrawn(site('audit')).ref(ref).url], ['Orch A1', '/hub/#selectedCard=w%2FA1']);
  write(at('kickflip', 'manifest.json'), { ...manifest, sites: rest });
  const gone = tasksDrawn(site('audit')).ref(ref);
  assert.deepEqual([gone.shown, gone.url], ['Orch A1', null]);
  const html = ui.linkText({ text: 'Blocked by {ref1}', refs: [gone] }, {});
  assert.equal(html, 'Blocked by Orch A1');
  assert.equal(ui.taskLink('orch:w/A1', gone.shown, undefined, { url: gone.url }), '<span>Orch A1</span>');
});

test('what blocks a task names another board\'s by its board in the footer, the chips and the pausing words', async (t) => {
  boards(t, { ticketed: true });
  write(site('audit', 'data', 'items.json'), { title: 'A', items: [{ id: 'A1', title: 'feat: A1', lane: 'progress' }] });
  building();
  await setItem(site('audit'), 'audit/A1', { deps: 'orch:w/A1' });
  const built = await builtBoard(site('audit'));
  const card = built.items.find((i) => i.key === 'audit/A1');
  const ctx = ui.linkContext(built.items, 'audit/A1');
  assert.deepEqual(links(ui.blockedRow(card, null, ctx)), [HUB_LINK]);
  assert.match(visible(ui.workLines(card, { links: ctx })), /pausing · blocked by Orch #1987/);
  assert.deepEqual(links(ui.workLines(card, { links: ctx })).filter(([, words]) => /1987/.test(words)), [HUB_LINK]);
  assert.deepEqual(thread().map((m) => fillRefs(m.text, m.refs)).filter((s) => /locked by/.test(s)), ['Blocked by Orch #1987', 'Blocked by Orch #1987: its builder pauses at its next stopping point and it stays In Progress']);
  assert.deepEqual(links(await page()).filter(([href]) => href.includes('selectedCard=')), thread().filter((m) => m.refs).map(() => HUB_LINK));
  // Stopped, the footer's paused words keep the link, beside how long it has been.
  await markPaused(site('audit'), 'audit/A1');
  const after = await builtBoard(site('audit'));
  const stopped = ui.workLines(after.items.find((i) => i.key === 'audit/A1'), { links: ui.linkContext(after.items, 'audit/A1') });
  assert.match(visible(stopped), /paused · blocked by Orch #1987/);
  assert.deepEqual(links(stopped).filter(([, words]) => /1987/.test(words)), [HUB_LINK]);
});

test("outside any board an entry names its board, on its own it doesn't, and one that is no task's never does", (t) => {
  boards(t);
  /** @type {any} */
  const entry = { card: 'A1', site: site('orch'), key: 'w/A1', board: 'Orch', kind: 'land', check: false };
  assert.equal(nameOf(entry), "Orch A1's tests");
  assert.equal(nameOf(entry, site('orch')), "A1's tests");
  assert.equal(whose({ card: 'the nightly suite', site: null, key: null }, site('orch')), 'the nightly suite');
  assert.equal(longForm(drawnRef(taskRef(site('orch'), 'w/A1', 'A1'))), 'Orch A1');
});
