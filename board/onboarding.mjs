import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildScriptError, listKickflipTargets, listRepoScripts, scriptsDirOf } from './build-script.mjs';
import { turnBackOn } from './script-homes.mjs';
import { appendEvent, editJSON } from './files.mjs';
import { titleType } from './commit-message.mjs';
import { glossaryIn, lsTree } from './main-tree.mjs';
import { freeNotesName, writeNotesFile } from './questions.mjs';
import { moveTodo } from './todo-phase.mjs';
import { askedOriginal, ledNotes } from './lead-notes.mjs';

// docs/adr/2026-11-07-1000-a-new-board-starts-with-onboarding-to-dos.md,
// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
// The tasks a new board starts with, so the first view is the process at work rather than an empty page: each filed in
// Todo, grilling (onboardingItems). Its notes are the instruction its grill and builder read like any card's. A script
// a land later drops files its task again as an ask for a grill (refileDropped).

const BUILD_PART = `### Build script

The hub builds and serves a task's version of this repo by running one script, \`<build> <file>/<id> <worktree>\`, with the task's worktree as its working folder: the board's \`build\` in kickflip, which overrides the repo's \`.kickflip/build\`.

Contract (docs/adr/2026-11-01-1846-a-boards-build-script-serves-or-builds-each-card-and-main.md):
- Print exactly \`port <n>\` on stdout to serve a website on that port.
- Or exit 0 with no port for an app build, publishing the install with \`board.mjs item set --install --install-sha\`.
- The file is a regular file, executable, writable by no one but its owner.

What this task does:
- Look at the repo for what it builds: a website or server, an iOS or Android app, a CLI, a library with nothing to serve.
- If it finds one type, write \`build\` for it.
- If it finds several, ask the owner which the board should serve, write one \`build-<target>\` for each type the owner wants (for example \`build-web\`, \`build-ios\`), and set this board's Build target in Board Settings to the one picked.
- If nothing here builds, say so and write no build script.
`;

const TEST_PART = `### Test script

Every land, PR push and nightly suite runs the board's test script, the board's \`test\` in kickflip, which overrides the repo's \`.kickflip/test\`, as \`<test> <base>\`, with the run's worktree as its working folder (docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md). With none it runs the repo's node test files, and a repo with no node test files and no test script refuses to land.
- Exit non-zero to refuse the land; its last lines go in the refusal.
- A stub that exits 0 opts the repo out of tests, and its last line is said on each land.
- Like the build script, the file is a regular file, executable, writable by no one but its owner.

What this task does:
- Look at how the repo tests: a package script, a test runner's config, a CI workflow, node test files.
- If it tests, ask the owner for the command that runs the repo's tests, and write \`test\` to run it.
- If it has no tests, ask the owner whether to write a stub that exits 0 with a last line saying so, so the first land isn't refused.
`;

const RELEASE_PART = `### Release script

A release task is one whose commit subject is \`chore(release): <version>\`. When the board has a release script, the board's \`release\` in kickflip, which overrides the repo's \`.kickflip/release\`, land runs it for each release task, with no shell (docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md):
- \`<release> check <version> <commit>\` before landing: a non-zero exit refuses the land, and what it printed goes in the land's line.
- \`<release> ship <version> <commit>\` once main reached origin, while the board's Run release script box is on: a non-zero exit says the release didn't ship, and the land stands.
- \`<release> status <version> <commit>\` on each of the hub's checks until the release is published, in the checkout ship ran in: it only reads, within 60 seconds, and prints one JSON line, \`{"state": "publishing" | "published" | "failed", "url"?, "failure"?}\`, the url a web address to follow it at and the failure why it failed. A non-zero exit leaves the task as it is. The hub runs it only while the board's release-status setting is on, \`board.mjs settings set release-status on\`, run once the script with status is on main or saved in kickflip; off, the default, it reads the tag's push runs on GitHub, and npm for a repo with a package.json name (docs/adr/2026-12-21-0720-a-release-script-reports-its-releases-state.md).
- Like the build script, the file is a regular file, executable, writable by no one but its owner.

What this task does:
- Look at how the repo releases: a tag CI publishes from, a package registry, an app store, a deploy.
- If it releases, write \`release\` whose check confirms the version is ready (the version in the repo's manifest at <commit>, the tag or release not taken) and whose ship does the release (for example, tags <commit> and pushes the tag).
- If no GitHub workflow runs on the tag's push, give it status too, and have the orchestrator turn release-status on once it is in: without both the release task reads publishing for good.
- If it has no release, say so and write no release script.
`;

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
// Each script a board runs, in the order a land meets them. A script missing from both homes, the repo's .kickflip/ and
// the board's site in kickflip, gets a chore(kickflip) task writing kickflip's copy; nothing is asked first.
const SCRIPTS = [
  { name: 'test', part: TEST_PART, without: "lands run the repo's node test files, and a repo with none refuses to land" },
  { name: 'build', part: BUILD_PART, without: "the board builds no task's version of the repo" },
  { name: 'release', part: RELEASE_PART, without: 'the board runs no release check or ship, and refuses a release task' },
];

// Each task's onboarding says which it is, kept on its card and its ask: a script's name, target or docs.
const scriptTask = ({ name, part, without }, board) => ({ onboarding: name, title: `chore(kickflip): ${name} script for ${board}`,
  notes: `This board has no ${name} script: not the repo's \`.kickflip/${name}\`, and none in kickflip. This task writes kickflip's copy with \`board.mjs script set ${name} --file <file>\`, and adds nothing to the repo. Deleting this task leaves the board without one: ${without}.

${part}` });

// A repo whose scripts give the board several build targets and no plain build: one task to ask which it serves.
const targetTask = (targets, board) => ({ onboarding: 'target', title: `chore(kickflip): pick the build target for ${board}`,
  notes: `This board's scripts build several targets and none is plain \`build\`: ${targets.map((t) => `\`build-${t}\``).join(', ')}. The hub runs one, the board's Build target.

What this task does:
- Ask the owner one question: which platform this board serves, one option per target.
- Set it with \`board.mjs settings set build-target <target>\`. Write no script.
` });

const allTargets = (has) => [...new Set([...has.targets, ...has.kickflip.targets])].sort();
const holds = (h, name) => (name === 'build' ? h.build || h.targets.length > 0 : h[name]);

// The build target a new board starts on: the one build-<target> either home holds when neither has a plain build.
// → target, or null
export function onboardingTarget(has) {
  const targets = allTargets(has);
  return !has.build && !has.kickflip.build && targets.length === 1 ? targets[0] : null;
}

const CONTEXT_PART = `- Write CONTEXT.md at the repo root: a glossary of the terms this project uses, one entry each with what it means and what to avoid calling it.
- Ask the owner what the project is for and which words they use for its parts; their wording goes in verbatim.
`;

const ADR_PART = `- Write the first ADR in docs/adr/, named docs/adr/YYYY-MM-DD-HHMM-<slug>.md, for the biggest decision the repo's shape shows: what was chosen and what was considered.
`;

// The cards a repo still needs, given what main already holds (has: test, build, targets, release, glossary, adr, and
// kickflip: {test, build, targets, release}, what the board's site holds): a task per script missing from both homes,
// one to pick the build target when there are several and no plain build, and the glossary and ADR card for only the
// missing parts.
function cardsFor(has, board) {
  const cards = SCRIPTS.filter(({ name }) => !holds(has, name) && !holds(has.kickflip, name)).map((script) => scriptTask(script, board));
  const targets = allTargets(has);
  if (!has.build && !has.kickflip.build && targets.length > 1) cards.push(targetTask(targets, board));
  const gaps = [!has.glossary && 'glossary', !has.adr && 'ADR'].filter(Boolean);
  if (gaps.length === 2) {
    cards.push({ onboarding: 'docs', title: 'chore(repo): write the CONTEXT.md glossary and the first ADR', notes: `Tasks in this repo are grilled and built against its own words and decisions. This task writes them down.\n\nWhat this task does:\n${CONTEXT_PART}${ADR_PART}- If the repo already has a CONTEXT.md or ADRs, extend them rather than start again.\n` });
  } else if (!has.glossary) {
    cards.push({ onboarding: 'docs', title: 'chore(repo): write the CONTEXT.md glossary', notes: `Tasks in this repo are grilled and built against its own words and decisions. This repo has its ADRs; this task writes down the words.\n\nWhat this task does:\n${CONTEXT_PART}` });
  } else if (!has.adr) {
    cards.push({ onboarding: 'docs', title: 'chore(repo): write the first ADR', notes: `Tasks in this repo are grilled and built against its own words and decisions. This repo has its ${has.glossary}; this task writes down the first decision.\n\nWhat this task does:\n${ADR_PART}- Use the words of ${has.glossary}.\n` });
  }
  return cards;
}

// The scripts .kickflip/ of ref's tree in repo holds, read with ls. → {test, build, targets, release}: build a plain
// build, targets each build-<target>, sorted
const scriptsIn = (lines) => {
  const names = lines.split('\n').map((line) => /^100755 blob \S+\t(.+)$/.exec(line)?.[1]).filter(Boolean);
  return { test: names.includes('test'), build: names.includes('build'),
    targets: names.filter((n) => /^build-./.test(n)).map((n) => n.slice(6)).sort(), release: names.includes('release') };
};
// What ref's tree in repo already holds: its executable .kickflip/ scripts (scriptsIn), its glossary and a docs/adr
// directory.
export function repoHas(repo, ref) {
  const root = lsTree(repo, ref, '');
  return {
    ...scriptsIn(lsTree(repo, ref, '.kickflip')),
    glossary: glossaryIn(root),
    adr: /^040000 tree \S+\tdocs$/m.test(root) && /^040000 tree \S+\tadr$/m.test(lsTree(repo, ref, 'docs')),
  };
}

// What the board in site already holds in kickflip: an executable scripts/test, scripts/build, each
// scripts/build-<target>, and scripts/release.
export function kickflipHas(site) {
  const ok = (name) => !buildScriptError(path.join(scriptsDirOf(site), name));
  return { test: ok('test'), build: ok('build'), targets: listKickflipTargets(site), release: ok('release') };
}

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
// After a land moved main from before to after in repo: each script, test, build or release, whose .kickflip/ copy
// after no longer has and kickflip holds none of, so the board goes without it. → [name], in SCRIPTS' order
export function droppedScripts(repo, before, after, site) {
  const [was, now, kickflip] = [scriptsIn(lsTree(repo, before, '.kickflip')), scriptsIn(lsTree(repo, after, '.kickflip')), kickflipHas(site)];
  return SCRIPTS.map(({ name }) => name).filter((name) => holds(was, name) && !holds(now, name) && !holds(kickflip, name));
}

// The chore(kickflip) asks for scripts names on board, titled by its title, as onboarding files them.
export const scriptAsks = (names, board) => SCRIPTS.filter(({ name }) => names.includes(name)).map((script) => askOf(scriptTask(script, board)));

// Where the board in site last saw its main: data/scripts-main.json {sha}, which refileDropped moves on.
const seenFile = (site) => path.join(site, 'data', 'scripts-main.json');

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
// Each time the hub's tick sees board's main, ref in repo: when main moved since the sha it last saw, by a land, a pull or
// a PR merged on GitHub, files the chore(kickflip) ask again for each script the move left the board without
// (droppedScripts) whose task isn't open. Its first sight of main only records it, so a script the repo never had is
// never filed again. Any move, the first sight too, turns kickflip's copy back on for each script main no longer has
// (script-homes.mjs turnBackOn). board is its listBoards entry. → [name] filed
export async function refileDropped(board, repo, ref) {
  let sha;
  try { sha = execFileSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim(); } catch { return []; }
  let seen = null;
  try { seen = JSON.parse(fs.readFileSync(seenFile(board.dir), 'utf8')).sha; } catch {}
  if (seen === sha) return [];
  seen = await editJSON(seenFile(board.dir), (state) => { const was = state.sha; state.sha = sha; return was; });
  await turnBackOn(board.dir, await listRepoScripts(repo, sha));
  if (!seen || seen === sha) return [];
  const open = new Set(board.files.flatMap(({ itemFile }) => itemFile.items).filter((it) => it.lane !== 'done').map((it) => it.onboarding));
  const names = droppedScripts(repo, seen, sha, board.dir).filter((name) => !open.has(name));
  for (const ask of scriptAsks(names, board.title)) await appendEvent(board.dir, 'ask', ask);
  return names;
}

const askOf = ({ onboarding, title, notes }) => ({ text: title, notes, request: 'grill', asked: { by: 'onboarding' }, onboarding });
// → a new board's cards, each {onboarding, title, notes}: notes is the body its notes file holds under its title. A card is left
// out, or its notes narrowed, to what main lacks (docs/adr/2026-11-16-1100-onboarding-cards-cover-only-what-the-repo-lacks.md).
// board is the board's title.
export const onboardingCards = (has, board) => cardsFor(has, board);

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
// A new board's first tasks, T-1 on, filed straight into Todo as the board is made, with no ask for the orchestrator to
// triage: each grilling and owing its grill's brief, which the orchestrator writes once it listens, as item add
// --phase grilling files a task. Each card's notes file goes in dir, the item file's folder, led as a filed task's are
// (lead-notes.mjs ledNotes). at is when they were filed. → the items, for the new item file
export async function onboardingItems(cards, dir, at = new Date()) {
  const created = at.toISOString();
  const items = [];
  for (const [i, { onboarding, title, notes }] of cards.entries()) {
    const item = { id: `T-${i + 1}`, title, type: titleType(title), onboarding, created, lane: 'todo', lane_at: created };
    moveTodo(item, 'grilling', { at: created, owes: true });
    item.plan = freeNotesName(dir, item.id);
    await writeNotesFile(path.join(dir, item.plan), ledNotes(title, askedOriginal({ asked: 'Filed by the hub as it made this board; its title', words: title }), { body: notes }));
    items.push(item);
  }
  return items;
}
