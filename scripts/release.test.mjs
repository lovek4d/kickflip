import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';
import { calls, fakeGh, writeRuns } from '../shared/fake-gh.mjs';
import { MIGRATIONS } from '../board/migrations.mjs';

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

test('the release script works out minor and major from the newest v* tag', () => {
  for (const [bump, want] of [['minor', '0.30.0'], ['major', '1.0.0']]) {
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

// [Tests stay lean by counted ceilings](../docs/adr/2026-12-31-1610-tests-stay-lean-by-counted-ceilings.md)
test('the release script names the migrations every ledger lists, and none one still lacks', () => {
  const [ran, lacked] = MIGRATIONS.filter((m) => m.scope === 'board').map((m) => m.id);
  const { repo } = taggedRepo('release-ledgers-', '0.29.3');
  const home = tempDir('release-ledgers-home-');
  const sites = Object.fromEntries([['shop', [ran, lacked]], ['desk', [ran]]].map(([route, migrated]) => {
    const dir = path.join(home, String(route));
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'migrated.json'), JSON.stringify({ migrated }));
    return [route, { dir, port: 1, cmd: ['node', '/x/board/server.mjs'] }];
  }));
  fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'manifest.json'), JSON.stringify({ sites }));
  const r = spawnSync(process.execPath, [script, 'patch', '--ref', '#9'], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.split('\n').filter((l) => l.startsWith('every ledger lists')), [`every ledger lists ${ran}: retire each in board/migrations.mjs, with its code and tests`]);
});

// [A red test run on main is a hub fault, and a release refuses it](../docs/adr/2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md)
// A kickflip checkout (origin lovek4d/kickflip) at v0.29.3 with one commit on it, and a fake gh whose gh run list
// answers `answers` in turn; run() runs the release with them.
function upstreamRelease(prefix, answers) {
  const { repo, git } = taggedRepo(prefix, '0.29.3');
  git('remote', 'add', 'origin', 'https://github.com/lovek4d/kickflip.git');
  const ghDir = tempDir(`${prefix}gh-`);
  writeRuns(ghDir, 'lovek4d/kickflip', answers);
  const env = { ...process.env, HOME: ghDir, PATH: `${fakeGh(ghDir)}:${process.env.PATH}`, KICKFLIP_TEST_RELEASE_POLL_MS: '10' };
  const run = () => spawnSync(process.execPath, [script, 'patch', '--ref', '#9'], { cwd: repo, encoding: 'utf8', env });
  const head = git('rev-parse', 'HEAD');
  const asked = () => calls(ghDir).filter((a) => a[0] === 'run');
  const done = () => { fs.rmSync(repo, { recursive: true, force: true }); fs.rmSync(ghDir, { recursive: true, force: true }); };
  return { git, run, head, asked, done };
}
const ghRun = (id, workflowName, status, conclusion) => ({ databaseId: id, workflowName, headSha: 'x', status, conclusion, url: `https://github.com/lovek4d/kickflip/actions/runs/${id}`, createdAt: `2026-12-17T0${id}:00:00Z` });

test("the release script refuses while GitHub's push run on the commit it releases failed, and changes nothing", () => {
  const r = upstreamRelease('release-red-', [[ghRun(1, 'test', 'completed', 'failure')]]);
  const out = r.run();
  assert.equal(out.status, 1);
  assert.equal(out.stderr, `main is red: test failed on ${r.head.slice(0, 8)} (https://github.com/lovek4d/kickflip/actions/runs/1). Fix main, then release.\n`);
  assert.deepEqual(r.asked(), [['run', 'list', '--repo', 'lovek4d/kickflip', '--commit', r.head, '--event', 'push', '--limit', '20', '--json', 'databaseId,workflowName,headSha,status,conclusion,url,createdAt']]);
  assert.equal(r.git('log', '-1', '--format=%s'), 'fix: one');
  assert.equal(r.git('status', '--porcelain'), '');
  r.done();
});

// [A cancelled run is no result](../docs/adr/2026-12-26-1446-a-cancelled-run-is-no-result.md)
test("the release script refuses a commit whose run was cancelled, saying to run it again, and changes nothing", () => {
  const r = upstreamRelease('release-cancelled-', [[ghRun(1, 'test', 'completed', 'cancelled')]]);
  const out = r.run();
  assert.equal(out.status, 1);
  assert.equal(out.stderr, `test's run on ${r.head.slice(0, 8)} was cancelled (https://github.com/lovek4d/kickflip/actions/runs/1): run it again, then release.\n`);
  assert.equal(r.git('log', '-1', '--format=%s'), 'fix: one');
  assert.equal(r.git('status', '--porcelain'), '');
  r.done();
});

test('the release script waits while the run on its commit is going, and releases once every workflow passed', () => {
  const r = upstreamRelease('release-wait-', [[ghRun(1, 'test', 'in_progress', '')], [ghRun(1, 'test', 'in_progress', '')], [ghRun(1, 'test', 'completed', 'success')]]);
  const out = r.run();
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.split('\n').filter((l) => l.startsWith('waiting')).join('\n'), `waiting on test on ${r.head.slice(0, 8)}: https://github.com/lovek4d/kickflip/actions/runs/1`, 'said once');
  assert.equal(r.asked().length, 3);
  assert.equal(r.git('log', '-1', '--format=%s'), 'chore(release): 0.29.4');
  r.done();
});

test('the release script refuses a commit GitHub ran no tests on, and changes nothing', () => {
  const r = upstreamRelease('release-unrun-', []);
  const out = r.run();
  assert.equal(out.status, 1);
  assert.equal(out.stderr, `GitHub has run no tests on ${r.head.slice(0, 8)}: push main, then release.\n`);
  assert.equal(r.git('log', '-1', '--format=%s'), 'fix: one');
  r.done();
});

test('the release script refuses when nothing landed since the newest v* tag, and changes nothing', () => {
  const { repo, git } = taggedRepo('release-none-', '0.29.3', { bare: true });
  const r = spawnSync(process.execPath, [script, 'patch', '--ref', '#9'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, 'no commit since v0.29.3: nothing to release\n');
  assert.equal(git('log', '-1', '--format=%s'), 'chore(release): 0.29.3');
  assert.equal(git('status', '--porcelain'), '');
  fs.rmSync(repo, { recursive: true, force: true });
});
