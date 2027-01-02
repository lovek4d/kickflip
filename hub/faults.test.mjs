// [A red line per hub fault tops every board](../docs/adr/2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md)
import { home, web, write, inProcessHub } from './hub-fixture.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { hubFaults } = await import('./faults.mjs');

const NOW = Date.parse('2026-12-21T12:00:00Z');
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const store = (name, value) => write(path.join(web, name), value);
// Boards /shop and /blog and the page /learn as the sidebar's rows: down, each down site's start by route; listens, each
// board's listen state; heard, when it began.
const drawn = ({ listens = {}, servers = [], down = {}, heard = {} } = {}) => hubFaults({
  sites: [['shop', 'Shop'], ['blog', 'Blog'], ['learn', 'Learn']].map(([route, title]) => ({ route, title, board: route !== 'learn', state: down[route] ? 'down' : 'up', since: down[route] ?? null, listen: listens[route] })),
  heardSince: new Map(Object.entries(heard)), servers, now: NOW,
});
// What is wrong, apart from the words and tap each line is drawn with.
const faults = (state) => drawn(state).map(({ words, ...fault }) => fault);

beforeEach(() => { fs.rmSync(web, { recursive: true, force: true }); });

test('a hub with nothing stored has no faults', () => {
  assert.deepEqual(faults({ listens: { shop: 'listening', blog: 'asleep' } }), []);
});

test("a board whose event has waited is a fault while it isn't listening, and no longer once it listens or the hub starts its session", () => {
  store('deaf-state.json', { shop: { at: ago(2), since: ago(12) } });
  assert.deepEqual(faults({ listens: { shop: 'deaf', blog: 'deaf' } }), [{ kind: 'listening', route: 'shop', title: 'Shop', since: ago(12), exit: true }], 'a board with no waiting event recorded is no fault');
  for (const listen of ['listening', 'starting', 'asleep']) assert.deepEqual(faults({ listens: { shop: listen } }), [], listen);
});

test("an orchestrator that didn't come back is a fault with how its start went, in place of its board's not listening", () => {
  store('deaf-state.json', { shop: { at: ago(20), since: ago(30) } });
  store('resume-state.json', { shop: { down_since: ago(30), started_at: ago(10), restarted: true, lost_at: ago(5) }, blog: { down_since: ago(9), started_at: ago(8), error: 'claude exited 1', lost_at: ago(8) } });
  assert.deepEqual(faults({ listens: { shop: 'deaf', blog: 'deaf' } }), [
    { kind: 'orchestrator', route: 'shop', title: 'Shop', restarted: true, error: null, exit: true },
    { kind: 'orchestrator', route: 'blog', title: 'Blog', restarted: false, error: 'claude exited 1', exit: true },
  ]);
  assert.deepEqual(faults({ listens: { shop: 'listening', blog: 'listening' } }), []);
  store('resume-state.json', { shop: { down_since: ago(3), started_at: ago(1) } });
  store('deaf-state.json', {});
  assert.deepEqual(faults({ listens: { shop: 'starting' } }), [], 'a start still waited on is no fault');
});

// [A board's row says only working, thinking or idle](../docs/adr/2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md)
test('a logged-out Claude is one fault naming every board it stopped, from the first, in place of their own', () => {
  store('deaf-state.json', { shop: { at: ago(2), since: ago(12) } });
  store('resume-state.json', { blog: { down_since: ago(9), started_at: ago(8), lost_at: ago(3) } });
  assert.deepEqual(faults({ listens: { shop: 'logged-out', blog: 'logged-out' }, heard: { shop: ago(4), blog: ago(6) } }), [{ kind: 'login', boards: ['Shop', 'Blog'], since: ago(6) }]);
  assert.deepEqual(faults({ listens: { shop: 'logged-out', blog: 'listening' }, heard: { shop: ago(4) } }), [{ kind: 'login', boards: ['Shop'], since: ago(4) }]);
});

// [A hub with no Claude login yet says so and holds its work](../docs/adr/2027-01-01-2225-a-hub-with-no-claude-login-yet-says-so-and-holds-its-work.md)
test('with no Claude login yet the line says so, counts no time and taps to Sign in', () => {
  store('logged-out-state.json', { never_signed_in: { since: ago(9) } });
  assert.deepEqual(drawn({ listens: { shop: 'logged-out', blog: 'logged-out' } }), [{ kind: 'login', boards: ['Shop', 'Blog'], since: null,
    words: { head: 'Claude isn’t signed in yet', says: 'nothing runs on Shop, Blog until you sign in', tap: { label: 'Sign in', href: '/_hub/' } } }]);
});

test('a board whose server is down is a fault from when it went down, and a page is none', () => {
  assert.deepEqual(faults({ down: { shop: ago(3), learn: ago(5) } }), [{ kind: 'down', route: 'shop', title: 'Shop', since: ago(3) }]);
  assert.deepEqual(faults({ down: { shop: ago(3) }, servers: ['shop'] }), [{ kind: 'down', route: 'shop', title: 'Shop', since: ago(3) }], 'one line for one server');
});

test("a board that stopped listening with its context full is a fault with no event waiting, and one whose start failed says that instead", () => {
  store('deaf-state.json', { shop: { at: ago(2), since: ago(12) } });
  const full = { listens: { shop: 'full' }, heard: { shop: ago(20) } };
  assert.deepEqual(faults(full), [{ kind: 'context', route: 'shop', title: 'Shop', since: ago(20), exit: true }]);
  store('deaf-state.json', {});
  assert.deepEqual(faults(full), [{ kind: 'context', route: 'shop', title: 'Shop', since: ago(20), exit: true }]);
  store('resume-state.json', { shop: { down_since: ago(30), started_at: ago(10), error: 'claude exited 1', lost_at: ago(10) } });
  assert.deepEqual(faults(full), [{ kind: 'orchestrator', route: 'shop', title: 'Shop', restarted: false, error: 'claude exited 1', exit: true }]);
});

test("a red main is one fault however many boards share its repo, and a server that didn't come back is its board's", () => {
  store('main-ci.json', { 'o/shop@main': { repo: 'o/shop', branch: 'main', workflow: 'test', url: 'https://github.com/o/shop/actions/runs/1', failure: 'a cart keeps its lines', since: ago(40) } });
  assert.deepEqual(faults({ servers: ['blog', 'closed'] }), [
    { kind: 'server', route: 'blog', title: 'Blog' },
    { kind: 'main', repo: 'o/shop', branch: 'main', workflow: 'test', failure: 'a cart keeps its lines', url: 'https://github.com/o/shop/actions/runs/1' },
  ]);
});

test("Slack's connector is a fault once it has failed every call for 10 minutes, until it answers", () => {
  store('slack.json', { on: true });
  store('slack-call.json', { failed_at: ago(0), error: 'refused', down_since: ago(9) });
  assert.deepEqual(faults(), [], 'one failed call between good ones is no fault');
  store('slack-call.json', { failed_at: ago(0), error: 'refused', down_since: ago(10) });
  assert.deepEqual(faults(), [{ kind: 'slack', why: 'Slack connector refused', warn: true }]);
  store('slack-call.json', { failed_at: ago(0), error: 'timed out', down_since: ago(10) });
  assert.deepEqual(faults(), [{ kind: 'slack', why: 'timed out', warn: true }]);
  store('slack-call.json', { answered_at: ago(0) });
  assert.deepEqual(faults(), []);
});

// [The hub writes each fault line's words](../docs/adr/2026-12-21-2340-the-hub-writes-each-fault-lines-words.md)
test('each fault carries the words and tap its line is drawn with, so a page needs to know no kind', () => {
  const wordsOf = (state) => drawn(state).map((f) => f.words);
  const open = (title, href) => ({ label: `Open ${title}`, href });
  assert.deepEqual(wordsOf({ listens: { shop: 'logged-out', blog: 'logged-out' } }), [{ head: 'Claude is logged out', says: 'it does nothing on Shop, Blog', tap: { label: 'Reauth', href: '/_hub/' } }]);
  assert.deepEqual(wordsOf({ down: { shop: ago(3) }, servers: ['blog'] }), [
    { head: 'Shop is down', says: 'its server isn’t running', tap: open('Shop', '/shop/') },
    { head: 'Blog’s server didn’t come back', says: 'the hub restarted it and it still doesn’t answer', tap: open('Blog', '/blog/') },
  ]);
  store('deaf-state.json', { blog: { at: ago(2), since: ago(12) } });
  assert.deepEqual(wordsOf({ listens: { shop: 'full', blog: 'deaf' } }), [
    { head: 'Shop’s context is full', says: 'its orchestrator stopped listening', tap: open('Shop', '/shop/') },
    { head: 'Blog isn’t listening', says: 'an event has waited', tap: open('Blog', '/blog/') },
  ]);
  const lost = (fields) => {
    store('resume-state.json', { shop: { down_since: ago(30), started_at: ago(10), lost_at: ago(5), ...fields } });
    const [{ head, says }] = wordsOf({ listens: { shop: 'deaf' } });
    return `${head} · ${says}`;
  };
  assert.deepEqual([{}, { restarted: true }, { error: 'claude exited 1' }, { restarted: true, error: 'claude exited 1' }].map(lost), [
    'Shop’s orchestrator didn’t come back · the hub started it and it still isn’t listening',
    'Shop’s orchestrator didn’t come back · the hub restarted it and it still isn’t listening',
    'Shop’s orchestrator didn’t come back · the hub couldn’t start it: claude exited 1',
    'Shop’s orchestrator didn’t come back · the hub couldn’t restart it: claude exited 1',
  ]);
  const url = 'https://github.com/o/shop/actions/runs/1';
  const run = { repo: 'o/shop', branch: 'main', workflow: 'test', url, since: ago(40) };
  store('main-ci.json', { 'o/shop@main': { ...run, failure: 'a <cart> keeps its lines' }, 'o/blog@main': { ...run, repo: 'o/blog', failure: null } });
  store('slack.json', { on: true });
  store('slack-call.json', { failed_at: ago(0), error: 'refused', down_since: ago(10) });
  const tap = { label: 'Open run', href: url, out: true };
  assert.deepEqual(wordsOf({}), [
    { head: 'shop’s main failed its test run', says: 'first failing test: a <cart> keeps its lines', tap },
    { head: 'blog’s main failed its test run', says: 'its log names no failing test', tap },
    { head: 'Slack is not ready', says: 'Slack sends and reads wait until Claude’s connector answers: Slack connector refused', tap: { label: 'Open settings', href: '/_hub/#slack' } },
  ]);
});

test("the sidebar's data, which every board's page holds, carries the faults", async (t) => {
  store('main-ci.json', { 'o/shop@main': { repo: 'o/shop', branch: 'main', workflow: 'test', url: 'https://github.com/o/shop/actions/runs/1', failure: null, since: ago(40) } });
  const dir = path.join(home, 'shop');
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/cards.json' });
  write(path.join(dir, 'data', 'cards.json'), { items: [] });
  store('manifest.json', { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const { faults: served } = await (await fetch(`${hub.base}/_hub/sidebar.json`)).json();
  const url = 'https://github.com/o/shop/actions/runs/1';
  assert.deepEqual(served, [{ kind: 'main', repo: 'o/shop', branch: 'main', workflow: 'test', failure: null, url, words: { head: 'shop’s main failed its test run', says: 'its log names no failing test', tap: { label: 'Open run', href: url, out: true } } }]);
});
