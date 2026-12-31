import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildScriptError, deleteScript, kickflipScripts, listBuildTargets, listKickflipTargets, listRepoScripts, readRepoScripts, readScript, scriptFileOf, scriptHomeOf, scriptShownOf, scriptTimes, writeScript } from './build-script.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
test("each script runs from the worktree's .kickflip/ until kickflip holds its own, which overrides it, and the repo's runs again once that is deleted", async () => {
  const site = tempDir('scripts-site-');
  assert.deepEqual([scriptHomeOf(site, 'build'), scriptHomeOf(undefined, 'build')], ['repo', 'repo'], 'no copy, or no board: the repo');
  assert.deepEqual([scriptFileOf(site, 'build-web', '/w'), scriptShownOf(site, 'release')], ['/w/.kickflip/build-web', '.kickflip/release']);
  await writeScript(site, 'release', '#!/bin/sh\n');
  assert.deepEqual([scriptHomeOf(site, 'release'),scriptHomeOf(site, 'build')], ['kickflip', 'repo'], 'each script has its own home');
  assert.deepEqual([scriptFileOf(site, 'release', '/w'), scriptShownOf(site, 'release'), scriptFileOf(site, 'build', '/w')], [path.join(site, 'scripts', 'release'), path.join(site, 'scripts', 'release'), '/w/.kickflip/build']);
  await assert.rejects(async () => deleteScript(site, 'release', ['build']), /the repo's main has no \.kickflip\/release, so kickflip's release stays/);
  assert.equal(scriptHomeOf(site, 'release'), 'kickflip');
  await deleteScript(site, 'release', ['release']);
  assert.equal(scriptHomeOf(site, 'release'), 'repo');
  await assert.rejects(async () => deleteScript(site, 'release', ['release']), /no release script in kickflip/);
});

test('script set writes a kickflip-held script mode 0700, which the build script checks pass, and a save replaces it; show reads it back', async () => {
  const site = tempDir('scripts-site-');
  assert.throws(() => readScript(site, 'build'), /no build script in kickflip; write one with script set build --file <file>/);
  const file = await writeScript(site, 'build-web', '#!/bin/sh\necho port 1\n');
  assert.equal(file, path.join(site, 'scripts', 'build-web'));
  assert.equal(fs.statSync(file).mode & 0o777, 0o700);
  assert.equal(buildScriptError(file), null);
  await writeScript(site, 'build-web', '#!/bin/sh\necho port 2\n');
  assert.equal(readScript(site, 'build-web'), '#!/bin/sh\necho port 2\n');
  assert.deepEqual(fs.readdirSync(path.join(site, 'scripts')).sort(), ['build-web', 'saved.json'], 'no history or temp file is left');
  for (const bad of ['serve', '../build', 'build-', 'build-a/b']) await assert.rejects(async () => writeScript(site, bad, 'x'), /a board's scripts are build, build-<target>, release and test/, bad);
  await assert.rejects(async () => writeScript(site, 'release', '  \n'), /needs the script's text/);
});

// [An export carries each file's time, and the import sets it](../docs/adr/2026-12-30-2200-an-export-carries-each-files-time.md)
test('a script keeps the time it was saved when its file is written again, one written by hand has its file’s, and a deleted one has none', async () => {
  const site = tempDir('scripts-site-');
  const old = new Date('2026-11-01T10:00:00.000Z');
  const before = new Date().toISOString();
  const file = await writeScript(site, 'build', '#!/bin/sh\n');
  fs.utimesSync(file, old, old);
  const { build } = await scriptTimes(site, ['build']);
  assert.ok(build >= before && build <= new Date().toISOString());
  const byHand = path.join(site, 'scripts', 'test');
  fs.writeFileSync(byHand, '#!/bin/sh\n', { mode: 0o700 });
  fs.utimesSync(byHand, old, old);
  assert.deepEqual(await scriptTimes(site, ['build', 'test']), { build, test: old.toISOString() });
  await deleteScript(site, 'build', ['build']);
  fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o700 });
  fs.utimesSync(file, old, old);
  assert.deepEqual(await scriptTimes(site, ['build']), { build: old.toISOString() });
});

test('listKickflipTargets lists each executable build-<target> in the scripts folder, sorted, and none with no folder', async () => {
  const site = tempDir('scripts-site-');
  assert.deepEqual(listKickflipTargets(site), []);
  await writeScript(site, 'build-web', '#!/bin/sh\n');
  await writeScript(site, 'build-iOS', '#!/bin/sh\n');
  await writeScript(site, 'build', '#!/bin/sh\n');
  await writeScript(site,'release', '#!/bin/sh\n');
  fs.writeFileSync(path.join(site, 'scripts', 'build-docs'), '#!/bin/sh\n', { mode: 0o644 });
  assert.deepEqual(listKickflipTargets(site), ['iOS', 'web']);
});

// docs/adr/2026-11-13-2231-build-targets-wait-on-git.md
test('listBuildTargets asks git for the tree at ref with no time limit and lists each executable build-<target>, sorted', async () => {
  const calls = [];
  const run = async (file, args, opts) => {
    calls.push([file, args, opts.timeout]);
    return { stdout: ['100755 blob a1\tbuild-web', '100644 blob b2\tbuild-docs', '100755 blob c3\tbuild-iOS', '100755 blob d4\tbuild', '100755 blob e5\tbuild-bad name', ''].join('\n') };
  };
  assert.deepEqual(await listBuildTargets('/r', 'main', { run }), ['iOS', 'web']);
  assert.deepEqual(calls, [['git', ['-C', '/r', 'ls-tree', 'main:.kickflip'], undefined]]);
});

test('listBuildTargets lists none when git cannot read the tree, or the board has no repo', async () => {
  assert.deepEqual(await listBuildTargets('/r', 'main', { run: async () => { throw new Error('not a tree'); } }), []);
  assert.deepEqual(await listBuildTargets(null, 'main', { run: async () => { throw new Error('never run'); } }), []);
});

// Board Settings' Scripts: a code box for build and test always, each build-<target>, and release once kickflip holds it.
test('kickflipScripts lists build, each build-<target> sorted, release and test with their text, build and test empty while missing and release left out', async () => {
  const site = tempDir('scripts-site-');
  assert.deepEqual(kickflipScripts(site), [{ name: 'build', text: '' }, { name: 'test', text: '' }]);
  await writeScript(site, 'build-web', '#!/bin/sh\necho web\n');
  await writeScript(site, 'build-iOS', '#!/bin/sh\necho ios\n');
  await writeScript(site, 'release', '#!/bin/sh\necho ship\n');
  await writeScript(site, 'test', '#!/bin/sh\nnpm test\n');
  fs.writeFileSync(path.join(site, 'scripts', 'notes'), 'not a script');
  assert.deepEqual(kickflipScripts(site), [{ name: 'build', text: '' }, { name: 'build-iOS', text: '#!/bin/sh\necho ios\n' },
    { name: 'build-web', text: '#!/bin/sh\necho web\n' }, { name: 'release', text: '#!/bin/sh\necho ship\n' }, { name: 'test', text: '#!/bin/sh\nnpm test\n' }]);
});

// Board Settings' Scripts names each script's home and offers Delete while main has its own.
test('listRepoScripts lists each executable build, build-<target>, release and test in the tree at ref, and none when git cannot read it', async () => {
  const run = async () => ({ stdout: ['100755 blob a1\tbuild-web', '100644 blob b2\tbuild-docs', '100755 blob c3\trelease', '100755 blob d4\tbuild', '100755 blob e5\tsetup', '100755 blob f6\ttest', ''].join('\n') });
  assert.deepEqual(await listRepoScripts('/r', 'main', { run }), ['build', 'build-web', 'release', 'test']);
  assert.deepEqual(await listRepoScripts('/r', 'main', { run: async () => { throw new Error('not a tree'); } }), []);
  assert.deepEqual(await listRepoScripts(null, 'main', { run }), []);
});

test('readRepoScripts reads each script at ref, and leaves out one git cannot read', async () => {
  const run = /** @type {any} */ (async (_git, args) => { if (args.at(-1) === 'main:.kickflip/test') throw new Error('gone'); return { stdout: args.at(-1) }; });
  assert.deepEqual(await readRepoScripts('/r', 'main', ['build', 'test'], { run }), { build: 'main:.kickflip/build' });
});
