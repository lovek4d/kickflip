import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

// docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md
// kickflip mcp add registers the hub's MCP endpoint at user scope through claude mcp, so every new session on this host
// has it with no flags.
const CLI = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));

// Runs kickflip mcp add, or remove, with a stand-in claude that logs each call and fails the ones fail names. → {status, stdout, stderr, calls}
function mcp(t, { fail = '', home = tempDir('kickflip-mcp-'), command = 'add' } = {}) {
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const log = path.join(home, 'calls');
  const claude = path.join(home, 'claude');
  fs.writeFileSync(claude, `#!/bin/sh\necho "$*" >> "${log}"\ncase "$*" in *"${fail || 'never'}"*) echo "claude says no" >&2; exit 1;; esac\n`, { mode: 0o755 });
  const r = spawnSync(process.execPath, [CLI, 'mcp', command], { encoding: 'utf8', env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '4777', KICKFLIP_CLAUDE: claude } });
  return { ...r, home, calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [] };
}

// docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md
test('mcp add links the kickflip-tickets skill through the kickflip skill, once, and never over something else', (t) => {
  const first = mcp(t);
  assert.equal(first.status, 0, first.stderr);
  const link = path.join(first.home, '.claude', 'skills', 'kickflip-tickets');
  assert.equal(fs.readlinkSync(link), path.join(first.home, '.claude', 'skills', 'kickflip', 'tickets', 'kickflip-tickets'));
  assert.match(first.stdout, /kickflip-tickets skill/);
  const again = mcp(t, { home: first.home });
  assert.equal(again.status, 0, again.stderr);
  const taken = tempDir('kickflip-mcp-');
  fs.mkdirSync(path.join(taken, '.claude', 'skills', 'kickflip-tickets'), { recursive: true });
  const refused = mcp(t, { home: taken });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /refusing to replace .*kickflip-tickets/);
});

test('the kickflip-tickets skill the link names is in the package', () => {
  const skill = fs.readFileSync(fileURLToPath(new URL('../tickets/kickflip-tickets/SKILL.md', import.meta.url)), 'utf8');
  assert.match(skill, /^---\nname: kickflip-tickets\n/);
  assert.match(skill, /kickflip tickets wait/);
});

test('mcp add drops any earlier registration and adds the hub endpoint at user scope, under its own server name', (t) => {
  const r = mcp(t, { fail: 'mcp remove' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [
    'mcp remove --scope user kickflip-hub',
    'mcp add --scope user --transport http kickflip-hub http://127.0.0.1:4777/_hub/mcp',
  ]);
  assert.match(r.stdout, /kickflip-hub/);
  assert.match(r.stdout, /new Claude session/);
});

test("mcp add fails with claude's own words when the add is refused", (t) => {
  const r = mcp(t, { fail: 'mcp add' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /claude says no/);
});

// kickflip mcp remove takes away what mcp add added: the hub's MCP server, and the kickflip-tickets skill link while it points into kickflip.
test('mcp remove removes the hub server and the tickets skill link, and succeeds when mcp add never ran', (t) => {
  const first = mcp(t);
  const link = path.join(first.home, '.claude', 'skills', 'kickflip-tickets');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  fs.rmSync(path.join(first.home, 'calls'));
  const r = mcp(t, { home: first.home, command: 'remove' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, ['mcp remove --scope user kickflip-hub']);
  assert.equal(fs.lstatSync(link, { throwIfNoEntry: false }), undefined);
  const never = mcp(t, { command: 'remove', fail: 'mcp remove' });
  assert.equal(never.status, 0, never.stderr);
});

test("mcp remove leaves a kickflip-tickets skill that is not kickflip's", (t) => {
  const home = tempDir('kickflip-mcp-');
  const skills = path.join(home, '.claude', 'skills');
  const link = path.join(skills, 'kickflip-tickets');
  fs.mkdirSync(link, { recursive: true });
  const dir = mcp(t, { home, command: 'remove' });
  assert.equal(dir.status, 0, dir.stderr);
  assert.ok(fs.existsSync(link));
  fs.rmSync(link, { recursive: true });
  fs.symlinkSync(path.join(home, 'elsewhere'), link, 'dir');
  const other = mcp(t, { home, command: 'remove' });
  assert.equal(other.status, 0, other.stderr);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
});
