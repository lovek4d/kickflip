import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stampEnv } from '../../board/actor.mjs';
import { tempDir } from '../../shared/temp-dir.mjs';

const hook = fileURLToPath(new URL('./usage-gate.mjs', import.meta.url));
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); };

// [Force run runs one task past every hold but the limit itself](../../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
test("the agent of a task on Force run launches its own agents under Pause hub and hears nothing of it, and any other task's doesn't", () => {
  const home = tempDir('usage-gate-hook-');
  const site = path.join(home, 'site');
  write(path.join(home, '.claude', 'kickflip', 'settings.json'), { paused_until: 'forever' });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 't' });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'A1', title: 'feat: one', force_run: '2026-12-29T14:00:00.000Z' }, { id: 'A2', title: 'feat: two' }] });
  const run = (key, input) => spawnSync(process.execPath, [hook], { input: JSON.stringify(input), encoding: 'utf8',
    env: { ...process.env, HOME: home, ...stampEnv('builder', { key, agent: 'main', label: 'Builder' }, site) } }).stdout;
  const agent = { hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'Agent' };
  assert.equal(run('t/A1', agent), '');
  assert.equal(run('t/A1', { hook_event_name: 'SessionStart', session_id: 's1' }), '');
  for (const key of ['t/A2', 't/GONE']) assert.equal(JSON.parse(run(key, agent)).hookSpecificOutput.permissionDecision, 'deny', key);
});

// docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
test('a session hears Pause hub and can launch no agent under it, and hears nothing with no pause', () => {
  const home = tempDir('usage-gate-hook-');
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  const until = new Date(Date.now() + 3600_000).toISOString();
  const run = (input) => {
    const r = spawnSync(process.execPath, [hook], { input: JSON.stringify(input), env: { ...process.env, HOME: home }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.equal(run({ hook_event_name: 'UserPromptSubmit', session_id: 's1' }), '');
  assert.equal(run({ hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'Agent' }), '');
  write(settings, { paused_until: until });
  assert.equal(run({ hook_event_name: 'UserPromptSubmit', session_id: 's1' }).trim(),
    `The owner paused the hub. Running steps finish; builders and agents are paused until ${until}; keep sorting, readying and answering.`);
  const denied = JSON.parse(run({ hook_event_name: 'PreToolUse', session_id: 's1', tool_name: 'Agent' }));
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /the owner paused the hub/);
  write(settings, { paused_until: 'forever' });
  assert.equal(run({ hook_event_name: 'SessionStart', session_id: 's1' }).trim(),
    'The owner paused the hub. Running steps finish; builders and agents are paused until the owner resumes it; keep sorting, readying and answering.');
});

test('past the pause line a session hears it and can launch no agent, by either tool name, until Keep going or a higher line; a bad input or usage file says nothing', () => {
  const plugin = JSON.parse(fs.readFileSync(new URL('./hooks.json', import.meta.url), 'utf8'));
  const commandOf = (event) => plugin.hooks[event].flatMap((g) => g.hooks.map((h) => ({ matcher: g.matcher, command: h.command }))).find((h) => h.command.includes('/usage-gate.mjs'));
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PreToolUse']) assert.equal(commandOf(event).command, 'node "$HOME/.claude/skills/kickflip/hooks-plugin/hooks/usage-gate.mjs"', event);
  assert.equal(commandOf('PreToolUse').matcher, 'Agent|Task');

  const home = tempDir('usage-gate-hook-');
  const dir = path.join(home, '.claude', 'kickflip');
  const until = new Date(Date.now() + 3600_000).toISOString();
  write(path.join(dir, 'usage.json'), { claude: { at: new Date().toISOString(), five_hour: { used_percentage: 91, resets_at: until } } });
  const run = (event, input = {}) => {
    const r = spawnSync(process.execPath, [hook], { input: typeof input === 'string' ? input : JSON.stringify({ hook_event_name: event, ...input }), env: { ...process.env, HOME: home }, encoding: 'utf8' });
    assert.deepEqual([r.status, r.stderr], [0, '']);
    return r.stdout;
  };
  assert.match(run('SessionStart'), /Running steps finish; builders and agents are paused until/);
  for (const tool_name of ['Agent', 'Task']) {
    const out = JSON.parse(run('PreToolUse', { tool_name })).hookSpecificOutput;
    assert.deepEqual([out.hookEventName, out.permissionDecision], ['PreToolUse', 'deny']);
    assert.match(out.permissionDecisionReason, /The owner can tap Keep going on the Hub page/);
  }
  assert.equal(run('PreToolUse', { tool_name: 'Bash' }), '');
  assert.equal(run('PreToolUse', '{'), '');
  write(path.join(dir, 'settings.json'), { keepGoing: { window: 'five_hour', until } });
  assert.match(run('SessionStart'), /Keep going is on: work runs past the pause line until .* spending usage/);
  assert.equal(run('PreToolUse', { tool_name: 'Agent' }), '');
  write(path.join(dir, 'settings.json'), { pauseAt: 100 });
  assert.equal(run('SessionStart'), '');
  fs.writeFileSync(path.join(dir, 'usage.json'), '{');
  assert.equal(run('UserPromptSubmit'), '');
});
