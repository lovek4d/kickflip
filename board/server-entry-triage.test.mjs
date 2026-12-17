import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog } from '../shared/test-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Runs board/server.mjs, the script entry the hub runs for every board, on site under home with Date fixed at `at`
// (shared/fixed-clock.mjs) and env, until it listens; then stops it as the hub does (SIGTERM), which exits once every
// pass it started, the start's Auto pass with its overnight triage among them, has finished.
async function runEntry(site, home, at, env) {
  const child = spawn(process.execPath, ['--import', path.join(ROOT, 'shared', 'fixed-clock.mjs'), path.join(ROOT, 'board', 'server.mjs'), site], {
    env: { ...env, HOME: home, TZ: 'UTC', PORT: '0', KICKFLIP_TEST_NOW: String(at) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('site on http')) resolve(); });
    child.once('exit', (code) => reject(new Error(`the board exited ${code} before it listened: ${err}`)));
  }));
  child.kill('SIGTERM');
  assert.equal(await exited, 0, err);
}

// [A test board runs no overnight triage unless it opts in](../docs/adr/2026-12-17-0430-a-test-board-runs-no-overnight-triage-unless-it-opts-in.md)
// [A red test run on main is a hub fault, and a release refuses it](../docs/adr/2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md)
test('the script entry runs no overnight triage under node --test, as a test that starts a real board does, and runs it otherwise', async () => {
  const dir = tempDir('entry-triage-');
  const home = path.join(dir, 'home');
  const site = path.join(dir, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'feat: one', lane: 'todo', held: true }, { id: 'A2', title: 'feat: two', lane: 'todo', held: true }] }));
  const question = (id, key) => ({ id, topic: `item:${key}`, question: 'Which?', options: [{ id: 'a', label: 'A' }] });
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [question('q1', 't/A1'), question('q2', 't/A2')] }));
  fs.writeFileSync(path.join(data, 'events.jsonl'), '');
  const triages = () => eventLog(site).filter((e) => e.kind === 'overnight-triage');
  const items = () => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items.map((i) => i.id);
  // 03:00 host time, inside the night from the default nightly time, with two tasks waiting on answers.
  const night = Date.parse('2026-11-03T03:00:00Z');
  assert.ok(process.env.NODE_TEST_CONTEXT, 'node --test marks the processes it runs, and each one they start');
  await runEntry(site, home, night, process.env);
  assert.deepEqual([triages(), items()], [[], ['A1', 'A2']], 'a board a test starts files nothing at night');
  const { NODE_TEST_CONTEXT: _, ...running } = process.env;
  await runEntry(site, home, night, running);
  assert.equal(triages().length, 1, 'the hub-run board, outside any test, triages tonight');
  assert.equal(items().length, 3, 'on a task of its own');
  fs.rmSync(dir, { recursive: true, force: true });
});
