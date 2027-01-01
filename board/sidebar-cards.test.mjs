// The sidebar is one card per board and page, each its icon, title and one status
// (docs/adr/2026-12-31-1640-the-sidebar-is-one-card-per-board.md), over the HTML ui-sidebar.js draws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { boardStatus, pageStatus, sidebarSites } from '../hub/home.mjs';

const context = vm.createContext({ Date, navigator: {}, setTimeout, clearTimeout });
for (const file of ['ui-progress-bar.js', 'ui-icon-text.js', 'ui-page-header.js', 'ui-sidebar.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
const ui = context.BoardUI;
ui.DISMISS = '✕';

const SINCE = new Date(Date.now() - 5 * 60_000).toISOString();
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const site = (route, status, more = {}) => ({ route, title: route, board: true, count: 0, icon: '<span class="icon"></span>', sub: status && { status, stale: false, chips: null }, ...more });
// Each card as what it says: its title, its status' colour and words, and its badge.
const cards = (html) => [...html.matchAll(/<(a|button|div) class="sb-row[^"]*"[^>]*>([^]*?)<\/\1>/g)].map(([, , inner]) => ({
  title: text(/<span class="sb-title">([^]*?)<\/span>(?=<)/.exec(inner)[1]),
  colour: /class="it it-(\w+)"/.exec(inner)?.[1] ?? null,
  status: text(/<span class="sb-status">([^]*?)<\/span><\/span>(?=<|$)/.exec(inner)?.[1] ?? ''),
  needs: /<span class="sb-needs" role="img" aria-label="(\d+) action needed">\1<\/span>/.exec(inner)?.[1] ?? null,
}));
// The card of the one site or start drawn, after the Hub's.
const first = (data, options) => cards(ui.sidebarBody(data, options))[1];
const one = (s, options) => first({ sites: [s] }, options);

// Every status a board or page reads, with its colour.
/** @type {[string, any, string, string][]} */
const STATUSES = [
  ['a stopped board server', boardStatus({ building: true }, { state: 'down', since: SINCE }), 'red', 'down'],
  ['a board nobody hears', boardStatus({ orchestrator: 'deaf' }), 'red', 'not listening'],
  ['a board at work', boardStatus({ building: true, buildingSince: SINCE }), 'orange', 'working'],
  ['a board thinking', boardStatus({ thinking: true, thinkingSince: SINCE }), 'blue', 'thinking'],
  ['a board waking up', boardStatus({ waking: true, wakingSince: SINCE }), 'grey', 'waking up'],
  ['a board waiting', boardStatus({ waiting: true, waitingSince: SINCE }), 'grey', 'waiting'],
  ['a paused board', boardStatus({ orchestrator: 'paused', limitResets: SINCE }), 'grey', 'paused'],
  ['a board asleep', boardStatus({ orchestrator: 'asleep' }), 'grey', 'asleep'],
  ['a board idle', boardStatus({}), 'grey', 'idle'],
  ['a page down', pageStatus({ state: 'down', since: SINCE }), 'red', 'down'],
  ['a page starting', pageStatus({ state: 'starting', since: SINCE }), 'orange', 'starting'],
  ['a page stopped', pageStatus({ state: 'stopped', since: SINCE }), 'grey', 'stopped'],
  ['a course', pageStatus({ state: 'up', lessons: 3 }), 'green', '3 lessons'],
];

test('each status is its word in its colour, with no time beside it, on a card of the same markup whatever it says', () => {
  const box = (status) => /<a class="sb-row[^>]*href="\/a\/"[^>]*>/.exec(ui.sidebarBody({ sites: [site('a', status)] }))[0];
  for (const [what, status, colour, word] of STATUSES) {
    assert.deepEqual(one(site('a', status)), { title: 'a', colour, status: word, needs: null }, what);
    assert.equal(box(status), box(null), `${what}: a fault too is its status alone, with no border of its own`);
  }
  assert.deepEqual(one(site('a', null, { board: false })), { title: 'a', colour: null, status: '', needs: null }, 'a page with nothing to say');
});

// [The hub stays at the sidebar's top](../docs/adr/2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md)
test('a live status ends with how many agents or tasks it is about, its own number alone, and a stale one has none', () => {
  const needs = { building: true, buildingCount: 3, thinking: true, thinkingCount: 2, waking: true, wakingCount: 1, waiting: true, waitingCount: 4 };
  const drawn = (more) => {
    const status = boardStatus({ ...needs, ...more });
    const html = ui.sidebarBody({ sites: [site('a', status)] });
    return [one(site('a', status)).status, /<span class="sb-status"><span role="img" aria-label="([^"]+)"/.exec(html)[1]];
  };
  assert.deepEqual(drawn({}), ['working (3)', 'working, 3 agents']);
  assert.deepEqual(drawn({ buildingCount: 1 }), ['working (1)', 'working, 1 agent']);
  assert.deepEqual(drawn({ building: false }), ['thinking (2)', 'thinking, 2 tasks']);
  assert.deepEqual(drawn({ building: false, thinking: false }), ['waking up (1)', 'waking up, 1 task']);
  assert.deepEqual(drawn({ building: false, thinking: false, waking: false }), ['waiting (4)', 'waiting, 4 tasks']);
  assert.equal(one(site('a', null, { sub: { status: boardStatus(needs), stale: true } })).status, 'working');
});

test('Action needed is a red number beside any status, never in its place, and no number shows at none', () => {
  for (const [what, status, colour, word] of STATUSES) {
    assert.deepEqual(one(site('a', status, { count: 3 })), { title: 'a', colour, status: word, needs: '3' }, what);
  }
  assert.doesNotMatch(ui.sidebarBody({ sites: [site('a', boardStatus({}))] }), /sb-needs|action needed/);
});

test('a start and a resumed course read their own words', () => {
  const start = (s) => first({ sites: [], starting: [{ route: 'a', title: 'a', step: 'cloning', stepAt: SINCE, ...s }] });
  const said = ({ colour, status }) => [colour, status];
  assert.deepEqual(said(start({ percent: 40 })), ['orange', 'cloning 40%']);
  assert.deepEqual(said(start({})), ['orange', 'cloning 0%']);
  assert.deepEqual(said(start({ failed: true })), ['red', 'failed to start']);
  const course = { course: true, step: 'starting' };
  assert.deepEqual(said(start({ ...course, activity: 'Searching the web' })), ['orange', 'writing lesson 1']);
  assert.deepEqual(said(start({ ...course, stalled: true, quietSince: SINCE })), ['grey', 'stalled']);
  assert.deepEqual(said(start({ ...course, failed: true })), ['red', 'failed to start']);
  const learn = (state) => ui.sidebarBody({ sites: [site('learn', pageStatus({ state: 'up', listen: 'asleep' }), { board: false, listen: 'asleep', resuming: { state, since: SINCE } })] });
  assert.match(text(learn('sending')), /learn starting/);
  assert.match(text(learn('failed')), /learn retrying…/);
  assert.match(learn('failed'), /<button type="button" class="ghost send-x" data-resume-back="learn"/, 'its ✕ stays in reach');
});

test('cards keep their order whatever they say: the Hub, pages, boards, the ones starting, then New', () => {
  const order = (statuses) => cards(ui.sidebarBody({ starting: [{ route: 'new', title: 'new', step: 'cloning' }],
    sites: [site('page', null, { board: false }), ...statuses.map((s, i) => site(`b${i}`, s, { count: i }))] })).map((c) => c.title);
  const said = STATUSES.slice(0, 9).map(([, status]) => status);
  const expected = ['Hub', 'page', ...said.map((_, i) => `b${i}`), 'new', 'New'];
  assert.deepEqual(order(said), expected);
  assert.deepEqual(order([...said].reverse()), expected);
});

test('only the Hub and usage are outside the list that scrolls, and a card says no lane counts or context percent', () => {
  const html = ui.sidebarBody({ sites: [site('a', boardStatus({}), { ctx: { window: 91, percent: 99, tone: 'danger', at: SINCE } })], hub: { tone: 'ok', word: 'healthy' } });
  const [top, list] = html.split('<div class="sb-scroll">');
  assert.equal(text(top), 'Hub healthy › Claude 5h No reading week No reading');
  assert.equal(text(list), 'a idle New');
});

test('usage always shows a line for each window, in its tone, Codex’s only while it has a reading, and one that isn’t live says so', () => {
  const win = (used, state, tone) => ({ used_percentage: used, resets_at: SINCE, state, tone });
  const clock = ui.usageClock(SINCE);
  const shown = (usage) => [...ui.sidebarBody({ usage }).matchAll(/<div class="u-one u-tone-(\w+)" role="img" aria-label="([^"]+)">/g)].map(([, tone, said]) => `${tone}: ${said}`);
  const claude = { at: SINCE, five_hour: win(34.4, 'live', 'ok'), seven_day: win(86, 'live', 'high') };
  const calm = [`ok: Claude 5h, 34% used, resets ${clock}`, `high: Claude week, 86% used, resets ${clock}`];
  assert.deepEqual(shown({ claude, codex: null }), calm);
  assert.deepEqual(shown({ claude, codex: { at: SINCE, five_hour: win(95, 'stale', 'stale'), seven_day: win(0, 'reset', 'ok') } }),
    [...calm, `stale: Codex 5h, 95% at ${clock}`, `ok: Codex week, Reset ${clock}`]);
  assert.deepEqual(shown({ claude: null, codex: null }), ['none: Claude 5h, No reading', 'none: Claude week, No reading']);
});

test('switch mode puts each key at the end of its card, after the badge', () => {
  const html = ui.sidebarBody({ sites: [site('shop', boardStatus({}), { count: 2 })] }, { switching: true });
  assert.match(html, /<span class="sb-needs"[^>]*>2<\/span><span class="ks-key">1<\/span><\/a>/);
  assert.match(html, /<span class="ks-u">s<\/span>hop/);
  assert.match(html, /<p class="ks-hint" role="status">Press a key to switch<i class="ks-bar"><\/i><\/p>/);
  assert.doesNotMatch(ui.sidebarBody({ sites: [site('shop', null)] }), /ks-/);
});

test('a board whose server is down reads down, over its last answer, and keeps its count', () => {
  const [row] = sidebarSites([{ route: 'a', title: 'A', state: 'down', since: SINCE }], new Map([['a', { count: 3, building: true, stale: true }]]), new Set(['a']));
  const { status, needs } = one(row);
  assert.deepEqual([status, needs], ['down', '3']);
});
