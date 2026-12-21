// [A red line per hub fault tops every board](../docs/adr/2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md)
import { home, web, write, inProcessHub } from './hub-fixture.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { hubFaults } = await import('./faults.mjs');

const NOW = Date.parse('2026-12-21T12:00:00Z');
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const boards = [{ route: 'shop', title: 'Shop' }, { route: 'blog', title: 'Blog' }];
const store = (name, value) => write(path.join(web, name), value);
const faults = ({ listens = {}, servers = [] } = {}) => hubFaults({ boards, listens: new Map(Object.entries(listens)), servers, now: NOW });

beforeEach(() => { fs.rmSync(web, { recursive: true, force: true }); });

test('a hub with nothing stored has no faults', () => {
  assert.deepEqual(faults({ listens: { shop: 'listening', blog: 'asleep' } }), []);
});

test("a board whose event has waited is a fault while it isn't listening, and no longer once it listens or the hub starts its session", () => {
  store('deaf-state.json', { shop: { at: ago(2), since: ago(12) } });
  assert.deepEqual(faults({ listens: { shop: 'deaf', blog: 'deaf' } }), [{ kind: 'listening', route: 'shop', title: 'Shop', since: ago(12), loggedOut: false }], 'a board with no waiting event recorded is no fault');
  for (const listen of ['listening', 'starting', 'asleep']) assert.deepEqual(faults({ listens: { shop: listen } }), [], listen);
});

test("an orchestrator that didn't come back is a fault with how its start went, in place of its board's not listening", () => {
  store('deaf-state.json', { shop: { at: ago(20), since: ago(30) } });
  store('resume-state.json', { shop: { down_since: ago(30), started_at: ago(10), restarted: true, lost_at: ago(5) }, blog: { down_since: ago(9), started_at: ago(8), error: 'claude exited 1', lost_at: ago(8) } });
  assert.deepEqual(faults({ listens: { shop: 'deaf', blog: 'deaf' } }), [
    { kind: 'orchestrator', route: 'shop', title: 'Shop', loggedOut: false, restarted: true, error: null },
    { kind: 'orchestrator', route: 'blog', title: 'Blog', loggedOut: false, restarted: false, error: 'claude exited 1' },
  ]);
  assert.deepEqual(faults({ listens: { shop: 'listening', blog: 'listening' } }), []);
  store('resume-state.json', { shop: { down_since: ago(3), started_at: ago(1) } });
  store('deaf-state.json', {});
  assert.deepEqual(faults({ listens: { shop: 'starting' } }), [], 'a start still waited on is no fault');
});

test("a logged-out board's fault says so", () => {
  store('deaf-state.json', { shop: { at: ago(2), since: ago(12) } });
  assert.deepEqual(faults({ listens: { shop: 'logged-out', blog: 'logged-out' } }), [{ kind: 'listening', route: 'shop', title: 'Shop', since: ago(12), loggedOut: true }]);
});

test("a red main is one fault however many boards share its repo, and a server that didn't come back is its board's", () => {
  store('main-ci.json', { 'o/shop@main': { repo: 'o/shop', branch: 'main', routes: ['shop', 'blog'], workflow: 'test', url: 'https://github.com/o/shop/actions/runs/1', failure: 'a cart keeps its lines', since: ago(40) } });
  assert.deepEqual(faults({ servers: ['blog', 'closed'] }), [
    { kind: 'server', route: 'blog', title: 'Blog' },
    { kind: 'main', repo: 'o/shop', branch: 'main', workflow: 'test', failure: 'a cart keeps its lines', url: 'https://github.com/o/shop/actions/runs/1' },
  ]);
});

test("Slack's connector is a fault once it has failed every call for 10 minutes, until it answers", () => {
  store('slack-call.json', { failed_at: ago(0), error: 'refused', down_since: ago(9) });
  assert.deepEqual(faults(), [], 'one failed call between good ones is no fault');
  store('slack-call.json', { failed_at: ago(0), error: 'refused', down_since: ago(10) });
  assert.deepEqual(faults(), [{ kind: 'slack', why: 'Slack connector refused' }]);
  store('slack-call.json', { failed_at: ago(0), error: 'timed out', down_since: ago(10) });
  assert.deepEqual(faults(), [{ kind: 'slack', why: 'timed out' }]);
  store('slack-call.json', { answered_at: ago(0) });
  assert.deepEqual(faults(), []);
});

test("the sidebar's data, which every board's page holds, carries the faults", async (t) => {
  store('main-ci.json', { 'o/shop@main': { repo: 'o/shop', branch: 'main', routes: ['shop'], workflow: 'test', url: 'https://github.com/o/shop/actions/runs/1', failure: null, since: ago(40) } });
  const dir = path.join(home, 'shop');
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/cards.json' });
  write(path.join(dir, 'data', 'cards.json'), { items: [] });
  store('manifest.json', { version: 1, sites: {} });
  const hub = await inProcessHub(t);
  const { faults: served } = await (await fetch(`${hub.base}/_hub/sidebar.json`)).json();
  assert.deepEqual(served, [{ kind: 'main', repo: 'o/shop', branch: 'main', workflow: 'test', failure: null, url: 'https://github.com/o/shop/actions/runs/1' }]);
});
