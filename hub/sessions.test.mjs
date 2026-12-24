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
import { fakePs, stallingPs, untilTestEnds } from '../shared/test-helpers.mjs';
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
const { STARTED_LINE } = await import('./sessions.mjs');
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

const cli = (args, { cwd = repo, input = '', entry = SKILL, env = {}, preload } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [...(preload ? ['--import', preload] : []), path.join(entry, 'bin', 'kickflip.mjs'), ...args], {
    cwd, env: { ...process.env, HOME: home, KICKFLIP_CLAUDE: fakeClaude, KICKFLIP_HUB_PORT: '1', KICKFLIP_CLAUDE_SETTLE_MS: '0', KICKFLIP_INSTALL_POLL_MS: '0', CLAUDECODE: '1', ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdin.end(input);
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});
const json = (r) => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };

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

function doctorCLI(name, { healthy = false, installed = false } = {}) {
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
    // doctor finds tailscale on PATH (../shared/tailscale.mjs); the patched spawnSync below answers for it.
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
    let bootedOut = false;
    cp.spawnSync = (bin, args, options) => {
      const command = bin === ${JSON.stringify(tailscale)} ? 'tailscale' : bin;
      // On macOS kickflip reaches brew's daemon as tailscale --socket <path> <args> (../shared/tailscale.mjs).
      const argv = command === 'tailscale' && args[0] === '--socket' ? args.slice(2) : args;
      fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([command, ...argv]) + '\\n');
      if (!['git', 'node', 'gh', 'claude', 'tailscale', ...(process.platform === 'darwin' ? ['launchctl'] : ['systemctl', 'loginctl'])].includes(command)) throw new Error('unexpected command: ' + command);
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
    syncBuiltinESMExports();
    globalThis.fetch = async (url) => {
      if (url !== 'http://127.0.0.1:${port}/_hub/status.json') throw new Error('unexpected URL: ' + url);
      return { ok: ${healthy}, json: async () => ({ sites: [] }) };
    };
  `;
  return {
    scratch,
    calls: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [],
    run: (...args) => cli(args, { entry: doctorClone(), env: { HOME: scratch, PATH: path.join(scratch, 'doctor-bin'), KICKFLIP_TAILSCALE: '', KICKFLIP_HUB_PORT: String(port), KICKFLIP_CLAUDE: '/usr/bin/false' }, preload: 'data:text/javascript,' + encodeURIComponent(source) }),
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
  for (const written of ['Library', '.config', path.join('.claude', 'settings.json'), path.join('.claude', 'statusline.sh'), path.join('.claude', 'skills', 'kickflip'), path.join('.claude', 'skills', 'kickflip-hooks'), path.join('.claude', 'kickflip', 'settings.json')]) {
    assert.equal(fs.existsSync(path.join(fixture.scratch, written)), false, written);
  }
});

test('join records the session and its folder: --repo, else the live session\'s cwd, else the recorded one, else where join ran; a rejoin, or a --force takeover, keeps the label and folder it leaves out, and drops an old model', async () => {
  json(await cli(['join', '--name', 'notes', '--session', 's-notes', '--label', 'Notes']));
  assert.deepEqual(manifest().sites.notes.owner, { ...manifest().sites.notes.owner, session: 's-notes', label: 'Notes', repo });
  json(await cli(['join', '--name', 'notes', '--session', 's-notes', '--repo', otherRepo]));
  assert.deepEqual([manifest().sites.notes.owner.repo, manifest().sites.notes.owner.label], [otherRepo, 'Notes']);
  // docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md: a board's old orchestrator model goes at
  // its next join.
  const m = manifest();
  m.sites.notes.owner.model = 'sonnet';
  write(web('manifest.json'), m);
  liveRecord('s-notes', path.join(repo, 'apps'));
  json(await cli(['join', '--name', 'notes', '--session', 's-notes']));
  assert.deepEqual([manifest().sites.notes.owner.repo, 'model' in manifest().sites.notes.owner], [path.join(repo, 'apps'), false]);
  const owner = () => { const o = manifest().sites.notes.owner; return [o.session, o.label, o.repo]; };
  json(await cli(['join', '--name', 'notes', '--session', 's-notes-2', '--force'], { cwd: otherRepo }));
  assert.deepEqual(owner(), ['s-notes-2', 'Notes', path.join(repo, 'apps')]);
  json(await cli(['join', '--name', 'notes', '--session', 's-notes-2'], { cwd: otherRepo }));
  assert.deepEqual(owner(), ['s-notes-2', 'Notes', path.join(repo, 'apps')]);
});

test('start runs claude --bg in the folder, in auto mode with isolation off, and records the new session as the owner', async () => {
  json(await cli(['join', '--name', 'Shop', '--session', 's-old', '--repo', repo]));
  const r = json(await cli(['start', 'shop', '--prompt', 'Pick up INT-9']));
  const [call] = calls();
  const { id } = call;
  assert.deepEqual(call.argv, ['--bg', ...tools('shop'), '--name', 'Shop', '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', 'opus', `/kickflip board 'Shop' Pick up INT-9\n${STARTED_LINE}`]);
  const settings = JSON.parse(BG_SETTINGS);
  assert.deepEqual(Object.keys(settings), ['worktree', 'env', 'permissions', 'hooks']);
  // docs/adr/2026-12-22-1055-an-orchestrators-command-goes-to-the-background-at-15-seconds.md
  assert.deepEqual(settings.env, { BASH_DEFAULT_TIMEOUT_MS: '15000', BASH_MAX_TIMEOUT_MS: '15000' });
  assert.deepEqual([settings.worktree, settings.permissions, Object.keys(settings.hooks)], [{ bgIsolation: 'none' }, { denyInsteadOfPrompting: true, allow: ['Bash(kickflip doctor)'], deny: ['Workflow'] }, ['PermissionDenied', 'Stop']]);
  const [{ matcher: deniedMatcher, hooks: [denied, ...moreDenied] }] = settings.hooks.PermissionDenied;
  assert.deepEqual([deniedMatcher, denied.type, moreDenied], ['*', 'command', []]);
  assert.equal(denied.command, `"${nodeBin()}" "${path.join(SKILL, 'hub', 'permission-denied-hook.mjs')}"`);
  assert.deepEqual([call.cwd, call.isolation, call.claudecode], [repo, 'none', null]);
  assert.deepEqual([r.session, r.confirmed, r.repo, r.argv], [id, true, repo, [fakeClaude, ...call.argv]]);
  assert.deepEqual(manifest().sites.shop.owner, { session: id, label: 'Shop', since: manifest().sites.shop.owner.since, repo });
});

test('start on a route with no site waits in starting until that session joins', async () => {
  const before = calls().length;
  const pending = { title: 'Fresh board', repo: otherRepo, asked_at: new Date().toISOString() };
  const m = manifest();
  m.starting = { ...m.starting, fresh: pending };
  write(web('manifest.json'), m);
  const r = json(await cli(['start', 'fresh', '--repo', otherRepo]));
  const call = calls()[before];
  assert.deepEqual([call.argv.at(-1), call.cwd, call.argv[call.argv.indexOf('--model') + 1]], [`/kickflip board 'fresh'\n${STARTED_LINE}`, otherRepo, 'opus']);
  assert.deepEqual(manifest().starting.fresh, { ...manifest().starting.fresh, session: r.session, repo: otherRepo });
  assert.deepEqual([manifest().starting.fresh.title, manifest().starting.fresh.asked_at, call.argv[call.argv.indexOf('--name') + 1]], [pending.title, pending.asked_at, pending.title]);
  assert.equal(manifest().sites.fresh, undefined);
  assert.match((await cli(['sessions'])).stdout, new RegExp(`^/fresh  ${r.session}  not live  ${otherRepo}  \\(starting: not joined yet\\)$`, 'm'));
  json(await cli(['join', '--name', 'fresh', '--session', r.session], { cwd: otherRepo }));
  assert.deepEqual([manifest().sites.fresh.owner.session, manifest().sites.fresh.owner.repo, Boolean(manifest().starting.fresh.joined_at)], [r.session, otherRepo, true]);
});

test("start trusts a clone the hub made under its realpath before claude --bg, so a board that didn't start starts on a retry, and trusts no other folder", async (t) => {
  const copy = path.join(home, 'installed kickflip');
  for (const dir of PACKAGE_DIRS) fs.cpSync(path.join(SKILL, dir), path.join(copy, dir), { recursive: true, filter: (file) => !file.endsWith('.test.mjs') });
  const clone = web('repos', 'ever-cars', 'dev-setup');
  fs.mkdirSync(path.join(clone, '.git'), { recursive: true });
  const link = path.join(home, 'dev-setup link');
  fs.symlinkSync(clone, link);
  const configFile = path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
  write(configFile, { theme: 'dark', projects: { [otherRepo]: { allowedTools: ['Read'] } } });
  const saved = manifest();
  t.after(() => write(web('manifest.json'), saved));
  const m = manifest();
  m.starting = { ...m.starting, 'dev-setup': { title: 'Dev setup', repo: clone, error: 'claude --bg failed (1): Workspace not trusted.', asked_at: new Date().toISOString() } };
  write(web('manifest.json'), m);
  const before = calls().length;
  const r = json(await cli(['start', 'dev-setup', '--repo', link], { entry: copy }));
  assert.deepEqual([calls().length, calls()[before].cwd, r.session], [before + 1, clone, manifest().starting['dev-setup'].session]);
  assert.deepEqual(read(configFile), { theme: 'dark', projects: { [otherRepo]: { allowedTools: ['Read'] }, [clone]: { hasTrustDialogAccepted: true } } });
  const text = fs.readFileSync(configFile, 'utf8');
  for (const folder of [otherRepo, web('repos', 'ever-cars')]) json(await cli(['start', `plain-${path.basename(folder)}`, '--repo', folder], { entry: copy }));
  assert.equal(fs.readFileSync(configFile, 'utf8'), text);
});

test('resume runs claude --resume <id> --bg in the recorded folder, and start and resume refuse a live session', async () => {
  const { session } = manifest().sites.shop.owner;
  const before = calls().length;
  const r = json(await cli(['resume', 'shop']));
  const call = calls()[before];
  assert.deepEqual(call.argv.slice(0, -1), ['--resume', session, '--bg', ...tools('shop'), '--name', 'Shop', '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', 'opus']);
  assert.ok(call.argv.at(-1).startsWith("/kickflip board 'Shop'\n"));
  assert.ok(call.argv.at(-1).endsWith(`wait-events.mjs shop "$CLAUDE_CODE_SESSION_ID", then go on with what its events ask.`), call.argv.at(-1));
  assert.deepEqual([call.cwd, r.session, r.repo], [repo, session, repo]);
  liveRecord(session, repo);
  const refusals = [await cli(['resume', 'shop']), await cli(['start', 'shop'])];
  assert.deepEqual(refusals.map((x) => x.status), [3, 3]);
  assert.match(refusals[0].stderr, /is live \(in a terminal, pid \d+\)/);
  assert.equal(calls().length, before + 1);
  const none = await cli(['resume', 'nowhere']);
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
  const r = json(await cli(['resume', 'audit']));
  const call = calls()[before];
  assert.deepEqual(call.argv.slice(0, -1), ['--resume', id, '--bg']);
  // A copy comes back under a new id, so the prompt names the id the session's own shell holds.
  assert.match(call.argv.at(-1), /^\/kickflip board 'Audit'\n[^]*wait-events\.mjs audit "\$CLAUDE_CODE_SESSION_ID"/);
  assert.deepEqual([r.session, r.previous, r.confirmed, manifest().sites.audit.owner.session], [id, id, true, id]);
  write(copyNext, '');
  const copy = json(await cli(['resume', 'audit']));
  assert.notEqual(copy.session, id);
  assert.deepEqual([copy.previous, copy.confirmed], [id, true]);
  const { owner } = manifest().sites.audit;
  assert.deepEqual([owner.session, owner.label, owner.repo], [copy.session, 'Audit', repo]);
  assert.deepEqual(read(path.join(dir, 'data', `.watch-cursor-${copy.session}.json`)), { 'data/events.jsonl': 4 });
});

test('the hub starts and resumes every board session with /kickflip board and its name: the title when it hyphenates to the route, else the route, quoted for its shell', async () => {
  const { startArgv, resumePrompt } = await import('./sessions.mjs');
  assert.equal(startArgv({ route: 'bob-s-board', name: "Bob's board" }).at(-1), `/kickflip board 'Bob'\\''s board'\nkickflip started this session, so skip doctor.`, 'a session kickflip starts skips doctor');
  // docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md: the hub joined the board, so the
  // session's one step is its watcher, under the id the session reads from its own environment.
  const watcher = (route) => `${nodeBin()} ${path.join(SKILL, 'bin', 'wait-events.mjs')} ${route} "$CLAUDE_CODE_SESSION_ID"`;
  assert.equal(startArgv({ route: 'bob-s-board', name: "Bob's board", joined: true }).at(-1),
    `/kickflip board 'Bob'\\''s board'\nThe hub joined this board for you, so skip doctor and the join: launch its watcher as a background task (run_in_background, never &): ${watcher('bob-s-board')}, then run kickflip board --site bob-s-board brief while it waits, and go on with what the board asks.`);
  assert.equal(resumePrompt('ops', 'Operations'),
    `/kickflip board 'ops'\nThe hub resumed this session because /ops had nobody listening, and joined the board for you: relaunch its watcher as a background task (run_in_background, never &): ${watcher('ops')}, then go on with what its events ask.`);
  const hubLine = `\nYou are the hub session: read \`${path.join(SKILL, 'docs', 'hub-session.md')}\`.`;
  assert.equal(startArgv({ route: 'ops', name: 'Operations', joined: true, hub: true }).at(-1), startArgv({ route: 'ops', name: 'Operations', joined: true }).at(-1) + hubLine, "the hub board's session gets one more line");
  assert.equal(resumePrompt('ops', 'Operations', true), resumePrompt('ops', 'Operations') + hubLine);
});

// One route runs the CLI end to end; the route lookups test below covers each property name in-process.
test('start, join and resume accept routes named after object properties', async () => {
  for (const [i, route] of ['constructor'].entries()) {
    const started = json(await cli(['start', route, '--repo', repo]));
    assert.equal(manifest().starting[route].session, started.session);
    json(await cli(['join', '--name', route, '--session', started.session, '--template', 'board', '--port', String(4650 + i)]));
    assert.equal(Object.hasOwn(manifest().starting, route), true, 'the joined route lands until it listens');
    assert.equal(manifest().sites[route].owner.session, started.session);
    const resumed = json(await cli(['resume', route]));
    assert.equal(resumed.session, started.session);
    assert.equal(manifest().sites[route].owner.session, resumed.session);
    assert.match((await cli(['sessions'])).stdout, new RegExp(`^/${route}  ${resumed.session}  not live`, 'm'));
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

const hubManifest = (owner) => {
  const dir = path.join(home, 'hub-board');
  const decoy = path.join(home, 'decoy-board');
  write(path.join(dir, 'board.json'), { title: 'Hub' });
  return { sites: {
    'hub-orchestrator': { dir: decoy, port: 2, cmd: boardCmd(decoy), owner: { session: 's-decoy', repo: otherRepo } },
    'dev-hub': { dir, port: 1, cmd: boardCmd(dir), owner, hub: true },
  } };
};
const flagged = () => Object.entries(manifest().sites).filter(([, s]) => s.hub).map(([route]) => route);

test('set --hub moves the hub flag to one board, --no-hub clears it, join --hub takes it and a later join keeps it', async () => {
  const page = { dir: repo, port: 3, cmd: [process.execPath, path.join(SKILL, 'starter', 'server.mjs')] };
  const dirA = path.join(home, 'flag-a');
  const dirB = path.join(home, 'flag-b');
  write(web('manifest.json'), { sites: { a: { dir: dirA, port: 1, cmd: boardCmd(dirA) }, b: { dir: dirB, port: 2, cmd: boardCmd(dirB), hub: true }, page } });
  assert.deepEqual(json(await cli(['set', 'a', '--hub'])), { route: 'a', icon: null, color: null, hub: true });
  assert.deepEqual(flagged(), ['a']);
  assert.equal(json(await cli(['set', 'a', '--icon', 'book'])).hub, true);
  assert.deepEqual(flagged(), ['a']);
  assert.equal(json(await cli(['set', 'a', '--no-hub'])).hub, false);
  assert.deepEqual(flagged(), []);
  json(await cli(['join', '--name', 'b', '--session', 's-b', '--hub']));
  assert.deepEqual(flagged(), ['b']);
  json(await cli(['join', '--name', 'b', '--session', 's-b']));
  assert.deepEqual(flagged(), ['b']);
  const notBoard = await cli(['set', 'page', '--hub']);
  assert.equal(notBoard.status, 2);
  assert.match(notBoard.stderr, /\/page is not a board/);
  const newPage = await cli(['join', '--name', 'new-page', '--session', 's-new', '--hub']);
  assert.equal(newPage.status, 2);
  assert.match(newPage.stderr, /\/new-page is not a board/);
  assert.equal(fs.existsSync(web('sites', 'new-page')), false);
  assert.equal(manifest().sites['new-page'], undefined);
  assert.equal((await cli(['set', 'a', '--hub', '--no-hub'])).status, 2);
  assert.deepEqual(flagged(), ['b']);
});

const HUB_ID = '5e551011-0000-4000-8000-000000000001';
// The session's transcript in folder, its last turn just now, so the start flow resumes it.
const turnNow = (session, folder) => {
  const file = path.join(home, '.claude', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`);
  write(file, '{}\n');
  return file;
};

test("hub resumes the hub board's session in the background, in its folder on the hub Orchestrators choice with the phone hook, then attaches this terminal", async () => {
  write(web('manifest.json'), hubManifest({ session: HUB_ID, repo }));
  const turn = turnNow(HUB_ID, repo);
  const before = calls().length;
  const r = await cli(['hub', '--repo', otherRepo], { input: 'hello' });
  fs.rmSync(turn);
  assert.deepEqual(r, { status: 0, stdout: 'foreground stdin: hello\n', stderr: 'foreground stderr\n' });
  const [resume, attach, ...more] = calls().slice(before);
  assert.deepEqual(resume.argv.slice(0, -1), ['--resume', HUB_ID, '--bg', ...tools('dev-hub'), '--name', 'dev-hub', '--permission-mode', 'auto', '--settings', BG_SETTINGS, '--model', 'opus']);
  assert.ok(resume.argv.at(-1).startsWith("/kickflip board 'dev-hub'\n"));
  assert.match(resume.argv.at(-1), /You are the hub session/);
  assert.deepEqual([resume.cwd, resume.isolation, resume.claudecode], [repo, 'none', null]);
  assert.deepEqual([attach.argv, attach.claudecode, more], [['attach', HUB_ID.slice(0, 8)], null, []]);
  assert.equal(manifest().sites['dev-hub'].owner.session, HUB_ID);
});

test("while the hub board's background session runs, hub only attaches to it and starts nothing", async () => {
  write(web('manifest.json'), hubManifest({ session: HUB_ID, repo }));
  const session = liveRecord(HUB_ID, repo, 'bg');
  const before = calls().length;
  try { assert.equal((await cli(['hub'])).status, 0); } finally { session.kill(); }
  assert.deepEqual(calls().slice(before).map((c) => c.argv), [['attach', HUB_ID.slice(0, 8)]]);
});

test('hub starts the hub board fresh when it has no session, in --repo or the cwd, which it records, with the hub doc pointer', async () => {
  for (const options of [{ args: ['--repo', otherRepo], dir: otherRepo, owner: undefined }, { args: [], dir: repo, owner: {} }]) {
    write(web('manifest.json'), hubManifest(options.owner));
    const before = calls().length;
    const r = await cli(['hub', ...options.args]);
    assert.equal(r.status, 0, r.stderr);
    const [start, attach] = calls().slice(before);
    assert.deepEqual([start.argv[0], start.argv.includes('--resume'), start.cwd], ['--bg', false, options.dir]);
    assert.ok(start.argv.at(-1).startsWith("/kickflip board 'dev-hub'\nThe hub joined this board for you"));
    assert.match(start.argv.at(-1), /You are the hub session/);
    assert.deepEqual(attach.argv, ['attach', start.id.slice(0, 8)]);
    const { owner } = manifest().sites['dev-hub'];
    assert.deepEqual([owner.session, owner.repo], [start.id, options.dir]);
  }
});

test('hub exits 2 with one line telling the owner to flag or join a hub board when no board has the flag', async () => {
  const before = calls().length;
  const page = { dir: repo, cmd: [process.execPath, path.join(SKILL, 'starter', 'server.mjs')] };
  const board = { dir: repo, cmd: boardCmd(repo), owner: { session: 's-hub', repo } };
  for (const m of [{ sites: {} }, { sites: { 'hub-orchestrator': page } }, { sites: { 'hub-orchestrator': board } }, { sites: { 'dev-hub': { ...page, hub: true } } },
    { sites: {}, starting: { 'hub-orchestrator': { session: 's-hub', repo } } }]) {
    write(web('manifest.json'), m);
    const r = await cli(['hub']);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, 'kickflip: No hub board is flagged; flag one with kickflip set <route> --hub, or run kickflip join --hub in its repo folder\n');
  }
  assert.equal(calls().length, before);
});

test("hub keeps claude attach's exit code", async () => {
  write(web('manifest.json'), hubManifest({ session: HUB_ID, repo }));
  const session = liveRecord(HUB_ID, repo, 'bg');
  try {
    for (const status of [7, 42]) {
      write(foregroundExit, String(status));
      assert.equal((await cli(['hub'])).status, status);
    }
  } finally {
    fs.rmSync(foregroundExit);
    session.kill();
  }
});

test("hub attaches to the session the hub's own start flow started first, and refuses one live in a terminal, a failed start or a missing recorded folder", async () => {
  const { hubSession, SessionError } = await import('./sessions.mjs');
  const m = hubManifest({ session: HUB_ID, repo });
  write(web('manifest.json'), m);
  const attached = [];
  const attach = async (short) => { attached.push(short); return { status: 9 }; };
  const raced = async () => {
    const now = manifest();
    now.sites['dev-hub'].owner.session = 'aaaaaaaa-1111-4111-8111-111111111111';
    write(web('manifest.json'), now);
    throw new SessionError('session aaaaaaaa is live', 'live');
  };
  assert.deepEqual(await hubSession({ start: raced, attach, live: () => new Map() }), { status: 9 });
  assert.deepEqual(attached, ['aaaaaaaa']);
  write(web('manifest.json'), m);
  const unstarted = async () => assert.fail('started');
  await assert.rejects(hubSession({ start: unstarted, attach, live: () => new Map([[HUB_ID, { pid: 1, kind: 'interactive' }]]) }), { reason: 'live' });
  await assert.rejects(hubSession({ start: async () => { throw new SessionError('claude --bg failed (1)', 'failed'); }, attach, live: () => new Map() }), { reason: 'failed' });
  assert.equal(attached.length, 1);
  const before = calls().length;
  m.sites['dev-hub'].owner.repo = path.join(home, 'gone');
  write(web('manifest.json'), m);
  const gone = await cli(['hub', '--repo', otherRepo]);
  assert.equal(gone.status, 1);
  assert.match(gone.stderr, /recorded folder .*gone/);
  delete m.sites['dev-hub'].owner.repo;
  write(web('manifest.json'), m);
  const r = await cli(['hub']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /has no folder recorded/);
  assert.equal(calls().length, before);
  const turn = turnNow(HUB_ID, otherRepo);
  assert.equal((await cli(['hub', '--repo', otherRepo])).status, 0);
  fs.rmSync(turn);
  const [resume] = calls().slice(before);
  assert.deepEqual([resume.cwd, resume.argv.slice(0, 2)], [otherRepo, ['--resume', HUB_ID]]);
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

test("while ps can't answer whether a session runs, no outage is recorded until the next check, and start, resume, stop and hub refuse", async () => {
  const { stopSession, hubSession } = await import('./sessions.mjs');
  const { checkListening, listenState } = await import('./boards.mjs');
  const dir = path.join(home, 'unknown-board');
  write(path.join(dir, 'board.json'), { title: 'Unknown' });
  write(path.join(dir, 'data', 'events.jsonl'), JSON.stringify({ id: 'u1', ts: new Date(Date.now() - 3600_000).toISOString(), kind: 'ask' }) + '\n');
  const m = { sites: { unknown: { dir, port: 1, cmd: boardCmd(dir), owner: { session: 's-unknown', repo, since: '2026-10-30T00:00:00Z' } } } };
  const board = { route: 'unknown', dir, watch: ['data/events.jsonl'], owner: m.sites.unknown.owner };
  write(web('deaf-state.json'), {});
  assert.deepEqual(checkListening({ manifest: m, running: null }), []);
  assert.deepEqual(read(web('deaf-state.json')), {});
  assert.equal(listenState(board, { running: null, wakes: {} }), 'asleep', 'with no watcher, an unknown session reads asleep, which is no outage');
  // This process stands for the watcher: its pid runs, and ps names it wait-events.mjs, or gives no answer, which
  // leaves it counted as the watcher.
  write(path.join(dir, 'data', 'watcher.json'), { pid: process.pid, since: new Date().toISOString() });
  const named = fakePs([{ pid: process.pid, args: 'node wait-events.mjs unknown s-unknown' }]);
  assert.equal(listenState(board, { running: null, wakes: {}, ps: named }), 'listening', 'a running watcher vouches for its session');
  assert.equal(listenState(board, { running: null, wakes: {}, ps: () => null }), 'listening', 'one ps gives no answer for still vouches');
  assert.equal(listenState(board, { running: null, wakes: {}, ps: fakePs([{ pid: process.pid, args: 'node other.mjs' }]) }), 'asleep', 'a reused pid does not');
  fs.rmSync(path.join(dir, 'data', 'watcher.json'));
  await assert.rejects(stopSession({ session: 's-unknown' }, { live: () => null, stop: async () => assert.fail('stopped') }), { reason: 'unknown' });
  write(web('manifest.json'), hubManifest({ session: HUB_ID, repo }));
  await assert.rejects(hubSession({ start: async () => assert.fail('started'), attach: async () => assert.fail('attached'), live: () => null }), { reason: 'unknown' });
  fs.rmSync(web('resume-state.json'), { force: true });

  // ps is asked only about a pid that runs.
  const session = liveRecord('s-unknown', repo);
  ps.stall(true);
  try {
    const before = calls().length;
    write(web('manifest.json'), { ...(fs.existsSync(web('manifest.json')) ? manifest() : {}), sites: { ...(fs.existsSync(web('manifest.json')) ? manifest().sites : {}), ...m.sites } });
    const refusals = [await cli(['resume', 'unknown']), await cli(['start', 'unknown'])];
    assert.deepEqual(refusals.map((x) => x.status), [1, 1]);
    for (const r of refusals) assert.match(r.stderr, /Couldn't tell whether session \S+ is live: ps gave no answer in time, as happens on a busy host\. Try again in a moment\./);
    assert.equal(calls().length, before, 'no second claude process');
    const listed = await cli(['sessions']);
    assert.match(listed.stdout, /^\/unknown  s-unknown  live unknown \(ps gave no answer\)  /m);
    delete m.sites.unknown;
    write(web('manifest.json'), { ...manifest(), sites: Object.fromEntries(Object.entries(manifest().sites).filter(([route]) => route !== 'unknown')) });
  } finally { ps.stall(false); session.kill(); }
});

test("the hub board's deaf session is stopped and resumed in the background, keeping its id", async () => {
  const { startOrchestrator } = await import('./sessions.mjs');
  write(web('manifest.json'), hubManifest({ session: HUB_ID, repo }));
  const ran = [];
  let running = new Map([[HUB_ID, { pid: 1, sessionId: HUB_ID, kind: 'bg' }]]);
  const r = await startOrchestrator('dev-hub', { deaf: true, lastTurn: () => Date.now(), live: () => running, stop: async () => { ran.push(['stopped']); running = new Map(); },
    run: async (argv) => { ran.push(argv); return { status: 0, stdout: argv[0] === 'agents' ? JSON.stringify([{ sessionId: HUB_ID, kind: 'background' }]) : `backgrounded · ${HUB_ID.slice(0, 8)} · Hub`, stderr: '' }; } });
  assert.deepEqual([r.session, r.previous, r.fresh, r.repo], [HUB_ID, HUB_ID, false, repo]);
  assert.deepEqual(ran.map((argv) => argv.slice(0, 3)), [['stopped'], ['agents', '--json', '--all'], ['--resume', HUB_ID, '--bg']]);
  assert.match(ran[2].at(-1), /You are the hub session/);
  assert.equal(manifest().sites['dev-hub'].owner.session, HUB_ID);
});

test('join, start and resume keep clone paths under the installed link across a clone move', async () => {
  const clone = path.join(home, 'dev', 'kickflip clone');
  for (const dir of PACKAGE_DIRS) fs.cpSync(path.join(SKILL, dir), path.join(clone, dir), { recursive: true, filter: (file) => !file.endsWith('.test.mjs') });
  const { installLinks } = await import('../bin/install.mjs');
  const [{ link }] = installLinks({ home, cloneRoot: clone });
  const dir = path.join(clone, 'test-board');
  const pendingRepo = path.join(clone, '.repos', 'owner', 'project');
  const entry = { dir, port: 0, cmd: [process.execPath, path.join(clone, 'board', 'server.mjs'), dir], owner: { session: 's-linked', repo: clone } };
  write(web('manifest.json'), { sites: { linked: entry }, starting: { pending: { repo: pendingRepo } }, closed: { saved: { site: structuredClone(entry) } } });
  json(await cli(['join', '--name', 'linked', '--session', 's-linked', '--template', 'board', '--items', path.join(clone, 'cards.json')], { cwd: clone, entry: link }));
  const saved = manifest();
  const storedDir = path.join(link, 'test-board');
  const storedCmd = [saved.sites.linked.cmd[0], path.join(link, 'board', 'server.mjs'), storedDir];
  assert.deepEqual(saved.sites.linked.cmd, storedCmd);
  assert.deepEqual([saved.sites.linked.dir, saved.sites.linked.owner.repo, saved.starting.pending.repo], [storedDir, link, path.join(link, '.repos', 'owner', 'project')]);
  assert.deepEqual([saved.closed.saved.site.dir, saved.closed.saved.site.cmd, saved.closed.saved.site.owner.repo], [storedDir, [process.execPath, ...storedCmd.slice(1)], link]);
  assert.equal(read(path.join(storedDir, 'board.json')).items, path.join(link, 'cards.json'));
  const started = json(await cli(['start', 'linked', '--repo', clone], { entry: link }));
  assert.equal(started.repo, link);
  assert.equal(manifest().sites.linked.owner.repo, link);
  const hook = JSON.parse(calls().at(-1).argv[calls().at(-1).argv.indexOf('--settings') + 1]).hooks.PermissionDenied[0].hooks[0];
  assert.equal(hook.command, `"${nodeBin()}" "${path.join(link, 'hub', 'permission-denied-hook.mjs')}"`);
  const resumed = json(await cli(['resume', 'linked'], { entry: link }));
  assert.equal(resumed.repo, link);
  assert.ok(calls().at(-1).argv.at(-1).startsWith("/kickflip board 'linked'\n"));
  const moved = clone + '-moved';
  fs.renameSync(clone, moved);
  fs.unlinkSync(link);
  fs.symlinkSync(moved, link);
  assert.ok(fs.statSync(saved.sites.linked.cmd[1]).isFile());
  json(await cli(['join', '--name', 'linked', '--session', resumed.session, '--template', 'board'], { cwd: moved, entry: link }));
  assert.deepEqual(manifest().sites.linked.cmd, storedCmd);
});

test('export bundles a board with its portable entry fields and the three hub settings once no builder is open, and import adds it to another host once with the join line that takes it over', async () => {
  const dir = path.join(home, 'boards', 'moving');
  const agent = path.join(dir, 'data', 'agents', 'M1.json');
  write(path.join(dir, 'board.json'), { title: 'Moving', items: 'data/items.json' });
  write(path.join(dir, 'data', 'items.json'), { title: 'Moving', items: [{ id: 'M1', title: 'One' }] });
  write(agent, { label: 'Builder', started: '2026-11-01T00:00:00Z' });
  write(path.join(dir, 'data', 'threads', 'moving__M1.jsonl'), '{"text":"hi"}\n');
  write(path.join(dir, 'data', '.watch-cursor-s-moving.json'), { 'data/events.jsonl': 3 });
  write(path.join(dir, 'data', 'watcher.json'), { pid: 1 });
  write(path.join(dir, 'public', 'prototype-x.html'), '<p>x</p>');
  const entry = { watch: ['data/events.jsonl'], created: '2026-10-29T00:00:00.000Z', title: 'Moving', description: 'Moves', icon: 'server', color: '#f97316', hub: true, github: 'o/r', branch: 'main' };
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
  assert.deepEqual(json(await cli(['export', 'moving', '--out', file])), {
    route: 'moving', file, entry: ['title', 'description', 'icon', 'color', 'created', 'watch', 'hub', 'github', 'branch'],
    dropped: ['dir', 'port', 'cmd', 'owner', 'updated', 'restart_at'], settings: ['notifications', 'nightly', 'codexShare'],
  });
  const listed = execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).trim().split('\n').filter((l) => !l.endsWith('/')).sort();
  assert.deepEqual(listed, ['README.md', 'export.json', 'site/board.json', 'site/data/agents/M1.json', 'site/data/items.json', 'site/data/threads/moving__M1.jsonl', 'site/public/prototype-x.html'].map((f) => `kickflip-board/${f}`));
  assert.equal((await cli(['export', 'moving', '--out', file])).status, 2);

  const other = path.join(home, 'new-mac');
  const otherWeb = (...p) => path.join(other, '.claude', 'kickflip', ...p);
  const mine = path.join(other, 'mine');
  write(otherWeb('manifest.json'), { sites: { mine: { dir: mine, port: 4600, cmd: boardCmd(mine), hub: true } } });
  write(otherWeb('settings.json'), { codexShare: 'auto', rules: [{ id: 'r2', text: 'New rule' }], pauseAt: 70 });
  const imported = json(await cli(['import', file], { env: { HOME: other } }));
  const moved = otherWeb('sites', 'moving');
  const site = read(otherWeb('manifest.json')).sites.moving;
  assert.deepEqual(imported, { route: 'moving', dir: moved, port: site.port, settings: ['notifications', 'nightly', 'codexShare'], hub: false, join: "kickflip board Moving --session <this session's id> --label 'Love'\\''s board' --force" });
  const { hub, ...portable } = entry;
  assert.deepEqual(site, { ...portable, dir: moved, port: site.port, cmd: [nodeBin(), path.join(SKILL, 'board', 'server.mjs'), moved], updated: site.updated });
  assert.notEqual(site.port, 4600);
  assert.deepEqual(read(otherWeb('settings.json')), { ...carried, rules: [{ id: 'r2', text: 'New rule' }], pauseAt: 70 });
  assert.equal(fs.readFileSync(path.join(moved, 'data', 'threads', 'moving__M1.jsonl'), 'utf8'), '{"text":"hi"}\n');
  assert.deepEqual(fs.readdirSync(otherWeb()).filter((f) => !f.startsWith('audit-')).sort(), ['manifest.json', 'settings.json', 'sites']);
  assert.deepEqual(readSettingLines(otherWeb('audit.jsonl')).map((e) => [e.setting, e.old, e.new]).sort(), [['codexShare', 'auto', 'off'], ['nightly', undefined, '23:00'], ['notifications.on', undefined, true]], 'each hub setting the import moved is in that hub’s audit');

  const again = await cli(['import', file], { env: { HOME: other } });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /\/moving already exists on this host/);
});
