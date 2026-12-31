import { home, web as state, bin, inProcessHub } from '../hub/hub-fixture.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { MISSES } from '../hub/answering.mjs';
import { eventLog, freePorts } from '../shared/test-helpers.mjs';
import { refuseRestarting } from '../shared/restarting.mjs';
import * as tailnet from '../shared/fake-tailnet.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// The starter server the hub runs for learn listens on the port its manifest entry names, so it takes one that was free.
const [learnPort] = await freePorts(1);
// The ports the hub's probe finds answering: a test adds a server's port once it listens and drops it once it closes.
const answers = new Set();
// Each line the hub logs, as a 'line' event; hubLogs(pattern) resolves on the next one that matches.
const logged = new EventEmitter();
const hubLogs = (pattern) => new Promise((resolve) => {
  const heard = (line) => { if (pattern.test(line)) { logged.off('line', heard); resolve(); } };
  logged.on('line', heard);
});
// Resolves once file holds pattern: a server the hub starts writes its listening line to its log there.
const fileHolds = (file, pattern) => new Promise((resolve) => {
  const timer = setInterval(() => { if (pattern.test(fs.readFileSync(file, 'utf8'))) { clearInterval(timer); resolve(); } }, 20);
});
let hub;
let base;
let pagePort;
// inProcessHub's close, run in this file's after: the hub serves every test here.
let closeHub;
const claudeConfig = path.join(home, 'claude-config');
// The CLI's env: the fixture's HOME, PATH and stand-ins, with this file's hub and claude config.
const env = () => ({ ...process.env, CLAUDE_CONFIG_DIR: claudeConfig, KICKFLIP_HUB_PORT: String(hub.port), KICKFLIP_CLAUDE_SETTLE_MS: '0' });
// A stand-in claude for kickflip join: it logs each call, and a --bg start prints its id and leaves a session record.
const fakeClaude = path.join(bin, 'claude');
const claudeLog = path.join(home, 'claude-calls.jsonl');
const claudeCalls = () => (fs.existsSync(claudeLog) ? fs.readFileSync(claudeLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const manifest = () => JSON.parse(fs.readFileSync(path.join(state, 'manifest.json'), 'utf8')).sites;
const sidebar = async () => (await (await fetch(`${base}/_hub/sidebar.json?fresh=1`)).json()).sites;
const row = async (route) => (await sidebar()).find((s) => s.route === route);
const cliIn = (cwd, args, more = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'kickflip.mjs'), ...args], { cwd, env: { ...env(), KICKFLIP_CLAUDE: fakeClaude, ...more } });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => resolve({ status, stdout, stderr, json: () => JSON.parse(stdout) }));
});
const cli = (...args) => cliIn(home, args);
const onboardingOf = (route) => JSON.parse(fs.readFileSync(path.join(state, 'sites', route, 'data', 'items.json'), 'utf8')).items;
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
function gitRepo(name, origin) {
  const dir = path.join(home, 'dev', name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  git(dir, 'init', '--quiet', '-b', 'main');
  if (origin) git(dir, 'remote', 'add', 'origin', origin);
  return fs.realpathSync(dir);
}

let page;
const asked = [];

before(async () => {
  fs.mkdirSync(bin, { recursive: true });
  // The tailnet is on here, so the URLs join prints are the tailnet's (../shared/tailnet.mjs): the fake adapter's node.
  tailnet.setNode({ name: 'mac.tail.ts.net' });
  fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'settings.json'), JSON.stringify({ tailnet: true }));
  fs.writeFileSync(fakeClaude, `#!${process.execPath}
const fs = require('node:fs');
const argv = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(claudeLog)}, JSON.stringify({ argv, cwd: process.cwd() }) + '\\n');
if (argv[0] === 'attach') console.log('attached ' + argv[1]);
if (!argv.includes('--bg')) process.exit(0);
const id = require('node:crypto').randomUUID();
const sessions = ${JSON.stringify(path.join(home, '.claude', 'sessions'))};
fs.mkdirSync(sessions, { recursive: true });
fs.writeFileSync(sessions + '/fake-' + id + '.json', JSON.stringify({ pid: 999999, sessionId: id, jobId: id.slice(0, 8), kind: 'bg' }));
console.log('backgrounded · ' + id.slice(0, 8) + ' · board');
`);
  fs.chmodSync(fakeClaude, 0o755);
  fs.mkdirSync(claudeConfig, { recursive: true });
  fs.writeFileSync(path.join(claudeConfig, '.claude.json'), JSON.stringify({ theme: 'dark' }));
  page = http.createServer((req, res) => {
    asked.push(req.url);
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`page saw ${req.url}`);
  });
  await new Promise((resolve) => page.listen(0, '127.0.0.1', resolve));
  pagePort = page.address().port;
  answers.add(pagePort);
  hub = await inProcessHub({ after: (close) => { closeHub = close; } }, { probe: async (port) => answers.has(port), log: (...parts) => logged.emit('line', parts.join(' ')) });
  base = hub.base;
});

after(async () => { page?.close(); await closeHub(); });

test('join --port puts a server the session runs at /<route> under Pages with no owner, watcher or needs, and it reads down once that server stops', async () => {
  const r = await cli('join', '--name', 'Notes', '--port', String(pagePort));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json(), { route: 'notes', url: 'https://mac.tail.ts.net/notes/', serves: 'port', port: pagePort, answering: true, hub: 'running' });
  const entry = manifest().notes;
  assert.deepEqual(Object.keys(entry).sort(), ['color', 'created', 'port', 'title', 'updated']);

  assert.equal(await (await fetch(`${base}/notes/a/b?x=1`)).text(), 'page saw /a/b?x=1');
  const load = await fetch(`${base}/notes/`, { headers: { 'sec-fetch-dest': 'document' } });
  assert.equal(load.headers.get('x-app-shell'), '1');
  await hub.reconcile();
  assert.equal((await row('notes'))?.state, 'up');
  assert.deepEqual(await row('notes').then(({ board, count }) => ({ board, count })), { board: false, count: 0 });
  assert.ok(!asked.some((u) => u.startsWith('/_claude/')), asked.join(', '));

  const closed = new Promise((resolve) => page.close(resolve));
  page.closeAllConnections();
  await closed;
  answers.delete(pagePort);
  for (let miss = 0; miss < MISSES; miss++) await hub.reconcile();
  assert.equal((await row('notes')).state, 'down');
  assert.equal((await row('notes')).sub.status.word, 'down');
  const down = await fetch(`${base}/notes/`);
  assert.equal(down.status, 502);
  assert.match(await down.text(), /nothing answers on port/);
  page = http.createServer((req, res) => res.end('back'));
  await new Promise((resolve) => page.listen(pagePort, '127.0.0.1', resolve));
  answers.add(pagePort);
  await hub.reconcile();
  assert.equal((await row('notes')).state, 'up');
  assert.equal(await (await fetch(`${base}/notes/`)).text(), 'back');
});

test('join --dir has the hub serve the folder with the route stripped, never a dot file, and a rejoin by its route keeps the title', async () => {
  const folder = path.join(home, 'course');
  fs.mkdirSync(path.join(folder, 'lessons'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'index.html'), '<h1>Course</h1>');
  fs.writeFileSync(path.join(folder, 'lessons', 'one.html'), '<h1>One</h1>');
  fs.writeFileSync(path.join(folder, '.env'), 'SECRET=1');
  const r = await cli('join', '--name', 'Course', '--dir', folder);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json(), { route: 'course', url: 'https://mac.tail.ts.net/course/', serves: 'files', dir: folder, hub: 'running' });
  assert.equal(manifest().course.port, undefined);

  const frame = await fetch(`${base}/course/`, { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.equal(await frame.text(), '<h1>Course</h1>');
  assert.match(frame.headers.get('content-type'), /text\/html/);
  assert.equal(await (await fetch(`${base}/course/lessons/one.html?from=1`)).text(), '<h1>One</h1>');
  const slash = await fetch(`${base}/course/lessons?x=1`, { redirect: 'manual' });
  assert.deepEqual([slash.status, slash.headers.get('location')], [301, '/course/lessons/?x=1']);
  assert.equal((await fetch(`${base}/course/.env`)).status, 404);
  assert.equal((await fetch(`${base}/course/lessons/two.html`)).status, 404);
  assert.equal((await fetch(`${base}/course/`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/course/`, { headers: { 'sec-fetch-dest': 'document' } })).headers.get('x-app-shell'), '1');
  assert.equal((await row('course')).state, 'up');

  assert.equal((await cli('join', '--name', 'course', '--dir', folder, '--description', 'Lessons')).status, 0);
  assert.deepEqual([manifest().course.dir, manifest().course.title, manifest().course.description], [folder, 'Course', 'Lessons']);
  const route = await cli('join', 'course', '--dir', folder);
  assert.deepEqual([route.status, route.stderr], [2, 'kickflip: join takes no route: --name "<name>" gives the title and the route, as in kickflip join --name "course"\n']);
  assert.match((await cli('join', '--name', 'course', '--dir', folder, '--title', 'Sync')).stderr, /join takes no --title/);
  assert.equal((await cli('join', '--name', '!!', '--dir', folder)).status, 2);
  assert.equal((await cli('join', '--name', 'missing', '--dir', path.join(home, 'nope'))).status, 2);
});

test('--watch with --session is today\'s join: the starter kit, the owner, the watcher and the Needs you badge; a plain join refuses that route', async () => {
  assert.match((await cli('join', '--name', 'learn', '--watch')).stderr, /--watch needs --session/);
  const r = await cli('join', '--name', 'Learn', '--session', 's-learn', '--watch', '--port', String(learnPort), '--description', 'Lessons');
  assert.equal(r.status, 0, r.stderr);
  const out = r.json();
  assert.equal(out.url, 'https://mac.tail.ts.net/learn/');
  assert.equal(out.createdFromStarter, true);
  assert.match(out.watcher, /wait-events\.mjs learn s-learn$/);
  assert.equal(out.runWatcher, "as a background Bash task (run_in_background), never with &: a detached copy takes events no one reads; relaunch it once this wake's events and waits are handled");
  const entry = manifest().learn;
  assert.deepEqual([entry.owner.session, entry.watch, entry.cmd.at(-1)], ['s-learn', ['data/events.jsonl'], path.join(state, 'sites', 'learn', 'server.mjs')]);
  // docs/adr/2026-11-16-2000-board-settings-edits-the-boards-description.md
  assert.deepEqual([entry.description, entry.description_source, Number.isNaN(Date.parse(entry.description_at))], ['Lessons', 'new-board', false]);

  await hub.reconcile();
  await fileHolds(path.join(state, 'logs', 'learn.log'), /^site on /m);
  answers.add(learnPort);
  await hub.reconcile();
  assert.equal((await fetch(`${base}/learn/_claude/health`)).ok, true);
  fs.mkdirSync(path.join(state, 'sites', 'learn', 'data'), { recursive: true });
  fs.writeFileSync(path.join(state, 'sites', 'learn', 'data', 'needs.json'), JSON.stringify({ items: [{ kind: 'Question', text: 'Which?', url: '#q' }] }));
  assert.equal((await row('learn'))?.count, 1);

  assert.equal((await cli('join', '--name', 'learn', '--session', 's-learn', '--watch', 'data/a.jsonl,data/b.jsonl', '--description', 'Lessons')).status, 0);
  assert.deepEqual([manifest().learn.watch, manifest().learn.title], [['data/a.jsonl', 'data/b.jsonl'], 'Learn']);
  assert.equal(manifest().learn.description_at, entry.description_at, 'the same description keeps its time');
  const taken = await cli('join', '--name', 'learn', '--port', String(pagePort));
  assert.equal(taken.status, 3);
  assert.equal(manifest().learn.owner.session, 's-learn');
});

test('leave takes a plain page off without a session, and still asks for the owning session on a watched site', async () => {
  const r = await cli('leave', 'course');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(manifest().course, undefined);
  assert.ok(fs.existsSync(path.join(home, 'course', 'index.html')));
  assert.equal((await fetch(`${base}/course/`)).status, 404);
  assert.equal(await row('course'), undefined);

  assert.equal((await cli('leave', 'learn')).status, 2);
  assert.equal((await cli('leave', 'learn', '--session', 's-other')).status, 3);
  assert.equal((await cli('leave', 'learn', '--session', 's-learn')).status, 0);
  const exited = hubLogs(/^learn exited /);
  await hub.reconcile();
  await exited;
  answers.delete(learnPort);
  assert.equal((await fetch(`${base}/learn/_claude/health`)).ok, false);
  assert.equal((await cli('leave', 'notes')).status, 0);
  assert.deepEqual(Object.keys(manifest()), []);
});

test('kickflip join refuses a folder outside git, says to run kickflip init while the hub is down, and needs --name with no terminal to ask in', async () => {
  const plain = path.join(home, 'plain');
  fs.mkdirSync(plain, { recursive: true });
  const outside = await cliIn(plain, ['join']);
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /is not in a git repo/);
  const repo = gitRepo('idle');
  // Nothing listens on port 1, so a call to it is refused at once.
  const noHub = await cliIn(repo, ['join', '--name', 'Idle'], { KICKFLIP_HUB_PORT: '1' });
  assert.deepEqual([noHub.status, noHub.stderr], [1, 'kickflip: the hub is not running; run kickflip init to set it up, then kickflip join here again\n']);
  const unnamed = await cliIn(repo, ['join']);
  assert.deepEqual([unnamed.status, unnamed.stderr], [2, 'kickflip: join needs --name "<Board name>" when it has no terminal to ask in\n']);
  const badName = await cliIn(repo, ['join', '--name', 'Idle!']);
  assert.equal(badName.status, 2);
  assert.match(badName.stderr, /A board name takes letters, digits and spaces/);
  assert.equal((await cliIn(repo, ['join', '--name', 'Idle', '--watch'])).status, 2);
  assert.deepEqual([Object.keys(manifest()), claudeCalls()], [[], []]);
});

test('kickflip join in a repo makes a local board named as asked, with its GitHub origin and branch, trusts the folder and starts its session in the background', async () => {
  const repo = gitRepo('my_app', 'git@github.com:owner/my-app.git');
  git(repo, 'checkout', '--quiet', '-b', 'trunk');
  const r = await cliIn(path.join(repo, 'src'), ['join', '--name', 'My  app']);
  assert.equal(r.status, 0, r.stderr);
  const entry = manifest()['my-app'];
  const [call] = claudeCalls();
  assert.deepEqual([call.cwd, call.argv[0]], [repo, '--bg']);
  assert.match(call.argv.at(-1), /^\/kickflip-orchestrator 'My app'\nThe hub started this session as the board's orchestrator/);
  const [record] = fs.readdirSync(path.join(home, '.claude', 'sessions'));
  const { sessionId: session } = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'sessions', record), 'utf8'));
  assert.deepEqual(
    [entry.title, entry.github, entry.branch, entry.local, entry.watch, entry.owner.repo, entry.owner.session, entry.owner.label],
    ['My app', 'owner/my-app', 'trunk', true, ['data/events.jsonl'], repo, session, 'My app'],
  );
  assert.deepEqual(entry.cmd.slice(1), [path.join(ROOT, 'board', 'server.mjs'), path.join(state, 'sites', 'my-app')]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(state, 'sites', 'my-app', 'board.json'), 'utf8')), { title: 'My app', items: 'data/items.json', home });
  assert.equal(JSON.parse(fs.readFileSync(path.join(state, 'sites', 'my-app', 'data', 'items.json'), 'utf8')).title, 'My app');
  // docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md: the board's start files them in Todo.
  assert.deepEqual(onboardingOf('my-app').map((it) => [it.id, it.title, it.lane, it.phase, it.briefs.map((b) => b.kind)]), [
    ['T-1', 'chore(kickflip): test script for My app', 'todo', 'discussing', ['grill']],
    ['T-2', 'chore(kickflip): build script for My app', 'todo', 'discussing', ['grill']],
    ['T-3', 'chore(repo): write the CONTEXT.md glossary and the first ADR', 'todo', 'discussing', ['grill']],
  ]);
  assert.deepEqual(eventLog(path.join(state, 'sites', 'my-app')).map((e) => e.kind), ['ping'], 'the handshake, and no ask waiting on triage');
  assert.ok(JSON.parse(fs.readFileSync(path.join(state, 'github-state.json'), 'utf8')).lastCheck.boards.includes('my-app'), 'the hub polled GitHub for it at once');
  assert.equal((await (await fetch(`${base}/_hub/sidebar.json?fresh=1`)).json()).sites.find((s) => s.route === 'my-app').created, entry.created);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(claudeConfig, '.claude.json'), 'utf8')), { theme: 'dark', projects: { [repo]: { hasTrustDialogAccepted: true } } });
  assert.equal(r.stdout, `Made My app at https://mac.tail.ts.net/my-app/, working in ${repo} (owner/my-app).\nIts orchestrator is starting in the background; kickflip attach my-app opens it.\n`);

  const again = await cliIn(repo, ['join']);
  assert.deepEqual([again.status, again.stdout], [1, 'This folder already has a board: My app (/my-app).\n']);
  assert.match(again.stderr, /Run kickflip join in a terminal to restart its session/);
  const other = gitRepo('other app');
  const taken = await cliIn(other, ['join', '--name', 'my app']);
  assert.deepEqual([taken.status, taken.stderr], [2, 'kickflip: /my-app is taken; pick another name.\n']);
  assert.equal(claudeCalls().length, 1);
});

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
test("a board for a repo whose main has one build target starts on it, with no task for the build script", async () => {
  const repo = gitRepo('built app');
  fs.mkdirSync(path.join(repo, '.kickflip'));
  fs.writeFileSync(path.join(repo, '.kickflip', 'build-web'), '#!/bin/sh\necho port 3000\n', { mode: 0o755 });
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'build');
  const r = await cliIn(repo, ['join', '--name', 'Built app']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(onboardingOf('built-app').map((it) => it.title), ['chore(kickflip): test script for Built app', 'chore(repo): write the CONTEXT.md glossary and the first ADR']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(state, 'sites', 'built-app', 'board.json'), 'utf8')).build_target, 'web');
});

// docs/adr/2026-12-22-0630-a-board-on-your-own-folder-works-in-its-own-worktree-of-it.md
test('kickflip join works in the board’s own worktree of the folder, a new name adds another board there, and with several boards it names them all', async () => {
  const repo = gitRepo('shared app');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'first');
  const base = (route) => ({ path: path.join(state, 'bases', route), branch: `kickflip/base/${route}`, copy: repo, folder: true });
  const before = claudeCalls().length;
  const first = await cliIn(repo, ['join', '--name', 'Shared one']);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, new RegExp(`working in its own worktree of ${repo}\\.\n`));
  assert.deepEqual([manifest()['shared-one'].base, claudeCalls()[before].cwd], [base('shared-one'), base('shared-one').path]);
  const second = await cliIn(repo, ['join', '--name', 'Shared two']);
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(manifest()['shared-two'].base, base('shared-two'));
  assert.equal(git(repo, 'symbolic-ref', '--short', 'HEAD'), 'main');

  const several = await cliIn(repo, ['join']);
  assert.deepEqual([several.status, several.stdout], [1, 'This folder has these boards: Shared one (/shared-one), Shared two (/shared-two).\n']);
  assert.match(several.stderr, /Name one with --name to restart its session, or give a new name to add another board/);
  const one = await cliIn(repo, ['join', '--name', 'Shared two']);
  assert.deepEqual([one.status, one.stdout], [1, 'This folder already has a board: Shared two (/shared-two).\n']);
  assert.equal(claudeCalls().length, before + 2);
});

test("kickflip join records origin's default branch over the checked-out one, and running it again picks up a renamed default", async () => {
  const repo = gitRepo('legacy', 'git@github.com:owner/legacy.git');
  git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/master');
  git(repo, 'checkout', '--quiet', '-b', 'feature');
  const r = await cliIn(repo, ['join', '--name', 'Legacy']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(manifest().legacy.branch, 'master');

  git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  const again = await cliIn(repo, ['join']);
  assert.deepEqual([again.status, again.stdout], [1, 'This folder already has a board: Legacy (/legacy).\nIts branch is now trunk (it was master).\n']);
  assert.equal(manifest().legacy.branch, 'trunk');
  const same = await cliIn(repo, ['join']);
  assert.deepEqual([same.status, same.stdout], [1, 'This folder already has a board: Legacy (/legacy).\n']);
});

// docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md
test("kickflip join records another host's origin, whose boards share kickflip's scripts for the repo and file no task for them", async () => {
  const scripts = path.join(state, 'repos', '.scripts', 'git.example.com', 'team', 'firmware');
  fs.mkdirSync(scripts, { recursive: true });
  for (const name of ['build', 'test']) fs.writeFileSync(path.join(scripts, name), '#!/bin/sh\n', { mode: 0o700 });
  const r = await cliIn(gitRepo('firmware', 'https://git.example.com/team/firmware.git'), ['join', '--name', 'Firmware']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([manifest().firmware.github, manifest().firmware.remote], [undefined, 'https://git.example.com/team/firmware.git']);
  assert.deepEqual(onboardingOf('firmware').map((it) => it.title), ['chore(repo): write the CONTEXT.md glossary and the first ADR']);
});

test('kickflip join in a repo with no origin makes a board with no GitHub repo and starts its session in the background', async () => {
  const repo = gitRepo('second');
  const before = claudeCalls().length;
  const r = await cliIn(repo, ['join', '--name', 'Second']);
  assert.equal(r.status, 0, r.stderr);
  const entry = manifest().second;
  assert.deepEqual(['hub' in entry, entry.local, entry.github, entry.branch, entry.owner.repo], [false, true, undefined, 'main', repo]);
  const [start, ...more] = claudeCalls().slice(before);
  assert.deepEqual([start.argv[0], start.cwd, more], ['--bg', repo, []]);
  assert.ok(start.argv.at(-1).startsWith("/kickflip-orchestrator 'Second'\n"), start.argv.at(-1));
});

// [Only the hub starts a board's orchestrator](../docs/adr/2026-12-25-1300-only-the-hub-starts-a-boards-orchestrator.md)
// The boards titled so, exported from a hub of their own, each on a GitHub repo of its name, and imported here, where
// none has a folder. → the line import printed for each
async function importBoards(...titles) {
  const old = path.join(home, `old-${titles.length}-${titles[0].replaceAll(' ', '-')}`);
  const kf = path.join(old, '.claude', 'kickflip');
  const lines = [];
  const sites = {};
  for (const title of titles) {
    const route = title.toLowerCase().replaceAll(' ', '-');
    const dir = path.join(kf, 'sites', route);
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ title, items: 'data/items.json', home: old }));
    fs.writeFileSync(path.join(dir, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'T-9', title: 'Kept', lane: 'todo' }] }));
    sites[route] = { dir, port: 1, cmd: [process.execPath, path.join(ROOT, 'board', 'server.mjs'), dir], title, github: `owner/${route}`, branch: 'trunk', owner: { session: 's-old', label: title, repo: path.join(old, 'repo') } };
  }
  fs.writeFileSync(path.join(kf, 'manifest.json'), JSON.stringify({ sites }));
  for (const route of Object.keys(sites)) {
    const file = path.join(old, `${route}.tgz`);
    const exported = await cliIn(old, ['export', route, '--out', file], { HOME: old, KICKFLIP_HUB_PORT: '1' });
    assert.equal(exported.status, 0, exported.stderr);
    const imported = await cli('import', file);
    assert.equal(imported.status, 0, imported.stderr);
    lines.push(imported.json().join);
  }
  return lines;
}
// The board titled so as import leaves it: on owner/<its route>'s trunk, with no folder and no owner.
function importedBoard(title) {
  const route = title.toLowerCase().replaceAll(' ', '-');
  const dir = path.join(state, 'sites', route);
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ title, items: 'data/items.json' }));
  fs.writeFileSync(path.join(dir, 'data', 'items.json'), JSON.stringify({ items: [] }));
  const file = path.join(state, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  m.sites[route] = { title, github: `owner/${route}`, branch: 'trunk', dir, port: 1, cmd: [process.execPath, path.join(ROOT, 'board', 'server.mjs'), dir] };
  fs.writeFileSync(file, JSON.stringify(m));
}
// A clone of owner/<name> on trunk, with a commit.
function cloneOf(name) {
  const repo = gitRepo(name, `https://github.com/owner/${name}.git`);
  git(repo, 'checkout', '--quiet', '-b', 'trunk');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'first');
  return repo;
}

test('an imported board takes the clone kickflip join runs in, by the line import prints or with no name, and the hub starts one orchestrator there', async () => {
  const lines = await importBoards('Moved shop', 'Other shop');
  assert.deepEqual(lines, ["kickflip join --name 'Moved shop'", "kickflip join --name 'Other shop'"]);
  for (const [route, args] of /** @type {[string, string[]][]} */ ([['moved-shop', ['--name', 'Moved shop']], ['other-shop', []]])) {
    assert.equal(manifest()[route].owner?.repo, undefined);
    const repo = cloneOf(route);
    const before = claudeCalls().length;
    const r = await cliIn(repo, ['join', ...args]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`\\(/${route}\\) is working in its own worktree of ${repo} now, at .*\\nIts orchestrator is starting in the background; kickflip attach ${route} opens it\\.\\n$`));
    const site = manifest()[route];
    const base = path.join(state, 'bases', route);
    assert.deepEqual(site.base, { path: base, branch: `kickflip/base/${route}`, copy: repo, folder: true });
    assert.deepEqual([site.branch, site.local, site.github, site.owner.repo], ['trunk', undefined, `owner/${route}`, base], 'it keeps its branch and how it lands');
    const [start, ...more] = claudeCalls().slice(before);
    assert.deepEqual([start.argv[0], start.cwd, more], ['--bg', base, []]);
    const records = fs.readdirSync(path.join(home, '.claude', 'sessions')).map((f) => JSON.parse(fs.readFileSync(path.join(home, '.claude', 'sessions', f), 'utf8')).sessionId);
    assert.ok(records.includes(site.owner.session));
    assert.equal(JSON.parse(fs.readFileSync(path.join(site.dir, 'board.json'), 'utf8')).home, home, 'it is this HOME’s board, so it builds and lands here');
    assert.deepEqual(onboardingOf(route).map((it) => it.title), ['Kept']);
  }
});

test('an imported board refuses a clone of another repo and one without its branch, changing nothing, and a board with a folder takes no other', async () => {
  importedBoard('Strict shop');
  const before = manifest()['strict-shop'];
  const started = claudeCalls().length;
  const join = (repo, name = 'Strict shop') => cliIn(repo, ['join', '--name', name]);
  const wrong = await join(cloneOf('elsewhere'));
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /works on owner\/strict-shop, and this folder's origin is owner\/elsewhere; run kickflip join --name 'Strict shop' in a clone of its repo/);
  const branchless = gitRepo('strict-shop', 'https://github.com/owner/strict-shop.git');
  git(branchless, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'first');
  const missing = await join(branchless);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /works on the branch trunk, which this folder doesn't have/);
  assert.deepEqual(manifest()['strict-shop'], before);
  const taken = await join(cloneOf('third'), 'Moved shop');
  assert.deepEqual([taken.status, taken.stderr], [2, 'kickflip: /moved-shop is taken; pick another name.\n']);
  assert.equal(claudeCalls().length, started);
});

test("putting up a page on a board's name is refused, open, with a session or not, and closed, changing nothing; a page's own name still updates it", async () => {
  importedBoard('Paged shop');
  const folder = path.join(home, 'paged-folder');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(state, 'manifest.json');
  const entries = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const tries = [
    ['join', '--name', 'Paged shop', '--dir', folder],
    ['join', '--name', 'paged-shop', '--port', String(pagePort)],
    ['join', '--name', 'Paged shop', '--cmd', JSON.stringify([process.execPath, '/x.mjs'])],
    ['page', 'Paged shop', '--port', String(pagePort)],
  ];
  const refused = async (words, forms) => {
    const before = fs.readFileSync(file, 'utf8');
    for (const args of forms) {
      const r = await cli(...args);
      assert.deepEqual([r.status, r.stderr, r.stdout], [2, `kickflip: ${words}\n`, ''], args.join(' '));
    }
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  };
  const board = '/paged-shop is a board; kickflip board paged-shop says how to open it';
  assert.equal(entries().sites['paged-shop'].owner?.session, undefined);
  await refused(board, tries);

  const m = entries();
  m.sites['paged-shop'].owner = { session: 's-paged' };
  fs.writeFileSync(file, JSON.stringify(m));
  await refused(board, tries.slice(0, 1));

  m.closed = { ...m.closed, 'paged-shop': m.sites['paged-shop'] };
  delete m.sites['paged-shop'];
  fs.writeFileSync(file, JSON.stringify(m));
  await refused('/paged-shop is closed; reopen it in Hub settings', tries.slice(0, 1));

  assert.equal((await cli('page', 'Own page', '--port', String(pagePort))).status, 0);
  const again = await cli('page', 'own-page', '--dir', folder);
  assert.equal(again.status, 0, again.stderr);
  const { title, dir, port } = entries().sites['own-page'];
  assert.deepEqual([title, dir, port], ['Own page', folder, undefined]);
});

// [One module calls the hub](../docs/adr/2026-12-31-0416-one-module-calls-the-hub.md)
test('kickflip join restarting a session while the hub restarts sends the exit again once the hub answers', async (t) => {
  const repo = gitRepo('restart-app');
  assert.equal((await cliIn(repo, ['join', '--name', 'Restart app'])).status, 0);
  const exits = [];
  const restarting = http.createServer((req, res) => {
    if (req.url === '/_hub/status.json') return res.end('{"sites":[]}');
    assert.deepEqual([req.method, req.url], ['POST', '/_hub/exit-orchestrator']);
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      exits.push(JSON.parse(body));
      if (exits.length === 1) return refuseRestarting(req, res);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"route":"restart-app"}');
    });
  });
  await new Promise((resolve) => restarting.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => restarting.close());
  const { port } = /** @type {import('node:net').AddressInfo} */ (restarting.address());
  // join asks before it restarts a session, so it runs as in a terminal, with the answer on its stdin.
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,process.stdin.isTTY=true;process.stdout.isTTY=true', path.join(ROOT, 'bin', 'kickflip.mjs'), 'join'],
    { cwd: repo, env: { ...env(), KICKFLIP_HUB_PORT: String(port), KICKFLIP_HUB_AGAIN_MS: '0' } });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdin.end('y\n');
  const status = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(status, 0, stderr);
  assert.match(stdout, /Stopped Restart app’s session/);
  assert.deepEqual(exits, [{ route: 'restart-app' }, { route: 'restart-app' }]);
});
