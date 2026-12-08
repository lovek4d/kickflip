import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

const home = fs.realpathSync(tempDir('new-board-'));
process.env.HOME = home;
process.env.CLAUDE_CONFIG_DIR = path.join(home, 'claude-config');
const claudeConfig = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR);
fs.writeFileSync(claudeConfig, '{}');
const shownConfig = '~/claude-config/.claude.json';
const config = () => JSON.parse(fs.readFileSync(claudeConfig, 'utf8'));
const trusted = (dir) => config().projects?.[dir]?.hasTrustDialogAccepted === true;
const { requestBoard, retryBoard, dismissBoard, clonePercent, settleStarts } = await import('./new-board.mjs');
const { repoService, repoPath, validateBranch, runRepo, githubGitArgv } = await import('./repos.mjs');
const { boardRepo, changeBoardRepo, githubFromOrigin } = await import('./board-repo.mjs');
const { MIGRATIONS, runMigrations } = await import('../board/migrations.mjs');
// The hub's board-github migration through the runner, as a starting hub runs it. → the lines it logged
const migrateBoardRepos = async ({ run }) => { const lines = []; await runMigrations('hub', { list: MIGRATIONS.filter((m) => m.id === 'board-github'), run, log: (l) => lines.push(l) }); return lines; };
const { startingBoards, STARTING_WAIT, BG_SETTINGS, STARTED_LINE } = await import('./sessions.mjs');
const { readAudit, boardAudit } = await import('../shared/audit.mjs');
const { mcpArgs } = await import('../shared/board-cli.mjs');
const { routeFromName, ROUTE_RE } = await import('./routes.mjs');
const { saveJSON, readManifest, listBoards, prsOf, linksOf, listenState, isBoardSite } = await import('./boards.mjs');
const { linearClient } = await import('../tickets/linear.mjs');
const { setOrchestratorModel } = await import('../shared/hub-settings.mjs');
const { fakeLinear, linearWorld } = await import('../shared/test-helpers.mjs');
const manifestFile = path.join(home, '.claude', 'kickflip', 'manifest.json');
const sessionsDir = path.join(home, '.claude', 'sessions');
fs.mkdirSync(sessionsDir, { recursive: true });
const base = path.join(home, '.repos');
const dir = path.join(home, 'hub-board');
const board = { dir, port: 0, cmd: [process.execPath, fileURLToPath(new URL('../board/server.mjs', import.meta.url))] };
const decoyDir = path.join(home, 'decoy-board');
const sites = { 'hub-orchestrator': { ...board, dir: decoyDir }, 'dev-hub': { ...board, hub: true } };
const noEvents = () => {
  for (const d of [dir, decoyDir]) assert.equal(fs.existsSync(path.join(d, 'data', 'events.jsonl')), false);
};
const live = () => new Map();
const input = (name, github = 'owner/project', branch = 'main') => ({ name, github, branch, purpose: 'Routes requests' });
const cloneCalls = [];
const repoRun = async (command, argv, options) => {
  assert.equal(command, 'git');
  if (argv.includes('fetch')) return { status: 0, stdout: '', stderr: '' };
  if (!argv.includes('clone')) return runRepo(command, argv);
  cloneCalls.push([command, argv]);
  assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
  const [url, dest] = argv.slice(-2);
  assert.deepEqual(argv, githubGitArgv(['clone', '--progress', url, dest]));
  for (const chunk of options.progressLines || []) options.onStderr(chunk);
  fs.mkdirSync(dest, { recursive: true });
  const init = await runRepo('git', ['-C', dest, 'init', '--quiet', '-b', 'main']);
  assert.equal(init.status, 0, init.stderr);
  const origin = await runRepo('git', ['-C', dest, 'remote', 'add', 'origin', url]);
  assert.equal(origin.status, 0, origin.stderr);
  return { status: 0, stdout: '', stderr: '' };
};
const repos = repoService({ base, run: repoRun });
const claude = (answer) => {
  const calls = [];
  const run = async (argv, { cwd }) => {
    calls.push({ argv, cwd });
    if (answer) return answer;
    const id = crypto.randomUUID();
    fs.writeFileSync(path.join(sessionsDir, `${id}.json`), JSON.stringify({ pid: 1, sessionId: id, jobId: id.slice(0, 8) }));
    return { status: 0, stdout: `backgrounded · ${id.slice(0, 8)} · board\n`, stderr: '' };
  };
  return { calls, run };
};

test('new repo requests clone before starting a session and store the board branch independently of the clone', async () => {
  saveJSON(manifestFile, { sites });
  const { calls, run: start } = claude();
  const trustedAtStart = [];
  const run = (argv, options) => { trustedAtStart.push(trusted(options.cwd)); return start(argv, options); };
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const service = repoService({ base, run: async (...args) => { await waiting; return repoRun(...args); } });
  const repo = path.join(base, 'owner', 'new-project');
  const others = { numStartups: 7, projects: { '/elsewhere': { allowedTools: ['Bash'] }, [repo]: { allowedTools: ['Read'] } } };
  fs.writeFileSync(claudeConfig, JSON.stringify(others));
  fs.chmodSync(claudeConfig, 0o640);
  const opens = [];
  const request = await requestBoard({ ...input("Bob's audit", 'owner/new-project', 'release/next'), purpose: 'Review $HOME changes' }, { run, live, repos: service, opened: () => opens.push([readManifest().sites['bob-s-audit']?.title, calls.length]) });
  const pending = readManifest().starting['bob-s-audit'];
  assert.deepEqual(pending, { title: "Bob's audit", purpose: 'Review $HOME changes', repo, github: 'owner/new-project', branch: 'release/next', tickets: null, phase: 'cloning', asked_at: pending.asked_at });
  assert.equal(startingBoards(readManifest(), Date.parse(pending.asked_at))[0].step, 'cloning');
  assert.equal(calls.length, 0);
  release();
  const started = await request.started;
  assert.deepEqual(opens, [["Bob's audit", 0]], 'the board opens once its clone is ready, before its orchestrator starts');
  assert.deepEqual(trustedAtStart, [true]);
  assert.deepEqual(config(), { numStartups: 7, projects: { '/elsewhere': { allowedTools: ['Bash'] }, [repo]: { allowedTools: ['Read'], hasTrustDialogAccepted: true } } });
  assert.equal(fs.statSync(claudeConfig).mode & 0o777, 0o640);
  assert.deepEqual(fs.readdirSync(process.env.CLAUDE_CONFIG_DIR), ['.claude.json']);
  assert.deepEqual(calls, [{ cwd: repo, argv: ['--bg', ...mcpArgs('bob-s-audit', 'orchestrator'), '--name', "Bob's audit", '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', 'opus',
    `/kickflip board 'Bob'\\''s audit'\n${STARTED_LINE}`] }], 'its description is on the board already');
  assert.equal(readManifest().starting, undefined, 'the board is the clone: its Starting row goes as it opens');
  assert.deepEqual(startingBoards(readManifest()), []);
  const site = readManifest().sites['bob-s-audit'];
  const siteDir = path.join(home, '.claude', 'kickflip', 'sites', 'bob-s-audit');
  assert.deepEqual(site, { dir: siteDir, port: site.port, cmd: site.cmd, watch: ['data/events.jsonl'], title: "Bob's audit",
    description: 'Review $HOME changes', description_source: 'new-board', description_at: site.created, github: 'owner/new-project', branch: 'release/next',
    owner: { repo, session: started.session, label: "Bob's audit", since: site.owner.since }, created: site.created, updated: site.owner.since });
  assert.ok(isBoardSite(site) && site.cmd.at(-1) === siteDir);
  assert.ok(site.owner.since >= site.created && site.created >= pending.asked_at);
  assert.ok(fs.existsSync(path.join(sessionsDir, `${started.session}.json`)));
  assert.ok(fs.existsSync(path.join(repo, '.git')));
  const items = JSON.parse(fs.readFileSync(path.join(siteDir, 'data', 'items.json'), 'utf8')).items;
  assert.ok(items.length > 0 && items.every((it) => it.lane === 'todo' && it.phase === 'grilling'), 'its onboarding tasks are filed in Todo');
  assert.equal(fs.existsSync(path.join(siteDir, 'data', 'events.jsonl')), false, 'and wait on no triage');
  noEvents();
  await assert.rejects(dismissBoard(request.route), { status: 400 });
});

test('concurrent boards share one clone without switching its branch and need no hub session', async () => {
  saveJSON(manifestFile, { sites: {} });
  const { calls, run } = claude();
  const before = cloneCalls.length;
  const requests = await Promise.all(['main', 'develop'].map((branch, i) => requestBoard(input(`Shared ${i}`, 'Owner/shared', branch), { run, live, repos })));
  await Promise.all(requests.map((r) => r.started));
  assert.equal(cloneCalls.length - before, 1);
  assert.deepEqual(calls.map((c) => c.cwd), [path.join(base, 'owner/shared'), path.join(base, 'owner/shared')]);
  assert.equal(calls[0].argv.at(-1), `/kickflip board 'Shared 0'\n${STARTED_LINE}`);
  assert.deepEqual(['shared-0', 'shared-1'].map((r) => readManifest().sites[r].branch), ['main', 'develop']);
  assert.notEqual(readManifest().sites['shared-0'].port, readManifest().sites['shared-1'].port, 'each board takes its own port');
  const another = await requestBoard(input('Shared again', 'owner/shared'), { run, live, repos });
  assert.ok((await another.started).session);
  assert.equal(cloneCalls.length - before, 1);
});

test("New board refuses a repo whose clone is a board's folder worked in place, as init --fork's Kickflip Hub checkout is, and clones nothing", async () => {
  const checkout = path.join(base, 'alice', 'kickflip');
  for (const manifest of [
    { sites: { 'kickflip-hub': { ...board, title: 'Kickflip Hub', local: true, github: 'alice/kickflip', owner: { repo: checkout } } } },
    { sites: {}, closed: { 'kickflip-hub': { site: { ...board, local: true, owner: { repo: checkout } } } } },
  ]) {
    saveJSON(manifestFile, manifest);
    const { calls, run } = claude();
    const before = cloneCalls.length;
    await assert.rejects(requestBoard(input('Kickflip', 'Alice/kickflip'), { run, live, repos }), { status: 409, message: 'Already /kickflip-hub’s repo.' });
    assert.deepEqual([cloneCalls.length - before, calls.length, readManifest().starting], [0, 0, undefined]);
  }
});

test("New board asks no model: its orchestrator starts on Hub settings' Orchestrators and records none", async () => {
  saveJSON(manifestFile, { sites: {} });
  const { calls, run } = claude();
  await setOrchestratorModel('sonnet', home);
  try {
    const board = await requestBoard(input('On hub default', 'owner/shared'), { run, live, repos });
    await board.started;
    assert.equal(calls[0].argv[calls[0].argv.indexOf('--model') + 1], 'sonnet');
    assert.equal('model' in readManifest().sites['on-hub-default'].owner, false);
    await assert.rejects(requestBoard({ ...input('Other model', 'owner/shared'), model: 'opus' }, { run, live, repos }), { status: 400, message: 'Send only name, github, remote or folder, branch, purpose and tickets.' });
    assert.equal(readManifest().starting?.['other-model'], undefined);
  } finally { await setOrchestratorModel('opus', home); }
});

test('failed clones leave no clone or temporary directory and never start claude', async () => {
  saveJSON(manifestFile, { sites: {} });
  const { calls, run } = claude();
  const service = repoService({ base, run: async (command, argv) => {
    const dest = argv.at(-1);
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'partial'), 'partial');
    return { status: 128, stdout: '', stderr: `Cloning into '${dest}'...\nremote: Repository not found.\nfatal: repository 'https://github.com/owner/failed.git/' not found\n\nPlease make sure you have the correct access rights\nand the repository exists.\n` };
  } });
  const r = await requestBoard(input('Failed clone', 'owner/failed'), { run, live, repos: service });
  assert.deepEqual(await r.started, { error: "fatal: repository 'https://github.com/owner/failed.git/' not found" });
  assert.deepEqual(calls, []);
  assert.equal(fs.existsSync(path.join(base, 'owner/failed')), false);
  assert.equal(fs.readdirSync(base).some((name) => name.startsWith('.clone-')), false);
  assert.deepEqual(startingBoards(readManifest()).map((s) => [s.step, s.failed, s.error]), [['cloning', true, "fatal: repository 'https://github.com/owner/failed.git/' not found"]], 'a failed clone keeps its row');
  assert.equal(readManifest().sites['failed-clone'], undefined, 'and opens no board');
  await dismissBoard(r.route);
  assert.equal(readManifest().starting, undefined);
});

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
test("a fresh clone's progress stays in hub memory as one percent, reaching the sidebar at most once a second, and its row goes as the board opens", async () => {
  saveJSON(manifestFile, { sites });
  const { run } = claude();
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const lines = ['Cloning into \'x\'...\n', 'remote: Counting objects:  50% (1/2)\r', 'Receiving objects:  10% (1/10)\r', 'Receiving objects:  5', '0% (5/10), 1.00 MiB | 2 MiB/s\r'];
  const service = repoService({ base, run: async (command, argv, options) => {
    if (argv.includes('clone')) { const r = repoRun(command, argv, { ...options, progressLines: lines }); await waiting; return r; }
    return repoRun(command, argv, options);
  } });
  const changes = [];
  const request = await requestBoard(input('Progress board', 'owner/progress'), { run, live, repos: service, changed: () => changes.push(clonePercent('progress-board')) });
  for (let i = 0; i < 200 && clonePercent('progress-board') === undefined; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  const asked = readManifest().starting['progress-board'].asked_at;
  assert.equal(clonePercent('progress-board'), 45);
  assert.deepEqual(changes, [9], 'the first percent goes out at once; the rest wait out the second');
  const [row] = startingBoards(readManifest(), Date.now(), clonePercent);
  assert.deepEqual([row.step, row.stepAt, row.percent], ['cloning', asked, 45]);
  assert.equal(startingBoards(readManifest(), Date.now())[0].percent, undefined);
  release();
  await request.started;
  assert.equal(clonePercent('progress-board'), undefined);
  assert.deepEqual(changes, [9, undefined]);
  assert.deepEqual(startingBoards(readManifest(), Date.now(), clonePercent), []);
  assert.equal(readManifest().sites['progress-board'].title, 'Progress board');
});

test("a claude that fails leaves its board open with no session, the first error line in the board's audit log, and reading not listening", async () => {
  const answers = [
    [{ status: 1, stdout: '', stderr: 'spawn claude ENOENT' }, /^claude --bg failed \(1\): spawn claude ENOENT$/],
    [{ status: 1, stdout: '', stderr: `Not signed in · run claude /login${'!'.repeat(400)}\nsecond line` }, /^claude --bg failed \(1\): Not signed in · run claude \/login!+…$/],
    [{ status: 0, stdout: 'nothing useful', stderr: '' }, /^claude --bg started a session but no session record names it yet/],
    [{ status: 1, stdout: '', stderr: '' }, /^claude exited 1 with no output; check `claude agents`$/],
  ];
  for (const [i, [answer, line]] of answers.entries()) {
    saveJSON(manifestFile, { sites });
    const { calls, run } = claude(answer);
    const { route, started } = await requestBoard(input(`Broken ${i}`), { run, live, repos });
    const { error } = await started;
    assert.equal(calls.length, 1);
    assert.match(error, line);
    assert.ok(error.length <= 200, error);
    assert.deepEqual([readManifest().starting, startingBoards(readManifest())], [undefined, []]);
    const site = readManifest().sites[route];
    assert.deepEqual(site.owner, { repo: path.join(base, 'owner/project') });
    assert.deepEqual(readAudit(boardAudit(site.dir)).map((e) => [e.call, e.result, e.reason]), [['session-start', 'failed', `New board opened the board but couldn't start its orchestrator: ${error}`]]);
    assert.equal(listenState({ ...site, route }, { running: new Map(), wakes: {} }), 'deaf');
    noEvents();
    await assert.rejects(dismissBoard(route), { status: 400 });
  }
});

// A repo service whose clones fail as a missing repo's do.
const failingClones = repoService({ base, run: async () => ({ status: 128, stdout: '', stderr: "fatal: repository 'https://github.com/owner/gone.git/' not found\n" }) });

test('Retry clones a failed clone again from its record and opens the board, and refuses a clone that is still running or a start that never came from New board', async () => {
  saveJSON(manifestFile, { sites });
  const repo = path.join(base, 'owner/retried');
  const tickets = { source: 'linear', workspace: 'acme', team: 'ENG', project: 'p1' };
  const keyFile = path.join(home, '.claude', 'kickflip', 'secrets.json');
  fs.writeFileSync(keyFile, JSON.stringify({ linear: { key: 'lin_api_test_key' } }));
  const working = claude();
  const first = await requestBoard({ ...input('Retry me', 'owner/retried'), purpose: 'Try it again', tickets }, { run: working.run, live, repos: failingClones });
  fs.rmSync(keyFile);
  assert.match((await first.started).error, /not found/);
  const failedAt = readManifest().starting['retry-me'].asked_at;
  const changes = [];
  const opens = [];
  const again = await retryBoard('retry-me', { run: working.run, live, repos, changed: () => changes.push('retry-me'), opened: () => opens.push('retry-me') });
  assert.equal(again.route, 'retry-me');
  const reset = readManifest().starting['retry-me'];
  assert.deepEqual(reset, { title: 'Retry me', purpose: 'Try it again', repo, github: 'owner/retried', branch: 'main', tickets, phase: 'cloning', asked_at: reset.asked_at });
  assert.ok(reset.asked_at >= failedAt);
  assert.equal(startingBoards(readManifest())[0].failed, false);
  await assert.rejects(retryBoard('retry-me', { run: working.run, live, repos }), { status: 400, message: 'Only a board that didn’t start can be retried.' });
  const { session } = await again.started;
  assert.deepEqual(opens, ['retry-me']);
  assert.equal(changes.at(-1), 'retry-me');
  assert.deepEqual(working.calls.map((c) => [c.cwd, c.argv.at(-1)]), [[repo, `/kickflip board 'Retry me'\n${STARTED_LINE}`]]);
  const site = readManifest().sites['retry-me'];
  assert.deepEqual([readManifest().starting, site.owner.session], [undefined, session]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(site.dir, 'board.json'), 'utf8')).tickets, tickets, 'the board has its tickets');
  await assert.rejects(retryBoard('retry-me', { run: working.run, live, repos }), { status: 400 }, 'an open board is no start');

  saveJSON(manifestFile, { sites, starting: { reserved: { session: 's-reserved', label: 'Reserved', since: new Date(Date.now() - STARTING_WAIT).toISOString(), repo } } });
  await assert.rejects(retryBoard('reserved', { run: working.run, live, repos }), { status: 400, message: /New board/ });
  await assert.rejects(retryBoard('missing', { run: working.run, live, repos }), { status: 400 });
  assert.equal(working.calls.length, 1);
  noEvents();
});

test('Retry clones into the current clone home and starts the session there, trusted, when the first attempt used another', async () => {
  saveJSON(manifestFile, { sites });
  const first = await requestBoard(input('Moved home', 'owner/moved'), { run: claude().run, live, repos: failingClones });
  assert.match((await first.started).error, /not found/);
  assert.equal(readManifest().starting['moved-home'].repo, path.join(base, 'owner/moved'));
  const moved = repoService({ base: path.join(home, 'moved-home', 'repos'), run: repoRun });
  const repo = path.join(moved.base, 'owner/moved');
  const working = claude();
  const again = await retryBoard('moved-home', { run: working.run, live, repos: moved });
  assert.equal(readManifest().starting['moved-home'].repo, repo);
  assert.ok((await again.started).session);
  assert.deepEqual(working.calls.map((call) => call.cwd), [repo]);
  assert.ok(trusted(repo));
  assert.equal(readManifest().sites['moved-home'].owner.repo, repo);
});

test("a clone Claude Code can't be told to trust starts no orchestrator, its board's audit log saying why, and its config is never made or replaced", async (t) => {
  const repo = path.join(base, 'owner/project');
  const rename = fs.renameSync;
  let overwrites = 0;
  const renames = t.mock.method(fs, 'renameSync', (from, to) => {
    const before = to === claudeConfig && overwrites > 0 ? fs.readFileSync(claudeConfig) : null;
    rename(from, to);
    if (before) { overwrites--; fs.writeFileSync(claudeConfig, before); }
  });
  const cases = [
    { text: null, error: `Couldn't trust this folder for Claude Code: ${shownConfig} doesn't exist; run claude once to make it` },
    { text: '{"projects": {', error: `Couldn't trust this folder for Claude Code: ${shownConfig} isn't valid JSON` },
    { text: '[]', error: `Couldn't trust this folder for Claude Code: ${shownConfig} isn't valid JSON` },
    { text: '{"theme":"dark"}', overwrites: 2, error: `Couldn't trust this folder for Claude Code: a running Claude session overwrote the trust mark in ${shownConfig}; retry` },
    { text: '{"theme":"dark"}', overwrites: 1 },
  ];
  for (const [i, c] of cases.entries()) {
    saveJSON(manifestFile, { sites });
    fs.rmSync(claudeConfig, { force: true });
    if (c.text !== null) fs.writeFileSync(claudeConfig, c.text);
    overwrites = c.overwrites || 0;
    renames.mock.resetCalls();
    const { calls, run } = claude();
    const { route, started } = await requestBoard(input(`Untrusted ${i}`), { run, live, repos });
    const outcome = await started;
    const configRenames = renames.mock.calls.filter((call) => call.arguments[1] === claudeConfig).length;
    if (c.error) {
      assert.deepEqual([outcome, calls.length], [{ error: c.error }, 0]);
      assert.match(readAudit(boardAudit(readManifest().sites[route].dir)).at(-1).reason, new RegExp(`${c.error.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
      assert.equal(fs.existsSync(claudeConfig) ? fs.readFileSync(claudeConfig, 'utf8') : null, c.text);
      assert.equal(configRenames, c.overwrites || 0);
    } else {
      assert.ok(outcome.session);
      assert.deepEqual([config(), configRenames, calls.length], [{ theme: 'dark', projects: { [repo]: { hasTrustDialogAccepted: true } } }, 2, 1]);
    }
    assert.deepEqual(fs.readdirSync(process.env.CLAUDE_CONFIG_DIR).filter((name) => name !== '.claude.json'), []);
  }
  fs.writeFileSync(claudeConfig, '{}');
});

test("a session that joins before the hub records it keeps its since and gains its label, and another session's join is kept", async () => {
  for (const [route, own] of [['quick', true], ['taken', false]]) {
    saveJSON(manifestFile, { sites });
    const id = crypto.randomUUID();
    const joinedAt = '2026-01-01T00:00:00.000Z';
    const joining = async () => {
      const m = readManifest();
      m.sites[route].owner = { session: own ? id : 'someone-else', since: joinedAt, label: '', repo: m.sites[route].owner.repo };
      saveJSON(manifestFile, m);
      fs.writeFileSync(path.join(sessionsDir, `${id}.json`), JSON.stringify({ pid: 1, sessionId: id, jobId: id.slice(0, 8) }));
      return { status: 0, stdout: `backgrounded · ${id.slice(0, 8)} · board\n`, stderr: '' };
    };
    const { started } = await requestBoard(input(route), { run: joining, live, repos });
    assert.equal((await started).session, id);
    const repo = path.join(base, 'owner/project');
    assert.deepEqual(readManifest().sites[route].owner, own ? { session: id, since: joinedAt, label: route, repo } : { session: 'someone-else', since: joinedAt, label: '', repo });
  }
});

test('invalid repo identities, branches, fields and reserved routes are refused before any command or write', async () => {
  const manifest = { sites: { 'hub-orchestrator': board, board }, starting: { pending: { since: new Date().toISOString() } } };
  saveJSON(manifestFile, manifest);
  const { calls, run } = claude();
  const before = cloneCalls.length;
  for (const change of [{ extra: true }, { name: '' }, { name: 'n'.repeat(61) }, { name: '!!!' }, { name: 'Board' }, { name: 'Pending' },
    { github: '../escape' }, { github: 'o/../../escape' }, { github: '/tmp/escape' }, { github: 'owner/repo;ls' }, { github: '-owner/repo' },
    { github: 'https://github.com/o/r' }, { github: 'o/.git' }, { github: null }, { repo: home },
    { branch: '-main' }, { branch: '../main' }, { branch: 'a.lock' }, { branch: 'a/.hidden' }, { branch: 'a@{b' }, { branch: 'a b' }, { branch: 'a\\b' }, { branch: null },
    { purpose: 'p'.repeat(241) }, { purpose: null }, { purpose: '' }, { purpose: '   ' }, { purpose: undefined }, { tickets: { source: 'internal', prefix: 'BAD1' } }, { tickets: { source: 'other' } }, { tickets: { source: 'linear', team: 'ENG' } },
    { tickets: { source: 'linear', workspace: 'acme', team: 'ENG', new_project: ' ' } }, { tickets: { source: 'linear', workspace: 'acme', team: 'eng', new_project: 'Board' } }]) {
    await assert.rejects(requestBoard({ ...input('New board'), ...change }, { run, live, repos }), { status: 400 });
  }
  assert.deepEqual(readManifest(), manifest);
  assert.deepEqual(calls, []);
  assert.equal(cloneCalls.length, before);
  noEvents();
  assert.equal(routeFromName('  Backend & Audit! '), 'backend-audit');
  assert.equal(routeFromName('N'.repeat(60)), 'n'.repeat(41));
  assert.equal(routeFromName('__proto__'), 'proto');
  assert.ok(ROUTE_RE.test(routeFromName('Backend audit')));
  assert.equal(validateBranch('release/next'), 'release/next');
  assert.equal(repoPath('org/.github', base), path.join(base, 'org/.github'));
  assert.equal(repoPath('org/-repo', base), path.join(base, 'org/-repo'));
});

test("a New board on Linear's New project… creates that project in its team on Start and keeps its id, unless the route is taken, and Linear is refused without Hub's key", async () => {
  saveJSON(manifestFile, { sites: { taken: board } });
  const { run } = claude();
  const world = linearWorld();
  const linear = linearClient(world.key, { fetch: fakeLinear(world).fetch });
  const tickets = { source: 'linear', workspace: 'acme', team: 'OPS', new_project: ' Fresh board ' };
  await assert.rejects(requestBoard({ ...input('Taken'), tickets }, { run, live, repos, linear }), { status: 400 });
  assert.deepEqual(world.teams[1].projects, []);
  const request = await requestBoard({ ...input('Fresh board'), tickets }, { run, live, repos, linear });
  await request.started;
  assert.deepEqual(world.teams[1].projects, [{ id: 'proj-101', name: 'Fresh board' }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(readManifest().sites['fresh-board'].dir, 'board.json'), 'utf8')).tickets,{ source: 'linear', workspace: 'acme', team: 'OPS', project: 'proj-101' });
  const before = readManifest();
  for (const asked of [tickets, { source: 'linear', workspace: 'acme', team: 'OPS', project: 'proj-101' }]) {
    await assert.rejects(requestBoard({ ...input('No key'), tickets: asked }, { run, live, repos }), { status: 400, message: 'Linear needs Hub’s Linear key; add it in Hub › Integrations › Linear first, or pick GitHub issues or None.' });
  }
  assert.deepEqual(readManifest(), before);
});

test('clone paths refuse symlink escapes through .repos, owner, repo and ancestors', async () => {
  const outside = path.join(home, 'outside');
  fs.mkdirSync(outside);
  for (const where of ['root', 'owner', 'repo', 'ancestor']) {
    const root = path.join(home, `escape-${where}`);
    let target = root;
    if (where === 'owner') { fs.mkdirSync(root); target = path.join(root, 'owner'); }
    if (where === 'repo') { fs.mkdirSync(path.join(root, 'owner'), { recursive: true }); target = path.join(root, 'owner/project'); }
    fs.symlinkSync(outside, target);
    const service = repoService({ base: where === 'ancestor' ? path.join(root, '.repos') : root, run: repoRun });
    assert.throws(() => service.path('owner/project'), /stay inside the clone folder; symlinks are refused/);
    await assert.rejects(service.ensure('owner/project'), /stay inside the clone folder; symlinks are refused/);
  }
  assert.throws(() => repoPath('owner/../../escape', base), { status: 400 });
});

test('repo discovery lists the user and all orgs, sorts pushes, caches commands and refreshes shared clone metadata', async () => {
  let at = 0;
  const calls = [];
  const repository = (nameWithOwner, pushedAt, isPrivate = false) => ({ nameWithOwner, pushedAt, isPrivate, defaultBranchRef: { name: 'trunk' }, description: 'A repo' });
  const service = repoService({ base, now: () => at, run: async (command, argv) => {
    calls.push([command, argv]);
    let value;
    if (argv[0] === 'auth') return { status: 0 };
    if (argv[1] === 'user') value = { login: 'owner' };
    else if (argv[1] === 'user/orgs') value = [[{ login: 'org' }], [{ login: 'other' }]];
    else if (argv[2] === 'owner') value = [repository('owner/shared', '2026-10-01', true)];
    else if (argv[2] === 'org') value = [repository('org/project', '2026-10-31')];
    else value = [repository('other/project', '2026-10-15')];
    return { status: 0, stdout: JSON.stringify(value) };
  } });
  const manifest = { sites: { first: { github: 'OWNER/SHARED', title: 'First board', owner: { repo: path.join(base, 'owner/shared') } }, legacy: { github: 'owner/shared', title: 'Legacy board', owner: { repo: '/legacy' } } } };
  const [list] = await Promise.all([service.list(manifest), service.list(manifest)]);
  assert.equal(list.signedIn, true);
  assert.deepEqual(list.repos.map((r) => r.github), ['org/project', 'other/project', 'owner/shared']);
  assert.deepEqual(list.repos[2].shared, [{ route: 'first', title: 'First board' }]);
  assert.deepEqual([list.repos[2].private, list.repos[2].cloned, list.repos[2].defaultBranch], [true, true, 'trunk']);
  assert.equal(calls.length, 6);
  assert.ok(calls.every(([command]) => command === 'gh'));
  assert.ok(calls.filter(([, args]) => args[0] === 'repo').every(([, args]) => args.includes('nameWithOwner,isPrivate,pushedAt,defaultBranchRef,description')));
  assert.deepEqual((await service.list()).repos[2].shared, []);
  assert.equal(calls.length, 6);
  at = 60_000;
  await service.list();
  assert.equal(calls.length, 12);
  await service.list({}, { fresh: true });
  assert.equal(calls.length, 18);
});

test('signed-out discovery runs no repo commands and can be checked again', async () => {
  const calls = [];
  const service = repoService({ base, run: async (...args) => { calls.push(args); return { status: 1 }; } });
  assert.deepEqual(await service.list(), { signedIn: false, repos: [] });
  assert.deepEqual(calls, [['gh', ['auth', 'status']]]);
  await service.list({}, { fresh: true });
  assert.equal(calls.length, 2);
});

test('branches come from paginated gh api with the actual default and reject bad repo names before commands', async () => {
  const calls = [];
  const service = repoService({ base, run: async (command, argv) => {
    calls.push([command, argv]);
    return { status: 0, stdout: JSON.stringify(argv.includes('--paginate') ? [[{ name: 'trunk' }], [{ name: 'release/next' }]] : { default_branch: 'trunk' }) };
  } });
  assert.deepEqual(await service.branches('owner/project'), { defaultBranch: 'trunk', branches: ['trunk', 'release/next'] });
  assert.deepEqual(calls, [['gh', ['api', 'repos/owner/project']], ['gh', ['api', 'repos/owner/project/branches?per_page=100', '--paginate', '--slurp']]]);
  await assert.rejects(service.branches('owner/../escape'), { status: 400 });
  assert.equal(calls.length, 2);
});

test('PR polling takes github ahead of a wave repo or the legacy default', () => {
  const waves = [{ slug: 'w', itemFile: { items: [{ id: 'A1', pr: 1 }] } }, { slug: 'x', itemFile: { repo: 'old/repo', items: [{ id: 'A2', pr: 2 }] } }];
  assert.deepEqual(prsOf(waves, 'new/project').map((p) => p.repo), ['new/project', 'new/project']);
  fs.mkdirSync(dir, { recursive: true });
  saveJSON(path.join(dir, 'board.json'), { items: 'items.json' });
  saveJSON(path.join(dir, 'items.json'), waves[1].itemFile);
  const registry = listBoards({ sites: { one: { ...board, github: 'new/project', branch: 'develop' } } });
  assert.deepEqual([registry[0].github, registry[0].branch, registry[0].prs[0].repo], ['new/project', 'develop', 'new/project']);
});

test("origin migration runs once, the hub board's included, preserves configured repos, ignores non-GitHub origins and records the default branch", async () => {
  saveJSON(manifestFile, { sites: { one: { ...board, owner: { repo: '/project' } }, local: { ...board, owner: { repo: '/local' } }, two: { ...board, github: 'kept/repo' },
    other: { ...board, dir: '/other' }, hub: { ...board, hub: true, owner: { repo: '/project' } } } });
  const calls = [];
  const run = async (command, argv) => {
    calls.push([command, argv]);
    if (argv[1] === '/other') return { status: 0, stdout: 'https://example.com/o/r.git' };
    if (argv.includes('refs/remotes/origin/HEAD')) return argv[1] === '/local' ? { status: 1, stdout: '' } : { status: 0, stdout: 'origin/trunk\n' };
    return { status: 0, stdout: argv.includes('symbolic-ref') ? 'develop\n' : 'git@github.com:Owner/Project.git\n' };
  };
  assert.deepEqual(await migrateBoardRepos({ run }), ['manifest: recorded GitHub repos for /one, /local, /hub']);
  assert.deepEqual(boardRepo('one'), { github: 'Owner/Project', branch: 'trunk', repo: '/project' });
  assert.deepEqual(boardRepo('local'), { github: 'Owner/Project', branch: 'develop', repo: '/local' });
  assert.deepEqual(boardRepo('hub'), { github: 'Owner/Project', branch: 'trunk', repo: '/project', hub: true });
  assert.equal(readManifest().sites.two.github, 'kept/repo');
  assert.equal(readManifest().sites.other.github, undefined);
  const count = calls.length;
  assert.deepEqual(await migrateBoardRepos({ run }), []);
  assert.equal(calls.length, count);
  assert.equal(githubFromOrigin('https://github.com/o/r.git'), 'o/r');
  assert.equal(githubFromOrigin('ssh://git@github.com/o/r.git'), 'o/r');
  assert.equal(githubFromOrigin('https://evilgithub.com/o/r.git'), null);
});

test('a branch change fetches the branch in the board’s clone and tells the board; a repo change, a missing board and a board on a folder are refused', async () => {
  saveJSON(manifestFile, { sites: { settings: { ...board, github: 'old/repo', branch: 'main', owner: { session: 's1', repo: '/old' } },
    hub: { ...board, hub: true, owner: { session: 's2', repo: '/session' } } } });
  const events = [];
  const event = async (board, kind, data) => { events.push([board.route, kind, data]); return 'e1'; };
  // The hub board works on its session's folder like any local board (docs/adr/2026-11-03-0313-boards-run-in-the-background-and-the-hub-board-in-tmux.md).
  assert.deepEqual(boardRepo('hub'), { github: '', branch: '', repo: '/session', local: true, hub: true });
  assert.equal(listBoards().find((b) => b.route === 'hub').github, undefined);
  const ensured = [];
  const fetching = { ensure: async (repo, branch) => { ensured.push([repo, branch]); return '/old'; } };
  const out = await changeBoardRepo('settings', { branch: 'develop' }, { repos: fetching, event });
  assert.deepEqual(out, { github: 'old/repo', branch: 'develop', repo: '/old', id: 'e1' });
  assert.deepEqual(ensured, [['old/repo', 'develop']]);
  assert.equal(readManifest().sites.settings.owner.session, 's1');
  assert.deepEqual(boardRepo('settings'), { github: 'old/repo', branch: 'develop', repo: '/old' });
  assert.deepEqual(events, [['settings', 'repo-changed', { branch: 'develop', repo: '/old', previous: { github: 'old/repo', branch: 'main', repo: '/old' } }]]);
  const manifest = readManifest();
  for (const input of [{ github: 'owner/other', branch: 'main' }, { remote: 'https://gitlab.com/o/r', branch: 'main' }, { branch: 'main', extra: 1 }, null, []]) {
    await assert.rejects(changeBoardRepo('settings', input, { repos: fetching, event }), { status: 400 });
  }
  await assert.rejects(changeBoardRepo('settings', { branch: '../escape' }, { repos: fetching, event }), { status: 400 });
  await assert.rejects(changeBoardRepo('hub', { branch: 'main' }, { repos: fetching, event }), { status: 409 });
  await assert.rejects(changeBoardRepo('missing', { branch: 'main' }, { repos: fetching, event }), { status: 404 });
  assert.deepEqual(readManifest(), manifest);
  assert.equal(ensured.length, 1);
  assert.equal(events.length, 1);
});

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
test("a New board's orchestrator boots behind the open board, which reads starting until a watcher has run, and its join keeps the board's site, repo, branch and onboarding", async () => {
  saveJSON(manifestFile, { sites });
  const clone = path.join(base, 'owner/project');
  const working = claude();
  const { started } = await requestBoard({ ...input('Opened', 'owner/project', 'develop'), tickets: { source: 'github' } }, { run: working.run, live, repos });
  const { session } = await started;
  const opened = { ...readManifest().sites.opened, route: 'opened' };
  const states = (running) => listenState(opened, { running, wakes: {}, ps: () => '' });
  assert.equal(states(new Map([[session, {}]])), 'starting', 'its session runs and no watcher has run yet');
  assert.equal(states(new Map()), 'asleep', 'a session that ended is woken as any board’s is');
  const items = () => JSON.parse(fs.readFileSync(path.join(opened.dir, 'data', 'items.json'), 'utf8')).items.map((it) => [it.id, it.lane]);
  const filed = items();

  const bin = fileURLToPath(new URL('../bin/kickflip.mjs', import.meta.url));
  const join = (args) => {
    const result = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', env: { ...process.env, KICKFLIP_HUB_PORT: '1' } });
    assert.equal(result.status, 0, result.stderr);
  };
  join(['board', 'Opened', '--session', session, '--repo', clone]);
  const site = readManifest().sites.opened;
  assert.deepEqual([site.dir, site.port, site.cmd], [opened.dir, opened.port, opened.cmd], 'the join keeps the open site, so the hub keeps its server running');
  assert.deepEqual([site.owner.session, site.owner.label, site.owner.since], [session, 'Opened', opened.owner.since]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(site.dir, 'board.json'), 'utf8')).tickets, { source: 'github' });
  assert.deepEqual(boardRepo('opened'), { github: 'owner/project', branch: 'develop', repo: clone });
  assert.deepEqual(items(), filed, 'the join files no onboarding again');
  fs.writeFileSync(path.join(site.dir, 'data', 'watcher.json'), JSON.stringify({ pid: 1, exited_at: '2026-01-01T00:00:00.000Z' }));
  assert.equal(states(new Map([[session, {}]])), 'deaf', 'a board whose watcher has run and stopped is not listening');
  join(['join', '--name', 'opened', '--session', session, '--port', String(site.port)]);
  assert.equal(readManifest().sites.opened.owner.repo, clone, 'rejoin keeps the session folder');
});

test('a New board on another git host reserves remote and no github, refuses GitHub issues, and its board has no GitHub link', async () => {
  saveJSON(manifestFile, { sites });
  const link = 'https://gitlab.com/acme/firmware.git';
  const clone = path.join(base, 'gitlab.com/acme/firmware');
  const ensured = [];
  const service = { base, path: (repo) => repoPath(repo, base), cloned: () => false, ensure: async (repo, branch) => { ensured.push([repo, branch]); fs.mkdirSync(path.join(clone, '.git'), { recursive: true }); return clone; } };
  const firmware = { name: 'Firmware', remote: link, branch: 'main', purpose: 'Firmware work' };
  await assert.rejects(requestBoard({ ...firmware, tickets: { source: 'github' } }, { run: claude().run, live, repos: service }), { status: 400, message: /GitHub issues need a repo on GitHub/ });
  await assert.rejects(requestBoard({ ...firmware, github: 'acme/firmware' }, { run: claude().run, live, repos: service }), { status: 400 });
  await assert.rejects(requestBoard({ ...firmware, remote: '/srv/git/firmware.git' }, { run: claude().run, live, repos: service }), { status: 400 });
  const request = await requestBoard(firmware, { run: claude().run, live, repos: service });
  const pending = readManifest().starting.firmware;
  assert.deepEqual([pending.remote, pending.github, pending.repo], [link, undefined, clone]);
  assert.ok((await request.started).session);
  assert.deepEqual(ensured, [[link, 'main']]);
  assert.deepEqual(boardRepo('firmware'),{ github: '', remote: link, branch: 'main', repo: clone });
  const firm = listBoards().find((b) => b.route === 'firmware');
  assert.equal(firm.remote, link);
  const links = linksOf(firm, { github: {}, fetches: {}, settings: { quiet: { start: '22:00', end: '08:00', hold: true } }, wakes: {}, devices: 0, listen: 'deaf', topics: {}, faults: {}, now: Date.now() });
  assert.deepEqual(links.map((l) => l.link), ['events', 'wakes', 'slack']);
});

test('a failed branch fetch keeps the prior manifest entry and emits no event', async () => {
  const manifest = { sites: { settings: { ...board, github: 'old/repo', branch: 'main', owner: { repo: '/old' } } } };
  saveJSON(manifestFile, manifest);
  let events = 0;
  const repos = repoService({ base, run: async () => ({ status: 1, stderr: 'No access to https://x-access-token:secret@github.com/old/repo.git' }) });
  await assert.rejects(changeBoardRepo('settings', { branch: 'main' }, { repos, event: async () => { events++; } }),
    (e) => e.message === 'No access to https://github.com/old/repo.git');
  assert.deepEqual(readManifest(), manifest);
  assert.equal(events, 0);
});

test('repo names ending in .lock have independent clone locks', async () => {
  const paths = await Promise.all(['owner/lock-test', 'owner/lock-test.lock'].map((github) => repos.ensure(github)));
  assert.equal(paths.length, 2);
  assert.ok(paths.every((repo) => fs.statSync(path.join(repo, '.git')).isDirectory()));
  assert.equal(await repos.ensure('owner/lock-test'), paths[0]);
});

test("a started record's row goes once its session joins, and the record is settled away once the board listens", async () => {
  const route = 'landing-board';
  const joinedAt = new Date(Date.now() - 5000).toISOString();
  const siteDir = path.join(home, 'landing-site');
  fs.mkdirSync(siteDir, { recursive: true });
  const record = { title: 'Landing board', repo: siteDir, github: 'owner/project', branch: 'main', tickets: { source: 'internal' }, asked_at: new Date().toISOString(), session: 'landing-session', since: joinedAt, joined_at: joinedAt };
  const joined = { sites: { [route]: { ...board, dir: siteDir, title: 'Landing board', owner: { session: 'landing-session', repo: siteDir, since: joinedAt } } }, starting: { [route]: record } };
  saveJSON(manifestFile, joined);
  assert.deepEqual(startingBoards(readManifest(), Date.parse(record.asked_at) + STARTING_WAIT), [], 'a joined board is a board, not a starting row');
  await assert.rejects(retryBoard(route), { status: 400 });
  await assert.rejects(dismissBoard(route), { status: 400 });
  assert.deepEqual(await settleStarts({ listening: () => false }), [], 'a board that is not listening keeps its record');
  assert.deepEqual(await settleStarts({ listening: (b) => b.route === route }), [route]);
  assert.equal(readManifest().starting, undefined);
});

