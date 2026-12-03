import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { kickflipHas, repoHas, onboardingAsks } from './onboarding.mjs';
import { cardTitleFault } from './commit-message.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const dir = () => tempDir('onboarding-');
const SCRIPTS = 'chore(repo): choose the test, build and release scripts';
const CONTEXT = 'chore(repo): write the CONTEXT.md glossary and the first ADR';
const titles = (asks) => asks.map((a) => a.text);
const scriptsNotes = (has) => {
  const [scripts] = onboardingAsks(has);
  assert.equal(scripts.text, SCRIPTS);
  return scripts.notes;
};
// The questions the scripts card's notes give its grill to post: the notes' one json block.
const questionsOf = (notes) => JSON.parse(/```json\n([\s\S]*?)\n```/.exec(notes)[1]);
const existing = (q) => q.options.filter((o) => o.existing).map((o) => o.id);
const recommended = (q) => q.options.filter((o) => o.recommended).map((o) => o.id);

// docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md
test("each onboarding task is an ask for a grill, asked by onboarding, its notes a body its card's notes file heads", () => {
  const asks = onboardingAsks({});
  assert.deepEqual(asks.map((a) => [a.request, a.asked]), [['grill', { by: 'onboarding' }], ['grill', { by: 'onboarding' }]]);
  for (const a of asks) assert.doesNotMatch(a.notes, /^# /m);
});

// docs/adr/2026-11-23-1730-onboarding-asks-per-script-and-files-a-task-for-each.md
test('the scripts card asks one question per script, test, build and release, each Create in repo, Create in kickflip or Don\'t create', () => {
  const notes = scriptsNotes({});
  const qs = questionsOf(notes);
  assert.deepEqual(qs.map((q) => q.question), ['Set up a test script?', 'Set up a build script?', 'Set up a release script?']);
  for (const q of qs) {
    assert.deepEqual(q.options.map((o) => [o.id, o.label]), [['repo', 'Create in repo'], ['kickflip', 'Create in kickflip'], ['none', "Don't create"]]);
  }
  assert.doesNotMatch(notes, /Build scripts in the repo or in kickflip\?/);
  assert.match(notes, /no split question/);
});

test('with the script in neither home, kickflip is recommended and nothing is preselected', () => {
  for (const [q, name] of questionsOf(scriptsNotes({})).map((q, i) => [q, ['test', 'build', 'release'][i]])) {
    assert.deepEqual(recommended(q), ['kickflip']);
    assert.equal(q.suggested, undefined);
    assert.deepEqual(existing(q), []);
    assert.ok(q.context.endsWith(`The repo's main has no \`.kickflip/${name}\`. Kickflip holds no \`${name}\` for this board.`), q.context);
  }
});

test('a script the repo already has recommends and preselects Create in repo, saying it exists there; one only kickflip holds, Create in kickflip', () => {
  const [testQ, build, release] = questionsOf(scriptsNotes({ test: true, release: true, kickflip: { build: true, release: true } }));
  for (const [q, name] of [[testQ, 'test'], [release, 'release']]) {
    assert.deepEqual(recommended(q), ['repo']);
    assert.deepEqual(q.suggested, { option: 'repo', reason: `The repo's main already has \`.kickflip/${name}\`.` });
    assert.ok(q.context.includes(`The repo's main already has \`.kickflip/${name}\`.`), q.context);
  }
  assert.ok(release.context.includes('Kickflip also holds `release` for this board.'), release.context);
  assert.deepEqual(recommended(build), ['kickflip']);
  assert.deepEqual(existing(testQ), ['repo']);
  assert.deepEqual(existing(build), ['kickflip']);
  assert.deepEqual(existing(release), ['repo', 'kickflip']);
  assert.deepEqual(build.suggested, { option: 'kickflip', reason: 'Kickflip already holds `build` for this board.' });
});

test('question add takes the questions as they are, given an id and topic', async () => {
  const { checkQuestions } = await import('./questions.mjs');
  const site = dir();
  fs.mkdirSync(path.join(site, 'data'));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), JSON.stringify({ topics: [{ id: 'onboarding', title: 'Onboarding' }], items: [] }));
  const qs = questionsOf(scriptsNotes({ test: true, kickflip: { build: true } })).map((q, i) => ({ id: `s${i}`, topic: 'onboarding', ...q }));
  await checkQuestions(site, qs);
});

test('after the answers, each create files its own task by the split path, mixed homes ask once which home for all, and a none is a thread line', () => {
  const notes = scriptsNotes({});
  assert.match(notes, /## After the answers\n/);
  assert.match(notes, /A grill can propose a split/);
  assert.match(notes, /--parent <key> --split/);
  assert.match(notes, /item set <key> --done --split-into <the new keys>/);
  assert.match(notes, /"No <name> script: you chose not to create one\."/);
  assert.match(notes, /one home for all its scripts/);
  assert.match(notes, /Scripts home for all: repo or kickflip\?/);
  assert.match(notes, /`board\.mjs settings set scripts repo` or `board\.mjs settings set scripts kickflip`/);
  assert.match(notes, /reviews it against the contract and keeps it/);
});

// docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md
test('the scripts card carries each script task\'s part, with its contract', () => {
  const notes = scriptsNotes({});
  assert.match(notes, /`<build> <file>\/<id> <worktree>`/);
  assert.match(notes, /`<release> check <version> <commit>` before landing/);
  assert.match(notes, /`<release> ship <version> <commit>` once main reached origin, while the board's Run release script box is on/);
});

// docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md
test('the test part asks for the test command, or a stub that opts out', () => {
  const notes = scriptsNotes({});
  assert.match(notes, /### Test script\n/);
  assert.match(notes, /`<test> <base>`, with the run's worktree as its working folder/);
  assert.match(notes, /a repo with no node test files and no test script refuses to land/);
  assert.match(notes, /ask the owner for the command that runs the repo's tests/);
  assert.match(notes, /stub that exits 0/);
  assert.ok(notes.indexOf('### Test script') < notes.indexOf('### Build script') && notes.indexOf('### Build script') < notes.indexOf('### Release script'));
});

test('the CONTEXT card covers only the missing CONTEXT.md or ADR, and is left out with both', () => {
  const all = { build: true, release: true };
  assert.deepEqual(titles(onboardingAsks({ ...all, context: true, adr: true })), [SCRIPTS]);
  const [, noAdr] = onboardingAsks({ ...all, context: true });
  assert.equal(noAdr.text, 'chore(repo): write the first ADR');
  assert.match(noAdr.notes, /Write the first ADR in docs\/adr/);
  assert.doesNotMatch(noAdr.notes, /Write CONTEXT\.md at the repo root/);
  const [, noContext] = onboardingAsks({ ...all, adr: true });
  assert.equal(noContext.text, 'chore(repo): write the CONTEXT.md glossary');
  assert.match(noContext.notes, /Write CONTEXT\.md at the repo root/);
  assert.doesNotMatch(noContext.notes, /Write the first ADR in docs\/adr/);
});

test("every onboarding title passes the board's card title rule", () => {
  const every = [{}, { context: true }, { adr: true }, { context: true, adr: true }]
    .flatMap((has) => onboardingAsks({ test: true, build: true, release: true, ...has }));
  assert.ok(every.length >= 5);
  for (const { text } of every) assert.equal(cardTitleFault(text), null, text);
});

test('the scripts card comes first, even when the repo has every script', () => {
  assert.deepEqual(titles(onboardingAsks({ test: true, build: true, release: true })), [SCRIPTS, CONTEXT]);
});

test("kickflipHas reads executable test, build, build-<target> and release from the site's scripts folder", async () => {
  const { writeScript } = await import('./build-script.mjs');
  const site = dir();
  assert.deepEqual(kickflipHas(site), { test: false, build: false, release: false });
  writeScript(site, 'build-web', '#!/bin/sh\n');
  assert.deepEqual(kickflipHas(site), { test: false, build: true, release: false });
  writeScript(site, 'test', '#!/bin/sh\n');
  writeScript(site, 'release', '#!/bin/sh\n');
  fs.chmodSync(path.join(site, 'scripts', 'release'), 0o600);
  assert.deepEqual(kickflipHas(site), { test: true, build: true, release: false });
});

test('repoHas reads executable test, build, release, CONTEXT.md and docs/adr from a ref', () => {
  const d = dir();
  const git = (...a) => execFileSync('git', ['-C', d, ...a], { stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(d, '.kickflip'));
  fs.mkdirSync(path.join(d, 'docs/adr'), { recursive: true });
  fs.writeFileSync(path.join(d, '.kickflip/release'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(d, '.kickflip/test'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(d, '.kickflip/build-web'), '#!/bin/sh\n', { mode: 0o644 });
  fs.writeFileSync(path.join(d, 'CONTEXT.md'), '# x\n');
  fs.writeFileSync(path.join(d, 'docs/adr/a.md'), '# a\n');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'x');
  assert.deepEqual(repoHas(d, 'main'), { test: true, build: false, release: true, context: true, adr: true });
});

test('a repo with no commits, or a ref that does not exist, has nothing', () => {
  const none = { test: false, build: false, release: false, context: false, adr: false };
  assert.deepEqual(repoHas(dir(), 'HEAD'), none);
  assert.deepEqual(repoHas(path.join(dir(), 'missing'), 'main'), none);
});
