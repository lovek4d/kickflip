import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { droppedScripts, kickflipHas, onboardingCards, onboardingItems, onboardingTarget, refileDropped, repoHas, scriptAsks } from './onboarding.mjs';
import { plannerBrief, researchBrief, reviewerBrief } from './agent-briefs.mjs';
import { writeScript } from './build-script.mjs';
import { cardTitleFault } from './commit-message.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog } from '../shared/test-helpers.mjs';

const dir = () => tempDir('onboarding-');
const CONTEXT = 'chore(repo): write the CONTEXT.md glossary and the first ADR';
const NONE = { test: false, build: false, targets: [], release: false };
const titles = (cards) => cards.map((c) => c.title);
const has = (repo = {}, kickflip = {}) => ({ ...NONE, glossary: 'CONTEXT.md', adr: true, ...repo, kickflip: { ...NONE, ...kickflip } });

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
test('a new board files its onboarding tasks straight into Todo, grilling and owing a grill brief, each with notes led by its title and where it came from', async () => {
  const folder = dir();
  const at = new Date('2026-12-08T02:00:00.000Z');
  const cards = onboardingCards({ ...has(), glossary: null, adr: false }, 'My app');
  const items = await onboardingItems(cards, folder, at);
  assert.deepEqual(items.map((it) => [it.id, it.title, it.lane, it.phase, it.briefs]), cards.map((c, i) => [`T-${i + 1}`, c.title, 'todo', 'grilling', [{ kind: 'grill', at: at.toISOString() }]]));
  assert.deepEqual(items.map((it) => [it.type, it.onboarding]), cards.map((c) => ['chore', c.onboarding]));
  assert.ok(cards.every((c) => c.onboarding));
  for (const [i, it] of items.entries()) {
    assert.deepEqual([it.created, it.lane_at, it.plan], [at.toISOString(), at.toISOString(), `t-${i + 1}-notes.md`]);
    const notes = fs.readFileSync(path.join(folder, it.plan), 'utf8');
    assert.match(notes, new RegExp(`^# ${it.title.replace(/[()]/g, '\\$&')}\n\n## Original task\nFiled by the hub as it made this board; its title:\n\n> `));
    assert.match(notes, /\n## Orchestrator triage\n/);
    assert.match(notes, /\n## Working notes\n$/);
  }
  assert.match(fs.readFileSync(path.join(folder, items[0].plan), 'utf8'), /board\.mjs script set test --file <file>/, "the card's own notes sit under the triage");
});

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
test('a repo with no scripts gets a chore(kickflip) task per script, test, build and release, and no scripts question', () => {
  const asks = onboardingCards(has(), 'My app');
  assert.deepEqual(titles(asks), ['chore(kickflip): test script for My app', 'chore(kickflip): build script for My app', 'chore(kickflip): release script for My app']);
  for (const a of asks) {
    assert.doesNotMatch(a.notes, /```json|Create in repo|Set up a \w+ script\?/);
    assert.match(a.notes, /board\.mjs script set \w+ --file <file>/);
    assert.match(a.notes, /adds nothing to the repo/);
  }
});

test('a script either home holds files no task; only the missing ones get theirs', () => {
  assert.deepEqual(titles(onboardingCards(has({ test: true }), 'App')), ['chore(kickflip): build script for App', 'chore(kickflip): release script for App']);
  assert.deepEqual(titles(onboardingCards(has({ test: true }, { release: true }), 'App')), ['chore(kickflip): build script for App']);
  assert.deepEqual(titles(onboardingCards(has({ test: true, targets: ['web'] }, { release: true }), 'App')), []);
  assert.deepEqual(titles(onboardingCards(has({ test: true, build: true, release: true }), 'App')), []);
});

// docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md,
// docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md
test("each script's task carries its contract and what to do", () => {
  const [testTask, build, release] = onboardingCards(has(), 'App');
  assert.match(testTask.notes, /`<test> <base>`, with the run's worktree as its working folder/);
  assert.match(testTask.notes, /ask the owner for the command that runs the repo's tests/);
  assert.match(testTask.notes, /stub that exits 0/);
  assert.match(build.notes, /`<build> <file>\/<id> <worktree>`/);
  assert.match(build.notes, /set this board's Build target/);
  assert.match(release.notes, /`<release> check <version> <commit>` before landing/);
  assert.match(release.notes, /`<release> ship <version> <commit>` once main reached origin, while the board's Run release script box is on/);
  assert.match(release.notes, /`<release> status <version> <commit>` on each of the hub's checks/);
  assert.match(release.notes, /`board\.mjs settings set release-status on`/);
  for (const { notes } of [testTask, build, release]) assert.match(notes, /overrides the repo's/);
});

test('one build-<target> in either home sets the Build target; several file one task asking which, and a plain build needs neither', () => {
  assert.equal(onboardingTarget(has({ targets: ['web'] })), 'web');
  assert.equal(onboardingTarget(has({}, { targets: ['ios'] })), 'ios');
  assert.equal(onboardingTarget(has({ targets: ['web', 'ios'] })), null);
  assert.equal(onboardingTarget(has({ build: true, targets: ['web'] })), null);
  assert.deepEqual(titles(onboardingCards(has({ test: true, release: true, targets: ['web'] }), 'App')), []);
  const [pick] = onboardingCards(has({ test: true, release: true, targets: ['web'] }, { targets: ['ios'] }), 'App');
  assert.equal(pick.title,'chore(kickflip): pick the build target for App');
  assert.match(pick.notes, /`build-ios`, `build-web`/);
  assert.match(pick.notes, /board\.mjs settings set build-target <target>/);
  assert.deepEqual(titles(onboardingCards(has({ test: true, release: true, build: true, targets: ['web', 'ios'] }), 'App')), []);
});

test('the CONTEXT card covers only the missing CONTEXT.md or ADR, and is left out with both', () => {
  const all = { test: true, build: true, release: true };
  assert.deepEqual(titles(onboardingCards(has(all), 'App')), []);
  const [noAdr] = onboardingCards({ ...has(all), adr: false }, 'App');
  assert.equal(noAdr.title,'chore(repo): write the first ADR');
  assert.match(noAdr.notes, /Write the first ADR in docs\/adr/);
  assert.doesNotMatch(noAdr.notes, /Write CONTEXT\.md at the repo root/);
  const [noContext] = onboardingCards({ ...has(all), glossary: null }, 'App');
  assert.equal(noContext.title,'chore(repo): write the CONTEXT.md glossary');
  assert.match(noContext.notes, /Write CONTEXT\.md at the repo root/);
  assert.deepEqual(titles(onboardingCards({ ...has(all), glossary: null, adr: false }, 'App')), [CONTEXT]);
  assert.deepEqual(titles(onboardingCards({ ...has(all), glossary: 'GLOSSARY.md' }, 'App')), []);
  const [adrOnly] = onboardingCards({ ...has(all), glossary: 'GLOSSARY.md', adr: false }, 'App');
  assert.match(adrOnly.notes, /This repo has its GLOSSARY\.md/);
  assert.match(adrOnly.notes, /Use the words of GLOSSARY\.md/);
  assert.doesNotMatch(adrOnly.notes, /CONTEXT\.md/);
});

test("every onboarding title passes the board's card title rule", () => {
  const every = [{}, { glossary: null }, { adr: false }, { glossary: null, adr: false }]
    .flatMap((gaps) => onboardingCards({ ...has({ targets: ['a', 'b'] }), ...gaps }, 'My App'));
  assert.ok(every.length >= 6);
  for (const { title } of every) assert.equal(cardTitleFault(title), null, title);
});

test('scriptAsks files the same chore(kickflip) task for each named script, as onboarding does', () => {
  const [build] = onboardingCards(has({ test: true, release: true }), 'App');
  assert.deepEqual(scriptAsks(['build'], 'App'), [{ text: build.title, notes: build.notes, request: 'grill', asked: { by: 'onboarding' }, onboarding: 'build' }]);
});

test("kickflipHas reads executable test, build, each build-<target> and release from the site's scripts folder", () => {
  const site = dir();
  assert.deepEqual(kickflipHas(site), NONE);
  writeScript(site, 'build-web', '#!/bin/sh\n');
  assert.deepEqual(kickflipHas(site), { ...NONE, targets: ['web'] });
  writeScript(site, 'test', '#!/bin/sh\n');
  writeScript(site, 'build', '#!/bin/sh\n');
  writeScript(site, 'release', '#!/bin/sh\n');
  fs.chmodSync(path.join(site, 'scripts', 'release'), 0o600);
  assert.deepEqual(kickflipHas(site), { test: true, build: true, targets: ['web'], release: false });
});

const gitRepo = () => {
  const d = dir();
  const git = (...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q', '-b', 'main');
  const commit = (files, drop = []) => {
    for (const [file, mode] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(d, file)), { recursive: true });
      fs.writeFileSync(path.join(d, file), '#!/bin/sh\n', { mode });
      fs.chmodSync(path.join(d, file), mode);
    }
    for (const file of drop) fs.rmSync(path.join(d, file));
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x');
    return git('rev-parse', 'HEAD');
  };
  return { d, commit };
};

test('repoHas reads executable test, build, each build-<target>, release, CONTEXT.md and docs/adr from a ref', () => {
  const { d, commit } = gitRepo();
  commit({ '.kickflip/release': 0o755, '.kickflip/test': 0o755, '.kickflip/build-web': 0o755, '.kickflip/build-ios': 0o644, 'CONTEXT.md': 0o644, 'docs/adr/a.md': 0o644 });
  assert.deepEqual(repoHas(d, 'main'), { test: true, build: false, targets: ['web'], release: true, glossary: 'CONTEXT.md', adr: true });
});

test("repoHas names the root's glossary, CONTEXT.md before GLOSSARY.md, and no glossary below the root", () => {
  const { d, commit } = gitRepo();
  commit({ 'apps/web/GLOSSARY.md': 0o644 });
  assert.equal(repoHas(d, 'main').glossary, null);
  commit({ 'GLOSSARY.md': 0o644 });
  assert.equal(repoHas(d, 'main').glossary, 'GLOSSARY.md');
  assert.deepEqual(titles(onboardingCards({ ...repoHas(d, 'main'), kickflip: { ...NONE, test: true, build: true, release: true } }, 'App')), ['chore(repo): write the first ADR']);
  commit({ 'CONTEXT.md': 0o644 });
  assert.equal(repoHas(d, 'main').glossary, 'CONTEXT.md');
});

test("planner, research and reviewer briefs name the repo's glossary, CONTEXT.md when it has none", () => {
  const { d, commit } = gitRepo();
  const card = { route: 'shop', key: 'w/A1', ref: '#7', title: 't', notes: '/n/A1.md', thread: '/n/A1.jsonl', text: '', repo: d, base: 'main', worktree: '/wt', agent: 'reviewer-1', brief: { heading: 'Brief', text: 'x' } };
  const briefs = () => [plannerBrief({ ...card, kind: 'grill' }), plannerBrief({ ...card, kind: 'prototype' }), researchBrief(card), reviewerBrief({ ...card, target: 'plan' })];
  commit({ 'README.md': 0o644 });
  for (const brief of briefs()) assert.match(brief, /CONTEXT\.md/);
  commit({ 'GLOSSARY.md': 0o644 });
  for (const brief of briefs()) {
    assert.match(brief, /GLOSSARY\.md/);
    assert.doesNotMatch(brief, /CONTEXT\.md/);
  }
});

test('a repo with no commits, or a ref that does not exist, has nothing', () => {
  const none = { ...NONE, glossary: null, adr: false };
  assert.deepEqual(repoHas(dir(), 'HEAD'), none);
  assert.deepEqual(repoHas(path.join(dir(), 'missing'), 'main'), none);
});

test('droppedScripts names each script a land took out of the repo that kickflip holds no copy of', () => {
  const { d, commit } = gitRepo();
  const before = commit({ '.kickflip/test': 0o755, '.kickflip/build-web': 0o755, '.kickflip/release': 0o755 });
  const site = dir();
  assert.deepEqual(droppedScripts(d, before, commit({ 'README.md': 0o644 }), site), [], 'nothing taken out');
  const after = commit({}, ['.kickflip/test', '.kickflip/build-web', '.kickflip/release']);
  writeScript(site, 'release', '#!/bin/sh\n');
  assert.deepEqual(droppedScripts(d, before, after, site), ['test', 'build'], "kickflip's release still runs");
  const back = commit({ '.kickflip/build': 0o755 });
  assert.deepEqual(droppedScripts(d, before, back, site), ['test'], 'a plain build stands in for the targets');
  assert.deepEqual(droppedScripts(d, back, commit({}, ['.kickflip/build']), site), ['build']);
});

test("refileDropped files a chore task again when main, however it moved, lost a script, once while its task is open, and first only records main", async () => {
  const { d, commit } = gitRepo();
  const site = dir();
  const items = [];
  const board = { dir: site, title: 'App', files: [{ itemFile: { items } }] };
  const asks = () => eventLog(site).map((e) => e.data.text);
  commit({ '.kickflip/test': 0o755, '.kickflip/release': 0o755 });
  assert.deepEqual(await refileDropped(board, d, 'main'), [], 'the first sight records main');
  commit({}, ['.kickflip/release']);
  commit({ 'README.md': 0o644 });
  assert.deepEqual(await refileDropped(board, d, 'main'), ['release'], 'compared with the main it last saw, across commits');
  assert.deepEqual(await refileDropped(board, d, 'main'), [], 'main has not moved since');
  assert.deepEqual(asks(), ['chore(kickflip): release script for App']);
  assert.deepEqual(eventLog(site).map((e) => e.data.onboarding), ['release']);
  items.push({ title: 'chore(kickflip): retitled by hand', onboarding: 'test', lane: 'todo' });
  commit({}, ['.kickflip/test']);
  assert.deepEqual(await refileDropped(board, d, 'main'), [], 'its task is still open');
  assert.deepEqual(await refileDropped({ ...board, dir: dir() }, d, 'nope'), [], 'no main to see');
});
