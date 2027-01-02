import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installLinks, installClaudeSettings, nodeBin, BOARD_CLI_RULE } from '../bin/install.mjs';
import { hubService } from '../shared/service.mjs';
import { MATTPOCOCK_SKILLS } from '../shared/skills.mjs';
import { fakePs, shAwaits, stallingPs, untilTestEnds } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { PACKAGE_DIRS } from '../shared/package-dirs.mjs';
import { readSettingLines } from '../shared/setting-audit.mjs';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = fs.realpathSync(tempDir('sessions-'));
process.env.HOME = home;
process.env.CLAUDE_CONFIG_DIR = path.join(home, 'claude-config');
// ps is the stand-in for the whole file, here and in every CLI it runs: each live record's process started at START.
const START = 'Thu Nov  5 00:00:00 2026';
const ps = stallingPs(home, { lstart: START, ppid: process.pid });
process.env.PATH = `${ps.bin}:${process.env.PATH}`;
const { BG_SETTINGS } = await import('../board/agents.mjs');
const { mcpArgs } = await import('../shared/board-cli.mjs');
// A board's orchestrator gets its board's MCP tools, through the hub on the port the CLI runs with (cli's env).
const tools = (route) => mcpArgs(route, 'orchestrator', 1);

const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const manifest = () => read(web('manifest.json'));
const boardCmd = (dir) => [process.execPath, path.join(SKILL, 'board', 'server.mjs'), dir];
const repo = path.join(home, 'repo');
const otherRepo = path.join(home, 'other');
fs.mkdirSync(repo, { recursive: true });
fs.mkdirSync(otherRepo, { recursive: true });

const fakeLog = path.join(home, 'claude-calls.jsonl');
const fakeClaude = path.join(home, 'bin', 'claude');
const agentsFile = path.join(home, 'agents.json');
const copyNext = path.join(home, 'copy-next');
const foregroundExit = path.join(home, 'foreground-exit');
process.env.KICKFLIP_CLAUDE = fakeClaude;
write(fakeClaude, `#!${process.execPath}
const fs = require('node:fs');
const { spawn, spawnSync } = require('node:child_process');
const argv = process.argv.slice(2);
if (argv[0] === 'agents') { let list = []; try { list = JSON.parse(fs.readFileSync(${JSON.stringify(agentsFile)}, 'utf8')); } catch {} console.log(JSON.stringify(list)); process.exit(0); }
if (!argv.includes('--bg')) {
  fs.appendFileSync(${JSON.stringify(fakeLog)}, JSON.stringify({ argv, cwd: process.cwd(), isolation: process.env.CLAUDE_BG_ISOLATION ?? null, claudecode: process.env.CLAUDECODE ?? null }) + '\\n');
  console.log('foreground stdin: ' + fs.readFileSync(0, 'utf8'));
  console.error('foreground stderr');
  process.exit(fs.existsSync(${JSON.stringify(foregroundExit)}) ? Number(fs.readFileSync(${JSON.stringify(foregroundExit)}, 'utf8')) : 0);
}
const resumed = argv.includes('--resume') ? argv[argv.indexOf('--resume') + 1] : null;
const copy = fs.existsSync(${JSON.stringify(copyNext)});
if (copy) fs.unlinkSync(${JSON.stringify(copyNext)});
const id = resumed && !copy ? resumed : require('node:crypto').randomUUID();
if (id !== resumed) fs.writeFileSync(${JSON.stringify(path.join(home, '.claude', 'sessions'))} + '/fake-' + id + '.json', JSON.stringify({ pid: spawnSync('true').pid, sessionId: id, jobId: id.slice(0, 8), kind: 'bg' }));
fs.appendFileSync(${JSON.stringify(fakeLog)}, JSON.stringify({ argv, id, cwd: process.cwd(), isolation: process.env.CLAUDE_BG_ISOLATION, claudecode: process.env.CLAUDECODE ?? null }) + '\\n');
const lingering = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'inherit', detached: true });
fs.appendFileSync(${JSON.stringify(fakeLog)} + '.pids', lingering.pid + '\\n');
lingering.unref();
if (resumed && id !== resumed) console.log('note: background session ' + resumed.slice(0, 8) + ' keeps its own saved options, so the flags you passed started a copy as ' + id.slice(0, 8) + '.');
console.log('backgrounded · ' + id.slice(0, 8) + ' · board');
console.log('  claude attach ' + id.slice(0, 8) + '    open in this terminal');
`);
fs.chmodSync(fakeClaude, 0o755);
fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
const calls = () => { try { return fs.readFileSync(fakeLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

const sleepers = [];
const liveRecord = (sessionId, cwd, kind = 'interactive') => {
  const c = spawn(process.execPath, ['-e', untilTestEnds()], { stdio: 'ignore' });
  sleepers.push(c);
  write(path.join(home, '.claude', 'sessions', `${c.pid}.json`), { pid: c.pid, sessionId, cwd, procStart: START, kind });
  return c;
};

const node = (argv, /** @type {{cwd?: string, input?: string, env?: Record<string, string>}} */ { cwd = repo, input = '', env = {} } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, argv, {
    cwd, env: { ...process.env, HOME: home, KICKFLIP_CLAUDE: fakeClaude, KICKFLIP_HUB_PORT: '1', KICKFLIP_CLAUDE_SETTLE_MS: '0', KICKFLIP_INSTALL_POLL_MS: '0', CLAUDECODE: '1', ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdin.end(input);
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});
const cli = (args, /** @type {any} */ { entry = SKILL, preload, ...options } = {}) => node([...(preload ? ['--import', preload] : []), path.join(entry, 'bin', 'kickflip.mjs'), ...args], options);
const json = (r) => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };

// The start and resume the hub, attach and join run (orchestrate is the whole start flow, startOrchestrator): the
// functions, in a process with cli's folder and environment, which exits as the CLI does on a refusal.
const SESSION_CALL = `
import { pathToFileURL } from 'node:url';
const [entry, what, route, options] = process.argv.slice(1);
const sessions = await import(pathToFileURL(entry + '/hub/sessions.mjs'));
const { readManifest } = await import(pathToFileURL(entry + '/hub/boards.mjs'));
try {
  console.log(JSON.stringify(what === 'resume' ? await sessions.resumeSession(route)
    : what === 'orchestrate' ? await sessions.startOrchestrator(route)
    : await sessions.withSessionLock(route, () => sessions.startSession(route, { manifest: readManifest(), ...JSON.parse(options) }))));
} catch (e) {
  if (!(e instanceof sessions.SessionError)) throw e;
  console.error('kickflip: ' + e.message);
  process.exit(e.reason === 'live' ? 3 : 1);
}`;
const runSession = (what, route, options = {}, { entry = SKILL } = {}) => node(['--input-type=module', '-e', SESSION_CALL, entry, what, route, JSON.stringify(options)]);
// Records a started session as the route's owner, or under starting while it has no site.
const owns = (route, r) => {
  const m = manifest();
  const owner = { session: r.session, label: r.name, since: new Date().toISOString(), repo: r.repo };
  if (Object.hasOwn(m.sites, route)) m.sites[route].owner = owner;
  else m.starting = { ...m.starting, [route]: { ...(Object.hasOwn(m.starting ?? {}, route) ? m.starting[route] : {}), ...owner } };
  write(web('manifest.json'), m);
};

after(() => {
  for (const c of sleepers) c.kill();
  try { for (const pid of fs.readFileSync(fakeLog + '.pids', 'utf8').trim().split('\n')) { try { process.kill(Number(pid)); } catch {} } } catch {}
  fs.rmSync(home, { recursive: true, force: true });
});

// The doctor lists the running clone's own .repos folder, so it runs from a copy of the code without it: the report
// then doesn't depend on which board clones the machine's checkout holds.
let doctorRoot;
function doctorClone() {
  if (!doctorRoot) {
    doctorRoot = path.join(home, 'doctor-clone');
    for (const dir of PACKAGE_DIRS) fs.cpSync(path.join(SKILL, dir), path.join(doctorRoot, dir), { recursive: true, filter: (file) => !file.endsWith('.test.mjs') });
  }
  return doctorRoot;
}

// terminal: the CLI reads its stdin and stdout as a terminal, so it asks what it would ask a person.
function doctorCLI(name, { healthy = false, installed = false, terminal = false } = {}) {
  const scratch = path.join(home, name);
  fs.mkdirSync(scratch);
  const log = path.join(scratch, 'commands.jsonl');
  const port = 19460;
  if (installed) {
    installLinks({ home: scratch, cloneRoot: doctorClone() });
    installClaudeSettings({ home: scratch });
    write(hubService({ home: scratch }).file, 'service');
  }
  const tailscale = path.join(scratch, 'doctor-bin', 'tailscale');
  if (healthy) {
    // doctor finds tailscale on PATH (../shared/tailscale.mjs); the patched commands below answer for it.
    write(tailscale, '#!/bin/sh\nexit 1\n');
    fs.chmodSync(tailscale, 0o755);
    write(path.join(scratch, '.codex', 'auth.json'), '{}');
    write(path.join(scratch, 'doctor-bin', 'codex'), '#!/bin/sh\nexit 1\n');
    fs.chmodSync(path.join(scratch, 'doctor-bin', 'codex'), 0o755);
    for (const name of MATTPOCOCK_SKILLS) write(path.join(scratch, '.claude', 'skills', name, 'SKILL.md'), `# ${name}\n`);
    // A healthy hub here has the tailnet on, so doctor checks Tailscale and --fix maps / (../shared/tailnet.mjs).
    write(path.join(scratch, '.claude', 'kickflip', 'settings.json'), JSON.stringify({ tailnet: true }));
    // ...and a Claude Code settings.json that allows the board CLI, which doctor's rule item reads.
    const claudeSettings = path.join(scratch, '.claude', 'settings.json');
    const existing = fs.existsSync(claudeSettings) ? JSON.parse(fs.readFileSync(claudeSettings, 'utf8')) : {};
    write(claudeSettings, JSON.stringify({ ...existing, permissions: { ...existing.permissions, allow: [...(existing.permissions?.allow ?? []), BOARD_CLI_RULE] } }));
  }
  const source = `
    import fs from 'node:fs';
    import cp from 'node:child_process';
    import os from 'node:os';
    import { syncBuiltinESMExports } from 'node:module';
    import { promisify } from 'node:util';
    if (${terminal}) process.stdin.isTTY = process.stdout.isTTY = true;
    let bootedOut = false;
    cp.spawnSync = (bin, args, options) => {
      const command = bin === ${JSON.stringify(tailscale)} ? 'tailscale' : bin;
      // On macOS kickflip reaches brew's daemon as tailscale --socket <path> <args> (../shared/tailscale.mjs).
      const argv = command === 'tailscale' && args[0] === '--socket' ? args.slice(2) : args;
      fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([command, ...argv]) + '\\n');
      if (!['git', 'node', 'gh', 'claude', 'tailscale', 'fzf',...(process.platform === 'darwin' ? ['launchctl'] : ['systemctl', 'loginctl'])].includes(command)) throw new Error('unexpected command: ' + command);
      if (!${healthy}) return { status: 1, stdout: '', stderr: 'unavailable' };
      let stdout = { node: 'v24.0.0', claude: '2.1.319 (Claude Code)' }[command] ?? command + ' version';
      if (command === 'launchctl') stdout = 'state = running';
      // A booted-out login item is gone from launchd until bootstrap loads it again (install polls for that).
      if (command === 'launchctl' && argv[0] === 'bootout') bootedOut = true;
      if (command === 'launchctl' && argv[0] === 'bootstrap') bootedOut = false;
      if (command === 'launchctl' && argv[0] === 'print' && bootedOut) return { status: 113, stdout: '', stderr: 'not found' };
      if (command === 'systemctl' && argv.join(' ') === '--user is-active kickflip-hub.service') stdout = 'active';
      if (command === 'loginctl' && argv.join(' ') === 'show-user ' + process.getuid() + ' --property=Linger') stdout = 'Linger=yes';
      if (command === 'tailscale' && argv[0] === 'status') stdout = JSON.stringify({ BackendState: 'Running', Self: { ID: 'n-doctor', HostName: 'doctor-host' } });
      if (command === 'tailscale' && argv.join(' ') === 'debug prefs') stdout = JSON.stringify({ OperatorUser: os.userInfo().username });
      if (command === 'tailscale' && argv[0] === 'serve' && argv[1] === 'status') stdout = JSON.stringify({ Web: { host: { Handlers: { '/': { Proxy: 'http://127.0.0.1:${port}' } } } } });
      return { status: 0, stdout, stderr: '' };
    };
    // Tailscale is run in the background, by the same answers.
    const { execFile } = cp;
    cp.execFile = Object.assign((bin, args, options, done) => (bin === ${JSON.stringify(tailscale)} ? done(null, cp.spawnSync(bin, args).stdout, '') : execFile(bin, args, options, done)),
      { [promisify.custom]: execFile[promisify.custom] });
    syncBuiltinESMExports();
    globalThis.fetch = async (url) => {
      if (url !== 'http://127.0.0.1:${port}/_hub/status.json') throw new Error('unexpected URL: ' + url);
      return Response.json({ sites: [] }, { status: ${healthy ? 200 : 500} });
    };
  `;
  return {
    scratch,
    calls: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [],
    run: (...args) => cli(args, { entry: doctorClone(), env: { HOME: scratch, PATH: path.join(scratch, 'doctor-bin'), KICKFLIP_TAILSCALE: '', KICKFLIP_HUB_PORT: String(port), KICKFLIP_CLAUDE: 'claude' }, preload: 'data:text/javascript,' + encodeURIComponent(source) }),
  };
}

test('doctor CLI reports healthy setup as text and JSON with exit 0', async () => {
  const fixture = doctorCLI('doctor-ok', { healthy: true, installed: true });
  const report = await fixture.run('doctor');
  assert.equal(report.status, 0, report.stderr);
  assert.ok(report.stdout.trim().split('\n').every((line) => process.platform === 'darwin' ? line.startsWith('ok ') : /^(?:ok |note +macOS-only parts: )/.test(line)));
  const result = json(await fixture.run('doctor', '--json'));
  assert.ok(result.items.length > 0);
  assert.ok(result.items.every((item) => item.state === (process.platform !== 'darwin' && item.item === 'macOS-only parts' ? 'note' : 'ok')));
  if (process.platform === 'linux') assert.equal(result.items.find((item) => item.item === 'macOS-only parts').state, 'note');
  assert.equal(fixture.calls().filter((call) => call[0] === 'gh' && call[1] === 'auth' && call[2] === 'status').length, 2);
});

test('doctor CLI exits 1 on a broken HOME and prints commands', async () => {
  const fixture = doctorCLI('doctor-broken');
  const report = await fixture.run('doctor');
  assert.equal(report.status, 1, report.stderr);
  assert.match(report.stdout, /^yours +gh signed in: needs gh\n +→ gh auth login$/m);
  assert.doesNotMatch(report.stdout, /tmux/, 'no session runs in it');
  assert.match(report.stdout, /^optional +fzf: not installed/m, 'a picker is optional, never yours to fix');
  assert.match(report.stdout, /^fixable +kickflip skill link: missing -> .*\n +→ kickflip doctor --fix$/m);
  const structured = await fixture.run('doctor', '--json');
  assert.equal(structured.status, 1);
  assert.ok(JSON.parse(structured.stdout).items.some((item) => item.state === 'yours'));
  assert.equal(fs.existsSync(path.join(fixture.scratch, '.claude', 'kickflip')), false);
  assert.equal(fs.existsSync(path.join(fixture.scratch, '.claude', 'settings.json')), false);
});

test('doctor --fix and init CLI run the same setup once and finish with a JSON report', async () => {
  for (const [name, args] of [['doctor-fix', ['doctor', '--fix']], ['doctor-init', ['init']]]) {
    const fixture = doctorCLI(name, { healthy: true });
    const result = await fixture.run(...args, '--json');
    assert.equal(result.status, 0, result.stderr);
    const { items } = JSON.parse(result.stdout);
    assert.ok(items.every((item) => item.state === (process.platform !== 'darwin' && item.item === 'macOS-only parts' ? 'note' : 'ok')));
    if (process.platform === 'linux') assert.equal(items.find((item) => item.item === 'macOS-only parts').state, 'note');
    const calls = fixture.calls();
    assert.equal(calls.filter((call) => process.platform === 'darwin' ? call[0] === 'launchctl' && call[1] === 'bootstrap' : call.join(' ') === 'systemctl --user restart kickflip-hub.service').length, 1);
    assert.equal(calls.filter(([command, sub, flag]) => command === 'tailscale' && sub === 'serve' && flag === '--bg').length, 1);
    assert.ok(fs.existsSync(path.join(fixture.scratch, '.claude', 'settings.json')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(fixture.scratch, '.claude', 'kickflip', 'settings.json'), 'utf8')).tailscale.node, 'n-doctor');
  }
});

// [Setup prepares an empty hub](../docs/adr/2026-12-30-2230-setup-prepares-an-empty-hub.md)
test("init in a terminal prepares an empty hub: no board, no clone, no GitHub call past doctor's checks and no question, whatever install choice an older init recorded", async () => {
  const ran = (fixture) => fixture.calls().filter(([command]) => ['gh', 'git', 'npm'].includes(command)).map((call) => call.join(' '));
  const doctor = doctorCLI('init-empty-doctor', { healthy: true });
  await doctor.run('doctor');
  const checks = ran(doctor);
  for (const install of [undefined, 'base', 'fork']) {
    const fixture = doctorCLI(`init-empty-${install}`, { healthy: true, terminal: true });
    const settings = path.join(fixture.scratch, '.claude', 'kickflip', 'settings.json');
    if (install) write(settings, { ...read(settings), install });
    const result = await fixture.run('init');
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /\(y\/n\)/i);
    const file = path.join(fixture.scratch, '.claude', 'kickflip', 'manifest.json');
    const { sites = {}, starting = {}, closed = {} } = fs.existsSync(file) ? read(file) : {};
    assert.deepEqual({ sites, starting, closed }, { sites: {}, starting: {}, closed: {} });
    assert.equal(fs.existsSync(path.join(fixture.scratch, '.claude', 'kickflip', 'repos')), false);
    assert.deepEqual(ran(fixture).filter((call) => !checks.includes(call)), []);
    assert.equal(read(settings).install, install, 'the key an older init wrote is left alone');
  }
});

// runDoctor's dry run is install.test.mjs's; this checks the CLI passes --dry-run through init, doctor --fix's first-run name.
test('init --dry-run CLI writes no setup and invokes no service', async () => {
  const fixture = doctorCLI('init-dry', { healthy: true });
  fs.rmSync(path.join(fixture.scratch, '.claude', 'kickflip', 'settings.json'));
  fs.rmSync(path.join(fixture.scratch, '.claude', 'settings.json'));
  const result = await fixture.run('init', '--dry-run');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /would leave the tailnet alone: it is off/);
  // The prereq check reads (it asks launchctl print and mdfind); nothing starts a service or maps tailscale.
  assert.deepEqual(fixture.calls().filter(([command, sub]) => (command === 'launchctl' && sub !== 'print') || command === 'systemctl' && sub !== '--user' || command === 'tailscale' && sub === 'serve'), []);
  for (const written of ['Library', '.config', path.join('.claude', 'settings.json'), path.join('.claude', 'statusline.sh'), path.join('.claude', 'skills', 'kickflip'), path.join('.claude', 'skills', 'kickflip-hooks'), path.join('.claude', 'skills', 'kickflip-orchestrator'),path.join('.claude', 'kickflip', 'settings.json')]) {
    assert.equal(fs.existsSync(path.join(fixture.scratch, written)), false, written);
  }
});

test('join records the session and its folder: --repo, else the live session\'s cwd, else the recorded one, else where join ran; a rejoin, or a --force takeover, keeps the label and folder it leaves out', async () => {
  json(await cli(['join', '--name', 'notes', '--session', 's-notes', '--label', 'Notes']));
  assert.deepEqual(manifest().sites.notes.owner, { ...manifest().sites.notes.owner, session: 's-notes', label: 'Notes', repo });
  json(await cli(['join', '--name', 'notes', '--session', 's-notes', '--repo', otherRepo]));
  assert.deepEqual([manifest().sites.notes.owner.repo, manifest().sites.notes.owner.label], [otherRepo, 'Notes']);
  liveRecord('s-notes', path.join(repo, 'apps'));
  json(await cli(['join', '--name', 'notes', '--session', 's-notes']));
  assert.equal(manifest().sites.notes.owner.repo, path.join(repo, 'apps'));
  const owner = () => { const o = manifest().sites.notes.owner; return [o.session, o.label, o.repo]; };
  json(await cli(['join', '--name', 'notes', '--session', 's-notes-2', '--force'], { cwd: otherRepo }));
  assert.deepEqual(owner(), ['s-notes-2', 'Notes', path.join(repo, 'apps')]);
  json(await cli(['join', '--name', 'notes', '--session', 's-notes-2'], { cwd: otherRepo }));
  assert.deepEqual(owner(), ['s-notes-2', 'Notes', path.join(repo, 'apps')]);
});

// docs/adr/2026-12-25-1334-two-slim-skills-one-for-any-session-and-one-for-orchestrators.md: an npm update runs no init,
// so a start and a resume each make the orchestrators' skill link the update brought no install step for.
const skillLink = () => path.join(home, '.claude', 'skills', 'kickflip-orchestrator');
const orchestratorSkill = () => path.join(home, '.claude', 'skills', 'kickflip', 'skills', 'kickflip-orchestrator');

test('a start runs claude --bg in the folder, in auto mode with isolation off', async () => {
  json(await cli(['join', '--name', 'Shop', '--session', 's-old', '--repo', repo]));
  assert.equal(fs.lstatSync(skillLink(), { throwIfNoEntry: false }), undefined);
  const r = json(await runSession('start', 'shop'));
  assert.equal(fs.readlinkSync(skillLink()), orchestratorSkill());
  const [call] = calls();
  const { id } = call;
  assert.deepEqual(call.argv.slice(0, -1), ['--bg', ...tools('shop'), '--name', 'Shop', '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', 'opus']);
  assert.match(call.argv.at(-1), /^\/kickflip-orchestrator 'Shop'\n/);
  const settings = JSON.parse(BG_SETTINGS);
  assert.deepEqual(Object.keys(settings), ['worktree', 'env', 'permissions', 'hooks']);
  // docs/adr/2026-12-22-1055-an-orchestrators-command-goes-to-the-background-at-15-seconds.md
  assert.deepEqual(settings.env, { BASH_DEFAULT_TIMEOUT_MS: '15000', BASH_MAX_TIMEOUT_MS: '15000' });
  assert.deepEqual([settings.worktree, settings.permissions, Object.keys(settings.hooks)], [{ bgIsolation: 'none' }, { denyInsteadOfPrompting: true, allow: ['Bash(kickflip doctor)'], deny: ['Workflow'] }, ['PreToolUse', 'PermissionDenied', 'Stop']]);
  const [{ matcher: deniedMatcher, hooks: [denied, ...moreDenied] }] = settings.hooks.PermissionDenied;
  assert.deepEqual([deniedMatcher, denied.type, moreDenied], ['*', 'command', []]);
  assert.equal(denied.command, `"${nodeBin()}" "${path.join(SKILL, 'hub', 'permission-denied-hook.mjs')}"`);
  assert.deepEqual([call.cwd, call.isolation, call.claudecode], [repo, 'none', null]);
  assert.deepEqual([r.session, r.confirmed, r.repo, r.argv], [id, true, repo, [fakeClaude, ...call.argv]]);
  owns('shop', r);
});

test('a session started for a route with no site waits in starting until it joins', async () => {
  const before = calls().length;
  const pending = { title: 'Fresh board', repo: otherRepo, asked_at: new Date().toISOString() };
  const m = manifest();
  m.starting = { ...m.starting, fresh: pending };
  write(web('manifest.json'), m);
  const r = json(await runSession('start', 'fresh', { repo: otherRepo, first: '/teach it' }));
  const call = calls()[before];
  assert.deepEqual([call.argv.at(-1), call.cwd, call.argv[call.argv.indexOf('--model') + 1]], ['/teach it', otherRepo, 'opus']);
  assert.equal(call.argv[call.argv.indexOf('--name') + 1], pending.title);
  owns('fresh', r);
  assert.equal(manifest().sites.fresh, undefined);
  assert.match((await cli(['sessions'])).stdout, new RegExp(`^/fresh  ${r.session}  not live  ${otherRepo}  \\(starting: not joined yet\\)$`, 'm'));
  json(await cli(['join', '--name', 'fresh', '--session', r.session], { cwd: otherRepo }));
  assert.deepEqual([manifest().sites.fresh.owner.session, manifest().sites.fresh.owner.repo, Boolean(manifest().starting.fresh.joined_at)], [r.session, otherRepo, true]);
});

test("start trusts a clone the hub made under its realpath before claude --bg, so a board that didn't start starts on a retry, and trusts no other folder", async (t) => {
  const copy = path.join(home, 'installed kickflip');
  for (const dir of PACKAGE_DIRS) fs.cpSync(path.join(SKILL, dir), path.join(copy, dir), { recursive: true, filter: (file) => !file.endsWith('.test.mjs') });
  const clone = web('repos', 'acme', 'tooling');
  fs.mkdirSync(path.join(clone, '.git'), { recursive: true });
  const link = path.join(home, 'tooling link');
  fs.symlinkSync(clone, link);
  const configFile = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
  write(configFile, { theme: 'dark', projects: { [otherRepo]: { allowedTools: ['Read'] } } });
  const saved = manifest();
  t.after(() => write(web('manifest.json'), saved));
  const m = manifest();
  m.starting = { ...m.starting, tooling: { title: 'Tooling', repo: clone, error: 'claude --bg failed (1): Workspace not trusted.', asked_at: new Date().toISOString() } };
  write(web('manifest.json'), m);
  const before = calls().length;
  const r = json(await runSession('start', 'tooling', { repo: link }, { entry: copy }));
  assert.deepEqual([calls().length, calls()[before].cwd], [before + 1, clone]);
  assert.ok(r.session);
  assert.deepEqual(read(configFile), { theme: 'dark', projects: { [otherRepo]: { allowedTools: ['Read'] }, [clone]: { hasTrustDialogAccepted: true } } });
  const text = fs.readFileSync(configFile, 'utf8');
  for (const folder of [otherRepo, web('repos', 'acme')]) json(await runSession('start', `plain-${path.basename(folder)}`, { repo: folder }, { entry: copy }));
  assert.equal(fs.readFileSync(configFile, 'utf8'), text);
});

test('a resume runs claude --resume <id> --bg in the recorded folder, and a start and a resume refuse a live session', async () => {
  const { session: id } = manifest().sites.shop.owner;
  const before = calls().length;
  fs.unlinkSync(skillLink());
  const r = json(await runSession('resume', 'shop'));
  const call = calls()[before];
  assert.deepEqual(call.argv.slice(0, -1), ['--resume', id, '--bg', ...tools('shop'), '--name', 'Shop', '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', 'opus']);
  assert.ok(call.argv.at(-1).startsWith("/kickflip-orchestrator 'Shop'\n"));
  assert.equal(fs.readlinkSync(skillLink()), orchestratorSkill());
  assert.ok(call.argv.at(-1).endsWith(`wait-events.mjs shop "$CLAUDE_CODE_SESSION_ID", then go on with what its events ask.`), call.argv.at(-1));
  assert.deepEqual([call.cwd, r.session, r.repo], [repo, id, repo]);
  liveRecord(id, repo);
  const refusals = [await runSession('resume', 'shop'), await runSession('start', 'shop')];
  assert.deepEqual(refusals.map((x) => x.status), [3, 3]);
  assert.match(refusals[0].stderr, /is live \(in a terminal, pid \d+\)/);
  assert.equal(calls().length, before + 1);
  const none = await runSession('resume', 'nowhere');
  assert.deepEqual([none.status, none.stderr.trim()], [1, 'kickflip: /nowhere has no recorded session']);
});

test('sessions prints one line per board: route, session, live or not, folder', async () => {
  write(path.join(home, 'boards', 'b1', 'board.json'), { title: 'B1' });
  write(path.join(home, 'boards', 'b2', 'board.json'), { title: 'B2' });
  const m = manifest();
  m.sites.b1 = { dir: path.join(home, 'boards', 'b1'), port: 1, cmd: boardCmd(path.join(home, 'boards', 'b1')), owner: { session: 's-b1', repo } };
  m.sites.b2 = { dir: path.join(home, 'boards', 'b2'), port: 2, cmd: boardCmd(path.join(home, 'boards', 'b2')) };
  write(web('manifest.json'), m);
  liveRecord('s-b1', repo);
  assert.deepEqual((await cli(['sessions'])).stdout.trim().split('\n'), [`/b1  s-b1  live (terminal)  ${repo}`, '/b2  no session  not live  no folder']);
  assert.deepEqual(json(await cli(['sessions', '--json']))[1], { route: 'b2', session: null, live: null, repo: null, starting: false });
});

test('resume wakes a background session in place with no flags, and records the id a copy comes back under, keeping its label and folder and carrying its watcher cursor', async () => {
  const dir = path.join(home, 'boards', 'audit');
  write(path.join(dir, 'board.json'), { title: 'Audit' });
  const id = crypto.randomUUID();
  const m = manifest();
  m.sites.audit = { dir, port: 3, cmd: boardCmd(dir), title: 'Audit', owner: { session: id, label: 'Audit', repo, since: '2026-10-30T00:00:00Z' } };
  write(web('manifest.json'), m);
  write(agentsFile, [{ id: id.slice(0, 8), sessionId: id, kind: 'background' }]);
  write(path.join(dir, 'data', `.watch-cursor-${id}.json`), { 'data/events.jsonl': 4 });
  const before = calls().length;
  const r = json(await runSession('resume', 'audit'));
  const call = calls()[before];
  assert.deepEqual(call.argv.slice(0, -1), ['--resume', id, '--bg']);
  // A copy comes back under a new id, so the prompt names the id the session's own shell holds.
  assert.match(call.argv.at(-1), /^\/kickflip-orchestrator 'Audit'\n[^]*wait-events\.mjs audit "\$CLAUDE_CODE_SESSION_ID"/);
  assert.deepEqual([r.session, r.previous, r.confirmed, manifest().sites.audit.owner.session], [id, id, true, id]);
  write(copyNext, '');
  const copy = json(await runSession('resume', 'audit'));
  assert.notEqual(copy.session, id);
  assert.deepEqual([copy.previous, copy.confirmed], [id, true]);
  const { owner } = manifest().sites.audit;
  assert.deepEqual([owner.session, owner.label, owner.repo], [copy.session, 'Audit', repo]);
  assert.deepEqual(read(path.join(dir, 'data', `.watch-cursor-${copy.session}.json`)), { 'data/events.jsonl': 4 });
});

// docs/adr/2026-12-25-1300-only-the-hub-starts-a-boards-orchestrator.md
test("the hub starts and resumes every board's orchestrator on a line of its own with the board's name: the title when it hyphenates to the route, else the route, quoted", async () => {
  const { startArgv, resumePrompt } = await import('./sessions.mjs');
  // docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md: the hub joined the board, so the
  // session's one step is its watcher, under the id the session reads from its own environment.
  const watcher = (route) => `${nodeBin()} ${path.join(SKILL, 'bin', 'wait-events.mjs')} ${route} "$CLAUDE_CODE_SESSION_ID"`;
  assert.equal(startArgv({ route: 'bob-s-board', name: "Bob's board", first: undefined }).at(-1),
    `/kickflip-orchestrator 'Bob'\\''s board'\nThe hub started this session as the board's orchestrator: launch its watcher as a background task (run_in_background, never &): ${watcher('bob-s-board')}, then run kickflip board --site bob-s-board brief while it waits, and go on with what the board asks.`);
  assert.equal(resumePrompt('ops', 'Operations'),
    `/kickflip-orchestrator 'ops'\nThe hub resumed this session, the board's orchestrator, because /ops had nobody listening: relaunch its watcher as a background task (run_in_background, never &): ${watcher('ops')}, then go on with what its events ask.`);
});

// One route runs end to end; the route lookups test below covers each property name in-process.
test('start, join and resume accept routes named after object properties', async () => {
  for (const [i, route] of ['constructor'].entries()) {
    const started = json(await runSession('start', route, { repo, first: '/teach it' }));
    owns(route, started);
    json(await cli(['page', route, '--session', started.session, '--port', String(4650 + i)]));
    assert.equal(Object.hasOwn(manifest().starting, route), true, 'the joined route lands until it listens');
    assert.equal(manifest().sites[route].owner.session, started.session);
    const resumed = json(await runSession('resume', route));
    assert.equal(resumed.session, started.session);
    assert.equal(manifest().sites[route].owner.session, resumed.session);
  }
});

test('route lookups ignore inherited site and starting records, including __proto__', async () => {
  const { sessionOf } = await import('./sessions.mjs');
  const { startingBoards } = await import('./starting-boards.mjs');
  const { routeRecord } = await import('./routes.mjs');
  for (const route of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    const owner = { session: 's-own', repo };
    const sites = { [route]: { owner, title: route } };
    const starting = { [route]: { ...owner, title: route, asked_at: new Date().toISOString() } };
    assert.equal(routeRecord({}, route), undefined);
    assert.equal(sessionOf({ sites: {}, starting: {} }, route), null);
    assert.equal(sessionOf({ sites: Object.create(sites), starting: Object.create(starting) }, route), null);
    assert.equal(sessionOf({ sites, starting: {} }, route).session, 's-own');
    assert.equal(sessionOf({ sites: {}, starting }, route).session, 's-own');
    assert.equal(startingBoards({ sites: {}, starting })[0].route, route);
    assert.deepEqual(startingBoards({ sites, starting }), []);
  }
});

// The hub's record of the session it last started for route, by which it resumes it.
const startedByHub = (route, session) => write(web('fresh-state.json'), { [route]: { session, at: '2026-12-25T00:00:00.000Z' } });
const twoBoards = (owner) => {
  const dir = path.join(home, 'dev-board');
  const decoy = path.join(home, 'decoy-board');
  write(path.join(dir, 'board.json'), { title: 'Dev Hub' });
  return { sites: {
    'hub-orchestrator': { dir: decoy, port: 2, cmd: boardCmd(decoy), owner: { session: 's-decoy', repo: otherRepo } },
    'dev-hub': { dir, port: 1, cmd: boardCmd(dir), title: 'Dev Hub', owner },
  } };
};

// docs/adr/2026-12-25-0601-kickflip-attach-opens-any-boards-orchestrator-and-no-board-is-the-hub-board.md
test('no command flags a board as the hub board: set, join and hub refuse and write nothing', async () => {
  const dir = path.join(home, 'flag-a');
  write(web('manifest.json'), { sites: { a: { dir, port: 1, cmd: boardCmd(dir) } } });
  const before = manifest();
  for (const args of [['set', 'a', '--hub'], ['set', 'a', '--no-hub'], ['join', '--name', 'a', '--session', 's-a', '--hub'], ['hub']]) {
    const r = await cli(args);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
  }
  assert.deepEqual(manifest(), before);
  assert.deepEqual(json(await cli(['set', 'a', '--icon', 'book'])), { route: 'a', icon: 'book', color: null });
});

const BOARD_ID = '5e551011-0000-4000-8000-000000000001';
// The session's transcript in folder, its last turn just now, so the start flow resumes it.
const turnNow = (session, folder) => {
  const file = path.join(home, '.claude', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`);
  write(file, '{}\n');
  return file;
};

test("attach says Waking up, resumes the board's session in the background, in its folder on the hub Orchestrators choice with the phone hook, then attaches this terminal", async () => {
  write(web('manifest.json'), twoBoards({ session: BOARD_ID, repo }));
  startedByHub('dev-hub', BOARD_ID);
  const turn = turnNow(BOARD_ID, repo);
  const before = calls().length;
  const r = await cli(['attach', 'dev-hub'], { input: 'hello' });
  fs.rmSync(turn);
  assert.deepEqual(r, { status: 0, stdout: 'Waking up…\nforeground stdin: hello\n', stderr: 'foreground stderr\n' });
  const [resume, attach, ...more] = calls().slice(before);
  assert.deepEqual(resume.argv.slice(0, -1), ['--resume', BOARD_ID, '--bg', ...tools('dev-hub'), '--name', 'Dev Hub', '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', 'opus']);
  assert.ok(resume.argv.at(-1).startsWith("/kickflip-orchestrator 'Dev Hub'\n"));
  assert.doesNotMatch(resume.argv.at(-1), /hub session/);
  assert.deepEqual([resume.cwd, resume.isolation, resume.claudecode], [repo, 'none', null]);
  assert.deepEqual([attach.argv, attach.claudecode, more], [['attach', BOARD_ID.slice(0, 8)], null, []]);
  assert.equal(manifest().sites['dev-hub'].owner.session, BOARD_ID);
});

test("while the board's background session runs, attach by its route or its title only attaches to it, with claude attach's exit code, and starts nothing", async () => {
  write(web('manifest.json'), twoBoards({ session: BOARD_ID, repo }));
  const session = liveRecord(BOARD_ID, repo, 'bg');
  const before = calls().length;
  try {
    for (const [name, status] of [['dev-hub', 0], ['Dev Hub', 42]]) {
      write(foregroundExit, String(status));
      const r = await cli(['attach', name]);
      assert.deepEqual([r.status, r.stdout.includes('Waking')], [status, false], r.stderr);
    }
  } finally { fs.rmSync(foregroundExit); session.kill(); }
  assert.deepEqual(calls().slice(before).map((c) => c.argv), Array(2).fill(['attach', BOARD_ID.slice(0, 8)]));
});

test('attach starts a board with no session yet afresh in its recorded folder, and records it', async () => {
  write(web('manifest.json'), twoBoards({ repo }));
  const before = calls().length;
  const r = await cli(['attach', 'dev-hub']);
  assert.equal(r.status, 0, r.stderr);
  const [start, attach] = calls().slice(before);
  assert.deepEqual([start.argv[0], start.argv.includes('--resume'), start.cwd], ['--bg', false, repo]);
  assert.ok(start.argv.at(-1).startsWith("/kickflip-orchestrator 'Dev Hub'\nThe hub started this session"));
  assert.deepEqual(attach.argv, ['attach', start.id.slice(0, 8)]);
  assert.equal(manifest().sites['dev-hub'].owner.session, start.id);
});

test('attach with no board, or one that is unknown or closed, exits 2, naming the boards or how to reopen it; detach says its new name', async () => {
  const before = calls().length;
  const m = twoBoards({ session: BOARD_ID, repo });
  write(web('manifest.json'), { ...m, closed: { old: { site: m.sites['dev-hub'], title: 'Old' } } });
  for (const [args, said] of [[['attach'], /^dev-hub$/m], [['attach', 'nope'], /no board named nope.*\(\/dev-hub\)/], [['attach', 'old'], /\/old is closed; reopen it in Hub settings/], [['detach'], /kickflip mcp remove/]]) {
    const r = await cli(args);
    assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '));
    assert.match(r.stderr, said);
  }
  assert.equal(calls().length, before);
});

test("attach says why a start failed and exits 1, attaching to nothing", async () => {
  const m = twoBoards({ session: BOARD_ID, repo: path.join(home, 'gone') });
  write(web('manifest.json'), m);
  const before = calls().length;
  const gone = await cli(['attach', 'dev-hub']);
  assert.equal(gone.status, 1);
  assert.match(gone.stderr, /\/dev-hub's orchestrator didn't start: no folder at .*gone/);
  write(web('manifest.json'), twoBoards({ repo }));
  const broken = path.join(home, 'bin', 'broken-claude');
  write(broken, '#!/bin/sh\necho "no room for a session" >&2\nexit 1\n');
  fs.chmodSync(broken, 0o755);
  const failed = await cli(['attach', 'dev-hub'], { env: { KICKFLIP_CLAUDE: broken } });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /didn't start: .*no room for a session/s);
  assert.equal(calls().length, before);
});

test('attach refuses a session live in a terminal, and with none running a login that is out or the usage limit, by which it is; a running one it attaches to whatever holds', async () => {
  const { attachBoard } = await import('./attach.mjs');
  const { SessionError } = await import('./sessions.mjs');
  write(web('manifest.json'), twoBoards({ session: BOARD_ID, repo }));
  const attached = [];
  // Paused by hand, which holds no start.
  const open = { state: 'paused', manual: 'hub', resets_at: 'forever', limit_resets_at: null };
  const limit = { ...open, limit_resets_at: '2026-12-25T15:40:00.000Z' };
  const on = (options) => attachBoard('dev-hub', { attach: async (short) => { attached.push(short); return { status: 9 }; }, start: async () => assert.fail('started'),
    waking: (route, run) => run(), live: () => new Map(), loggedOut: new Set(), gate: open, ...options });
  await assert.rejects(on({ live: () => new Map([[BOARD_ID, { pid: 1, kind: 'interactive' }]]) }), { reason: 'live' });
  await assert.rejects(on({ loggedOut: new Set(['dev-hub']) }), { reason: 'held', message: /Claude is logged out/ });
  await assert.rejects(on({ loggedOut: new Set(['never_signed_in']) }), { reason: 'held', message: /Sign in on the hub page/ });
  await assert.rejects(on({ gate: limit }), { reason: 'held', message: /can't start\. Claude's usage limit is reached until 2026-12-25T15:40:00\.000Z/ });
  await assert.rejects(on({ start: async () => { throw new SessionError('claude --bg failed (1)', 'failed'); } }), { reason: 'failed', message: /didn't start: claude --bg failed/ });
  assert.deepEqual(attached, []);
  assert.deepEqual(await on({ live: () => new Map([[BOARD_ID, { pid: 1, kind: 'bg' }]]), loggedOut: new Set(['dev-hub']), gate: limit }), { status: 9 });
  assert.deepEqual(attached, [BOARD_ID.slice(0, 8)]);
});

test("Ctrl-C at Waking up ends attach at once, and the start goes on and is recorded", async () => {
  write(web('manifest.json'), twoBoards({ repo }));
  const go = path.join(home, 'go');
  const slow = path.join(home, 'bin', 'slow-claude');
  write(slow, `#!/bin/sh\nif [ "$1" = --bg ]; then ${shAwaits(go)}; fi\nexec '${fakeClaude}' "$@"\n`);
  fs.chmodSync(slow, 0o755);
  const child = spawn(process.execPath, [path.join(SKILL, 'bin', 'kickflip.mjs'), 'attach', 'dev-hub'],
    { env: { ...process.env, KICKFLIP_CLAUDE: slow, KICKFLIP_HUB_PORT: '1', KICKFLIP_CLAUDE_SETTLE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  const waking = new Promise((resolve) => { child.stdout.on('data', (d) => { said += d; if (said.includes('Waking up…')) resolve(undefined); }); });
  const ended = new Promise((resolve) => { child.on('close', (code) => resolve(code)); });
  await waking;
  child.kill('SIGINT');
  assert.equal(await ended, 130);
  assert.match(said, /still starting; kickflip attach dev-hub opens it/);
  assert.equal(manifest().sites['dev-hub'].owner.session, undefined);
  // The start, on its own by now, saves the session in the manifest, which the watch hears.
  const recorded = new Promise((resolve) => {
    const watcher = fs.watch(web(), () => { if (manifest().sites['dev-hub'].owner.session) { watcher.close(); resolve(undefined); } });
  });
  fs.writeFileSync(go, '');
  await recorded;
  assert.equal(manifest().sites['dev-hub'].owner.session, calls().at(-1).id);
});

test('a session stop that times out says so', async () => {
  const { runClaude, runSessionStop } = await import('./sessions.mjs');
  const hung = path.join(home, 'bin', 'hung-claude');
  write(hung, '#!/bin/sh\nexec sleep 30\n');
  fs.chmodSync(hung, 0o755);
  const was = process.env.KICKFLIP_CLAUDE;
  process.env.KICKFLIP_CLAUDE = hung;
  try {
    await assert.rejects(runSessionStop({ kind: 'bg', sessionId: 's-hung' }, { cwd: home, run: (argv, o) => runClaude(argv, { ...o, cutoff: async () => {} }) }),
      { message: 'claude stop timed out after 8 s' });
  } finally { process.env.KICKFLIP_CLAUDE = was; }
});

// docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md
test('runClaude settles KICKFLIP_CLAUDE_SETTLE_MS after a claude whose leftover process holds its pipes exits, and leaves no timer behind', async (t) => {
  const { runClaude } = await import('./sessions.mjs');
  const leftover = path.join(home, 'leftover.pid');
  const holding = path.join(home, 'bin', 'holding-claude');
  write(holding, `#!/bin/sh\nsleep 30 &\necho $! > '${leftover}'\necho started\n`);
  fs.chmodSync(holding, 0o755);
  const was = { claude: process.env.KICKFLIP_CLAUDE, settle: process.env.KICKFLIP_CLAUDE_SETTLE_MS };
  t.after(() => {
    for (const [name, value] of [['KICKFLIP_CLAUDE', was.claude], ['KICKFLIP_CLAUDE_SETTLE_MS', was.settle]]) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    try { process.kill(Number(fs.readFileSync(leftover, 'utf8')), 'SIGKILL'); } catch {}
  });
  process.env.KICKFLIP_CLAUDE = holding;
  process.env.KICKFLIP_CLAUDE_SETTLE_MS = '0';
  const timers = () => process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout').length;
  const before = timers();
  const r = await runClaude(['--bg'], { cwd: home });
  assert.deepEqual([r.status, r.stdout], [0, 'started\n']);
  assert.equal(timers(), before, 'neither the time limit nor the settle is left pending');
});

test("while ps can't answer whether a session runs, no outage is recorded until the next check, and start, resume, stop and attach refuse", async () => {
  const { stopSession } = await import('./sessions.mjs');
  const { attachBoard } = await import('./attach.mjs');
  const { checkListening, listenState } = await import('./boards.mjs');
  const dir = path.join(home, 'unknown-board');
  write(path.join(dir, 'board.json'), { title: 'Unknown' });
  write(path.join(dir, 'data', 'events.jsonl'), JSON.stringify({ id: 'u1', ts: new Date(Date.now() - 3600_000).toISOString(), kind: 'ask' }) + '\n');
  const m = { sites: { unknown: { dir, port: 1, cmd: boardCmd(dir), owner: { session: 's-unknown', repo, since: '2026-10-30T00:00:00Z' } } } };
  const board = { route: 'unknown', dir, watch: ['data/events.jsonl'], owner: m.sites.unknown.owner };
  write(web('deaf-state.json'), {});
  assert.deepEqual(await checkListening({ manifest: m, running: null }), []);
  assert.deepEqual(read(web('deaf-state.json')), {});
  assert.equal(await listenState(board, { running: null, wakes: {} }), 'asleep', 'with no watcher, an unknown session reads asleep, which is no outage');
  // This process stands for the watcher: its pid runs, and ps names it wait-events.mjs, or gives no answer, which
  // leaves it counted as the watcher.
  write(path.join(dir, 'data', 'watcher.json'), { pid: process.pid, since: new Date().toISOString() });
  const named = fakePs([{ pid: process.pid, args: 'node wait-events.mjs unknown s-unknown' }]);
  assert.equal(await listenState(board, { running: null, wakes: {}, ps: named }), 'listening', 'a running watcher vouches for its session');
  assert.equal(await listenState(board, { running: null, wakes: {}, ps: () => null }), 'listening', 'one ps gives no answer for still vouches');
  assert.equal(await listenState(board, { running: null, wakes: {}, ps: fakePs([{ pid: process.pid, args: 'node other.mjs' }]) }), 'asleep', 'a reused pid does not');
  fs.rmSync(path.join(dir, 'data', 'watcher.json'));
  await assert.rejects(stopSession({ session: 's-unknown' }, { live: () => null, stop: async () => assert.fail('stopped') }), { reason: 'unknown' });
  write(web('manifest.json'), twoBoards({ session: BOARD_ID, repo }));
  await assert.rejects(attachBoard('dev-hub', { start: async () => assert.fail('started'), attach: async () => assert.fail('attached'), live: () => null }), { reason: 'unknown' });
  fs.rmSync(web('resume-state.json'), { force: true });

  // ps is asked only about a pid that runs.
  const session = liveRecord('s-unknown', repo);
  ps.stall(true);
  try {
    const before = calls().length;
    write(web('manifest.json'), { ...(fs.existsSync(web('manifest.json')) ? manifest() : {}), sites: { ...(fs.existsSync(web('manifest.json')) ? manifest().sites : {}), ...m.sites } });
    const refusals = [await runSession('resume', 'unknown'), await runSession('start', 'unknown')];
    assert.deepEqual(refusals.map((x) => x.status), [1, 1]);
    for (const r of refusals) assert.match(r.stderr, /Couldn't tell whether session \S+ is live: ps gave no answer in time, as happens on a busy host\. Try again in a moment\./);
    assert.equal(calls().length, before, 'no second claude process');
    const listed = await cli(['sessions']);
    assert.match(listed.stdout, /^\/unknown  s-unknown  live unknown \(ps gave no answer\)  /m);
    delete m.sites.unknown;
    write(web('manifest.json'), { ...manifest(), sites: Object.fromEntries(Object.entries(manifest().sites).filter(([route]) => route !== 'unknown')) });
  } finally { ps.stall(false); session.kill(); }
});

test("a board's deaf session is stopped and resumed in the background, keeping its id", async () => {
  const { startOrchestrator } = await import('./sessions.mjs');
  write(web('manifest.json'), twoBoards({ session: BOARD_ID, repo }));
  startedByHub('dev-hub', BOARD_ID);
  const ran = [];
  let running = new Map([[BOARD_ID, { pid: 1, sessionId: BOARD_ID, kind: 'bg' }]]);
  const r = await startOrchestrator('dev-hub', { deaf: true, lastTurn: () => Date.now(), live: () => running, stop: async () => { ran.push(['stopped']); running = new Map(); },
    run: async (argv) => { ran.push(argv); return { status: 0, stdout: argv[0] === 'agents' ? JSON.stringify([{ sessionId: BOARD_ID, kind: 'background' }]) : `backgrounded · ${BOARD_ID.slice(0, 8)} · Hub`, stderr: '' }; } });
  assert.deepEqual([r.session, r.previous, r.fresh, r.repo], [BOARD_ID, BOARD_ID, false, repo]);
  assert.deepEqual(ran.map((argv) => argv.slice(0, 3)), [['stopped'], ['agents', '--json', '--all'], ['--resume', BOARD_ID, '--bg']]);
  assert.equal(manifest().sites['dev-hub'].owner.session, BOARD_ID);
});

test('a start and a resume keep clone paths under the installed link across a clone move', async () => {
  const clone = path.join(home, 'dev', 'kickflip clone');
  for (const dir of PACKAGE_DIRS) fs.cpSync(path.join(SKILL, dir), path.join(clone, dir), { recursive: true, filter: (file) => !file.endsWith('.test.mjs') });
  const { installLinks } = await import('../bin/install.mjs');
  const [{ link }] = installLinks({ home, cloneRoot: clone });
  const dir = path.join(clone, 'test-board');
  const pendingRepo = path.join(clone, '.repos', 'owner', 'project');
  const entry = { dir, port: 0, cmd: [process.execPath, path.join(clone, 'board', 'server.mjs'), dir], owner: { session: 's-linked', repo: clone } };
  write(web('manifest.json'), { sites: { linked: entry }, starting: { pending: { repo: pendingRepo } }, closed: { saved: { site: structuredClone(entry) } } });
  write(path.join(dir, 'board.json'), { items: path.join(clone, 'cards.json') });
  json(await runSession('orchestrate', 'linked', {}, { entry: link }));
  const saved = manifest();
  const storedDir = path.join(link, 'test-board');
  const storedCmd = [saved.sites.linked.cmd[0], path.join(link, 'board', 'server.mjs'), storedDir];
  assert.deepEqual(saved.sites.linked.cmd, storedCmd);
  assert.deepEqual([saved.sites.linked.dir, saved.sites.linked.owner.repo, saved.starting.pending.repo], [storedDir, link, path.join(link, '.repos', 'owner', 'project')]);
  assert.deepEqual([saved.closed.saved.site.dir, saved.closed.saved.site.cmd, saved.closed.saved.site.owner.repo], [storedDir, [process.execPath, ...storedCmd.slice(1)], link]);
  assert.equal(read(path.join(storedDir, 'board.json')).items, path.join(link, 'cards.json'));
  const started = json(await runSession('start', 'linked', { repo: clone }, { entry: link }));
  assert.equal(started.repo, link);
  owns('linked', started);
  const hook = JSON.parse(calls().at(-1).argv[calls().at(-1).argv.indexOf('--settings') + 1]).hooks.PermissionDenied[0].hooks[0];
  assert.equal(hook.command, `"${nodeBin()}" "${path.join(link, 'hub', 'permission-denied-hook.mjs')}"`);
  const resumed = json(await runSession('resume', 'linked', {}, { entry: link }));
  assert.equal(resumed.repo, link);
  assert.ok(calls().at(-1).argv.at(-1).startsWith("/kickflip-orchestrator 'linked'\n"));
  const moved = clone + '-moved';
  fs.renameSync(clone, moved);
  fs.unlinkSync(link);
  fs.symlinkSync(moved, link);
  assert.ok(fs.statSync(saved.sites.linked.cmd[1]).isFile());
  json(await runSession('orchestrate', 'linked', {}, { entry: link }));
  assert.deepEqual(manifest().sites.linked.cmd, storedCmd);
});

test('export bundles a board with its portable entry fields and the three hub settings once no builder is open, and import adds it to another host once with the join line that gives it its folder', async () => {
  const dir = path.join(home, 'boards', 'moving');
  const agent = path.join(dir, 'data', 'agents', 'M1.json');
  write(path.join(dir, 'board.json'), { title: 'Moving', items: 'data/items.json' });
  write(path.join(dir, 'data', 'items.json'), { title: 'Moving', items: [{ id: 'M1', title: 'One' }] });
  write(agent, { label: 'Builder', started: '2026-11-01T00:00:00Z' });
  write(path.join(dir, 'data', 'threads', 'moving__M1.jsonl'), '{"text":"hi"}\n');
  write(path.join(dir, 'data', '.watch-cursor-s-moving.json'), { 'data/events.jsonl': 3 });
  write(path.join(dir, 'data', 'watcher.json'), { pid: 1 });
  write(path.join(dir, 'public', 'prototype-x.html'), '<p>x</p>');
  const entry = { watch: ['data/events.jsonl'], created: '2026-10-29T00:00:00.000Z', title: 'Moving', description: 'Moves', icon: 'server', color: '#f97316', github: 'o/r', branch: 'main' };
  write(web('manifest.json'), { sites: { moving: { dir, port: 4999, cmd: boardCmd(dir), ...entry, owner: { session: 's-moving', label: "Love's board", model: 'opus', since: '2026-10-29T00:00:00.000Z', repo }, updated: '2026-11-01T00:00:00.000Z', restart_at: 1 } } });
  const carried = { notifications: { on: true }, nightly: '23:00', codexShare: 'off' };
  write(web('settings.json'), { ...carried, rules: [{ id: 'r1', text: 'Old rule' }], pauseAt: 80, keepGoing: { until: 'x' } });
  for (const f of ['secrets.json', 'slack.json']) write(web(f), { key: 'secret' });
  const file = path.join(home, 'moving.tgz');

  const open = await cli(['export', 'moving', '--out', file]);
  assert.equal(open.status, 1);
  assert.match(open.stderr, /a builder is open on \/moving: items\/M1 \(Builder\)/);
  assert.equal(fs.existsSync(file), false);
  write(agent, { label: 'Builder', started: '2026-11-01T00:00:00Z', done: '2026-11-01T01:00:00Z' });
  const { next, only_here: onlyHere, ...made } = json(await cli(['export', 'moving', '--out', file]));
  assert.deepEqual(made, {
    route: 'moving', file, entry: ['title', 'description', 'icon', 'color', 'created', 'watch', 'github', 'branch'],
    dropped: ['dir', 'port', 'cmd', 'owner', 'updated', 'restart_at'], settings: ['notifications', 'nightly', 'codexShare'], scripts_left: [],
  });
  // The board's folder is in no git repo, so what it holds is left for the owner to look at.
  assert.equal(onlyHere.length, 1);
  assert.ok(onlyHere[0].startsWith(`/moving: git couldn’t read ${repo} (`), onlyHere[0]);
  assert.match(next, /close \/moving in Board Settings on this machine, then import/);
  const listed = execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).trim().split('\n').filter((l) => !l.endsWith('/')).sort();
  assert.deepEqual(listed, ['README.md', 'export.json', 'site/board.json', 'site/data/agents/M1.json', 'site/data/items.json', 'site/data/threads/moving__M1.jsonl', 'site/public/prototype-x.html', 'times.json'].map((f) => `kickflip-board/${f}`));
  assert.equal((await cli(['export', 'moving', '--out', file])).status, 2);

  const other = path.join(home, 'new-mac');
  const otherWeb = (...p) => path.join(other, '.claude', 'kickflip', ...p);
  const mine = path.join(other, 'mine');
  write(otherWeb('manifest.json'), { sites: { mine: { dir: mine, port: 4600, cmd: boardCmd(mine) } } });
  write(otherWeb('settings.json'), { codexShare: 'auto', rules: [{ id: 'r2', text: 'New rule' }], pauseAt: 70 });
  const imported = json(await cli(['import', file], { env: { HOME: other } }));
  const moved = otherWeb('sites', 'moving');
  const site = read(otherWeb('manifest.json')).sites.moving;
  const { next: first, ...placed } = imported;
  assert.match(first, /^Before you run the join line, close \/moving in Board Settings on the old machine/);
  assert.deepEqual(placed, { route: 'moving', dir: moved, port: site.port, settings: ['notifications', 'nightly', 'codexShare'], join: 'kickflip join --name Moving' });
  assert.deepEqual(site, { ...entry, dir: moved, port: site.port, cmd: [nodeBin(), path.join(SKILL, 'board', 'server.mjs'), moved], updated: site.updated });
  assert.notEqual(site.port, 4600);
  assert.deepEqual(read(otherWeb('settings.json')), { ...carried, rules: [{ id: 'r2', text: 'New rule' }], pauseAt: 70 });
  assert.equal(fs.readFileSync(path.join(moved, 'data', 'threads', 'moving__M1.jsonl'), 'utf8'), '{"text":"hi"}\n');
  assert.deepEqual(fs.readdirSync(otherWeb()).filter((f) => !f.startsWith('audit-')).sort(), ['manifest.json', 'settings.json', 'sites']);
  assert.deepEqual(readSettingLines(otherWeb('audit.jsonl')).map((e) => [e.setting, e.old, e.new]).sort(), [['codexShare', 'auto', 'off'], ['nightly', undefined, '23:00'], ['notifications.on', undefined, true]], 'each hub setting the import moved is in that hub’s audit');

  const again = await cli(['import', file], { env: { HOME: other } });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /\/moving already exists on this host/);
});
