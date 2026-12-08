// docs/adr/2026-12-08-0430-a-board-copied-under-another-home-runs-inert.md
// A board whose board.json `home` names another HOME than the one it runs under is a copy: its commands that build,
// land or call the hub refuse, saying so. The stamp is written when a board is made or joined, and by a hub migration
// for the boards made before it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { home, site, write, read, onOrch, launched, scratchRepo, branches } from './board-fixture.mjs';
import { builderBrief } from './headless.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { boardFiles } from '../hub/board-site.mjs';

const ELSEWHERE = '/Users/someone-else';
const stamp = (route, value) => write(site(route, 'board.json'), { ...read(site(route, 'board.json')), home: value });
const copyLine = () => `this board is a copy made under another HOME (its board.json home is ${ELSEWHERE}, and it runs under ${fs.realpathSync(home)}): a copy builds, lands and runs nothing, and calls no hub`;
// Runs fn with HOME set to the test's, as a hub or kickflip process under it would.
async function underHome(fn) {
  const saved = process.env.HOME;
  process.env.HOME = home;
  try { return await fn(); } finally { process.env.HOME = saved; }
}

test("a board stamped with another HOME refuses Build, Land and the hub's build from the CLI, saying it is a copy, and makes no worktree; stamped with its own HOME it builds", async () => {
  const repo = scratchRepo();
  stamp('orch', ELSEWHERE);
  for (const args of [['builder', 'start', 'w/A1', '--worktree', '--repo', repo], ['build', 'w/A1'], ['land', 'w/A1', '--text', 'Checked.'], ['merge', 'w/A1'],
    ['builder', 'done', 'w/A1', '--text', 'Checked.'], ['builder', 'verified', 'w/A1']]) {
    const r = await onOrch(...args);
    assert.deepEqual([r.code, r.err], [1, `${copyLine()}\n`], args.join(' '));
  }
  assert.ok(!branches(repo).some((b) => /A1/i.test(b)), 'no branch in the repo');

  stamp('orch', fs.realpathSync(home));
  launched('orch', 'w/A1');
  const started = await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.equal(started.code, 0, started.err);
});

test("the hub's home-stamp migration stamps each board without a home with this HOME and leaves a stamped one as it is", async () => {
  stamp('audit', ELSEWHERE);
  const manifest = { sites: { orch: { dir: site('orch'), port: 1, cmd: ['node', '/x/board/server.mjs'] }, audit: { dir: site('audit'), port: 2, cmd: ['node', '/x/board/server.mjs'] } } };
  const lines = await underHome(() => MIGRATIONS.find((m) => m.id === 'home-stamp').run({ manifest }));
  assert.deepEqual(lines, ['boards: stamped with this HOME: /orch']);
  assert.equal(read(site('orch', 'board.json')).home, fs.realpathSync(home));
  assert.equal(read(site('audit', 'board.json')).home, ELSEWHERE);
});

test("a board made or joined is stamped with this HOME, and a join of a board stamped elsewhere keeps its stamp, so joining a copy doesn't wake it", async () => {
  const made = site('made');
  await underHome(() => boardFiles(made, { title: 'Made', items: 'waves' }));
  assert.equal(read(site('made', 'board.json')).home, fs.realpathSync(home));
  stamp('orch', ELSEWHERE);
  await underHome(() => boardFiles(site('orch'), { title: 'Orch', items: 'waves' }));
  assert.equal(read(site('orch', 'board.json')).home, ELSEWHERE);
});

test("a builder's brief tells it a board it copies under another HOME runs inert", () => {
  const brief = builderBrief({ route: 'shop', key: 'w/A1', ref: '#1', title: 'feat: go', notes: '/n.md', worktree: '/wt/A1', base: 'main' });
  assert.match(brief, /A board you copy under another HOME, to test or profile it, runs inert: it pulls, builds, lands and runs nothing and calls no hub, and its Build, Land and Run refuse, saying it is a copy\./);
});
