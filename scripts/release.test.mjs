import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'release.mjs');

// docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md
// docs/adr/2026-11-12-1251-land-tags-a-release-commit-and-pushes-the-tag.md
test('the release script bumps the version and commits "chore(release): X.Y.Z" listing the subjects since the last v* tag, oldest first, with its card\'s Refs trailer, and leaves the tag to land', () => {
  const repo = tempDir('release-');
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'x', version: '0.1.0' }, null, 2) + '\n');
  fs.writeFileSync(path.join(repo, 'package-lock.json'), JSON.stringify({ name: 'x', version: '0.1.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'x', version: '0.1.0' } } }, null, 2) + '\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'chore(release): 0.1.0');
  git('tag', 'v0.1.0');
  for (const [file, subject] of [['a', 'feat(board): one'], ['b', 'fix: two']]) {
    fs.writeFileSync(path.join(repo, file), file);
    git('add', '-A');
    git('commit', '--quiet', '-m', `${subject}\n\nRefs: #1`);
  }
  const usage = 'usage: node scripts/release.mjs patch|minor|major|<x.y.z> --ref <ref>\n';
  assert.equal(spawnSync(process.execPath, [script, '0.2', '--ref', '#9'], { cwd: repo, encoding: 'utf8' }).stderr, usage);
  assert.equal(spawnSync(process.execPath, [script, '0.2.0'], { cwd: repo, encoding: 'utf8' }).stderr, usage);
  const r = spawnSync(process.execPath, [script, '0.2.0', '--ref', '#9'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(git('log', '-1', '--format=%B'), 'chore(release): 0.2.0\n\n- feat(board): one\n- fix: two\n\nRefs: #9');
  assert.equal(git('tag', '--points-at', 'HEAD'), '', 'land tags the release once it lands');
  assert.equal(git('status', '--porcelain'), '');
  const shown = (file) => JSON.parse(git('show', `HEAD:${file}`));
  assert.deepEqual([shown('package.json').version, shown('package-lock.json').version], ['0.2.0', '0.2.0']);
  fs.rmSync(repo, { recursive: true, force: true });
});

test("the release script refuses on a fork's checkout and changes nothing", () => {
  const repo = tempDir('release-fork-');
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('remote', 'add', 'origin', 'https://github.com/someone/kickflip.git');
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'x', version: '0.1.0' }, null, 2) + '\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'chore(release): 0.1.0');
  git('tag', 'v0.1.0');
  const r = spawnSync(process.execPath, [script, '0.2.0', '--ref', '#9'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, "this checkout's origin is someone/kickflip, a fork: only lovek4d/kickflip releases kickflip\n");
  assert.equal(git('log', '-1', '--format=%s'), 'chore(release): 0.1.0');
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version, '0.1.0');
  fs.rmSync(repo, { recursive: true, force: true });
});

// A repo at v<tagged> with package.json and its lock at that version, and one commit on it unless `bare`.
function taggedRepo(prefix, tagged, { bare = false } = {}) {
  const repo = tempDir(prefix);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'x', version: tagged }, null, 2) + '\n');
  git('add', '-A');
  git('commit', '--quiet', '-m', `chore(release): ${tagged}`);
  git('tag', `v${tagged}`);
  if (!bare) {
    fs.writeFileSync(path.join(repo, 'a'), 'a');
    git('add', '-A');
    git('commit', '--quiet', '-m', 'fix: one');
  }
  return { repo, git };
}

test('the release script works out patch, minor and major from the newest v* tag', () => {
  for (const [bump, want] of [['patch', '0.29.4'], ['minor', '0.30.0'], ['major', '1.0.0']]) {
    const { repo, git } = taggedRepo(`release-${bump}-`, '0.29.3');
    const r = spawnSync(process.execPath, [script, bump, '--ref', '#9'], { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(git('log', '-1', '--format=%B'), `chore(release): ${want}\n\n- fix: one\n\nRefs: #9`);
    assert.equal(JSON.parse(git('show', 'HEAD:package.json')).version, want);
    fs.rmSync(repo, { recursive: true, force: true });
  }
  const { repo } = taggedRepo('release-bad-', '0.29.3');
  assert.equal(spawnSync(process.execPath, [script, 'micro', '--ref', '#9'], { cwd: repo, encoding: 'utf8' }).stderr, 'usage: node scripts/release.mjs patch|minor|major|<x.y.z> --ref <ref>\n');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('the release script refuses when nothing landed since the newest v* tag, and changes nothing', () => {
  for (const version of ['patch', '0.29.4']) {
    const { repo, git } = taggedRepo('release-none-', '0.29.3', { bare: true });
    const r = spawnSync(process.execPath, [script, version, '--ref', '#9'], { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.equal(r.stderr, 'no commit since v0.29.3: nothing to release\n');
    assert.equal(git('log', '-1', '--format=%s'), 'chore(release): 0.29.3');
    assert.equal(git('status', '--porcelain'), '');
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
