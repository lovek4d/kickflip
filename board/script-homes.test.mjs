import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { site, read, write } from './board-fixture.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { savedScriptLines, scriptFileOf, scriptHomeOf, writeScript } from './build-script.mjs';
import { scriptsRequest, toRepoTitle, useKickflipCopy } from './script-homes.mjs';
import { refileDropped } from './onboarding.mjs';
import { draftOf, saveDraft } from '../shared/drafts.mjs';

// A git repo on main whose commit(files, drop) writes each file executable, removes each in drop and commits.
const gitRepo = () => {
  const d = tempDir('homes-repo-');
  const git = (...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q', '-b', 'main');
  const commit = (files, drop = []) => {
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(d, file)), { recursive: true });
      fs.writeFileSync(path.join(d, file), '#!/bin/sh\n', { mode: 0o755 });
    }
    for (const file of drop) fs.rmSync(path.join(d, file));
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
  };
  return { d, commit };
};

// docs/adr/2026-12-16-1432-board-settings-turns-kickflips-copy-of-a-script-off.md
test("kickflip's copy runs while Use kickflip's copy is on, the repo's while it is off, and kickflip's again on a branch with no repo copy", async () => {
  const s = tempDir('homes-site-');
  write(path.join(s, 'board.json'), {});
  await writeScript(s, 'build', '#!/bin/sh\n');
  const worktree = tempDir('homes-w-');
  write(path.join(worktree, '.kickflip', 'build'), '#!/bin/sh\n');
  const older = tempDir('homes-old-');
  assert.equal(scriptHomeOf(s, 'build'), 'kickflip');
  await useKickflipCopy(s, 'build', false, ['build']);
  assert.deepEqual([scriptHomeOf(s, 'build'), scriptFileOf(s, 'build', worktree), scriptFileOf(s, 'build', older)],
    ['repo', path.join(worktree, '.kickflip', 'build'), path.join(s, 'scripts', 'build')]);
  assert.deepEqual(savedScriptLines(s, 'build', 'f'), ['saved f', 'kickflip’s copy is off in Board Settings, so this board runs the repo’s .kickflip/build']);
  await useKickflipCopy(s, 'build', true, ['build']);
  assert.equal(scriptHomeOf(s, 'build'), 'kickflip');
  await assert.rejects(useKickflipCopy(s, 'release', false, ['release']), /this board has no release script in kickflip/);
  await writeScript(s, 'release', '#!/bin/sh\n');
  await assert.rejects(useKickflipCopy(s, 'release', false, ['build']), /the repo's main has no \.kickflip\/release, so kickflip's release stays on/);
  await assert.rejects(useKickflipCopy(s, '../x', false, ['build']), /a board's scripts are build/);
});

// [Board Settings keeps unsaved edits as drafts, with Discard beside Save](../docs/adr/2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md)
test('a script typed in Board Settings and not saved runs nowhere: builds and landings read the saved one, or the repo’s with none', async () => {
  const { d, commit } = gitRepo();
  commit(['.kickflip/build', '.kickflip/test']);
  const here = site('audit');
  await writeScript(here, 'build', '#!/bin/sh\necho saved\n');
  const typed = async (name) => saveDraft(here, draftOf(here, { id: `form:script:${name}`, text: '', fields: { text: '#!/bin/sh\necho draft\n', base: null }, times: { text: new Date().toISOString(), base: new Date().toISOString() } }));
  await typed('build');
  await typed('test');
  await typed('build-ios');
  assert.equal(fs.readFileSync(scriptFileOf(here, 'build', d), 'utf8'), '#!/bin/sh\necho saved\n');
  assert.deepEqual([scriptHomeOf(here, 'test', d), scriptFileOf(here, 'test', d)], ['repo', path.join(d, '.kickflip', 'test')]);
  const { scripts } = await scriptsRequest(here, { folder: d, ref: 'main', board: 'Audit', body: null });
  assert.equal(scripts.some((s) => /draft/.test(s.text) || s.name === 'build-ios'), false);
});

test('Add to repo files its task once, the scripts view links it while open, and its button comes back once that task is Done', async () => {
  const { d, commit } = gitRepo();
  commit(['.kickflip/build']);
  const here = site('audit');
  await writeScript(here, 'release', '#!/bin/sh\necho ship\n');
  const ask = (body) => scriptsRequest(here, { folder: d, ref: 'main', board: 'Audit', body });
  const saved_at = { release: fs.statSync(scriptFileOf(here, 'release', d)).mtime.toISOString() };
  assert.deepEqual(await ask(null), { repo: ['build'], repo_text: { build: '#!/bin/sh\n' }, scripts: [{ name: 'build', text: '' }, { name: 'release', text: '#!/bin/sh\necho ship\n' }, { name: 'test', text: '' }], saved_at, off: [], back_on: [], to_repo: {}, shared: [] });
  const view = await ask({ name: 'release', to_repo: true });
  const title = toRepoTitle('release', 'Audit');
  assert.equal(title, 'chore(kickflip): release script into the repo for Audit');
  const { key } = view.to_repo.release;
  assert.deepEqual(view.to_repo, { release: { key, title } });
  const asks = eventLog(here).filter((e) => e.kind === 'ask');
  assert.deepEqual(asks.map((e) => e.data.text), [title]);
  const items = () => read(site('audit', 'data', 'items.json'));
  const card = items().items.find((it) => it.from_ask === asks[0].id);
  assert.equal(`audit/${card.id}`, key);
  assert.equal(card.no_ticket, true, 'a task about kickflip gets no ticket');
  const notes = fs.readFileSync(site('audit', 'data', card.plan), 'utf8');
  assert.match(notes, /Write `\.kickflip\/release` from kickflip's copy \(`board\.mjs script show release`\)/);
  assert.match(notes, /run the new `\.kickflip\/release` by hand in the worktree/);
  await assert.rejects(ask({ name: 'release', to_repo: true }), new RegExp(`${title.replace(/[()]/g, '\\$&')} is already filed`));
  assert.deepEqual((await ask(null)).to_repo, { release: { key, title } }, 'the filed line survives reopening');
  await assert.rejects(ask({ name: 'test', to_repo: true }), /this board has no test script in kickflip to add to the repo/);
  await writeScript(here, 'build', '#!/bin/sh\n');
  await assert.rejects(ask({ name: 'build', to_repo: true }), /the repo's main already has \.kickflip\/build/);
  const file = items();
  file.items.find((it) => it.id === card.id).lane = 'done';
  write(site('audit', 'data', 'items.json'), file);
  assert.deepEqual((await ask(null)).to_repo, {}, 'a Done task brings the button back');
  assert.equal(eventLog(here).filter((e) => e.kind === 'ask').length, 1, 'filed once');
});

test("turning kickflip's copy off needs main's copy; Delete clears it; main losing the repo's copy turns it back on and says so once", async () => {
  const { d, commit } = gitRepo();
  commit(['.kickflip/build', '.kickflip/test']);
  const here = site('audit');
  await writeScript(here, 'build', '#!/bin/sh\necho mine\n');
  await writeScript(here, 'test', '#!/bin/sh\necho mine\n');
  const ask = (body) => scriptsRequest(here, { folder: d, ref: 'main', board: 'Audit', body });
  assert.deepEqual((await ask({ name: 'build', use_kickflip: false })).off, ['build']);
  assert.deepEqual((await ask({ name: 'test', use_kickflip: false })).off, ['build', 'test']);
  assert.equal(scriptHomeOf(here, 'build'), 'repo');
  assert.deepEqual((await ask({ name: 'build', text: '#!/bin/sh\necho edited\n' })).off, ['build', 'test'], 'Save keeps the checkbox as it is');
  assert.deepEqual((await ask({ name: 'test', delete: true })).off, ['build'], "Delete drops kickflip's copy and its off");

  const board = { dir: here, title: 'Audit', files: [{ itemFile: { items: [] } }] };
  await refileDropped(board, d, 'main');
  commit([], ['.kickflip/build']);
  assert.deepEqual(await refileDropped(board, d, 'main'), [], "kickflip's copy is the board's build, so nothing is filed");
  assert.equal(scriptHomeOf(here, 'build'), 'kickflip', 'turned back on');
  const once = await ask(null);
  assert.deepEqual([once.off, once.back_on], [[], ['build']]);
  assert.deepEqual((await ask(null)).back_on, [], 'said once');
  await assert.rejects(ask({ name: 'build', use_kickflip: false }), /the repo's main has no \.kickflip\/build, so kickflip's build stays on/);
});
