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
  assert.deepEqual(Object.keys(entry).sort(), ['created', 'port', 'title', 'updated']);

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
  assert.deepEqual([route.status, route.stderr], [2, 'kickflip: join takes no route: --name "<name>" gives the title and the route, as in kickflip join --name course\n']);
  assert.match((await cli('join', '--name', 'course', '--dir', folder, '--title', 'Sync')).stderr, /join takes no --title/);
  assert.equal((await cli('join', '--name', '!!', '--dir', folder)).status, 2);
  assert.equal((await cli('join', '--name', 'missing', '--dir', path.join(home, 'nope'))).status, 2);
});

test('--watch with --session is today\'s join: the starter kit, the owner, the watcher and the Needs you badge; a plain join refuses that route', async () => {
  assert.match((await cli('join', '--name', 'learn', '--watch')).stderr, /--watch needs --session/);
  const r = await cli('join', '--name', 'Learn', '--session', 's-learn', '--watch', '--port', String(learnPort));
  assert.equal(r.status, 0, r.stderr);
  const out = r.json();
  assert.equal(out.url, 'https://mac.tail.ts.net/learn/');
  assert.equal(out.createdFromStarter, true);
  assert.match(out.watcher, /wait-events\.mjs learn s-learn$/);
  assert.equal(out.runWatcher, "as a background Bash task (run_in_background), never with &: a detached copy takes events no one reads; relaunch it once this wake's events and waits are handled");
  assert.equal(out.brief, undefined, 'only a session the hub started fresh gets the brief');
  const entry = manifest().learn;
  assert.deepEqual([entry.owner.session, entry.watch, entry.cmd.at(-1)], ['s-learn', ['data/events.jsonl'], path.join(state, 'sites', 'learn', 'server.mjs')]);

  await hub.reconcile();
  await fileHolds(path.join(state, 'logs', 'learn.log'), /^site on /m);
  answers.add(learnPort);
  await hub.reconcile();
  assert.equal((await fetch(`${base}/learn/_claude/health`)).ok, true);
  fs.mkdirSync(path.join(state, 'sites', 'learn', 'data'), { recursive: true });
  fs.writeFileSync(path.join(state, 'sites', 'learn', 'data', 'needs.json'), JSON.stringify({ items: [{ kind: 'Question', text: 'Which?', url: '#q' }] }));
  assert.equal((await row('learn'))?.count, 1);

  assert.equal((await cli('join', '--name', 'learn', '--session', 's-learn', '--watch', 'data/a.jsonl,data/b.jsonl')).status, 0);
  assert.deepEqual([manifest().learn.watch, manifest().learn.title], [['data/a.jsonl', 'data/b.jsonl'], 'Learn']);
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
  for (const name of ['Idle-app', 'Idle!', '  ']) {
    const r = await cliIn(repo, ['join', '--name', name]);
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /A board name takes letters, digits and spaces/);
  }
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
  assert.deepEqual([call.cwd, call.argv[0], call.argv.at(-1)], [repo, '--bg', "/kickflip board 'My app'\nkickflip started this session, so skip doctor."]);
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
    ['T-1', 'chore(kickflip): test script for My app', 'todo', 'grilling', ['grill']],
    ['T-2', 'chore(kickflip): build script for My app', 'todo', 'grilling', ['grill']],
    ['T-3', 'chore(repo): write the CONTEXT.md glossary and the first ADR', 'todo', 'grilling', ['grill']],
  ]);
  assert.deepEqual(eventLog(path.join(state, 'sites', 'my-app')), [], 'no ask waits on triage');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(claudeConfig, '.claude.json'), 'utf8')), { theme: 'dark', projects: { [repo]: { hasTrustDialogAccepted: true } } });
  assert.equal(r.stdout, `Made My app at https://mac.tail.ts.net/my-app/, working in ${repo} (owner/my-app).\nIts session is starting in the background, and joins the board shortly.\n`);

  const rejoin = await cliIn(repo, ['join', '--name', 'My app', '--session', session]);
  assert.equal(rejoin.status, 0, rejoin.stderr);
  assert.deepEqual([manifest()['my-app'].local, manifest()['my-app'].github, manifest()['my-app'].owner.repo], [true, 'owner/my-app', repo]);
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

test('kickflip join in a repo with no origin makes a board with no GitHub repo and starts its session in the background; --hub is refused', async () => {
  const repo = gitRepo('second');
  const before = claudeCalls().length;
  const refused = await cliIn(repo, ['join', '--name', 'Second', '--hub']);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /kickflip attach <board>/);
  assert.equal(manifest().second, undefined);
  const r = await cliIn(repo, ['join', '--name', 'Second']);
  assert.equal(r.status, 0, r.stderr);
  const entry = manifest().second;
  assert.deepEqual(['hub' in entry, entry.local, entry.github, entry.branch, entry.owner.repo], [false, true, undefined, 'main', repo]);
  const [start, ...more] = claudeCalls().slice(before);
  assert.deepEqual([start.argv[0], start.cwd, more], ['--bg', repo, []]);
  assert.ok(start.argv.at(-1).startsWith("/kickflip board 'Second'\n"), start.argv.at(-1));
});

// docs/adr/2026-11-16-2000-board-settings-edits-the-boards-description.md
test('kickflip join --description records new-board and when, and a rejoin with the same text keeps the time', async () => {
  const repo = gitRepo('described');
  const first = await cliIn(home, ['join', '--name', 'Described', '--session', 's-described', '--description', 'Sells shoes']);
  assert.equal(first.status, 0, first.stderr);
  const { description, description_source: source, description_at: at } = manifest().described;
  assert.deepEqual([description, source, Number.isNaN(Date.parse(at))], ['Sells shoes', 'new-board', false]);
  const again = await cliIn(home, ['join', '--name', 'Described', '--session', 's-described', '--description', 'Sells shoes']);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(manifest().described.description_at, at);
});

// docs/adr/2026-11-17-2330-an-idle-orchestrator-restarts-fresh-once-its-prompt-cache-lapses.md
test('a join by the session the hub started fresh prints the board brief to read', async () => {
  fs.writeFileSync(path.join(state, 'fresh-state.json'), JSON.stringify({ briefed: { session: 's-briefed', at: new Date().toISOString() } }));
  const r = await cli('join', '--name', 'briefed', '--session', 's-briefed', '--watch');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json().brief, 'kickflip board --site briefed brief');
  fs.rmSync(path.join(state, 'fresh-state.json'));
});
