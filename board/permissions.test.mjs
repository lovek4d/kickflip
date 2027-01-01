import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { followReleaseHome, recordRefusal, runReleaseView, runsRelease, runsReleaseScript, setRunRelease, settingsFile } from './permissions.mjs';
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
const bash = (command) => ({ hook_event_name: 'PermissionDenied', tool_name: 'Bash', tool_input: { command } });
const RULE = 'Bash(.kickflip/release *)';

test('turning Run release script on writes its rule into a folder with no settings file and creates .claude', async () => {
  const { root, folder, site } = scratch();
  try {
    releaseScriptIn(folder);
    assert.equal(await runsRelease(folder), false);
    await setRunRelease(folder, site, true);
    assert.equal(await runsRelease(folder), true);
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [RULE] } });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("switching merges with what's there and off removes only its own rule", async () => {
  const { root, folder, site } = scratch();
  try {
    releaseScriptIn(folder);
    fs.mkdirSync(path.join(folder, '.claude'));
    const mine = { env: { A: '1' }, permissions: { allow: ['Bash(npm test)', 'Bash(git push origin main)'], deny: ['Bash(rm -rf *)'] } };
    fs.writeFileSync(settingsFile(folder), JSON.stringify(mine));
    assert.equal(await runsRelease(folder), false);
    await setRunRelease(folder, site, true);
    await setRunRelease(folder, site, true);
    assert.deepEqual(read(settingsFile(folder)), { ...mine, permissions: { ...mine.permissions, allow: [...mine.permissions.allow, RULE] } });
    await setRunRelease(folder, site, false);
    await setRunRelease(folder, site, false);
    assert.deepEqual(read(settingsFile(folder)), mine);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a settings file that is not a JSON object stays as it is, and a bad value is refused', async () => {
  const { root, folder, site } = scratch();
  try {
    releaseScriptIn(folder);
    fs.mkdirSync(path.join(folder, '.claude'));
    fs.writeFileSync(settingsFile(folder), '{ broken');
    await assert.rejects(setRunRelease(folder, site, true), /isn’t a JSON object/);
    assert.equal(fs.readFileSync(settingsFile(folder), 'utf8'), '{ broken');
    fs.writeFileSync(settingsFile(folder), '{"permissions": []}');
    await assert.rejects(setRunRelease(folder, site, true), /permissions isn’t an object/);
    await assert.rejects(setRunRelease(folder, site, 'yes'), /Send \{on\}/);
    await assert.rejects(runsRelease(''), /no repo folder recorded/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a command is the release script’s only when the rule allows it', () => {
  assert.equal(runsReleaseScript('.kickflip/release ship 0.9.0 abc123'), true);
  assert.equal(runsReleaseScript('git push origin v0.9.0'), false);
  assert.equal(runsReleaseScript('gh pr create --draft --title x'), false);
  assert.equal(runsReleaseScript(undefined), false);
});

// docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md: a denial shows on its card, never under the box.
test('a refusal of the release script is named only while the box is on', async () => {
  const { root, folder, site } = scratch();
  try {
    releaseScriptIn(folder);
    assert.equal(await recordRefusal(folder, site, bash('.kickflip/release ship 1.0.0 abc')), null, 'off: nothing to note');
    await setRunRelease(folder, site, true);
    assert.equal(await recordRefusal(folder, site, bash('npm publish')), null);
    assert.equal(await recordRefusal(folder, site, { tool_name: 'Edit', tool_input: { file_path: '/x' } }), null);
    assert.equal(await recordRefusal(folder, site, bash('.kickflip/release ship 1.0.0 abc')), 'runRelease');
    assert.equal(fs.existsSync(path.join(site, 'data', 'permission-refusals.json')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md
test('a refused board CLI call is recorded as boardCli, a compound command holding one too', async () => {
  const { root, folder, site } = scratch();
  try {
    const at = new Date('2026-12-05T00:00:00Z');
    assert.equal(await recordRefusal(folder, site, bash('kickflip board --site shop item split shop/T-1 --into "a|a.md"'), at), 'boardCli');
    assert.deepEqual(read(path.join(site, 'data', 'permission-refusals.json')).boardCli, { command: 'kickflip board --site shop item split shop/T-1 --into "a|a.md"', at: at.toISOString() });
    assert.equal(await recordRefusal(folder, site, bash('d=$(mktemp -d); kickflip board --site shop item add shop --ask x'), at), 'boardCli');
    assert.equal(await recordRefusal(folder, site, bash('node board/bin/board.mjs --site shop item add shop --ask x'), at), 'boardCli', 'the old forms are board CLI calls too');
    assert.equal(await recordRefusal(folder, site, bash('echo kickflip board'), at), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md
test('with no release script the box can’t be turned on, and one left on says why and can be turned off', async () => {
  const { root, folder, site } = scratch();
  try {
    fs.mkdirSync(path.join(folder, '.claude'));
    fs.writeFileSync(settingsFile(folder), JSON.stringify({ permissions: { allow: [RULE] } }));
    const why = 'No .kickflip/release in this repo, and none in kickflip';
    assert.deepEqual(await runReleaseView(folder, site), { on: true, rule: RULE, unavailable: why });
    await setRunRelease(folder, site, false);
    assert.deepEqual(await runReleaseView(folder, site), { on: false, rule: RULE, unavailable: why });
    await assert.rejects(setRunRelease(folder, site, true), /No \.kickflip\/release in this repo, and none in kickflip, so Run release script stays off\.$/);
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [] } });
    releaseScriptIn(folder);
    assert.equal((await runReleaseView(folder, site)).unavailable, null);
    await setRunRelease(folder, site, true);
    assert.equal(await runsRelease(folder, site), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
test("Run release script names kickflip's scripts/release once the site holds one, over the repo's, and follows a move of release's home", async () => {
  const { root, folder, site } = scratch();
  try {
    const kickflips = path.join(site, 'scripts', 'release');
    const kickflipRule = `Bash(${kickflips} *)`;
    await assert.rejects(setRunRelease(folder, site, true), /in this repo, and none in kickflip, so Run release script stays off\.$/);
    await writeScript(site, 'release', '#!/bin/sh\n');
    assert.deepEqual(await runReleaseView(folder, site), { on: false, rule: kickflipRule, unavailable: null }, 'kickflip’s copy is enough, with none in the repo');
    await setRunRelease(folder, site, true);
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [kickflipRule] } });
    assert.equal(runsReleaseScript(`${kickflips} ship 1.0.0 abc`, site), true);
    assert.equal(runsReleaseScript('.kickflip/release ship 1.0.0 abc', site), false);
    assert.equal(await recordRefusal(folder, site, bash(`${kickflips} ship 1.0.0 abc`)), 'runRelease');

    releaseScriptIn(folder);
    fs.rmSync(kickflips);
    await followReleaseHome(folder, site, kickflips);
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [RULE] } });
    assert.equal(await runsRelease(folder, site), true, 'still on, for the repo script');
    await followReleaseHome(folder, site, '.kickflip/release');
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [RULE] } }, 'no move, no change');
    await writeScript(site, 'release', '#!/bin/sh\n');
    await followReleaseHome(folder, site, '.kickflip/release');
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [kickflipRule] } });
    await setRunRelease(folder, site, false);
    fs.rmSync(kickflips);
    await followReleaseHome(folder, site, kickflips);
    assert.deepEqual(read(settingsFile(folder)), { permissions: { allow: [] } }, 'an off box stays off');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
