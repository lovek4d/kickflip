import fs from 'node:fs';
import path from 'node:path';
import { gitAsync } from './git.mjs';
import { buildScriptError, listRepoScripts, scriptsDirOf, targetsHeldIn } from './build-script.mjs';
import { turnBackOn } from './script-homes.mjs';
import { appendEvent, editJSON } from './files.mjs';
import { titleType } from './commit-message.mjs';
import { glossaryIn } from './main-tree.mjs';
import { freeNotesName, writeNotesFile } from './questions.mjs';
import { owe, talkOver } from './todo-phase.mjs';
import { askedOriginal, ledNotes } from './lead-notes.mjs';

// docs/adr/2026-11-07-1000-a-new-board-starts-with-onboarding-to-dos.md,
// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
// The tasks a new board starts with, so the first view is the process at work rather than an empty page: each filed in
// Todo, owing its grill (onboardingItems). Its notes are the instruction its grill and builder read like any card's. A script
// a land later drops files its task again as an ask for a grill (refileDropped).

const BUILD_PART = `### Build script

The hub builds and serves a task's version of this repo by running one script, \`<build> <file>/<id> <worktree>\`, with the task's worktree as its working folder: kickflip's \`build\` for the repo, which overrides the repo's \`.kickflip/build\`.

Contract (docs/adr/2026-11-01-1846-a-boards-build-script-serves-or-builds-each-card-and-main.md):
- Print exactly \`port <n>\` on stdout to serve a website on that port.
- Or exit 0 with no port for an app build, publishing the install with \`board.mjs item set --install --install-sha\`.
- The file is a regular file, executable, writable by no one but its owner.

Show progress: the owner watches the script's output as it runs, each line with its time into the build beside it, so the lines need no time of their own.
- Print a short line as each step starts (getting packages, compiling, signing, exporting), and at least one every 30 seconds in a long step, with a count where there is one, such as \`Compiling 120 of 480\`.
- Print them from the script itself, and turn off a tool's output buffering where it can be: many tools hold their output back when it isn't a terminal.
- Print no such line as exactly \`port <n>\`, which the hub takes for the website's port. The board reads no meaning from any other line, and nothing checks for them.

Packages: the repo's packages are installed in its one shared copy, the parent of the folder \`git rev-parse --path-format=absolute --git-common-dir\` prints in any worktree. Each new worktree, every board's, starts with its own copy of the \`node_modules\` there.
- Install there once, as this task runs, and never from the script, which tasks of every board run at the same time.
- The script installs in its own worktree alone, and only when the packages there don't match the task's lockfile.

What this task does:
- Look at the repo for what it builds: a website or server, an iOS or Android app, a CLI, a library with nothing to serve.
- If it finds one type, write \`build\` for it.
- If it finds several, ask the owner which the board should serve, write one \`build-<target>\` for each type the owner wants (for example \`build-web\`, \`build-ios\`), and set this board's Build target in Board Settings to the one picked.
- If nothing here builds, say so and write no build script.
`;

const TEST_PART = `### Test script

Every land and nightly suite runs the board's test script, and nothing before a land does (docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md): kickflip's \`test\` for the repo, which overrides the repo's \`.kickflip/test\`, as \`<test> <base>\`, with the run's worktree as its working folder (docs/adr/2026-11-21-2310-a-land-runs-its-repos-own-test-script.md). With none it runs the repo's node test files, and a repo with no node test files and no test script refuses to land.
- Exit non-zero to refuse the land; its last lines go in the refusal.
- A stub that exits 0 opts the repo out of tests, and its last line is said on each land.
- Like the build script, the file is a regular file, executable, writable by no one but its owner.

What this task does:
- Look at how the repo tests: a package script, a test runner's config, a CI workflow, node test files.
- If it tests, ask the owner for the command that runs the repo's tests, and write \`test\` to run it.
- If it has no tests, ask the owner whether to write a stub that exits 0 with a last line saying so, so the first land isn't refused.
`;

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
// Each script a board is set up with, in the order a land meets them. One missing from both homes, the repo's .kickflip/
// and the repo's scripts folder in kickflip, gets a chore(kickflip) task writing kickflip's copy; nothing is asked first. The
// release script is set up only when a release is asked for
// (docs/adr/2026-12-24-0900-the-release-script-is-set-up-only-when-a-release-is-asked-for.md).
const SCRIPTS = [
  { name: 'test', part: TEST_PART, without: "lands run the repo's node test files, and a repo with none refuses to land" },
  { name: 'build', part: BUILD_PART, without: "the board builds no task's version of the repo" },
];

// Each task's onboarding says which it is, kept on its card and its ask: a script's name, target or docs.
const scriptTask = ({ name, part, without }, board) => ({ onboarding: name, title: `chore(kickflip): ${name} script for ${board}`,
  notes: `This board has no ${name} script: not the repo's \`.kickflip/${name}\`, and none in kickflip. This task writes kickflip's copy with \`board.mjs script set ${name} --file <file>\`, which every board on the repo runs, and adds nothing to the repo. Deleting this task leaves the board without one: ${without}.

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

// The cards a repo still needs, given what main already holds (has: test, build, targets, glossary, adr, and
// kickflip: {test, build, targets}, what kickflip holds for the repo): a task per script missing from both homes,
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

// The scripts .kickflip/ of ref's tree in repo holds, read with ls. → {test, build, targets}: build a plain build,
// targets each build-<target>, sorted
const scriptsIn = (lines) => {
  const names = lines.split('\n').map((line) => /^100755 blob \S+\t(.+)$/.exec(line)?.[1]).filter(Boolean);
  return { test: names.includes('test'), build: names.includes('build'),
    targets: names.filter((n) => /^build-./.test(n)).map((n) => n.slice(6)).sort() };
};
// → a promise of the listing of the folder p (the root when '') in ref's tree in repo, '' when it has none
const lsTree = async (repo, ref, p) => (await gitAsync(repo, 'ls-tree', `${ref}:${p}`)).out;
// What ref's tree in repo already holds: its executable .kickflip/ scripts (scriptsIn), its glossary and a docs/adr
// directory.
export async function repoHas(repo, ref) {
  const root = await lsTree(repo, ref, '');
  return {
    ...scriptsIn(await lsTree(repo, ref, '.kickflip')),
    glossary: glossaryIn(root),
    adr: /^040000 tree \S+\tdocs$/m.test(root) && /^040000 tree \S+\tadr$/m.test(await lsTree(repo, ref, 'docs')),
  };
}

// What kickflip already holds in dir, a repo's scripts folder (build-script.mjs scriptsDirOf): an executable test, build
// and each build-<target>.
export function kickflipHas(dir) {
  const ok = (name) => !buildScriptError(path.join(dir, name));
  return { test: ok('test'), build: ok('build'), targets: targetsHeldIn(dir) };
}

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
// After a land moved main from before to after in repo: each script, test or build, whose .kickflip/ copy
// after no longer has and kickflip holds none of, so the board goes without it. → [name], in SCRIPTS' order
export async function droppedScripts(repo, before, after, site) {
  const [was, now, kickflip] = [scriptsIn(await lsTree(repo, before, '.kickflip')), scriptsIn(await lsTree(repo, after, '.kickflip')), kickflipHas(scriptsDirOf(site))];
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
  const { ok, out: sha } = await gitAsync(repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  if (!ok) return [];
  let seen = null;
  try { seen = JSON.parse(fs.readFileSync(seenFile(board.dir), 'utf8')).sha; } catch {}
  if (seen === sha) return [];
  seen = await editJSON(seenFile(board.dir), (state) => { const was = state.sha; state.sha = sha; return was; });
  await turnBackOn(board.dir, await listRepoScripts(repo, sha));
  if (!seen || seen === sha) return [];
  const open = new Set(board.files.flatMap(({ itemFile }) => itemFile.items).filter((it) => it.lane !== 'done').map((it) => it.onboarding));
  const names = (await droppedScripts(repo, seen, sha, board.dir)).filter((name) => !open.has(name));
  for (const ask of scriptAsks(names, board.title)) await appendEvent(board.dir, 'ask', ask);
  return names;
}

// Every task onboarding files stays off the tracker.
// [One stored mark keeps a task off the tracker](../docs/adr/2026-12-25-1340-one-stored-mark-keeps-a-task-off-the-tracker.md)
const askOf = ({ onboarding, title, notes }) => ({ text: title, notes, request: 'grill', asked: { by: 'onboarding' }, onboarding, no_ticket: true });
// → a new board's cards, each {onboarding, title, notes}: notes is the body its notes file holds under its title. A card is left
// out, or its notes narrowed, to what main lacks (docs/adr/2026-11-16-1100-onboarding-cards-cover-only-what-the-repo-lacks.md).
// board is the board's title.
export const onboardingCards = (has, board) => cardsFor(has, board);

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
// A new board's first tasks, T-1 on, filed straight into Todo as the board is made, with no ask for the orchestrator to
// triage: each discussing and owing its grill's brief, which the orchestrator writes once it listens. Each card's notes file goes in dir, the item file's folder, led as a filed task's are
// (lead-notes.mjs ledNotes). at is when they were filed. → the items, for the new item file
export async function onboardingItems(cards, dir, at = new Date()) {
  const created = at.toISOString();
  const items = [];
  for (const [i, { onboarding, title, notes }] of cards.entries()) {
    const item = { id: `T-${i + 1}`, title, type: titleType(title), onboarding, no_ticket: true, created, lane: 'todo', lane_at: created };
    talkOver(item, created);
    owe(item, 'grill', {}, created);
    item.plan = freeNotesName(dir, item.id);
    await writeNotesFile(path.join(dir, item.plan), ledNotes(title, askedOriginal({ asked: 'Filed by the hub as it made this board; its title', words: title }), { body: notes }));
    items.push(item);
  }
  return items;
}
