// docs/adr/2026-12-21-2030-a-board-session-refuses-instead-of-prompting.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('the hook a session started before the deny setting still names refuses its prompt at once', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('./permission-hook.mjs', import.meta.url))], { input: JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' } }), encoding: 'utf8' });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  const { hookEventName, decision } = JSON.parse(r.stdout).hookSpecificOutput;
  assert.deepEqual([hookEventName, decision.behavior], ['PermissionRequest', 'deny']);
  assert.match(decision.message, /open question on your board's task/);
});
