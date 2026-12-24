// [Work a failed read stopped is never recorded as handled](../docs/adr/2026-12-23-0200-work-a-failed-read-stopped-is-never-recorded-as-handled.md):
// a rebase or fix run whose start a failed read stopped is started by the next pass. Its launch is launch-attempt.test.mjs's.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as runs from './runs.mjs';
import { threadFile } from './store.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { unreadable } from '../shared/test-helpers.mjs';

// A board with the one task id, its PR open and its build done in a worktree.
function board(id) {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const site = path.join(home, 'site');
  const repo = path.join(home, `repo-${id}`);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args]);
  fs.rmSync(repo, { recursive: true, force: true });
  fs.mkdirSync(repo);
  git('init', '--quiet', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'base');
  fs.rmSync(site, { recursive: true, force: true });
  const data = (...p) => path.join(site, 'data', ...p);
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], branch: 'main', owner: { repo } } } });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 't' });
  write(data('items.json'), { items: [{ id, title: 'feat: one', prs: [{ number: 5 }] }] });
  write(data('agents', `${id}.json`), { label: 'Builder', kind: 'claude', model: 'opus', started: '2026-11-05T01:00:00.000Z', done: '2026-11-05T02:00:00.000Z', worktree: { path: repo, branch: id, repo } });
  const read = (name) => { try { return JSON.parse(fs.readFileSync(data(name), 'utf8')); } catch { return {}; } };
  const lines = () => { try { return fs.readFileSync(threadFile(site, `t/${id}`), 'utf8').trim().split('\n').map((l) => JSON.parse(l).line).filter(Boolean); } catch { return []; } };
  const launched = [];
  const launch = async ({ log }) => {
    launched.push(log);
    return { pid: process.pid, sessionId: `s${launched.length}`, log };
  };
  // A pass as the server's Auto check runs it.
  const pass = (due) => sureRead('this check waits for its next try', () => runs.tick(site, [], { launch }, due));
  return { data, read, lines, launched, pass };
}
const entry = { kind: 'claude', bumped: false, planner: false, pr: 5 };
const fixDue = { ...entry, run: 'fix', key: 't/F1', branch: 'F1', failing: ['unit'], fix: `${'5'.repeat(40)}:unit`, ran: { head: '5'.repeat(40), base: 'base1' } };
const rebaseDue = { ...entry, run: 'rebase', key: 't/R1', branch: 'R1', base: 'main', conflict: `${'a'.repeat(40)}@main` };

/** @type {[string, {key: string}, string, string][]} */
const runKinds = [['fix', fixDue, 'fixes.json', 'F1'], ['rebase', rebaseDue, 'rebases.json', 'R1']];
for (const [name, due, file, field] of runKinds) {
  test(`a ${name} run a failed read stopped stays due, saying nothing, and starts on the next pass`, async () => {
    const b = board(field);
    const stopped = await unreadable(b.data('agents', `${field}.json`), () => b.pass([due]));
    assert.equal(stopped.refused, true, 'the next pass is brought in');
    assert.deepEqual([b.read(file)[due.key], b.launched.length, b.lines()], [undefined, 0, []]);
    await b.pass([due]);
    assert.equal(b.launched.length, 1);
    assert.ok(b.read(file)[due.key], 'handled once started');
  });
}
