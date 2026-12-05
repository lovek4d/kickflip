import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { boardCli, kickflipBinDir } from './board-cli.mjs';
import { cloneRoot } from './repos.mjs';
import { tempDir } from './temp-dir.mjs';

test('the board CLI is one form, kickflip board --site <route>', () => {
  assert.equal(boardCli('shop'), 'kickflip board --site shop');
});

test('kickflipBinDir links kickflip to this install, relinks one naming another, and that kickflip runs', () => {
  const home = tempDir('board-cli-home-');
  const dir = kickflipBinDir(home);
  const link = path.join(dir, 'kickflip');
  assert.equal(dir, path.join(home, '.claude', 'kickflip', 'bin'));
  assert.equal(fs.readlinkSync(link), path.join(cloneRoot(), 'bin', 'kickflip.mjs'));
  fs.rmSync(link);
  fs.symlinkSync('/elsewhere/bin/kickflip.mjs', link);
  kickflipBinDir(home);
  assert.equal(fs.readlinkSync(link), path.join(cloneRoot(), 'bin', 'kickflip.mjs'));
  assert.deepEqual(fs.readdirSync(dir), ['kickflip'], 'no temporary link left behind');
  const r = spawnSync('kickflip', ['board', '--site', 'nowhere', '--help'], { env: { ...process.env, HOME: home, PATH: `${dir}:${path.dirname(process.execPath)}:/usr/bin:/bin` }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^usage: kickflip board --site <route> <command>/);
});
