import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('close-board-'));
process.env.HOME = home;
const { boardClosure, closeBoard, closedBoards, deleteClosedBoard, reopenBoard } = await import('./close-board.mjs');
const { makeBase, newBase } = await import('./base-worktree.mjs');
const { pullSource } = await import('./pull-main.mjs');
const { boardRepo } = await import('./board-repo.mjs');
const { reposDir } = await import('../shared/repos.mjs');
const { readManifest, saveJSON, listBoards } = await import('./boards.mjs');
const { checkSessions, resumeSession, runSessionStop, startSession, stopSession } = await import('./sessions.mjs');
const { requestBoard } = await import('./new-board.mjs');
const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
// A path under the home folder as what stayed names it.
const short = (p) => p.replace(home, '~');
const id = '12345678-1234-1234-1234-123456789abc';
const boardServer = fileURLToPath(new URL('../board/server.mjs', import.meta.url));
const cliFile = fileURLToPath(new URL('../bin/kickflip.mjs', import.meta.url));
const live = () => new Map();
function fixture({ waves = false } = {}) {
  const dir = web('sites', 'shop');
  const data = waves ? path.join(home, '.claude', 'waves', 'shop') : path.join(dir, 'data');
  write(path.join(dir, 'board.json'), { title: 'The Shop', slug: 'shop', items: waves ? 'waves' : 'data/cards.json' });
  write(path.join(data, waves ? 'wave.json' : 'cards.json'), { repo: 'o/r', items: [{ id: 'S1', prs: [{ number: 42 }], lane: 'progress' }, { id: 'S2', lane: 'done' }] });
  write(path.join(data, 'agents', 'S1.json'), { label: 'Builder', started: '2026-10-30T00:00:00Z', eta: '2026-11-01T00:00:00Z' });
  write(path.join(data, 'agents', 'S1@review.json'), { label: 'Reviewer', kind: 'codex', started: '2026-10-30T00:00:00Z' });
  write(path.join(data, 'agents', 'S1@install.json'), { label: 'Install', kind: 'install', started: '2026-10-30T00:00:00Z' });
  write(path.join(data, 'agents', 'S2.json'), { label: 'Finished', started: '2026-10-29T00:00:00Z', done: '2026-10-30T00:00:00Z' });
  write(path.join(dir, 'data', 'notes.md'), 'Kept notes');
  write(path.join(dir, 'data', 'threads', 'shop__S1.jsonl'), '{"text":"Kept thread"}\n');
  const site = { dir, cmd: [process.execPath, boardServer, dir], port: 49001, title: 'Shop', description: 'A shop', icon: 'board', color: '#abcdef',
    watch: ['data/events.jsonl'], filter: 'ask', created: '2026-10-01T00:00:00Z',
    owner: { session: id, repo: home, model: 'opus', label: 'Shop owner', since: '2026-10-01T00:00:00Z' } };
  saveJSON(web('manifest.json'), { version: 1, migrated: ['hub-flag'], sites: { shop: site, page: { dir: home, cmd: ['echo'], port: 49002 } } });
  return { dir, data, site };
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
test('close and reopen retain the folder and complete manifest entry, close stops the session and builders, and reopen starts nothing, leaving the start to the start flow', async () => {
  for (const waves of [false, true]) {
    const { dir, data, site } = fixture({ waves });
    const warning = await boardClosure('shop');
    assert.equal(warning.title, 'The Shop');
    assert.deepEqual(warning.prs.map((p) => p.pr), [42]);
    assert.deepEqual(warning.builders.map((b) => b.agent).sort(), ['install', 'main', 'review']);
    let running = new Map([[id, { sessionId: id, pid: 123, kind: 'bg', jobId: '12345678' }]]);
    const stops = [];
    const out = await closeBoard('shop', 'The Shop', { live: () => running, stop: async (record, options) => { stops.push([record, options]); running = new Map(); } });
    assert.deepEqual([out.route, out.filesKept, out.buildersClosed, out.next], ['shop', dir, 3, '/_hub/']);
    assert.equal(stops.length, 1);
    assert.deepEqual([stops[0][0].sessionId, stops[0][1].cwd], [id, home]);
    assert.equal(readManifest().sites.shop, undefined);
    assert.deepEqual(readManifest().closed.shop.site, site);
    assert.equal((await closeBoard('shop', 'The Shop')).already, 'done', 'a close of a closed board');
    assert.deepEqual(listBoards().map((b) => b.route), []);
    assert.deepEqual(closedBoards().map((b) => [b.route, b.title]), [['shop', 'The Shop']]);
    assert.deepEqual([readManifest().version, readManifest().migrated], [1, ['hub-flag']]);
    for (const file of ['S1.json', 'S1@review.json', 'S1@install.json']) {
      const builder = read(path.join(data, 'agents', file));
      assert.ok(builder.done);
      assert.match(builder.note, /Board closed/);
      assert.equal(builder.eta, undefined);
    }
    assert.equal(read(path.join(data, 'agents', 'S2.json')).done, '2026-10-30T00:00:00Z');
    assert.deepEqual(read(path.join(data, waves ? 'wave.json' : 'cards.json')).items[0].prs, [{ number: 42 }]);
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'notes.md'), 'utf8'), 'Kept notes');
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'data', 'threads', 'shop__S1.jsonl'), 'utf8'), /Board closed/);
    let starts = 0;
    await checkSessions({ live, waits: () => [{ kind: 'intake', since: new Date().toISOString() }], start: async () => { starts++; } });
    assert.equal(starts, 0, 'a closed board starts nothing');
    write(web('resume-state.json'), { shop: { down_since: new Date().toISOString(), error: 'old', lost_at: new Date().toISOString() } });
    const reopened = await reopenBoard('shop');
    assert.deepEqual(reopened, { route: 'shop', session: id });
    assert.deepEqual(readManifest().sites.shop, site);
    assert.equal(readManifest().closed, undefined);
    assert.equal((await reopenBoard('shop')).already, 'done', 'a reopen of an open one');
    await assert.rejects(deleteClosedBoard('shop'), { status: 404 });
    assert.equal((await deleteClosedBoard('gone')).already, 'done', 'a delete of one that is gone');
    assert.equal(read(web('resume-state.json')).shop, undefined, 'its old outage ended');
  }
});

test('an incorrect typed title is refused without changing records or stopping anything', async () => {
  for (const [name, status] of [['Shop', 400], ['the shop', 400], [undefined, 400]]) {
    const { data } = fixture();
    const before = readManifest();
    await assert.rejects(closeBoard('shop', name, { live: () => { assert.fail('looked up a process'); }, stop: () => assert.fail('stopped a process') }), { status });
    assert.deepEqual(readManifest(), before);
    assert.equal(read(path.join(data, 'agents', 'S1.json')).done, undefined);
  }
});

test('a failed stop keeps the board open; reopen needs no session, only the folder its orchestrator starts in', async () => {
  const { data } = fixture();
  const before = readManifest();
  await assert.rejects(closeBoard('shop', 'The Shop', { live: () => new Map([[id, { pid: 1 }]]), stop: async () => { throw new Error('stop refused'); } }), /stop refused/);
  assert.deepEqual(readManifest(), before);
  assert.equal(read(path.join(data, 'agents', 'S1.json')).done, undefined);
  await closeBoard('shop', 'The Shop', { live });
  const noFolder = readManifest();
  delete noFolder.closed.shop.site.owner.repo;
  saveJSON(web('manifest.json'), noFolder);
  await assert.rejects(reopenBoard('shop'), { status: 409, message: 'The board has no folder recorded for its orchestrator.' });
  assert.deepEqual(readManifest(), noFolder);
  const noSession = readManifest();
  noSession.closed.shop.site.owner = { repo: home };
  saveJSON(web('manifest.json'), noSession);
  assert.deepEqual(await reopenBoard('shop'), { route: 'shop', session: null });
  assert.deepEqual(readManifest().sites.shop.owner, { repo: home });
});

test('closed routes are reserved against new boards, starts and joins, and close validates the title', async () => {
  fixture();
  await assert.rejects(closeBoard('shop', 'Shop', { live }), /name exactly/);
  const closed = await closeBoard('shop', 'The Shop', { live });
  assert.equal(closed.buildersClosed, 3);
  await assert.rejects(requestBoard({ name: 'Shop', repo: home, purpose: 'Shop work' }), { status: 400 });
  assert.throws(() => execFileSync(process.execPath, [cliFile, 'join', '--name', 'shop', '--session', id, '--force'], { stdio: 'pipe' }), (e) => e.status === 2 && /closed/.test(e.stderr));
  await assert.rejects(startSession('shop', { run: () => assert.fail('started') }), /\/shop is closed; reopen it in Hub settings/);
  assert.deepEqual(await reopenBoard('shop'), { route: 'shop', session: id });
});

test('background stop uses claude stop through the runner and already stopped sessions run nothing', async () => {
  const calls = [];
  await runSessionStop({ kind: 'bg', sessionId: id, jobId: '12345678' }, { cwd: home, run: async (argv, opts) => { calls.push([argv, opts]); return { status: 0 }; } });
  assert.deepEqual(calls, [[['stop', '12345678'], { cwd: home, timeout: 8000 }]]);
  await assert.rejects(runSessionStop({ kind: 'bg', sessionId: id }, { cwd: home, run: async () => ({ status: 1, stderr: 'not found' }) }), /claude stop failed: not found/);
  await stopSession({ session: id }, { live, stop: () => assert.fail('stopped an absent session') });
});

test('close waits for an in-flight session wake, then stops the session it resumed', async () => {
  fixture();
  let running = new Map();
  let finishResume;
  let entered;
  const inRunner = new Promise((resolve) => { entered = resolve; });
  const resumed = resumeSession('shop', { live: () => running, run: async (argv) => {
    if (argv[0] === 'agents') return { status: 0, stdout: JSON.stringify([{ sessionId: id, kind: 'background' }]) };
    entered();
    await new Promise((resolve) => { finishResume = resolve; });
    running = new Map([[id, { sessionId: id, pid: 123, kind: 'bg' }]]);
    return { status: 0, stdout: 'backgrounded · 12345678 · Shop' };
  } });
  await inRunner;
  let stopped = false;
  const closed = closeBoard('shop', 'The Shop', { live: () => running, stop: async () => { stopped = true; running = new Map(); } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, false);
  finishResume();
  await resumed;
  await closed;
  assert.equal(stopped, true);
  assert.equal(readManifest().sites.shop, undefined);
  assert.equal(running.size, 0);
});

test('reopen refuses a reused port and a missing folder without losing its closed entry', async () => {
  const { dir, site } = fixture();
  await closeBoard('shop', 'The Shop', { live });
  const before = readManifest();
  saveJSON(web('manifest.json'), { ...before, sites: { other: { port: site.port } } });
  await assert.rejects(reopenBoard('shop', { live }), { status: 409, message: 'The board’s recorded port is in use by another site.' });
  saveJSON(web('manifest.json'), before);
  fs.renameSync(dir, `${dir}-saved`);
  try {
    await assert.rejects(reopenBoard('shop', { live }), { status: 409, message: 'The board’s folder is missing.' });
    assert.deepEqual(readManifest(), before);
  } finally { fs.renameSync(`${dir}-saved`, dir); }
});


test('terminal stopping refuses unknown or reused process identities and signals only a verified session', async (t) => {
  const procStart = 'Sat Oct 31 10:00:00 2026';
  const started = Date.parse('2026-10-31T10:00:00Z');
  const signals = [];
  t.mock.method(process, 'kill', (...args) => signals.push(args));
  const record = { pid: 123, sessionId: id, kind: 'interactive', procStart };
  const signal = (...args) => signals.push(args);
  for (const [change, observed] of [[{ procStart: undefined }, started], [{ procStart: 'unknown' }, started], [{}, started + 60_000], [{}, undefined]]) {
    await assert.rejects(runSessionStop({ ...record, ...change }, { cwd: home, signal, starts: () => new Map([[123, observed]]) }), /Cannot verify.*process identity/);
    assert.deepEqual(signals, []);
  }
  fixture();
  const before = readManifest();
  await assert.rejects(closeBoard('shop', 'The Shop', { live: () => new Map([[id, { ...record, procStart: undefined }]]) }), /Cannot verify.*process identity/);
  assert.deepEqual(signals, []);
  assert.deepEqual(readManifest(), before);
  await runSessionStop(record, { cwd: home, signal, starts: () => new Map([[123, started]]) });
  assert.deepEqual(signals, [[123, 'SIGTERM']]);
});

test('close refuses a session shared with another board, including the flagged hub, before stopping or changing anything', async () => {
  for (const hub of [false, true]) {
    const { site, data } = fixture();
    const manifest = readManifest();
    manifest.sites.other = { ...site, title: 'Other Board', hub, dir: web('sites', 'other'), port: 49003 };
    saveJSON(web('manifest.json'), manifest);
    const before = read(path.join(data, 'agents', 'S1.json'));
    let stopped = false;
    await assert.rejects(closeBoard('shop', 'The Shop', { live, stop: async () => { stopped = true; } }), (error) => error.status === 409 && /Other Board.*\/other/.test(error.message));
    assert.equal(stopped, false);
    assert.deepEqual(readManifest(), manifest);
    assert.deepEqual(read(path.join(data, 'agents', 'S1.json')), before);
  }
});

test('reopen rewinds to the cursor saved before stopping even if the old watcher advanced while closed', async () => {
  const { dir } = fixture();
  const cursor = path.join(dir, 'data', `.watch-cursor-${id}.json`);
  const event = JSON.stringify({ id: 'waiting', kind: 'builder-ask', ts: new Date().toISOString(), data: { key: 'shop/S1', ask: 'a1', text: 'Do this next' } });
  write(path.join(dir, 'data', 'events.jsonl'), event + '\n');
  write(cursor, { 'data/events.jsonl': 0 });
  let running = new Map([[id, { sessionId: id, kind: 'bg', pid: 123 }]]);
  await closeBoard('shop', 'The Shop', { live: () => running, stop: async () => { write(cursor, { 'data/events.jsonl': 1 }); running = new Map(); } });
  write(cursor, { 'data/events.jsonl': 1 });
  // The waits records' cursor is saved and rewound with the event log's (hub/boards.mjs boardWatch).
  assert.deepEqual(readManifest().closed.shop.cursor, { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 });
  await reopenBoard('shop');
  assert.deepEqual(read(cursor), { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 });
  // The reopened board's watcher, in this process on a sleep that returns at once and its session alive, wakes on the
  // line the rewound cursor puts back in front of it.
  const { watch } = await import('../bin/wait-events.mjs');
  const lines = [];
  assert.equal(await watch({ route: 'shop', session: id, sleep: async () => {}, sessionGone: () => null, log: (line) => lines.push(line), pid: 900001, links: () => [] }), 0);
  assert.ok(lines.some((line) => /^event data\/events.jsonl .*"id":"waiting"/.test(line)), lines.join('\n'));
});


test('a session with no cursor of its own takes the saved one on reopen, replaying every pending watched line', async () => {
  const { dir } = fixture();
  const cursor = path.join(dir, 'data', `.watch-cursor-${id}.json`);
  fs.rmSync(cursor, { force: true });
  const manifest = readManifest();
  manifest.sites.shop.watch.push('data/other.jsonl');
  saveJSON(web('manifest.json'), manifest);
  await closeBoard('shop', 'The Shop', { live });
  assert.deepEqual(readManifest().closed.shop.cursor, { 'data/events.jsonl': 0, 'data/other.jsonl': 0, 'data/waits-history.jsonl': 0 });
  await reopenBoard('shop');
  assert.deepEqual(read(cursor), { 'data/events.jsonl': 0, 'data/other.jsonl': 0, 'data/waits-history.jsonl': 0 });
});

// A git repo at dir with one commit on main.
function gitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' });
  g('init', '--quiet', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'README.md'), 'repo\n');
  g('add', '.');
  g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--quiet', '-m', 'first');
  return dir;
}
const gitOut = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
// A closed Shop whose session works in repo, with a builder worktree on S1's branch.
async function closedWithWork(repo) {
  const { dir, data, site } = fixture();
  const manifest = readManifest();
  manifest.sites.shop.owner.repo = repo;
  saveJSON(web('manifest.json'), manifest);
  const tree = web('worktrees', 'S1');
  gitOut(repo, 'worktree', 'add', '--quiet', '-b', 'me/shop/s1', tree, 'main');
  write(path.join(data, 'agents', 'S2.json'), { label: 'Finished', started: '2026-10-29T00:00:00Z', done: '2026-10-30T00:00:00Z', worktree: { path: tree, branch: 'me/shop/s1', repo } });
  await closeBoard('shop', 'The Shop', { live });
  return { dir, site, tree };
}
const branches = (repo) => gitOut(repo, 'branch', '--format=%(refname:short)').split('\n');
const exists = (p) => fs.existsSync(p);

test('a delete removes the closed entry, the site folder, the builder worktrees and branches, and a clone only it used', async () => {
  const clone = gitRepo(path.join(reposDir(), 'o', 'r'));
  const { dir, tree } = await closedWithWork(clone);
  assert.deepEqual(closedBoards().map((b) => [b.route, b.repo]), [['shop', clone]]);
  const stopped = [];
  // Builds run in the worktrees and write into the folder, so they end while both are there, and are held until both go.
  const out = await deleteClosedBoard('shop', { whileTriesStopped: async (held, work) => {
    stopped.push([held, exists(dir), exists(tree)]);
    await work();
    stopped.push([held, exists(dir), exists(tree)]);
  } });
  assert.equal(out.route, 'shop');
  assert.deepEqual(stopped, [[dir, true, true], [dir, false, false]]);
  assert.equal(readManifest().closed, undefined);
  assert.deepEqual([exists(dir), exists(tree), exists(clone)], [false, false, false]);
});

test('a delete removes the checkouts Main and the tasks built in, so their repo lists none, and names one that won’t go', async () => {
  fs.rmSync(web('worktrees'), { recursive: true, force: true });
  const repo = gitRepo(path.join(home, 'main builds'));
  const { dir } = await closedWithWork(repo);
  const trees = [...['', '-a', '-b'].map((side) => web('try', `shop-main${side}`)), web('try', 'shop-tasks', 'w__S1')];
  for (const tree of trees) gitOut(repo, 'worktree', 'add', '--quiet', '--detach', tree, 'main');
  // git removes no locked worktree on --force.
  gitOut(repo, 'worktree', 'lock', trees[2]);
  const { kept } = await deleteClosedBoard('shop');
  assert.deepEqual(trees.map(exists), [false, false, true, false]);
  assert.deepEqual(kept.map((k) => k.at), [short(trees[2])]);
  // git's whole reason, each of its lines.
  assert.match(kept[0].why, /locked working tree[\s\S]*\n[\s\S]*unlock/);
  assert.deepEqual(gitOut(repo, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')), [`worktree ${repo}`, `worktree ${trees[2]}`]);
  assert.equal(exists(dir), false);
});

// Two boards, Shop with a task worktree and Other, each on its own base worktree of the copy of repo, whose origin has
// its main. → {site, tree, own: Shop's base, other: Other's, at: the commit both are on}
async function baseBoards(repo) {
  const { data, site } = fixture();
  for (const route of ['shop', 'other']) fs.rmSync(web('bases', route), { recursive: true, force: true });
  fs.rmSync(web('worktrees'), { recursive: true, force: true });
  gitRepo(repo);
  gitOut(repo, 'update-ref', 'refs/remotes/origin/main', 'main');
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.claude\n');
  const ref = 'refs/remotes/origin/main';
  const own = await makeBase(newBase('shop', repo), { ref, settings: '{"permissions":{}}' });
  const other = await makeBase(newBase('other', repo), { ref });
  const tree = web('worktrees', 'shop', 'S2');
  gitOut(repo, 'worktree', 'add', '--quiet', '-b', 'me/shop/s2', tree, 'origin/main');
  write(path.join(data, 'agents', 'S2.json'), { label: 'Finished', started: '2026-10-29T00:00:00Z', done: '2026-10-30T00:00:00Z', worktree: { path: tree, branch: 'me/shop/s2', repo } });
  const manifest = readManifest();
  Object.assign(manifest.sites.shop, { remote: 'https://git.example.com/o/r.git', branch: 'main', base: own, owner: { repo: own.path } });
  manifest.sites.other = { ...site, title: 'Other', dir: web('sites', 'other'), port: 49005, remote: 'https://git.example.com/o/r.git', branch: 'main', base: other, owner: { repo: other.path } };
  saveJSON(web('manifest.json'), manifest);
  return { site: manifest.sites.shop, tree, own, other, at: gitOut(repo, 'rev-parse', 'main') };
}

test("closing a board on a hub copy removes its base worktree, its tasks' worktrees and their branches, and no other board's; reopening makes its worktree again where it was", async () => {
  const repo = path.join(reposDir(), 'o', 'closes');
  const { site, tree, own, other, at } = await baseBoards(repo);
  const out = await closeBoard('shop', 'The Shop', { live });
  assert.deepEqual(out.kept, []);
  assert.deepEqual([exists(own.path), exists(tree), exists(other.path), exists(repo)], [false, false, true, true]);
  assert.deepEqual(branches(repo).sort(), ['kickflip/base/other', 'main']);
  assert.deepEqual(closedBoards().map((b) => b.repo), [repo]);
  gitOut(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--quiet', '--allow-empty', '-m', 'landed while closed');
  gitOut(repo, 'update-ref', 'refs/remotes/origin/main', 'main');
  await reopenBoard('shop');
  assert.deepEqual(readManifest().sites.shop, site);
  assert.deepEqual([gitOut(own.path, 'rev-parse', 'HEAD'), gitOut(own.path, 'symbolic-ref', '--short', 'HEAD')], [at, own.branch]);
  assert.equal(fs.readFileSync(path.join(own.path, '.claude', 'settings.local.json'), 'utf8'), '{"permissions":{}}');

  await closeBoard('shop', 'The Shop', { live });
  const closed = readManifest();
  fs.renameSync(repo, `${repo}-away`);
  await assert.rejects(reopenBoard('shop'), { status: 409, message: /^The board’s worktree couldn’t be made again: / });
  assert.deepEqual(readManifest(), closed);
});

test('a close keeps a task worktree holding work and a base worktree holding a commit no push took, naming each, and a delete refuses until they go', async () => {
  const repo = path.join(reposDir(), 'o', 'keeps');
  const { tree, own } = await baseBoards(repo);
  fs.writeFileSync(path.join(tree, 'wip.txt'), 'unsaved');
  gitOut(own.path, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--quiet', '--allow-empty', '-m', 'never pushed');
  const { kept } = await closeBoard('shop', 'The Shop', { live });
  assert.deepEqual(kept, [{ at: short(tree), why: '1 changed file' }, { at: own.branch, why: '1 commit not on origin' }]);
  assert.deepEqual([exists(tree), exists(own.path)], [true, true]);
  await assert.rejects(deleteClosedBoard('shop'), (/** @type {any} */ e) => e.status === 409 && e.message.includes(tree) && e.message.includes(`${own.branch} has 1 commit not on origin`));
  fs.rmSync(path.join(tree, 'wip.txt'));
  gitOut(repo, 'update-ref', 'refs/remotes/origin/main', own.branch);
  await deleteClosedBoard('shop');
  assert.deepEqual([exists(tree), exists(own.path)], [false, false]);
});

// [A close keeps a board's own worktree that holds uncommitted edits](../docs/adr/2026-12-31-1207-a-close-keeps-a-boards-own-worktree-that-holds-uncommitted-edits.md)
test('a close keeps a base worktree holding uncommitted edits, naming it; a reopen finds it as it was, and a delete refuses until they go', async () => {
  const repo = path.join(reposDir(), 'o', 'edits');
  const { site, own } = await baseBoards(repo);
  // This repo ignores its logs, not the board's permissions, which a close records and so keeps nothing for.
  fs.writeFileSync(path.join(repo, '.git', 'info', 'exclude'), '*.log\n');
  const files = ['README.md', 'new/notes.txt', 'debug.log'].map((name) => path.join(own.path, name));
  for (const file of files) write(file, 'unsaved');
  const read3 = () => files.map((file) => fs.readFileSync(file, 'utf8'));

  assert.deepEqual((await closeBoard('shop', 'The Shop', { live })).kept, [{ at: short(own.path), why: '2 changed files' }]);
  assert.deepEqual(read3(), ['unsaved', 'unsaved', 'unsaved']);
  await reopenBoard('shop');
  assert.deepEqual(readManifest().sites.shop, site);
  assert.deepEqual([...read3(), gitOut(own.path, 'symbolic-ref', '--short', 'HEAD')], ['unsaved', 'unsaved', 'unsaved', own.branch]);

  await closeBoard('shop', 'The Shop', { live });
  const before = readManifest();
  await assert.rejects(deleteClosedBoard('shop'), (/** @type {any} */ e) => e.status === 409 && e.message.includes(`${own.path} holds uncommitted work`));
  assert.deepEqual([readManifest(), read3()], [before, ['unsaved', 'unsaved', 'unsaved']]);
  gitOut(own.path, 'checkout', '--quiet', 'README.md');
  fs.rmSync(path.join(own.path, 'new'), { recursive: true });
  await reopenBoard('shop');
  // What git ignores and the permissions file are left, and neither keeps it.
  assert.deepEqual((await closeBoard('shop', 'The Shop', { live })).kept, []);
  assert.equal(exists(own.path), false);
});

// Gives repo an origin holding its main, so a pull can fetch and reset.
function giveOrigin(repo) {
  const origin = `${repo}-origin.git`;
  execFileSync('git', ['clone', '--quiet', '--bare', repo, origin]);
  gitOut(repo, 'remote', 'add', 'origin', origin);
}
const keptBranches = (repo) => branches(repo).filter((b) => b.startsWith('kickflip/kept/'));
const commitByHand = (dir) => gitOut(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--quiet', '--allow-empty', '-m', 'never pushed');

// [A reopen saves what a close kept on a branch of its own](../docs/adr/2026-12-31-1603-a-reopen-saves-what-a-close-kept-on-a-branch-of-its-own.md)
test('a reopen saves the edits and commits a close kept on a branch of its own, so the next pull loses none', async () => {
  const repo = path.join(reposDir(), 'o', 'pulls');
  const { own } = await baseBoards(repo);
  giveOrigin(repo);
  commitByHand(own.path);
  write(path.join(own.path, 'README.md'), 'edited');
  write(path.join(own.path, 'new', 'notes.txt'), 'new file');
  await closeBoard('shop', 'The Shop', { live });
  const { saved } = await reopenBoard('shop');
  await pullSource(boardRepo('shop'), 'main');
  // The pull has reset the worktree to origin's.
  assert.equal(exists(path.join(own.path, 'new')), false);
  assert.match(saved, /^kickflip\/kept\/shop\//);
  assert.deepEqual(keptBranches(repo), [saved]);
  assert.deepEqual([gitOut(repo, 'show', `${saved}:README.md`), gitOut(repo, 'show', `${saved}:new/notes.txt`)], ['edited', 'new file']);
  assert.match(gitOut(repo, 'log', '--format=%s', saved), /never pushed/);
  // The board's permissions are no work to save.
  assert.doesNotMatch(gitOut(repo, 'ls-tree', '-r', '--name-only', saved), /settings\.local\.json/);

  // The saved work exists nowhere else, so a delete refuses until it is pushed or removed.
  await closeBoard('shop', 'The Shop', { live });
  await assert.rejects(deleteClosedBoard('shop'), (/** @type {any} */ e) => e.status === 409 && e.message.includes(`${saved} has `));
  gitOut(repo, 'push', '--quiet', 'origin', saved);
  gitOut(repo, 'fetch', '--quiet', 'origin');
  await deleteClosedBoard('shop');
  assert.deepEqual(keptBranches(repo), []);
});

test('a reopen saves a commit a close kept whose worktree has left the disk, before making it again', async () => {
  const repo = path.join(reposDir(), 'o', 'gone');
  const { own } = await baseBoards(repo);
  commitByHand(own.path);
  await closeBoard('shop', 'The Shop', { live });
  fs.rmSync(own.path, { recursive: true });
  const { saved } = await reopenBoard('shop');
  assert.match(gitOut(repo, 'log', '--format=%s', saved), /never pushed/);
});

test('a delete takes the shared copy only once no other board uses it', async () => {
  const repo = path.join(reposDir(), 'o', 'shared-copy');
  const { other } = await baseBoards(repo);
  await closeBoard('shop', 'The Shop', { live });
  assert.equal((await deleteClosedBoard('shop')).cloneRemoved, false);
  assert.deepEqual([exists(repo), gitOut(other.path, 'status', '--porcelain')], [true, '']);
  const manifest = readManifest();
  delete manifest.sites.other.owner.session;
  fs.mkdirSync(manifest.sites.other.dir, { recursive: true });
  write(path.join(manifest.sites.other.dir, 'board.json'), { title: 'Other', slug: 'other', items: 'data/cards.json' });
  saveJSON(web('manifest.json'), manifest);
  await closeBoard('other', 'Other', { live });
  assert.equal((await deleteClosedBoard('other')).cloneRemoved, true);
  assert.deepEqual([exists(repo), exists(other.path)], [false, false]);
});

test('a delete keeps the folder of a board that worked in place in the clone home', async () => {
  const checkout = gitRepo(path.join(reposDir(), 'alice', 'kickflip'));
  const { dir } = await closedWithWork(checkout);
  const manifest = readManifest();
  manifest.closed.shop.site.local = true;
  saveJSON(web('manifest.json'), manifest);
  const out = await deleteClosedBoard('shop');
  assert.equal(out.cloneRemoved, false);
  assert.deepEqual([exists(dir), exists(checkout)], [false, true]);
});

test('a delete keeps the owner’s own repo and a clone another board uses, taking only this board’s worktrees and branches from it', async () => {
  for (const [shared, other] of [[path.join(home, 'own repo'), null], [path.join(reposDir(), 'o', 'shared'), 'open'], [path.join(reposDir(), 'o', 'shared2'), 'closed']]) {
    const repo = gitRepo(shared);
    gitOut(repo, 'branch', 'keep-me');
    const { dir, site, tree } = await closedWithWork(repo);
    const manifest = readManifest();
    const otherSite = { ...site, title: 'Other', dir: web('sites', 'other'), port: 49005, owner: { ...site.owner, session: 'abcdef01-1234-1234-1234-123456789abc', repo } };
    if (other === 'open') manifest.sites.other = otherSite;
    if (other === 'closed') manifest.closed.other = { site: otherSite, title: 'Other', closed_at: '2026-11-01T00:00:00Z' };
    saveJSON(web('manifest.json'), manifest);
    await deleteClosedBoard('shop');
    assert.equal(readManifest().closed?.shop, undefined);
    assert.deepEqual([exists(dir), exists(tree), exists(repo)], [false, false, true]);
    assert.deepEqual(branches(repo).sort(), ['keep-me', 'main']);
    assert.doesNotMatch(gitOut(repo, 'worktree', 'list'), /worktrees\/S1\b/);
    if (other === 'closed') assert.ok(readManifest().closed.other);
  }
});

test('a delete refuses, changing nothing, while a builder worktree holds uncommitted work, an open board, and a folder outside the sites folder', async () => {
  const repo = gitRepo(path.join(home, 'dirty repo'));
  const { dir, tree } = await closedWithWork(repo);
  fs.writeFileSync(path.join(tree, 'wip.txt'), 'unsaved');
  const before = readManifest();
  await assert.rejects(deleteClosedBoard('shop', { whileTriesStopped: () => assert.fail('a refused delete stopped a build') }), (e) => e.status === 409 && e.message.includes(tree) && /uncommitted/.test(e.message));
  assert.deepEqual(readManifest(), before);
  assert.deepEqual([exists(dir), exists(tree)], [true, true]);
  assert.ok(branches(repo).includes('me/shop/s1'));
  fs.rmSync(path.join(tree, 'wip.txt'));
  const moved = readManifest();
  moved.closed.shop.site.dir = repo;
  saveJSON(web('manifest.json'), moved);
  await assert.rejects(deleteClosedBoard('shop'), (e) => e.status === 409 && /outside/.test(e.message));
  assert.deepEqual([exists(repo), exists(tree)], [true, true]);
  fixture();
  await assert.rejects(deleteClosedBoard('shop'), { status: 404, message: 'That board is not closed.' });
});

test('a delete refuses, changing nothing, while a builder branch holds commits on neither main nor a remote, and goes once they land or are pushed', async () => {
  for (const how of ['landed', 'pushed']) {
    fs.rmSync(web('worktrees'), { recursive: true, force: true });
    const repo = gitRepo(path.join(home, `unlanded ${how}`));
    const { dir, tree } = await closedWithWork(repo);
    const commit = (name) => { fs.writeFileSync(path.join(tree, name), name); gitOut(tree, 'add', '.'); gitOut(tree, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--quiet', '-m', name); };
    commit('a.txt');
    commit('b.txt');
    const before = readManifest();
    await assert.rejects(deleteClosedBoard('shop'), (e) => e.status === 409 && e.message.includes('me/shop/s1 has 2 commits not on main'));
    assert.deepEqual(readManifest(), before);
    assert.deepEqual([exists(dir), exists(tree)], [true, true]);
    assert.ok(branches(repo).includes('me/shop/s1'));
    if (how === 'landed') gitOut(repo, 'merge', '--quiet', '--ff-only', 'me/shop/s1');
    else {
      const remote = path.join(home, 'remote.git');
      fs.rmSync(remote, { recursive: true, force: true });
      gitOut(home, 'init', '--quiet', '--bare', remote);
      gitOut(repo, 'remote', 'add', 'origin', remote);
      gitOut(repo, 'push', '--quiet', 'origin', 'me/shop/s1');
    }
    await deleteClosedBoard('shop');
    assert.deepEqual([exists(dir), exists(tree), branches(repo).includes('me/shop/s1')], [false, false, false]);
  }
});
