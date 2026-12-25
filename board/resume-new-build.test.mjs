// builder resume on a build with no session to resume starts a new one in its place, of the kind the pick names now
// ([A build with no session to resume gets a new one in its place](../docs/adr/2026-12-24-0758-a-build-with-no-session-to-resume-gets-a-new-one-in-its-place.md)),
// and the pull's launch takes the same pick.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as runs from './runs.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { appendStatus, threadFile } from './cards.mjs';
import { builderResume } from './resume.mjs';
import { builderPick } from '../shared/usage-gate.mjs';

const GONE = 2 ** 22 + 12345;
const KEY = 't/B1';
const readJSON = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJSON = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

// Codex, installed and logged in, has used percent of its 5-hour window, by a session of its own.
function codexUsed(percent) {
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
  writeJSON(path.join(home, '.codex', 'auth.json'), {});
  writeJSON(path.join(home, '.codex', 'sessions', '2026', '12', '24', 'rollout-a.jsonl'), { payload: { rate_limits: { primary: { used_percent: percent, resets_at: Math.floor(Date.now() / 1000) + 3600 } } } });
}

// A board "shop" (slug t) on a git repo with the task B1, Codex's share auto. The usage reader keeps Codex's reading for
// a minute, so each test's clock starts minutes after the last one's.
let clock = Date.now();
function board(t, item) {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  t.mock.timers.enable({ apis: ['Date'], now: clock += 600_000 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${path.join(home, 'bin')}${path.delimiter}${oldPath}`;
  t.after(() => { process.env.PATH = oldPath; });
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  const repo = path.join(home, 'repo');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(data, 'threads'));
  fs.mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'base');
  git(repo, 'remote', 'add', 'origin', repo);
  git(repo, 'fetch', '--quiet', 'origin');
  writeJSON(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo } } } });
  writeJSON(path.join(home, '.claude', 'kickflip', 'settings.json'), { codexShare: 'auto', pauseAt: 95 });
  writeJSON(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 't' });
  const items = path.join(data, 'items.json');
  writeJSON(items, { items: [{ id: 'B1', title: 'fix(board): one', go_ahead: { by: 'tap', at: '2026-11-01T09:00:00.000Z' }, ...item }] });
  const launched = [];
  const launch = async ({ kind, model, cwd, prompt, resume, log }) => {
    launched.push({ kind, model, cwd, prompt, resume });
    return { pid: process.pid, sessionId: `sess-${launched.length}`, log };
  };
  const logged = [];
  const io = { launch, log: (entry) => logged.push(entry) };
  const built = async () => buildBoard(await readSnapshot(site, await outsideData(site), { items: true })).items;
  const file = path.join(data, 'agents', 'B1.json');
  return {
    site, repo, launched, logged, io, file,
    record: () => readJSON(file),
    item: () => readJSON(items).items[0],
    setItem: (fields) => { const all = readJSON(items); Object.assign(all.items[0], fields); writeJSON(items, all); },
    tick: async () => { const now = await built(); return runs.tick(site, now, io, launchesDue(now, await runs.launchState(site))); },
    past: () => fs.readdirSync(path.join(data, 'agents')).filter((f) => f.includes('@past-')),
    lines: () => fs.readFileSync(threadFile(site, KEY), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
  };
}

// B1 in lane, its build of kind ended with a commit in its worktree, its record as extra leaves it.
/** @param {any} t @param {any} [build] */
async function ended(t, { kind = 'codex', lane = 'progress', ...extra } = {}) {
  const b = board(t, { lane, phase: 'ready' });
  const worktree = { path: path.join(home, 'wt'), branch: 'B1', repo: b.repo };
  git(b.repo, 'worktree', 'add', '--quiet', '-b', 'B1', worktree.path);
  git(worktree.path, 'commit', '--quiet', '--allow-empty', '-m', 'half of it');
  const at = (ago) => new Date(clock - ago).toISOString();
  const started = at(120_000);
  writeJSON(b.file, { label: 'Builder', kind, ...(kind === 'claude' ? { model: 'opus' } : {}), started, done: at(60_000), handed_back: at(60_000), worktree, ...extra });
  await appendStatus(b.site, KEY, 'exited-twice', {});
  return { ...b, worktree, started };
}

function startedOver(b) {
  assert.equal(b.launched.length, 1);
  const [{ kind, cwd, resume, prompt }] = b.launched;
  assert.deepEqual([kind, cwd, resume], ['claude', b.worktree.path, undefined]);
  assert.match(prompt, /You are the headless builder for task B1/);
  assert.match(prompt, /takes the place of an earlier one/);
  assert.match(prompt, /the orchestrator wrote: Finish the header/);
  assert.match(prompt, new RegExp(b.lines().find((m) => m.line === 'exited-twice').text.slice(0, 20)), "the earlier build's lines");
  const record = b.record();
  assert.deepEqual([record.kind, record.done, record.rerun, record.worktree.path], ['claude', undefined, undefined, b.worktree.path]);
  assert.equal(git(b.worktree.path, 'log', '-1', '--format=%s'), 'half of it', 'its commits stay');
  assert.equal(b.past().length, 1, 'the earlier build keeps its row');
  assert.deepEqual(b.lines().filter((m) => m.line === 'builder-told').map((m) => m.text), ['Passed to the builder: Finish the header']);
}

test('the pull launches Claude while Codex is past its line', async (t) => {
  const b = board(t, { lane: 'todo', phase: 'ready' });
  codexUsed(99);
  await runs.start(b.site, KEY, 'build', { ...b.io, pull: true });
  assert.deepEqual([b.launched.map((l) => l.kind), b.record().kind, b.item().lane], [['claude'], 'claude', 'progress']);
});

test('the pull launches Codex under its line, and Claude a minute after a reading past it', async (t) => {
  const b = board(t, { lane: 'todo', phase: 'ready' });
  codexUsed(40);
  await runs.start(b.site, KEY, 'build', { ...b.io, pull: true });
  assert.deepEqual(b.launched.map((l) => l.kind), ['codex']);
  codexUsed(99);
  t.mock.timers.tick(60_000);
  assert.equal(builderPick().kind, 'claude');
});

test('builder resume on a handed-back Codex build past its line starts Claude in its worktree with the words in its brief', async (t) => {
  const b = await ended(t, { session: { id: 'c1', pid: GONE, log: 'c1.log', at: new Date(clock - 100_000).toISOString() } });
  codexUsed(99);
  assert.deepEqual(await builderResume(b.site, KEY, 'Finish the header'), { running: false, anew: true });
  await b.tick();
  startedOver(b);
  await b.tick();
  assert.equal(b.launched.length, 1, 'once');
});

test('the same with Codex off', async (t) => {
  const b = await ended(t);
  codexUsed(10);
  writeJSON(path.join(home, '.claude', 'kickflip', 'settings.json'), { codexShare: 'off' });
  await builderResume(b.site, KEY, 'Finish the header');
  await b.tick();
  startedOver(b);
});

test('a Codex build that died before its own builder start, its record still open, starts over on the pick of now', async (t) => {
  const b = await ended(t, { done: undefined, handed_back: undefined, dispatched: 'hub', session: { id: 'c1', pid: GONE, log: 'c1.log', at: new Date(clock + 600_000 - 100_000).toISOString() } });
  codexUsed(99);
  await builderResume(b.site, KEY, 'Finish the header');
  await b.tick();
  startedOver(b);
});

test('a Claude build whose session was never recorded starts over, and one In Review goes back In Progress for it', async (t) => {
  const b = await ended(t, { kind: 'claude', lane: 'review' });
  await builderResume(b.site, KEY, 'Finish the header');
  assert.equal(b.item().lane, 'progress');
  await b.tick();
  startedOver(b);
});

test("a dead lander with no session gives way to its build's own", async (t) => {
  const b = await ended(t, { kind: 'claude', session: { id: 's1', pid: GONE, log: 's1.log', at: new Date(clock).toISOString() } });
  const lander = b.file.replace('B1.json', 'B1@lander.json');
  writeJSON(lander, { label: 'Lander', kind: 'codex', started: new Date().toISOString(), session: { id: 'c1', pid: GONE, log: 'c1.log', at: new Date().toISOString() } });
  assert.deepEqual(await builderResume(b.site, KEY, 'Finish the header'), { running: false });
  assert.ok(readJSON(lander).done);
  await b.tick();
  assert.deepEqual(b.launched.map((l) => l.resume), ['s1']);
});

test('a build with a session still resumes it', async (t) => {
  const b = await ended(t, { kind: 'claude', session: { id: 's1', pid: GONE, log: 's1.log', at: new Date(clock).toISOString() } });
  assert.deepEqual(await builderResume(b.site, KEY, 'Finish the header'), { running: false });
  await b.tick();
  assert.deepEqual(b.launched.map((l) => l.resume), ['s1']);
  assert.match(b.launched[0].prompt, /^The orchestrator resumes your handed-back build/);
});

test('a blocked task refuses, and a paused hub holds the new build until it lifts', async (t) => {
  const b = await ended(t);
  b.setItem({ blocked_until: 'CI is green' });
  await assert.rejects(builderResume(b.site, KEY, 'Finish the header'), /B1 is blocked until CI is green; resume its build once nothing blocks it/);
  assert.equal(b.record().rerun, undefined);

  b.setItem({ blocked_until: undefined });
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  writeJSON(settings, { codexShare: 'off', paused_until: 'forever' });
  await builderResume(b.site, KEY, 'Finish the header');
  await b.tick();
  assert.deepEqual([b.launched.length, b.record().rerun.text], [0, 'Finish the header']);
  writeJSON(settings, { codexShare: 'off' });
  await b.tick();
  startedOver(b);
});
