import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

const CLI = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));
const LISTED = ['init', 'doctor', 'update', 'uninstall', 'tailnet', 'feedback', 'board', 'page', 'join', 'handoff', 'attach', 'mcp'];
const UNLISTED = ['start', 'resume', 'url', 'set', 'push', 'sessions'];

const help = (...args) => helpWith(null, ...args);
// Runs the CLI on a HOME holding manifest, and gives the manifest back after.
const helpWith = (manifest, ...args) => {
  const home = tempDir('kickflip-help-');
  const file = `${home}/.claude/kickflip/manifest.json`;
  if (manifest) {
    fs.mkdirSync(`${home}/.claude/kickflip`, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(manifest));
  }
  try {
    const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1' } });
    return { ...r, manifest: manifest && JSON.parse(fs.readFileSync(file, 'utf8')) };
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

// [The terminal keeps fewer board commands](../docs/adr/2026-12-25-0440-the-terminal-keeps-fewer-board-commands.md)
test('a dropped command says in one line where it went, and exits 2', () => {
  /** @type {[string, RegExp][]} */
  const dropped = [['start', /kickflip attach/], ['resume', /kickflip attach/], ['close', /Board Settings/], ['rename', /Board Settings/], ['reopen', /Hub settings/]];
  for (const [cmd, said] of dropped) {
    const r = help(cmd, 'shop');
    assert.deepEqual([r.status, r.stdout, r.stderr.trimEnd().split('\n').length], [2, '', 1], `${cmd}: ${r.stderr}`);
    assert.match(r.stderr, said, cmd);
  }
});

test('leave takes a page off, and on a board refuses, naming Board Settings', () => {
  const manifest = { sites: { shop: { dir: '/x', cmd: ['node', '/x/board/server.mjs', '/x'] }, learn: { dir: '/y' } } };
  const board = helpWith(manifest, 'leave', 'shop');
  assert.equal(board.status, 2, board.stderr);
  assert.match(board.stderr, /\/shop is a board; close it in Board Settings/);
  assert.deepEqual(board.manifest, manifest);
  const page = helpWith(manifest, 'leave', 'learn');
  assert.equal(page.status, 0, page.stderr);
  assert.deepEqual(Object.keys(page.manifest.sites), ['shop']);
});
