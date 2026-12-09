import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

// docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md
// kickflip attach registers the hub's MCP endpoint at user scope through claude mcp, so every new session on this host
// has it with no flags.
const CLI = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));

// Runs kickflip attach with a stand-in claude that logs each call and fails the ones fail names. → {status, stdout, stderr, calls}
function attach(t, { fail = '' } = {}) {
  const home = tempDir('kickflip-attach-');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const log = path.join(home, 'calls');
  const claude = path.join(home, 'claude');
  fs.writeFileSync(claude, `#!/bin/sh\necho "$*" >> "${log}"\ncase "$*" in *"${fail || 'never'}"*) echo "claude says no" >&2; exit 1;; esac\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, [CLI, 'attach'], { encoding: 'utf8', env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '4777', KICKFLIP_CLAUDE: claude } });
  return { ...r, calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [] };
}

test('attach drops any earlier registration and adds the hub endpoint at user scope, under its own server name', (t) => {
  const r = attach(t, { fail: 'mcp remove' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [
    'mcp remove --scope user kickflip-hub',
    'mcp add --scope user --transport http kickflip-hub http://127.0.0.1:4777/_hub/mcp',
  ]);
  assert.match(r.stdout, /kickflip-hub/);
  assert.match(r.stdout, /new Claude session/);
});

test("attach fails with claude's own words when the add is refused", (t) => {
  const r = attach(t, { fail: 'mcp add' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /claude says no/);
});
