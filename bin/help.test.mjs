import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

const CLI = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));
const LISTED = ['init', 'doctor', 'update', 'uninstall', 'tailnet', 'feedback', 'board', 'page', 'join', 'handoff', 'attach', 'mcp'];
const UNLISTED = ['start', 'resume', 'url', 'set', 'push', 'sessions'];

const help = (...args) => {
  const home = tempDir('kickflip-help-');
  try {
    return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1' } });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
};

for (const [name, args, status] of [['kickflip --help', ['--help'], 0], ['kickflip with no command', [], 0], ['an unknown command', ['frobnicate'], 2]]) {
  test(`${name} lists only the setup and config commands`, () => {
    const r = help(...args);
    assert.equal(r.status, status, r.stderr);
    for (const cmd of LISTED) assert.match(r.stdout, new RegExp(`^  kickflip ${cmd}\\b`, 'm'), `${cmd} listed`);
    for (const cmd of UNLISTED) assert.doesNotMatch(r.stdout, new RegExp(`^  kickflip ${cmd}\\b`, 'm'), `${cmd} not listed`);
    assert.match(r.stdout.trimEnd().split('\n').at(-1), /docs\/reference\.md/);
  });
}
