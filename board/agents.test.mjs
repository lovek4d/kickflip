import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { denialHookSettings, guardedHookSettings, launchAgent } from './agents.mjs';
import { until, untilTestEnds } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { runFailure } from '../shared/run-log.mjs';

// A fake agent that records how it ran, prints what it's given, and stays alive until the test process ends when stays.
function fakeAgent(dir, name, { stdout = '', stderr = '', stays = false } = {}) {
  const seen = path.join(dir, `${name}-seen.json`);
  const bin = path.join(dir, name);
  fs.writeFileSync(bin, `#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), nested: process.env.CLAUDECODE ?? null, env: process.env.KICKFLIP_TEST_AT_LAUNCH_PRIORITY ?? null }));
process.stdout.write(${JSON.stringify(stdout)});
process.stderr.write(${JSON.stringify(stderr)});
${stays ? untilTestEnds() : ''};
`);
  fs.chmodSync(bin, 0o755);
  return { bin, seen: () => JSON.parse(fs.readFileSync(seen, 'utf8')) };
}
const tmp = (name) => tempDir(name);
// A launch links kickflip under HOME (shared/board-cli.mjs kickflipBinDir), so this file runs in a scratch one.
process.env.HOME = tmp('agents-home-');
// The fake agents name their session at once, so a launch scans their log for it without a pause.
process.env.KICKFLIP_AGENT_SCAN_MS = '0';

// docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md
test('launchAgent runs claude -p in auto mode on the model in cwd, without the session’s CLAUDE_* variables, and reads the session id from its init event', async () => {
  const dir = tmp('agent-claude-');
  try {
    const init = JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-claude-1', model: 'claude-sonnet', cwd: dir });
    const fake = fakeAgent(dir, 'claude', { stdout: `${init}\n`, stays: true });
    const log =path.join(dir, 'logs', 'A1.log');
    const before = process.env.CLAUDECODE;
    process.env.CLAUDECODE = '1';
    let launched;
    try { launched = await launchAgent({ kind: 'claude', bin: fake.bin, model: 'sonnet', cwd: dir, site: '/s/shop', prompt: 'Build it.', log, sessionWait: Infinity }); } finally {
      if (before === undefined) delete process.env.CLAUDECODE; else process.env.CLAUDECODE = before;
    }
    assert.ok(Number.isInteger(launched.pid));
    assert.equal(launched.sessionId, 'sess-claude-1');
    assert.equal(launched.log, log);
    assert.deepEqual(fake.seen(), { argv: ['-p', 'Build it.', '--permission-mode', 'auto', '--model', 'sonnet', '--output-format', 'stream-json', '--verbose'], cwd: fs.realpathSync(dir), nested: null, env: null });
    assert.ok(fs.readFileSync(log, 'utf8').includes('sess-claude-1'), 'its output goes to the log');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-12-17-2230-a-codex-build-names-its-worktrees-git-dir-writable.md
test("launchAgent runs codex exec in the worktree under workspace-write, with the site, the repo's .git and the worktree's own git dir writable and network on, and reads the session id from its banner", async () => {
  const dir = tmp('agent-codex-');
  try {
    const repo = path.join(dir, 'repo');
    const worktree = path.join(dir, 'wt');
    fs.mkdirSync(repo);
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'start']);
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', worktree, '-b', 'A1']);
    const fake = fakeAgent(dir, 'codex', { stderr: 'OpenAI Codex v0.154.0\n--------\nworkdir: x\nsession id: 019a-codex-2\n--------\n', stays: true });
    const launched = await launchAgent({ kind: 'codex', bin: fake.bin, cwd: worktree, site: '/s/shop', prompt: 'Build it.', log: path.join(dir, 'A1.log'), sessionWait: Infinity });
    assert.equal(launched.sessionId, '019a-codex-2');
    const argv = fake.seen().argv;
    const common = path.join(fs.realpathSync(repo), '.git');
    const kickflip = path.join(process.env.HOME, '.claude', 'kickflip');
    assert.deepEqual(argv.slice(0, 19), [
      'exec', '--color', 'never', '--cd', worktree, '--sandbox', 'workspace-write',
      '--add-dir', '/s/shop', '--add-dir', common, '--add-dir', path.join(common, 'worktrees', 'wt'),
      '--add-dir', path.join(kickflip, 'logs'), '--add-dir', path.join(kickflip, 'builds', 'shop'),
      '-c', 'sandbox_workspace_write.network_access=true',
    ]);
    assert.ok(fs.statSync(path.join(kickflip, 'builds', 'shop')).isDirectory(), 'Codex needs each folder to exist');
    assert.equal(fake.seen().env, '1', 'the launch tells the test step it already runs at its priority');
    assert.equal(argv.at(-1), 'Build it.');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('launchAgent gives a codex agent in the main checkout its .git once', async () => {
  const dir = tmp('agent-codex-main-');
  try {
    const repo = path.join(dir, 'repo');
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    const fake = fakeAgent(dir, 'codex', { stderr: 'session id: 019a-codex-4\n', stays: true });
    await launchAgent({ kind: 'codex', bin: fake.bin, cwd: repo, site: '/s/shop', prompt: 'Build it.', log: path.join(dir, 'A1.log'), sessionWait: Infinity });
    const argv = fake.seen().argv;
    const dirs = argv.flatMap((arg, i) => (arg === '--add-dir' ? [argv[i + 1]] : []));
    const kickflip = path.join(process.env.HOME, '.claude', 'kickflip');
    assert.deepEqual(dirs, ['/s/shop', path.join(repo, '.git'), path.join(kickflip, 'logs'), path.join(kickflip, 'builds', 'shop')]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-12-14-1757-a-codex-build-runs-claudes-guards-as-codex-hooks.md
// The guards' hooks from a Codex launch's argv: each matcher, and each command run as Codex runs it, through the shell
// with the hook's input on stdin. → {matchers, guards: [(command, cwd) → the deny reason or null]}.
function codexHooks(argv) {
  assert.equal(argv.filter((a) => a === '--dangerously-bypass-hook-trust').length, 1, 'Codex skips a hook nobody trusted');
  const value = argv[argv.findIndex((a) => a.startsWith('hooks.PreToolUse='))];
  const strings = (field) => [...value.matchAll(new RegExp(`${field}=("(?:[^"\\\\]|\\\\.)*")`, 'g'))].map(([, s]) => JSON.parse(s));
  const guards = strings('command').map((hook) => (command, cwd) => {
    const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command } });
    const out = execFileSync('/bin/sh', ['-c', hook], { input, cwd, encoding: 'utf8' }).trim();
    return out ? JSON.parse(out).hookSpecificOutput.permissionDecisionReason : null;
  });
  return { matchers: strings('matcher'), guards };
}

test("launchAgent gives codex the builder guard for every run, and a card's own build the worktree guard, as hooks it runs untrusted", async () => {
  const dir = tmp('agent-codex-guard-');
  try {
    const worktree = path.join(process.env.HOME, '.claude', 'kickflip', 'worktrees', 'shop', 'A1');
    fs.mkdirSync(worktree, { recursive: true });
    const fake = fakeAgent(dir, 'codex', { stderr: 'session id: 019a-codex-3\n', stays: true });
    const hooksOf = async (role, agent) => {
      await launchAgent({ kind: 'codex', bin: fake.bin, cwd: worktree, site: path.join(dir, 'shop'), prompt: 'Build it.', role, run: { key: 'w/A1', agent }, log: path.join(dir, `${agent}.log`), sessionWait: Infinity });
      return codexHooks(fake.seen().argv);
    };
    const refusals = (guards, command) => guards.map((guard) => guard(command, worktree)).filter(Boolean);

    const own = await hooksOf('builder', 'main');
    assert.deepEqual(own.matchers, ['^Bash$', '^Bash$']);
    assert.match(refusals(own.guards, 'git push origin HEAD').join('\n'), /never pushes/);
    assert.match(refusals(own.guards, 'git -C /tmp status').join('\n'), /git only in its own worktree/);
    assert.match(refusals(own.guards, 'pkill node').join('\n'), /pkill/);
    const [write] = refusals(own.guards, 'echo x > board/a.mjs');
    assert.match(write, /Change files only with apply_patch/);
    assert.doesNotMatch(write, /Edit or Write/);
    assert.deepEqual(refusals(own.guards, 'git status && rg x board'), []);

    const helper = await hooksOf('builder', 'fix');
    assert.equal(helper.guards.length, 1, 'a run that is no card\'s own build gets the builder guard alone');
    assert.match(refusals(helper.guards, 'git push').join('\n'), /never pushes/);
    assert.deepEqual(refusals(helper.guards, 'echo x > board/a.mjs'), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md
test("launchAgent with a role gives claude its board's MCP tools for that role through the hub, left to auto mode, and the line naming them", async () => {
  const dir = tmp('agent-mcp-');
  const port = process.env.KICKFLIP_HUB_PORT;
  process.env.KICKFLIP_HUB_PORT = '4611';
  try {
    // The fake records its argv before it prints its init event, so the launch reading the session id has seen it.
    const fake = fakeAgent(dir, 'claude', { stdout: `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', cwd: dir })}\n`, stays: true });
    await launchAgent({ kind: 'claude', bin: fake.bin, model: 'opus', cwd: dir, site: path.join(dir, 'shop'), prompt: 'Build it.', role: 'builder', log: path.join(dir, 'A1.log'), sessionWait: Infinity });
    const argv = fake.seen().argv;
    const config = JSON.parse(argv[argv.indexOf('--mcp-config') + 1]);
    assert.deepEqual(config, { mcpServers: { kickflip: { type: 'http', url: 'http://127.0.0.1:4611/shop/mcp/builder' } } });
    assert.ok(!argv.includes('--allowedTools'), 'auto mode judges the tools, as it does Bash');
    assert.match(argv[argv.indexOf('--append-system-prompt') + 1], /mcp__kickflip__ tools\. Only if they are missing .* `kickflip board --site shop /);
    assert.equal(argv[argv.indexOf('--mcp-config') + 2], '--append-system-prompt', 'a flag ends --mcp-config\'s values');
    assert.deepEqual(argv.slice(0, 2), ['-p', 'Build it.']);
    assert.ok(!argv.includes('--effort'));
  } finally {
    if (port === undefined) delete process.env.KICKFLIP_HUB_PORT; else process.env.KICKFLIP_HUB_PORT = port;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test('launchAgent passes a picked thinking level as --effort, on a start and a resume, and no flag on default', async () => {
  const dir = tmp('agent-effort-');
  try {
    for (const [effort, resume, passed] of [['high', undefined, 'high'], ['max', 's', 'max'], ['default', undefined, null]]) {
      const fake = fakeAgent(dir, 'claude', { stdout: `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', cwd: dir })}\n`, stays: true });
      await launchAgent({ kind: 'claude', bin: fake.bin, model: 'opus', effort, resume, cwd: dir, site: path.join(dir, 'shop'), prompt: 'Build it.', log: path.join(dir, `${effort}.log`), sessionWait: Infinity });
      const { argv } = fake.seen();
      assert.equal(argv.includes('--effort') ? argv[argv.indexOf('--effort') + 1] : null, passed);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md
// docs/adr/2026-12-12-0404-a-builder-edits-and-runs-git-in-its-worktree-without-auto-modes-check.md
test("the Claude adapter's settings give a headless agent the PermissionDenied hook for every tool, naming its run", () => {
  const settings = denialHookSettings("/s/it's", 'w/A1', 'main');
  const [{ matcher, hooks: [hook] }] = settings.hooks.PermissionDenied;
  assert.equal(matcher, '*');
  assert.match(hook.command, /permission-denied-hook\.mjs" '\/s\/it'\\''s' 'w\/A1' 'main'$/);
  assert.deepEqual(Object.keys(settings), ['hooks']);
});

test("launchAgent with a run gives claude one --settings: the PermissionDenied hook naming its run, and a builder's allow rules and git guard for its own worktree", async () => {
  const dir = tmp('agent-denied-');
  const port = process.env.KICKFLIP_HUB_PORT;
  process.env.KICKFLIP_HUB_PORT = '4611';
  try {
    const fake = fakeAgent(dir, 'claude', { stdout: `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', cwd: dir })}\n`, stays: true });
    const site = path.join(dir, 'shop');
    const worktree = path.join(dir, 'wt');
    fs.mkdirSync(worktree);
    const settingsOf = async (role, agent) => {
      await launchAgent({ kind: 'claude', bin: fake.bin, model: 'opus', cwd: worktree, site, prompt: 'Build it.', role, run: { key: 'w/A1', agent }, log: path.join(dir, `${agent}.log`), sessionWait: Infinity });
      const argv = fake.seen().argv;
      assert.equal(argv.filter((a) => a === '--settings').length, 1);
      return JSON.parse(argv[argv.indexOf('--settings') + 1]);
    };
    const real = fs.realpathSync(worktree);
    const builder = await settingsOf('builder', 'main');
    assert.deepEqual(builder.hooks, guardedHookSettings(site, 'w/A1', 'main', real).hooks);
    assert.equal(builder.env, undefined, "none of an orchestrator session's command limits");
    assert.deepEqual(builder.permissions, { allow: [`Edit(/${real}/**)`, `Read(/${real}/**)`, 'Bash(git:*)', 'Bash(npx tsc -p .)'] });
    for (const [role, agent] of [['builder', 'fix'], ['planner', 'main'], ['reading', 'main'], ['visual', 'main']]) {
      const settings = await settingsOf(role, agent);
      assert.deepEqual(settings, denialHookSettings(site, 'w/A1', agent), `a ${role} run as ${agent} is left to auto mode`);
    }
  } finally {
    if (port === undefined) delete process.env.KICKFLIP_HUB_PORT; else process.env.KICKFLIP_HUB_PORT = port;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('launchAgent gives no session id for an agent that exits without one, and rejects when the agent does not start', async () => {
  const dir = tmp('agent-none-');
  try {
    const fake = fakeAgent(dir, 'claude', { stdout: 'ran\n' });
    const launched = await launchAgent({ kind: 'claude', bin: fake.bin, model: 'opus', cwd: dir, site: dir, prompt: 'x', log: path.join(dir, 'A1.log') });
    assert.equal(launched.sessionId, null);
    await assert.rejects(launchAgent({ kind: 'claude', bin: path.join(dir, 'missing'), model: 'opus', cwd: dir, site: dir, prompt: 'x', log: path.join(dir, 'A2.log') }), /ENOENT/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-11-13-2234-a-limit-a-person-sees-stays-and-its-test-passes-the-runner.md
test('launchAgent goes on without a session id once its session wait runs out, and the agent runs on', async () => {
  const dir = tmp('agent-wait-');
  const fake = path.join(dir, 'claude');
  fs.writeFileSync(fake, `#!${process.execPath}\n${untilTestEnds()}\n`);
  fs.chmodSync(fake, 0o755);
  let launched;
  try {
    launched = await launchAgent({ kind: 'claude', bin: fake, model: 'sonnet', cwd: dir, site: dir, prompt: 'x', log: path.join(dir, 'A1.log'), sessionWait: 0 });
    assert.equal(launched.sessionId, null);
    assert.doesNotThrow(() => process.kill(launched.pid, 0));
  } finally {
    if (launched) process.kill(launched.pid, 'SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// [A command's result is read from its exit code and JSON](../docs/adr/2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md)
test("an agent that ends on a signal has it in its log, on a line of its own after a cut one, which runFailure reads", async () => {
  const dir = tmp('agent-signal-');
  const ended = async (name, signal) => {
    const bin = path.join(dir, name);
    fs.writeFileSync(bin, `#!/bin/sh\nprintf 'panic: a cut line'\nkill -${signal} $$\n`, { mode: 0o755 });
    const log = path.join(dir, `${name}.log`);
    await launchAgent({ kind: 'claude', bin, model: 'sonnet', cwd: dir, site: dir, prompt: 'x', log, sessionWait: Infinity });
    return [fs.readFileSync(log, 'utf8'), runFailure(log)];
  };
  try {
    assert.deepEqual(await ended('trapped', 'TRAP'), ['panic: a cut line\n{"type":"kickflip-exit","signal":"SIGTRAP"}\n', 'its process crashed']);
    assert.equal((await ended('killed', 'KILL'))[1], 'its process ended without a result');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('launchAgent stops watching the log once it has the session id, so the agent exiting after its log is gone throws nothing', async () => {
  const dir = tmp('agent-gone-');
  const init = JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-gone', model: 'claude-sonnet', cwd: dir });
  const fake = fakeAgent(dir, 'claude', { stdout: `${init}\n`, stays: true });
  const launched = await launchAgent({ kind: 'claude', bin: fake.bin, model: 'sonnet', cwd: dir, site: dir, prompt: 'x', log: path.join(dir, 'logs', 'A1.log'), sessionWait: Infinity });
  assert.equal(launched.sessionId, 'sess-gone');
  fs.rmSync(dir, { recursive: true, force: true });
  process.kill(launched.pid);
  const thrown = [];
  const caught = (e) => thrown.push(e);
  process.on('uncaughtException', caught);
  try {
    await until(() => { try { process.kill(launched.pid, 0); return false; } catch { return true; } }, 'the agent never exited');
  } finally { process.off('uncaughtException', caught); }
  assert.deepEqual(thrown, []);
});

// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
test("an agent's TMPDIR is a run folder named by its own pid, so every Chrome it starts puts its singleton folder there", async () => {
  const dir = tmp('agent-tmpdir-');
  const seen = path.join(dir, 'seen');
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n%s\\n' "$TMPDIR" "$KICKFLIP_HOST_TMPDIR" > ${JSON.stringify(seen)}\n`, { mode: 0o755 });
  const { pid } = await launchAgent({ kind: 'claude', bin, model: 'sonnet', cwd: dir, site: dir, prompt: 'x', log: path.join(dir, 'a.log'), sessionWait: Infinity });
  const [given, host] = fs.readFileSync(seen, 'utf8').split('\n');
  assert.equal(path.dirname(given), path.join(process.env.HOME, '.claude', 'kickflip', 'tmp'));
  assert.ok(path.basename(given).startsWith(`run-${pid}-`), given);
  assert.ok(fs.existsSync(given), "the hub's sweep removes it once the agent is gone");
  assert.equal(host, process.env.TMPDIR);
});

// docs/adr/2026-11-05-2200-the-hub-pulls-a-new-version-itself-and-offers-restart.md
test('an agent launched by a process that is then killed keeps running, as builders do across a hub restart', async () => {
  const dir = tmp('agent-detached-');
  try {
    const fake = fakeAgent(dir, 'claude', { stdout: `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', cwd: dir })}\n`, stays: true });
    const launcher = path.join(dir, 'launcher.mjs');
    fs.writeFileSync(launcher, `import { launchAgent } from ${JSON.stringify(new URL('./agents.mjs', import.meta.url).href)};
const { pid } = await launchAgent({ kind: 'claude', bin: ${JSON.stringify(fake.bin)}, model: 'sonnet', cwd: ${JSON.stringify(dir)}, site: '/s/x', prompt: 'p', log: ${JSON.stringify(path.join(dir, 'a.log'))} });
console.log(pid);
setInterval(() => {}, 1000);
`);
    const hub = spawn(process.execPath, [launcher], { stdio: ['ignore', 'pipe', 'inherit'] });
    const agentPid = Number(await new Promise((resolve) => hub.stdout.once('data', (d) => resolve(String(d).trim()))));
    hub.kill('SIGKILL');
    await new Promise((resolve) => hub.once('exit', resolve));
    assert.doesNotThrow(() => process.kill(agentPid, 0));
    process.kill(agentPid);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md
test("launchAgent stamps a run with its role in the agent's environment and its MCP URL, and passes on no stamp of its own", async () => {
  const dir = tmp('agent-stamp-');
  const stamp = process.env.KICKFLIP_ACTOR;
  process.env.KICKFLIP_ACTOR = '{"role":"builder","run":{"key":"w/Z9","agent":"main","label":"Builder"}}';
  try {
    const seen = path.join(dir, 'env.json');
    const init = `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', cwd: dir })}\n`;
    const bin = path.join(dir, 'claude');
    fs.writeFileSync(bin, `#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ stamp: process.env.KICKFLIP_ACTOR ?? null, argv: process.argv.slice(2) }));
process.stdout.write(${JSON.stringify(init)});
${untilTestEnds()};
`);
    fs.chmodSync(bin, 0o755);
    const read = () => JSON.parse(fs.readFileSync(seen, 'utf8'));
    const run = { key: 'w/A1', agent: 'main', label: 'Lander' };
    await launchAgent({ kind: 'claude', bin, model: 'sonnet', cwd: dir, site: path.join(dir, 'shop'), prompt: 'Land it.', role: 'builder', run, log: path.join(dir, 'A1.log'), sessionWait: Infinity });
    const { stamp: given, argv } = read();
    assert.deepEqual(JSON.parse(given), { role: 'builder', run, site: path.join(dir, 'shop') });
    const url = new URL(JSON.parse(argv[argv.indexOf('--mcp-config') + 1]).mcpServers.kickflip.url);
    assert.equal(url.pathname, '/shop/mcp/builder');
    assert.deepEqual(JSON.parse(url.searchParams.get('run')), run);
    await launchAgent({ kind: 'claude', bin, model: 'sonnet', cwd: dir, site: path.join(dir, 'shop'), prompt: 'Look.', log: path.join(dir, 'A2.log'), sessionWait: Infinity });
    assert.equal(read().stamp, null, "a launch with no run carries no stamp, not even its launcher's");
  } finally {
    if (stamp === undefined) delete process.env.KICKFLIP_ACTOR; else process.env.KICKFLIP_ACTOR = stamp;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
