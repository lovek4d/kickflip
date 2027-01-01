// [A retrying control turns pale red, and its Save can be taken back](../docs/adr/2026-12-31-1612-a-retrying-control-turns-pale-red.md)
// Every change a settings page sends has a route behind it: each goes, by its address, method and body, to a real hub
// with a real board server behind it, and an address in the pages' code that isn't listed here fails.
import { web, inProcessHub, placeBoard, write } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PAGES = ['view-settings', 'settings-answers', 'settings-edits', 'settings-schedules', 'settings-scripts', 'rules-editor', 'overrides', 'tickets-control',
  'linear-key', 'slack-emoji', 'hub-reviewers', 'view-hub-settings', 'ui-hub', 'runs-sheet'];
// What those pages only read.
const READS = ['api/board', 'api/build-targets', 'api/issue-backlog', '/_hub/api/linear', '/_hub/api/reviewers', '/_hub/api/settings'];
// Addresses there that are no change: pages, a prefix of addresses, and searches.
const OTHERS = ['/_hub/', '/_hub/devices', '/_hub/settings/reviewer-search', '/_hub/settings/reviewer-search-github'];

const form = (fields) => new URLSearchParams(fields);
const value = (v) => form({ value: v });
// [address, body, {method, from: the address as the code writes it, where that differs, to: the one sent to, where that
// differs, refused: whether the route answers this body with its own reason, as the test home has nothing for it to act on}]
/** @type {[string, any, {method?: string, from?: string, to?: string, refused?: boolean}?][]} */
const SENT = [
  ['api/description', { description: 'Sells shoes' }],
  ['api/rules', { rules: [{ text: 'Be brief' }], base: [] }],
  ['api/reviewers', { ticks: { rann: true } }],
  ['api/schedules', { id: 'news', text: 'Sum up the week' }],
  ['api/schedules', { id: 'news', remove: true }],
  ['api/scripts', { name: 'build', text: '#!/bin/sh\necho hi\n' }],
  ['api/scripts', { name: 'build', delete: true }, { refused: true }],
  ['api/settings', { tickets: { source: 'none' } }],
  ['api/settings', { prs: false }],
  ['api/settings', { build_target: null }],
  ['api/settings', { auto_close: true }],
  ['api/settings', { pull_issues: 'off', pull_issues_since: null }],
  ['api/permissions', { id: 'nope', on: true }, { refused: true }],
  ['/_hub/board-repo/*', { branch: 'nope' }, { to: '/_hub/board-repo/shop', refused: true }],
  ['/_hub/rename-board', { route: 'nope', to: 'nope', title: 'Nope' }, { refused: true }],
  ['/_hub/rename-board/*', null, { method: 'GET', to: '/_hub/rename-board/shop' }],
  ['/_hub/close-board', { route: 'nope', name: 'Nope' }, { refused: true }],
  ['/_hub/close-board/*', null, { method: 'GET', to: '/_hub/close-board/shop' }],
  ['/_hub/reopen-board', { route: 'nope' }, { from: '/_hub/*-board', refused: true }],
  // One that is gone already counts as deleted.
  ['/_hub/delete-board', { route: 'nope' }, { from: '/_hub/*-board' }],
  ['/_hub/linear/projects', { team: 'ENG', name: 'Shop' }, { refused: true }],
  ['/_hub/settings/linear', form({ remove: '1' }), { from: '/_hub/settings/*' }],
  ['/_hub/settings/slack-emoji', { emoji: {} }, { refused: true }],
  ['/_hub/settings/reviewers', { edit: { id: 'rann', name: 'Ann', slack_user: 'U1', github: '' } }],
  ['/_hub/settings/rules', { rules: [{ text: 'Be kind' }], base: [] }],
  ['/_hub/settings/slack', value('off')],
  ['/_hub/settings/slack-retry', form({})],
  ['/_hub/settings/hub-pause', form({ pause: 'off' })],
  ['/_hub/settings/nightly', form({ at: '03:00' })],
  ['/_hub/settings/digest', form({ at: '09:00' })],
  ['/_hub/settings/overnight', form({ job: 'nope', value: 'on' }), { refused: true }],
  ['/_hub/settings/notifications', value('off')],
  ['/_hub/settings/reminders', form({ id: 'nope' })],
  ['/_hub/settings/auto-merge', value('off'), { from: '/_hub/settings/*' }],
  ['/_hub/settings/auto-close', value('off'), { from: '/_hub/settings/*' }],
  ['/_hub/settings/auto-start', value('off'), { from: '/_hub/settings/*' }],
  ['/_hub/settings/linear-mirror', value('off'), { from: '/_hub/settings/*' }],
  ['/_hub/settings/pull-issues', value('off'), { from: '/_hub/settings/*' }],
  ['/_hub/settings/codex', value('off'), { refused: true }],
  ['/_hub/settings/pause-at', value('90')],
  ['/_hub/settings/keep-going', value('off')],
  ['/_hub/settings/resume-up-to', value('200')],
  ['/_hub/settings/split-prs-over', value('3000')],
  ['/_hub/settings/tasks-in-progress', value('3')],
  ['/_hub/settings/builders-normal-priority', value('normal')],
  ['/_hub/settings/tests-normal-priority', value('normal')],
  ['/_hub/devices/*/notifications', { on: true }, { to: '/_hub/devices/nope/notifications', refused: true }],
  ['/_hub/devices/*', null, { method: 'DELETE', to: '/_hub/devices/nope', refused: true }],
  ['/_hub/blocked/*', null, { method: 'DELETE', to: '/_hub/blocked/nope', refused: true }],
];

// The addresses in the pages' code, each part filled in as it runs read as *.
function addressesIn(name) {
  const code = fs.readFileSync(new URL(`../board/public/${name}.js`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  return [...code.matchAll(/['"`]((?:\/_hub\/|api\/)(?:[\w/-]|\$\{[^}]*\})*)/g)].map(([, at]) => at.replace(/(\$\{[^}]*\})+/g, '*'));
}

test("every address in the settings pages' code is listed here, and nothing else is", () => {
  const listed = new Set([...READS, ...OTHERS, ...SENT.map(([at, , { from = at } = {}]) => from)]);
  const found = new Set(PAGES.flatMap(addressesIn));
  assert.deepEqual([...found].filter((at) => !listed.has(at)), [], 'send each of these in SENT, or list it under READS');
  assert.deepEqual([...listed].filter((at) => !found.has(at)), [], 'no page has these any more');
});

test('each change a settings page sends reaches a route that takes its method and body, or says why not', async (t) => {
  const repo = path.join(web, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
  git('init', '--quiet', '-b', 'main');
  git('commit', '--quiet', '--allow-empty', '-m', 'first');
  const route = await placeBoard('Shop', { repo });
  const site = path.join(web, 'sites', route);
  const file = path.join(site, 'board.json');
  write(file, { ...JSON.parse(fs.readFileSync(file, 'utf8')), schedules: [{ id: 'news', text: 'Sum up the news', cadence: 'every 4h', due_at: '2099-01-01T00:00:00Z' }] });
  write(path.join(web, 'reviewers.json'), { reviewers: [{ id: 'rann', name: 'Ann', slack_user: 'U1', github: '' }] });
  const { startServer } = await import('../board/server.mjs');
  const board = await startServer(/** @type {any} */ ({ site, prefix: `/${route}`, signedIn: () => true, changeQuiet: 0, signalGap: 0 }));
  t.after(() => board.close());
  const manifest = path.join(web, 'manifest.json');
  const listed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  listed.sites[route].port = /** @type {any} */ (board.server.address()).port;
  write(manifest, listed);
  const hub = await inProcessHub(t);

  const wrong = [];
  for (const [at, body, { method = 'POST', to = at, refused = false } = {}] of SENT) {
    const url = to.startsWith('api/') ? `/${route}/${to}` : to;
    const asForm = body instanceof URLSearchParams;
    const headers = { accept: 'application/json', ...(body && !asForm ? { 'content-type': 'application/json' } : {}) };
    const r = await fetch(hub.base + url, { method, headers, ...(body ? { body: asForm ? body : JSON.stringify(body) } : {}) });
    const text = await r.text();
    let out = null;
    try { out = JSON.parse(text); } catch { /* listed below as it came */ }
    const taken = refused ? r.status >= 400 && r.status < 500 && Boolean(out?.error) : r.status === 200 && out !== null;
    if (!taken) wrong.push(`${method} ${url} ${asForm ? body : JSON.stringify(body)} answered ${r.status}: ${text.slice(0, 200) || '(empty)'}`);
  }
  assert.deepEqual(wrong, []);
});
