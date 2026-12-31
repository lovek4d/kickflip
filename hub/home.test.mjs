import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boardDoing, boardStatus, pageStatus, laneChips, readNeeds, sidebarSites, startRoute, hubHealth, holdNeeds, statusLine, sidebarPause, listenSince } from './home.mjs';

test('a failed needs read keeps the last good answer, still counted, and marks it stale once two looks in a row missed', () => {
  const good = { working: 1, count: 2, lanes: { review: 1, progress: 0, todo: 0 }, building: false };
  const first = holdNeeds(undefined, good, true);
  assert.equal(first.needs, good);
  const once = holdNeeds(first, null, true);
  assert.equal(once.needs, good);
  assert.equal(holdNeeds(once, null, false).needs, good, 'a read that is no look counts nothing');
  const twice = holdNeeds(once, null, true);
  assert.deepEqual(twice.needs, { ...good, stale: true });
  assert.equal(twice.good, good);
  assert.equal(holdNeeds(twice, good, false).needs, good);
  assert.equal(holdNeeds(undefined, null, true).needs, null);
});

test("a row's status line is data: its status, whether it is stale, and its chips", () => {
  const needs = { count: 0, lanes: { review: 0, progress: 0, todo: 0 }, stale: true };
  const status = { shape: 'dot', colour: 'grey', word: 'idle' };
  assert.deepEqual(statusLine(status, needs), { status, stale: true, chips: [] });
  assert.equal(statusLine(status, { ...needs, stale: undefined }).stale, false);
  assert.equal(statusLine(null, null), null, 'nothing to say');
});

// [Waking up is only an orchestrator that isn't running](../docs/adr/2026-12-22-1617-waking-up-is-only-an-orchestrator-that-isnt-running.md)
test("a board's row says working while an agent runs, else thinking, else waking up, else waiting, else asleep, else idle, each start with it", () => {
  const [built, thought, woke, asked] = ['2026-12-17T10:03:00.000Z', '2026-12-17T10:04:00.000Z', '2026-12-17T10:05:00.000Z', '2026-12-17T10:06:00.000Z'];
  const all = { building: true, buildingSince: built, thinking: true, thinkingSince: thought, waking: true, wakingSince: woke, waiting: true, waitingSince: asked, orchestrator: 'asleep' };
  assert.deepEqual(boardStatus(all), { shape: 'pulse', colour: 'orange', word: 'working', since: built });
  assert.deepEqual(boardStatus({ ...all, building: false }), { shape: 'pulse', colour: 'blue', word: 'thinking', since: thought });
  assert.deepEqual(boardStatus({ ...all, building: false, thinking: false }), { shape: 'pulse', colour: 'grey', word: 'waking up', since: woke });
  assert.deepEqual(boardStatus({ ...all, building: false, thinking: false, waking: false }), { shape: 'pulse', colour: 'grey', word: 'waiting', since: asked });
  assert.deepEqual(boardStatus({ ...all, building: false, thinking: false, waking: false, waiting: false }), { shape: 'dot', colour: 'grey', word: 'asleep' });
  // [The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md)
  const limit = { orchestrator: 'paused', limitResets: asked };
  assert.deepEqual(boardStatus(limit), { shape: 'dot', colour: 'grey', word: 'paused', resets: asked });
  assert.equal(boardStatus({ ...limit, building: true }).word, 'working', 'an agent that still runs');
  assert.deepEqual(boardStatus({ ...all, orchestrator: 'deaf' }), { shape: 'dot', colour: 'red', word: 'not listening' }, 'a fault first');
  for (const orchestrator of ['working', 'awake', 'starting', undefined]) assert.deepEqual(boardStatus({ orchestrator }), { shape: 'dot', colour: 'grey', word: 'idle' });
  assert.deepEqual(boardStatus(null), { shape: 'dot', colour: 'grey', word: 'idle' }, 'a board that never answered');
});

test("a board's row says one of its own words whatever its server, its session or its context is doing", () => {
  const ctx = new Map([['a', { window: 90, percent: 99, at: 'x' }]]);
  for (const [needs, word] of /** @type {[any, string][]} */ ([[{ building: true }, 'working'], [{ thinking: true }, 'thinking'], [{ waking: true }, 'waking up'], [{ waiting: true }, 'waiting'], [null, 'idle']])) {
    for (const state of ['up', 'down', 'starting', 'stopped']) {
      for (const listen of ['listening', 'asleep', 'starting', 'deaf', 'logged-out']) {
        const [row] = sidebarSites([{ route: 'a', title: 'A', state }], new Map([['a', needs]]), new Set(['a']), new Map([['a', listen]]), ctx);
        assert.equal(row.sub.status.word, word, `${state}, ${listen}`);
      }
    }
  }
});

test("a board that stopped answering keeps its last line, stale, and a page whose server is down reads down with nothing kept", () => {
  const kept = { count: 0, building: true, lanes: { review: 0, progress: 1, todo: 0 }, stale: true };
  const rows = [{ route: 'a', title: 'A', state: 'down' }, { route: 'page', title: 'Page', state: 'down' }];
  const [board, page] = sidebarSites(rows, new Map([['a', kept], ['page', { ...kept, count: 1 }]]), new Set(['a']));
  assert.deepEqual(board.sub, { status: { shape: 'pulse', colour: 'orange', word: 'working' }, stale: true, chips: [{ lane: 'progress', text: '1 in progress' }] });
  assert.deepEqual([page.count, page.sub], [0, { status: { shape: 'dot', colour: 'red', word: 'down' }, stale: false, chips: null }]);
});

// docs/adr/2026-12-17-1910-every-live-status-ends-with-its-duration.md
test("a page's status carries the start of what it says, from the site, its session or its own work", () => {
  const [site, heard, worked, built] = [1, 2, 3, 4].map((m) => `2026-12-17T10:0${m}:00.000Z`);
  const since = (s) => pageStatus({ state: 'up', since: site, heardSince: heard, workingSince: worked, buildingSince: built, ...s }).since;
  assert.deepEqual(['down', 'starting', 'stopped'].map((state) => since({ state })), [site, site, site]);
  assert.deepEqual([since({ listen: 'starting' }), since({ working: 1 }), since({ building: true })], [heard, worked, built]);
  assert.deepEqual([since({ listen: 'asleep' }), since({ lessons: 2 })], [undefined, undefined], 'a calm state has no duration');
});

test("a board's fault dates from its logged-out episode or its outage record", () => {
  assert.equal(listenSince('logged-out', { loggedOut: { since: 'episode' } }), 'episode');
  assert.equal(listenSince('deaf', { wake: { down_since: 'down', deaf_since: 'deaf' } }), 'deaf');
  assert.equal(listenSince('deaf', { wake: { down_since: 'down' } }), 'down');
  assert.equal(listenSince('deaf', {}), null);
  assert.equal(listenSince('listening', { wake: { down_since: 'down' } }), null);
});

test("a needs answer passes on when its work began, and drops a start that isn't a time", () => {
  const at = '2026-12-17T10:00:00.000Z';
  const read = readNeeds({ items: [], working: 1, building: true, thinking: true, waking: true, waiting: true, workingSince: at, thinkingSince: at, wakingSince: at, waitingSince: at, buildingSince: 'soon' });
  assert.deepEqual([read.workingSince, read.thinking, read.thinkingSince, read.waking, read.wakingSince, read.waiting, read.waitingSince], [at, true, at, true, at, true, at]);
  assert.ok(!('buildingSince' in read));
});

test("a page's status word is the most urgent of down, starting, stopped, working and asleep, every word lowercase", () => {
  const up = { state: 'up', working: 1 };
  const word = (s) => pageStatus(s)?.word ?? null;
  assert.deepEqual(['down', 'starting', 'stopped'].map((state) => word({ ...up, state })), ['down', 'starting', 'stopped']);
  assert.equal(word({ ...up, listen: 'asleep' }), 'working');
  assert.equal(word({ state: 'up' }), null);
  const look = (s) => { const { shape, colour } = pageStatus(s); return `${shape} ${colour}`; };
  assert.deepEqual(
    [...['down', 'starting', 'stopped'].map((state) => look({ state })), look(up), look({ state: 'up', building: true })],
    ['dot red', 'dot orange', 'dot grey', 'pulse orange', 'dot orange'],
  );
});

test("a course page's row reads its lesson count, green, once it has a lesson, and a fault still reads first", () => {
  assert.deepEqual(pageStatus({ state: 'up', lessons: 1 }), { shape: 'dot', colour: 'green', word: '1 lesson' });
  assert.deepEqual(pageStatus({ state: 'up', lessons: 3 }), { shape: 'dot', colour: 'green', word: '3 lessons' });
  assert.equal(pageStatus({ state: 'up', lessons: 0 }), null);
  assert.equal(pageStatus({ state: 'down', lessons: 3 }).word, 'down');
  const [row] = sidebarSites([{ route: 'rust', title: 'Rust', state: 'up', lessons: 2 }], new Map(), new Set());
  assert.deepEqual(row.sub, { status: { shape: 'dot', colour: 'green', word: '2 lessons' }, stale: false, chips: null });
});

test('lane chips name each lane but Done as the board does, in lowercase, leaving out zero counts', () => {
  assert.deepEqual(laneChips({ review: 2, progress: 1, todo: 10 }), [
    { lane: 'review', text: '2 in review' }, { lane: 'progress', text: '1 in progress' }, { lane: 'todo', text: '10 todo' },
  ]);
  assert.deepEqual(laneChips({ review: 0, progress: 3, todo: 0 }), [{ lane: 'progress', text: '3 in progress' }]);
  assert.deepEqual(laneChips({ review: 0, progress: 0, todo: 0 }), []);
  assert.equal(laneChips(null), null);
});

test("a site's needs answer may leave out lanes and building", () => {
  assert.deepEqual(readNeeds({ items: [{ kind: 'Question' }, { kind: 'Question' }], working: 1 }), {
    count: 2, working: 1, summary: '2 waiting: Question', lanes: null, building: false, thinking: false, waking: false, waiting: false,
  });
  assert.deepEqual(readNeeds({ items: [], working: 0, summary: '', lanes: { review: 1, progress: 2, todo: 0 }, building: true }), {
    count: 0, working: 0, summary: '', lanes: { review: 1, progress: 2, todo: 0 }, building: true, thinking: false, waking: false, waiting: false,
  });
  assert.equal(readNeeds({ items: [], lanes: { review: 'many' } }).lanes, null);
  assert.equal(readNeeds({ working: 1 }), null);
});

// docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md
test("a board's own Action needed is its row's count and chip, its questions out of both, and no chip shows at none", () => {
  const items = [{ kind: 'Question' }, { kind: 'Question' }, { kind: 'Action needed' }, { kind: 'Prompt' }];
  const row = (actionNeeded) => sidebarSites([{ route: 'ios', title: 'iOS', state: 'up' }], new Map([['ios', readNeeds({ items, actionNeeded, lanes: { review: 1, progress: 1, todo: 2 } })]]), new Set(['ios']))[0];
  assert.equal(row(2).count, 2);
  assert.deepEqual(row(2).sub.chips.map((c) => [c.lane, c.text]), [['action', '2 action needed'], ['review', '1 in review'], ['progress', '1 in progress'], ['todo', '2 todo']]);
  assert.deepEqual([row(0).count, row(0).sub.chips.map((c) => c.lane)], [0, ['review', 'progress', 'todo']]);
});

test("the sidebar's rows carry each site's icon, status line and count, and mark which are boards", () => {
  const rows = [
    { route: 'ios', title: 'iOS', state: 'up', icon: 'phone', color: '#3b82f6', changedAt: 5, created: '2026-10-22T19:19:11.878Z' },
    { route: 'learn', title: 'Course', state: 'up', changedAt: 9 },
    { route: 'gone', title: 'Gone', state: 'down' },
  ];
  const waiting = new Map([['ios', readNeeds({ items: [{ kind: 'Question' }], lanes: { review: 1, progress: 0, todo: 2 } })], ['learn', null]]);
  const [ios, learn, gone] = sidebarSites(rows, waiting, new Set(['ios', 'gone']));
  assert.deepEqual(ios.sub, { status: { shape: 'dot', colour: 'grey', word: 'idle' }, stale: false,
    chips: [{ lane: 'action', text: '1 action needed' }, { lane: 'review', text: '1 in review' }, { lane: 'todo', text: '2 todo' }] });
  assert.deepEqual([ios.board, learn.board, gone.board], [true, false, true]);
  assert.deepEqual([ios.count, learn.count, gone.count], [1, 0, 0]);
  assert.deepEqual([ios.created, learn.created], ['2026-10-22T19:19:11.878Z', null]);
  assert.match(ios.icon, /data-icon="phone"/);
  assert.equal(learn.sub, null);
  assert.equal(gone.sub.status.word, 'idle');
  const ctx = { window: 12, percent: 62, at: '2026-11-03T10:00:00.000Z' };
  const [withCtx, without] = sidebarSites(rows, waiting, new Set(['ios', 'gone']), new Map(), new Map([['ios', ctx]]));
  assert.deepEqual(withCtx.ctx, { ...ctx, tone: null });
  assert.equal(without.ctx, null);
});

test("a board's ctx is notice over 80% of its whole window and danger over 90%, whatever the compact percent", () => {
  const rows = [{ route: 'a', title: 'A', state: 'up' }];
  const tone = (window, percent = 99) => sidebarSites(rows, new Map(), new Set(['a']), new Map(), new Map([['a', { window, percent, at: 'x' }]]))[0].ctx.tone;
  assert.deepEqual([tone(27), tone(80), tone(81), tone(90), tone(91), tone(undefined)], [null, null, 'notice', 'notice', 'danger', null]);
});

test('a deaf board reads context full from its compact percent, not its whole-window one', () => {
  const rows = [{ route: 'a', title: 'A', state: 'up' }];
  const listen = (percent, state = 'deaf') => sidebarSites(rows, new Map(), new Set(['a']), new Map([['a', state]]), new Map([['a', { window: 29, percent, at: 'x' }]]))[0].listen;
  assert.deepEqual([listen(94.9), listen(95), listen(99, 'listening'), listen(99, 'asleep')], ['deaf', 'full', 'listening', 'asleep']);
});

test('the sidebar pause marks the host busy from its first busy reading, with no pause on', () => {
  const machine = { state: 'busy', reason: 'load high', since: new Date().toISOString() };
  assert.deepEqual(sidebarPause({ state: 'normal', machine }).machine, { ...machine, busy: true });
  assert.equal(sidebarPause({ state: 'going', machine }).machine.busy, true);
  assert.equal(sidebarPause({ state: 'paused', machine }).machine.busy, false);
  assert.equal(sidebarPause({ state: 'normal', machine: { state: 'normal' } }).machine.busy, false);
});

test('a first visit opens the board with the most waiting, the most recently changed among equals, and never a site that is not a board', () => {
  const site = (route, count, changedAt, board = true) => ({ route, count, changedAt, board });
  assert.equal(startRoute([site('a', 1, 1), site('b', 3, 0), site('c', 3, 2), site('page', 9, 9, false)]), 'c');
  assert.equal(startRoute([site('a', 0, 1), site('b', 0, 4)]), 'b');
  assert.equal(startRoute([site('page', 0, 0, false)]), null);
  assert.equal(startRoute([]), null);
});

// [The logo's arrows show the state](../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
test('what a board is doing is a fault, else what holds something there, else working, else thinking, else idle', () => {
  const all = readNeeds({ items: [], building: true, thinking: true, heldBy: 'busy' });
  assert.equal(all.heldBy, 'busy');
  assert.ok(!('heldBy' in readNeeds({ items: [], heldBy: 'lunch' })), 'only the two holds there are');
  for (const listen of ['deaf', 'full', 'logged-out']) assert.equal(boardDoing(all, { state: 'up', listen }), 'fault', listen);
  assert.equal(boardDoing(all, { state: 'down', listen: 'listening' }), 'fault', 'its server is down');
  const up = { state: 'up', listen: 'listening' };
  assert.equal(boardDoing(all, up), 'busy');
  assert.equal(boardDoing({ ...all, heldBy: 'paused' }, up), 'paused');
  assert.equal(boardDoing({ ...all, heldBy: undefined }, up), 'working');
  assert.equal(boardDoing({ thinking: true }, up), 'thinking');
  for (const needs of [{}, { waiting: true }, { waking: true }, null, { ...all, stale: true }]) assert.equal(boardDoing(needs, up), 'idle', JSON.stringify(needs));
  for (const listen of ['asleep', 'starting']) assert.equal(boardDoing({}, { state: 'up', listen }), 'idle', listen);
  const rows = sidebarSites([{ route: 'a', title: 'A', state: 'up' }, { route: 'p', title: 'P', state: 'down' }], new Map([['a', all]]), new Set(['a']));
  assert.deepEqual(rows.map((r) => r.doing), ['busy', null], 'a page does nothing the logo shows');
  const [full] = sidebarSites([{ route: 'a', title: 'A', state: 'up' }], new Map(), new Set(['a']), new Map([['a', 'deaf']]), new Map([['a', { window: 90, percent: 99, at: 'x' }]]));
  assert.deepEqual([full.listen, full.doing], ['full', 'fault']);
});

test('a sidebar site row carries its board listen state', () => {
  const rows = [{ route: 'a', title: 'A', state: 'up' }, { route: 'p', title: 'P', state: 'up' }];
  const sites = sidebarSites(rows, new Map(), new Set(['a']), new Map([['a', 'deaf']]));
  assert.equal(sites[0].listen, 'deaf');
  assert.equal(sites[1].listen, undefined, 'a page is not a board');
});

test('the hub reads red only while a site is down, amber degraded while a board link stays broken, and not while one settles', () => {
  const sites = [{ route: 'a', state: 'up' }, { route: 'b', state: 'up' }, { route: 'c', state: 'starting' }];
  assert.deepEqual(hubHealth(sites, new Map([['a', [{ link: 'events', state: 'settling' }]]])), { tone: 'ok', word: 'healthy', detail: '' });
  const failing = new Map([['b', [{ link: 'github', state: 'ok' }, { link: 'events', state: 'broken' }]]]);
  assert.deepEqual(hubHealth(sites, failing), { tone: 'wait', word: 'degraded', detail: '2 of 3 sites up · 1 link failing' });
  failing.set('a', [{ link: 'github', state: 'broken' }]);
  assert.equal(hubHealth(sites, failing).detail, '2 of 3 sites up · 2 links failing');
  assert.deepEqual(hubHealth([...sites, { route: 'd', state: 'down' }], failing), { tone: 'down', word: '1 site down', detail: '2 of 4 sites up · 2 links failing' });
  assert.equal(hubHealth([...sites, { route: 'd', state: 'down' }, { route: 'e', state: 'down' }]).word, '2 sites down');
});

test('the hub reads healthy while every site is up and no link fails, whatever code it runs', () => {
  const sites = [{ route: 'a', state: 'up' }, { route: 'b', state: 'up' }];
  assert.deepEqual(hubHealth(sites, new Map()), { tone: 'ok', word: 'healthy', detail: '' });
});

test('a stale row lays out like a fresh one: no wrapper, so the chips stay first in the one flex line', () => {
  const css = fs.readFileSync(new URL('../board/public/sidebar.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.held\b/);
  assert.match(css, /\.sidebar \.sb-status \{[^}]*display: flex/);
  assert.match(css, /\.sidebar \.lcs \{[^}]*order: -1/);
});

test("a course whose session is down reads asleep, grey, and starting, orange, while it comes back", () => {
  assert.deepEqual(pageStatus({ state: 'up', lessons: 2, listen: 'asleep' }), { shape: 'dot', colour: 'grey', word: 'asleep' });
  assert.deepEqual(pageStatus({ state: 'up', lessons: 2, listen: 'starting' }), { shape: 'dot', colour: 'orange', word: 'starting' });
  assert.equal(pageStatus({ state: 'down', lessons: 2, listen: 'asleep' }).word, 'down');
  const rows = [{ route: 'rust', title: 'Rust', state: 'up', lessons: 2 }];
  const [row] = sidebarSites(rows, new Map(), new Set(), new Map(), new Map(), new Map([['rust', 'asleep']]));
  assert.equal(row.listen, 'asleep');
  assert.equal(row.sub.status.word, 'asleep');
});
