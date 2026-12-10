import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PERMISSIONS, followReleaseHome, permissionFor, permissionsView, readPermissions, recordRefusal, setPermission, settingsFile } from './permissions.mjs';
import { writeScript } from './build-script.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const scratch = () => {
  const root = tempDir('board-permissions-');
  const folder = path.join(root, 'repo');
  const site = path.join(root, 'site');
  fs.mkdirSync(folder);
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  return { root, folder, site };
};
// Makes folder a git repo whose HEAD holds an executable .kickflip/release.
const releaseScriptIn = (folder) => {
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], { stdio: 'ignore' });
  git('init', '--quiet');
  fs.mkdirSync(path.join(folder, '.kickflip'));
  fs.writeFileSync(path.join(folder, '.kickflip', 'release'), '#!/bin/sh\n', { mode: 0o755 });
  git('add', '.kickflip');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'release script');
};
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const bash = (command, event = 'PermissionDenied') => ({ hook_event_name: event, tool_name: 'Bash', tool_input: { command } });

test('the switches are the fixed list, each naming the rule it writes', () => {
  assert.deepEqual(PERMISSIONS.map((p) => [p.name, p.rule]), [
    ['Push main after a land', 'Bash(git push origin main)'],
    ['Run release script', 'Bash(.kickflip/release *)'],
    ['Open draft PRs', 'Bash(gh pr create --draft *)'],
    ['Approve PRs', 'Bash(gh pr review *)'],
    ['Update PR branches from base', 'Bash(gh pr update-branch *)'],
  ]);
});

test('a switch writes its rule into a folder with no settings file and creates .claude', async () => {
  const { root, folder, site } = scratch();
  try {
    releaseScriptIn(folder);
    assert.deepEqual(await readPermissions(folder), { pushMain: false, runRelease: false, draftPr: false, approvePr: false, updatePrBranch: false });
    assert.deepEqual(await setPermission(folder, site, 'runRelease', true), { pushMain: false, runRelease: true, draftPr: false, approvePr: false, updatePrBranch: false });
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: ['Bash(.kickflip/release *)'] } });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("switching merges with what's there and off removes only its own rule", async () => {
  const { root, folder, site } = scratch();
  try {
    fs.mkdirSync(path.join(folder, '.claude'));
    const mine = { env: { A: '1' }, permissions: { allow: ['Bash(npm test)', 'Bash(git push origin main)'], deny: ['Bash(rm -rf *)'] } };
    fs.writeFileSync(settingsFile(folder), JSON.stringify(mine));
    assert.deepEqual(await readPermissions(folder), { pushMain: true, runRelease: false, draftPr: false, approvePr: false, updatePrBranch: false });
    await setPermission(folder, site, 'draftPr', true);
    assert.deepEqual(read(settingsFile(folder)), { ...mine, permissions: { ...mine.permissions, allow: [...mine.permissions.allow, 'Bash(gh pr create --draft *)'] } });
    await setPermission(folder, site, 'pushMain', false);
    await setPermission(folder, site, 'pushMain', false);
    assert.deepEqual(read(settingsFile(folder)), { ...mine, permissions: { ...mine.permissions, allow: ['Bash(npm test)', 'Bash(gh pr create --draft *)'] } });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a settings file that is not a JSON object stays as it is, and a bad switch is refused', async () => {
  const { root, folder, site } = scratch();
  try {
    fs.mkdirSync(path.join(folder, '.claude'));
    fs.writeFileSync(settingsFile(folder), '{ broken');
    await assert.rejects(setPermission(folder, site, 'runRelease', true), /isn’t a JSON object/);
    assert.equal(fs.readFileSync(settingsFile(folder), 'utf8'), '{ broken');
    fs.writeFileSync(settingsFile(folder), '{"permissions": []}');
    await assert.rejects(setPermission(folder, site, 'runRelease', true), /permissions isn’t an object/);
    await assert.rejects(setPermission(folder, site, 'rmEverything', true), /Send \{id, on\}/);
    await assert.rejects(setPermission(folder, site, 'runRelease', 'yes'), /Send \{id, on\}/);
    await assert.rejects(readPermissions(''), /no repo folder recorded/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a command matches the switch whose rule allows it, with * for any run of characters', () => {
  assert.equal(permissionFor('.kickflip/release ship 0.9.0 abc123')?.id, 'runRelease');
  assert.equal(permissionFor('git push origin v0.9.0'), null);
  assert.equal(permissionFor('git push origin main')?.id, 'pushMain');
  assert.equal(permissionFor('gh pr create --draft --title x')?.id, 'draftPr');
  assert.equal(permissionFor('gh pr review 3808 --repo Ever-Cars/evercars-backend --approve --body "ok"')?.id, 'approvePr');
  assert.equal(permissionFor('gh pr update-branch 1292 --repo lovek4d/kickflip')?.id, 'updatePrBranch');
  assert.equal(permissionFor('gh pr update-branch --rebase 1292')?.id, 'updatePrBranch');
  assert.equal(permissionFor('git push origin main --force')?.id, undefined);
  assert.equal(permissionFor('gh pr create --title x'), null);
  assert.equal(permissionFor(undefined), null);
});

// docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md: a denial shows on its card, never under a switch.
test('a refusal of a command its switch allows names that switch only while it is on, and no switch shows it', async () => {
  const { root, folder, site } = scratch();
  try {
    releaseScriptIn(folder);
    assert.equal(await recordRefusal(folder, site, bash('.kickflip/release ship 1.0.0 abc')), null, 'off: nothing to note');
    await setPermission(folder, site, 'runRelease', true);
    assert.equal(await recordRefusal(folder, site, bash('npm publish')), null);
    assert.equal(await recordRefusal(folder, site, { tool_name: 'Edit', tool_input: { file_path: '/x' } }), null);
    assert.equal(await recordRefusal(folder, site, bash('.kickflip/release ship 1.0.0 abc')), 'runRelease');
    assert.equal(await recordRefusal(folder, site, bash('.kickflip/release ship 1.0.1 abc', 'PermissionRequest')), 'runRelease');
    assert.equal(fs.existsSync(path.join(site, 'data', 'permission-refusals.json')), false);
    const view = await permissionsView(folder, site);
    assert.equal(view.file, settingsFile(folder));
    assert.deepEqual(view.permissions.map((p) => [p.id, p.on, p.unavailable, 'refused' in p]), [
      ['pushMain', false, null, false],
      ['runRelease', true, null, false],
      ['draftPr', false, null, false],
      ['approvePr', false, null, false],
      ['updatePrBranch', false, null, false],
    ]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md
test('a refused board CLI call is recorded as boardCli, a compound command holding one too, and no switch shows it', async () => {
  const { root, folder, site } = scratch();
  try {
    const at = new Date('2026-12-05T00:00:00Z');
    assert.equal(await recordRefusal(folder, site, bash('kickflip board --site shop item split shop/T-1 --into "a|a.md"'), at), 'boardCli');
    assert.deepEqual(read(path.join(site, 'data', 'permission-refusals.json')).boardCli, { command: 'kickflip board --site shop item split shop/T-1 --into "a|a.md"', how: 'denied', at: at.toISOString() });
    assert.equal(await recordRefusal(folder, site, bash('d=$(mktemp -d); kickflip board --site shop item add shop --ask x'), at), 'boardCli');
    assert.equal(await recordRefusal(folder, site, bash('node board/bin/board.mjs --site shop item add shop --ask x'), at), 'boardCli', 'the old forms are board CLI calls too');
    assert.equal(await recordRefusal(folder, site, bash('echo kickflip board'), at), null);
    assert.ok((await permissionsView(folder, site)).permissions.every((p) => !('refused' in p)));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md
test("Run release script can't be turned on in a repo with no .kickflip/release, and says so; it can still be turned off", async () => {
  const { root, folder, site } = scratch();
  try {
    fs.mkdirSync(path.join(folder, '.claude'));
    fs.writeFileSync(settingsFile(folder), JSON.stringify({ permissions: { allow: ['Bash(.kickflip/release *)'] } }));
    const row = async () => (await permissionsView(folder, site)).permissions.find((p) => p.id === 'runRelease');
    assert.deepEqual([(await row()).on, (await row()).unavailable], [true, 'No .kickflip/release in this repo, and none in kickflip']);
    assert.equal('needsReleaseScript' in (await row()), false);
    assert.deepEqual(await setPermission(folder, site, 'runRelease', false), { pushMain: false, runRelease: false, draftPr: false, approvePr: false, updatePrBranch: false });
    await assert.rejects(setPermission(folder, site, 'runRelease', true), /No \.kickflip\/release in this repo, and none in kickflip, so Run release script stays off\.$/);
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [] } });
    releaseScriptIn(folder);
    assert.equal((await row()).unavailable, null);
    assert.equal((await setPermission(folder, site, 'runRelease', true)).runRelease, true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
test("Run release script names kickflip's scripts/release once the site holds one, over the repo's, and follows a move of release's home", async () => {
  const { root, folder, site } = scratch();
  try {
    const kickflipRule = `Bash(${path.join(site, 'scripts', 'release')} *)`;
    const row = async () => (await permissionsView(folder, site)).permissions.find((p) => p.id === 'runRelease');
    assert.deepEqual([(await row()).unavailable, (await row()).rule], ['No .kickflip/release in this repo, and none in kickflip', 'Bash(.kickflip/release *)']);
    await assert.rejects(setPermission(folder, site, 'runRelease', true), /in this repo, and none in kickflip, so Run release script stays off\.$/);
    writeScript(site, 'release', '#!/bin/sh\n');
    assert.deepEqual([(await row()).unavailable, (await row()).rule], [null, kickflipRule], 'kickflip’s copy is enough, with none in the repo');
    assert.equal((await setPermission(folder, site, 'runRelease', true)).runRelease, true);
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [kickflipRule] } });
    assert.equal(permissionFor(`${path.join(site, 'scripts', 'release')} ship 1.0.0 abc`, site)?.id, 'runRelease');
    assert.equal(permissionFor('.kickflip/release ship 1.0.0 abc', site), null);
    assert.equal(await recordRefusal(folder, site, bash(`${path.join(site, 'scripts', 'release')} ship 1.0.0 abc`)), 'runRelease');

    releaseScriptIn(folder);
    fs.rmSync(path.join(site, 'scripts', 'release'));
    await followReleaseHome(folder, site, 'kickflip');
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: ['Bash(.kickflip/release *)'] } });
    assert.equal((await readPermissions(folder, site)).runRelease, true, 'still on, for the repo script');
    await followReleaseHome(folder, site, 'repo');
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: ['Bash(.kickflip/release *)'] } }, 'no move, no change');
    writeScript(site, 'release', '#!/bin/sh\n');
    await followReleaseHome(folder, site, 'repo');
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [kickflipRule] } });
    await setPermission(folder, site, 'runRelease', false);
    fs.rmSync(path.join(site, 'scripts', 'release'));
    await followReleaseHome(folder, site, 'kickflip');
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [] } }, 'an off switch stays off');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
