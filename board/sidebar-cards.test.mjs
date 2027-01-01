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
// Each card as what it says: its title, its status' colour and words, its badge, and whether it is marked a fault.
const cards = (html) => [...html.matchAll(/<(a|button|div) class="(sb-row[^"]*)"[^>]*>([^]*?)<\/\1>/g)].map(([, , cls, inner]) => ({
  title: text(/<span class="sb-title">([^]*?)<\/span>(?=<)/.exec(inner)[1]),
  colour: /class="it it-(\w+)"/.exec(inner)?.[1] ?? null,
  status: text(/<span class="sb-status">([^]*?)<\/span><\/span>(?=<|$)/.exec(inner)?.[1] ?? ''),
  needs: /<span class="sb-needs" role="img" aria-label="(\d+) action needed">\1<\/span>/.exec(inner)?.[1] ?? null,
  fault: cls.split(' ').includes('sb-fault'),
}));
const one = (s, options) => cards(ui.sidebarBody({ sites: [s] }, options))[0];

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

test('each status is its word in its colour, with no time beside it, and only a fault marks the card', () => {
  for (const [what, status, colour, word] of STATUSES) {
    assert.deepEqual(one(site('a', status)), { title: 'a', colour, status: word, needs: null, fault: colour === 'red' }, what);
  }
  assert.deepEqual(one(site('a', null, { board: false })), { title: 'a', colour: null, status: '', needs: null, fault: false }, 'a page with nothing to say');
});

test('Action needed is a red number beside any status, never in its place, and no number shows at none', () => {
  for (const [what, status, colour, word] of STATUSES) {
    assert.deepEqual(one(site('a', status, { count: 3 })), { title: 'a', colour, status: word, needs: '3', fault: colour === 'red' }, what);
  }
  assert.doesNotMatch(ui.sidebarBody({ sites: [site('a', boardStatus({}))] }), /sb-needs|action needed/);
});

test('a start and a resumed course read their own words', () => {
  const start = (s) => cards(ui.sidebarBody({ sites: [], starting: [{ route: 'a', title: 'a', step: 'cloning', stepAt: SINCE, ...s }] }))[0];
  const said = ({ colour, status, fault }) => [colour, status, fault];
  assert.deepEqual(said(start({ percent: 40 })), ['orange', 'cloning 40%', false]);
  assert.deepEqual(said(start({})), ['orange', 'cloning 0%', false]);
  assert.deepEqual(said(start({ failed: true })), ['red', 'failed to start', true]);
  const course = { course: true, step: 'starting' };
  assert.deepEqual(said(start({ ...course, activity: 'Searching the web' })), ['orange', 'writing lesson 1', false]);
  assert.deepEqual(said(start({ ...course, stalled: true, quietSince: SINCE })), ['grey', 'stalled', false]);
  assert.deepEqual(said(start({ ...course, failed: true })), ['red', 'failed to start', true]);
  const learn = (state) => ui.sidebarBody({ sites: [site('learn', pageStatus({ state: 'up', listen: 'asleep' }), { board: false, listen: 'asleep', resuming: { state, since: SINCE } })] });
  assert.match(text(learn('sending')), /learn starting/);
  assert.match(text(learn('failed')), /learn retrying…/);
  assert.match(learn('failed'), /<button type="button" class="ghost send-x" data-resume-back="learn"/, 'its ✕ stays in reach');
});

test('cards keep their order whatever they say: boards, the ones starting, then pages', () => {
  const order = (statuses) => cards(ui.sidebarBody({ starting: [{ route: 'new', title: 'new', step: 'cloning' }],
    sites: [site('page', null, { board: false }), ...statuses.map((s, i) => site(`b${i}`, s, { count: i }))] })).map((c) => c.title);
  const said = STATUSES.slice(0, 9).map(([, status]) => status);
  const expected = [...said.map((_, i) => `b${i}`), 'new', 'page', 'Hub', 'New'];
  assert.deepEqual(order(said), expected);
  assert.deepEqual(order([...said].reverse()), expected);
});

test('a card says nothing else: no lane counts, context percent, calm usage or healthy', () => {
  const window_ = { used_percentage: 34, resets_at: SINCE, state: 'live', tone: 'ok' };
  const html = ui.sidebarBody({ sites: [site('a', boardStatus({}), { ctx: { window: 91, percent: 99, tone: 'danger', at: SINCE } })], hub: { tone: 'ok', word: 'healthy' },
    usage: { claude: { at: SINCE, five_hour: window_, seven_day: window_ }, codex: null } });
  assert.equal(text(html), 'a idle Hub New');
});

test('usage shows a bar for each window that is orange or red, a product’s 5 hours and week alike, and none for a stale or reset one', () => {
  const win = (used, state, tone) => ({ used_percentage: used, resets_at: SINCE, state, tone });
  const shown = (five_hour, seven_day) => [...ui.sidebarBody({ usage: { claude: null, codex: { at: SINCE, five_hour, seven_day } } })
    .matchAll(/<div class="u-one u-tone-(\w+)"><span class="u-line"><span class="u-name">([^<]+)</g)].map(([, tone, name]) => `${name} ${tone}`);
  assert.deepEqual(shown(win(86, 'live', 'high'), win(100, 'live', 'full')), ['Codex high', 'Codex week full']);
  assert.deepEqual(shown(win(95, 'stale', 'stale'), win(0, 'reset', 'ok')), []);
  assert.deepEqual(shown(null, win(90, 'live', 'high')), ['Codex week high']);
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
  const { status, needs, fault } = one(row);
  assert.deepEqual([status, needs, fault], ['down', '3', true]);
});
