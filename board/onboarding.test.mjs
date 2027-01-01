import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { droppedScripts, kickflipHas, onboardingCards, onboardingItems, onboardingTarget, refileDropped, repoHas, scriptAsks } from './onboarding.mjs';
import { plannerBrief, readerBrief } from './agent-briefs.mjs';
import { glossaryOf } from './main-tree.mjs';
import { writeScript } from './build-script.mjs';
import { cardTitleFault } from './commit-message.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { eventLog } from '../shared/test-helpers.mjs';

const dir = () => tempDir('onboarding-');
const BOTH = 'chore(kickflip): test and build scripts for App';
const NONE = { test: false, build: false, targets: [] };
const titles = (cards) => cards.map((c) => c.title);
const has = (repo = {}, kickflip = {}) => ({ ...NONE, ...repo, kickflip: { ...NONE, ...kickflip } });

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
test('a new board files its onboarding task straight into Todo, discussing and owing a grill brief, with notes led by its title and where it came from', async () => {
  const folder = dir();
  const at = new Date('2026-12-08T02:00:00.000Z');
  const cards = onboardingCards(has(), 'My app');
  const items = await onboardingItems(cards, folder, at);
  assert.deepEqual(items.map((it) => [it.id, it.title, it.lane, it.phase, it.briefs]), cards.map((c, i) => [`T-${i + 1}`, c.title, 'todo', 'discussing', [{ kind: 'grill', at: at.toISOString() }]]));
  assert.deepEqual(items.map((it) => [it.type, it.onboarding]), cards.map((c) => ['chore', c.onboarding]));
  assert.ok(cards.every((c) => c.onboarding));
  assert.ok(items.every((it) => it.no_ticket === true), 'every onboarding task stays off the tracker');
  for (const [i, it] of items.entries()) {
    assert.deepEqual([it.created, it.lane_at, it.plan], [at.toISOString(), at.toISOString(), `t-${i + 1}-notes.md`]);
    const notes = fs.readFileSync(path.join(folder, it.plan), 'utf8');
    assert.match(notes, new RegExp(`^# ${it.title.replace(/[()]/g, '\\$&')}\n\n## Original task\nFiled by the hub as it made this board; its title:\n\n> `));
    assert.match(notes, /\n## Orchestrator triage\n/);
    assert.match(notes, /\n## Working notes\n$/);
  }
  assert.match(fs.readFileSync(path.join(folder, items[0].plan), 'utf8'), /`script set test`/, "the card's own notes sit under the triage");
});

// docs/adr/2027-01-01-0703-a-new-board-files-one-task-for-its-test-and-build-scripts.md
test('a repo with neither script gets one chore(kickflip) task for both, opening with what each is for', () => {
  const cards = onboardingCards(has(), 'App');
  assert.deepEqual([titles(cards), cards[0].onboarding], [[BOTH], 'scripts']);
  const [{ notes }] = cards;
  assert.match(notes, /This will be run when finalizing a task\. It will also be run during overnight checks\./);
  assert.match(notes, /used for preview builds, for the base branch and for worktrees/);
  // The contract, which breaks something when missed.
  assert.match(notes, /`test <base branch>`, inside the task's worktree\. Overnight it runs on main, with no argument\./);
  assert.match(notes, /Exit 0 lets the task land/);
  assert.match(notes, /keep it quick\. On a board that uses pull requests, the repo's CI checks each one instead, if it has any, and this runs only overnight\.\n- /);
  assert.match(notes, /exit 0\.\n- For the base branch, `<task>` is `main`, and an app gives its install link with `main set`\./);
  assert.match(notes, /`build <task> <worktree>`/);
  assert.match(notes, /print `port <n>`/);
  assert.match(notes, /Install packages only inside that worktree/);
  assert.match(notes, /`script set test` or `script set build`\. Only its owner may be able to write/);
});

test('a script either home holds is left out of the task, and with both there is no task', () => {
  for (const [held, name, other] of [[has({ test: true }), 'build', 'test'], [has({}, { build: true }), 'test', 'build']]) {
    const [card, ...rest] = onboardingCards(held, 'App');
    assert.deepEqual([card.title, card.onboarding, rest], [`chore(kickflip): ${name} script for App`, name, []]);
    assert.ok(card.notes.includes(`\`script set ${name}\``));
    assert.ok(!card.notes.includes(`script set ${other}`));
  }
  assert.deepEqual(onboardingCards(has({ test: true, build: true }), 'App'), []);
  assert.deepEqual(onboardingCards(has({ test: true, targets: ['web'] }), 'App'), []);
  assert.deepEqual(onboardingCards(has({ test: true, build: true, targets: ['web', 'ios'] }), 'App'), []);
});

test('several build targets and no plain build are one question of the same task', () => {
  assert.equal(onboardingTarget(has({ targets: ['web'] })), 'web');
  assert.equal(onboardingTarget(has({}, { targets: ['ios'] })), 'ios');
  assert.equal(onboardingTarget(has({ targets: ['web', 'ios'] })), null);
  assert.equal(onboardingTarget(has({ build: true, targets: ['web'] })), null);
  const [pick, ...none] = onboardingCards(has({ test: true, targets: ['web'] }, { targets: ['ios'] }), 'App');
  assert.deepEqual([pick.title, pick.onboarding, none], ['chore(kickflip): pick the build target for App', 'target', []]);
  assert.match(pick.notes, /`build-ios`, `build-web`/);
  assert.match(pick.notes, /`settings set build-target <target>`/);
  assert.doesNotMatch(pick.notes, /script set/);
  const [both, ...rest] = onboardingCards(has({ targets: ['web', 'ios'] }), 'App');
  assert.deepEqual([both.title, both.onboarding, rest], ['chore(kickflip): test script and build target for App', 'test', []]);
  assert.match(both.notes, /`script set test`/);
  assert.match(both.notes, /`settings set build-target <target>`/);
  assert.doesNotMatch(both.notes, /script set build/);
});

test("every onboarding title passes the board's card title rule", () => {
  const every = [has(), has({ test: true }), has({ build: true }), has({ targets: ['a', 'b'] }), has({ test: true, targets: ['a', 'b'] })]
    .flatMap((state) => onboardingCards(state, 'My App'));
  assert.equal(every.length, 5);
  for (const { title } of every) assert.equal(cardTitleFault(title), null, title);
});

test('scriptAsks files the one task onboarding would for the named scripts, and none for none', () => {
  for (const [names, state] of [[['build'], has({ test: true })], [['test', 'build'], has()]]) {
    const [card] = onboardingCards(state, 'App');
    assert.deepEqual(scriptAsks(names, 'App'), [{ text: card.title, notes: card.notes, request: 'grill', asked: { by: 'onboarding' }, onboarding: card.onboarding, no_ticket: true }]);
  }
  assert.deepEqual(scriptAsks([], 'App'), []);
});

test('kickflipHas reads executable test, build and each build-<target> from a scripts folder', async () => {
  const site = dir();
  const scripts = path.join(site, 'scripts');
  assert.deepEqual(kickflipHas(scripts), NONE);
  await writeScript(site, 'build-web', '#!/bin/sh\n');
  assert.deepEqual(kickflipHas(scripts), { ...NONE, targets: ['web'] });
  await writeScript(site, 'test', '#!/bin/sh\n');
  await writeScript(site, 'build', '#!/bin/sh\n');
  assert.deepEqual(kickflipHas(scripts), { test: true, build: true, targets: ['web'] });
  fs.chmodSync(path.join(scripts, 'test'), 0o600);
  assert.deepEqual(kickflipHas(scripts), { test: false, build: true, targets: ['web'] });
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

test('repoHas reads executable test, build and each build-<target> from a ref', async () => {
  const { d, commit } = gitRepo();
  commit({ '.kickflip/release': 0o755, '.kickflip/test': 0o755, '.kickflip/build-web': 0o755, '.kickflip/build-ios': 0o644 });
  assert.deepEqual(await repoHas(d, 'main'), { test: true, build: false, targets: ['web'] });
});

test("the repo's glossary is the root's, CONTEXT.md before GLOSSARY.md, and none below the root", async () => {
  const { d, commit } = gitRepo();
  commit({ 'apps/web/GLOSSARY.md': 0o644 });
  assert.equal(await glossaryOf(d, 'main'), null);
  commit({ 'GLOSSARY.md': 0o644 });
  assert.equal(await glossaryOf(d, 'main'), 'GLOSSARY.md');
  commit({ 'CONTEXT.md': 0o644 });
  assert.equal(await glossaryOf(d, 'main'), 'CONTEXT.md');
});

test("the planner and reader briefs name the repo's glossary, CONTEXT.md when it has none", async () => {
  const { d, commit } = gitRepo();
  const card = { route: 'shop', tools: true, key: 'w/A1', ref: '#7', title: 't', notes: '/n/A1.md', thread: '/n/A1.jsonl', text: '', repo: d, base: 'main', worktree: '/wt', agent: 'reader-1', brief: { heading: 'Brief', text: 'x' } };
  const briefs = async () => {
    const read = { ...card, glossary: await glossaryOf(d, 'main') };
    return [plannerBrief({ ...read, kind: 'grill' }), plannerBrief({ ...read, kind: 'prototype' }), readerBrief(read)];
  };
  commit({ 'README.md': 0o644 });
  for (const brief of await briefs()) assert.match(brief, /CONTEXT\.md/);
  commit({ 'GLOSSARY.md': 0o644 });
  for (const brief of await briefs()) {
    assert.match(brief, /GLOSSARY\.md/);
    assert.doesNotMatch(brief, /CONTEXT\.md/);
  }
});

test('a repo with no commits, or a ref that does not exist, has nothing', async () => {
  assert.deepEqual(await repoHas(dir(), 'HEAD'), NONE);
  assert.deepEqual(await repoHas(path.join(dir(), 'missing'), 'main'), NONE);
});

test('droppedScripts names each script a land took out of the repo that kickflip holds no copy of', async () => {
  const { d, commit } = gitRepo();
  const before = commit({ '.kickflip/test': 0o755, '.kickflip/build-web': 0o755, '.kickflip/release': 0o755 });
  const site = dir();
  assert.deepEqual(await droppedScripts(d, before, commit({ 'README.md': 0o644 }), site), [], 'nothing taken out');
  const after = commit({}, ['.kickflip/test', '.kickflip/build-web', '.kickflip/release']);
  assert.deepEqual(await droppedScripts(d, before, after, site), ['test', 'build'], 'a dropped release script is never named');
  const back = commit({ '.kickflip/build': 0o755 });
  assert.deepEqual(await droppedScripts(d, before, back, site), ['test'], 'a plain build stands in for the targets');
  assert.deepEqual(await droppedScripts(d, back, commit({}, ['.kickflip/build']), site), ['build']);
});

test("refileDropped files a chore task again when main, however it moved, lost a script, once while its task is open, and first only records main", async () => {
  const { d, commit } = gitRepo();
  const site = dir();
  const items = [];
  const board = { dir: site, title: 'App', files: [{ itemFile: { items } }] };
  const asks = () => eventLog(site).map((e) => e.data.text);
  commit({ '.kickflip/test': 0o755, '.kickflip/build': 0o755, '.kickflip/release': 0o755 });
  assert.deepEqual(await refileDropped(board, d, 'main'), [], 'the first sight records main');
  commit({}, ['.kickflip/build', '.kickflip/release']);
  commit({ 'README.md': 0o644 });
  assert.deepEqual(await refileDropped(board, d, 'main'), ['build'], 'compared with the main it last saw, across commits; a release script is never filed');
  assert.deepEqual(await refileDropped(board, d, 'main'), [], 'main has not moved since');
  assert.deepEqual(asks(), ['chore(kickflip): build script for App']);
  assert.deepEqual(eventLog(site).map((e) => e.data.onboarding), ['build']);
  items.push({ title: 'chore(kickflip): retitled by hand', onboarding: 'test', lane: 'todo' });
  commit({}, ['.kickflip/test']);
  assert.deepEqual(await refileDropped(board, d, 'main'), [], 'its task is still open');
  assert.deepEqual(await refileDropped({ ...board, dir: dir() }, d, 'nope'), [], 'no main to see');
});

test('refileDropped files one task for both scripts a move drops, and names none an open task writes', async () => {
  const { d, commit } = gitRepo();
  const drop = async (items) => {
    const site = dir();
    const board = { dir: site, title: 'App', files: [{ itemFile: { items } }] };
    commit({ '.kickflip/test': 0o755, '.kickflip/build': 0o755 });
    await refileDropped(board, d, 'main');
    commit({}, ['.kickflip/test', '.kickflip/build']);
    await refileDropped(board, d, 'main');
    return eventLog(site).map((e) => [e.data.text, e.data.onboarding]);
  };
  assert.deepEqual(await drop([{ onboarding: 'test', lane: 'done' }]), [[BOTH, 'scripts']]);
  assert.deepEqual(await drop([{ onboarding: 'scripts', lane: 'todo' }]), []);
  assert.deepEqual(await drop([{ onboarding: 'test', lane: 'todo' }]), [['chore(kickflip): build script for App', 'build']]);
});
