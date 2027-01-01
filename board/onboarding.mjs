import fs from 'node:fs';
import path from 'node:path';
import { gitAsync } from './git.mjs';
import { buildScriptError, listRepoScripts, scriptsDirOf, targetsHeldIn } from './build-script.mjs';
import { turnBackOn } from './script-homes.mjs';
import { appendEvent, editJSON } from './files.mjs';
import { titleType } from './commit-message.mjs';
import { freeNotesName, writeNotesFile } from './questions.mjs';
import { owe, talkOver } from './todo-phase.mjs';
import { askedOriginal, ledNotes } from './lead-notes.mjs';

// docs/adr/2026-11-07-1000-a-new-board-starts-with-onboarding-to-dos.md,
// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
// The task a new board starts with when its repo lacks a script: filed in Todo, owing its grill (onboardingItems). Its notes
// are the instruction its grill and builder read like any card's. A script a land later drops files the task again as an
// ask for a grill (refileDropped).

// docs/adr/2027-01-01-0703-a-new-board-files-one-task-for-its-test-and-build-scripts.md
// Each script a board is set up with, in the order a land meets them, and its part of the task that writes it. The release
// script is set up only when a release is asked for
// (docs/adr/2026-12-24-0900-the-release-script-is-set-up-only-when-a-release-is-asked-for.md).
const BUILD_USE = `**Build script**
This is used for preview builds, for the base branch and for worktrees. The base branch builds after each merge, and a task's worktree when the owner taps Build.`;
const PARTS = {
  test: `**Test script**
This will be run when finalizing a task. It will also be run during overnight checks. Agents test their own work as they build, so this is the last check before a task lands. Other landings wait for it, so keep it quick. On a board that uses pull requests, the repo's CI checks each one instead, if it has any, and this runs only overnight.
- It runs as \`test <base branch>\`, inside the task's worktree. Overnight it runs on main, with no argument.
- Exit 0 lets the task land. Anything else sends it back to its builder with the last lines printed.
- If the repo has no tests, ask the owner whether to let every task land without them.`,
  build: `${BUILD_USE}
- It runs as \`build <task> <worktree>\`, inside that worktree.
- For a website, serve it and print \`port <n>\`. For an app, give the board its install link and exit 0.
- For the base branch, \`<task>\` is \`main\`, and an app gives its install link with \`main set\`.
- Print a line as each step starts, since the owner watches it run.
- Install packages only inside that worktree. Other builds may be running.
- If the repo builds several things, ask the owner which one this board serves. If it builds nothing, skip this script.`,
};
const SCRIPTS = Object.keys(PARTS);

// The build part for a repo whose scripts already build several targets and no plain build: which one the board serves.
const pickPart = (targets) => `${BUILD_USE}
The scripts here build several things and none is plain \`build\`: ${targets.map((t) => `\`build-${t}\``).join(', ')}. Ask the owner which one this board serves, and set it with \`settings set build-target <target>\`. Write no build script.`;

// The one chore(kickflip) task that writes the scripts names and, given targets, asks which of them the board serves. Its
// onboarding, kept on its card and its ask, is scripts for both, else the script's name, or target when it writes none.
function scriptTask(names, targets, board) {
  const both = names.length > 1;
  const wanted = both ? 'test and build scripts' : [...names.map((name) => `${name} script`), ...(targets ? ['build target'] : [])].join(' and ');
  const parts = [
    names.length && `This board needs ${both ? 'two scripts' : `a ${names[0]} script`}. Kickflip keeps ${both ? 'them' : 'it'} for the repo and adds nothing to it. You can change ${both ? 'either one' : 'it'} later in Board settings.`,
    ...names.map((name) => PARTS[name]),
    targets && pickPart(targets),
    names.length && `Save ${both ? 'each one' : 'it'} with ${names.map((name) => `\`script set ${name}\``).join(' or ')}. Only its owner may be able to write to the file.`,
  ].filter(Boolean);
  return { onboarding: both ? 'scripts' : names[0] ?? 'target',
    title: `chore(kickflip): ${names.length ? wanted : 'pick the build target'} for ${board}`, notes: `${parts.join('\n\n')}\n` };
}
// The scripts a task with this onboarding writes.
const covers = (onboarding) => (onboarding === 'scripts' ? SCRIPTS : [onboarding]);

const allTargets = (has) => [...new Set([...has.targets, ...has.kickflip.targets])].sort();
const holds = (h, name) => (name === 'build' ? h.build || h.targets.length > 0 : h[name]);

// The build target a new board starts on: the one build-<target> either home holds when neither has a plain build.
// → target, or null
export function onboardingTarget(has) {
  const targets = allTargets(has);
  return !has.build && !has.kickflip.build && targets.length === 1 ? targets[0] : null;
}

// → a new board's cards, each {onboarding, title, notes}: notes is the body its notes file holds under its title. There is
// at most one, for the scripts missing from both homes and for the build target when there are several and no plain build.
// has is what main holds (test, build, targets) and in kickflip what kickflip holds for the repo. board is its title.
export function onboardingCards(has, board) {
  const names = SCRIPTS.filter((name) => !holds(has, name) && !holds(has.kickflip, name));
  const targets = allTargets(has);
  const pick = !has.build && !has.kickflip.build && targets.length > 1 ? targets : null;
  return names.length || pick ? [scriptTask(names, pick, board)] : [];
}

// The scripts .kickflip/ of ref's tree in repo holds, read with ls. → {test, build, targets}: build a plain build,
// targets each build-<target>, sorted
const scriptsIn = (lines) => {
  const names = lines.split('\n').map((line) => /^100755 blob \S+\t(.+)$/.exec(line)?.[1]).filter(Boolean);
  return { test: names.includes('test'), build: names.includes('build'),
    targets: names.filter((n) => /^build-./.test(n)).map((n) => n.slice(6)).sort() };
};
// → a promise of what ref's tree in repo already holds: its executable .kickflip/ scripts (scriptsIn)
export const repoHas = async (repo, ref) => scriptsIn((await gitAsync(repo, 'ls-tree', `${ref}:.kickflip`)).out);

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
  const [was, now, kickflip] = [await repoHas(repo, before), await repoHas(repo, after), kickflipHas(scriptsDirOf(site))];
  return SCRIPTS.filter((name) => holds(was, name) && !holds(now, name) && !holds(kickflip, name));
}

// The chore(kickflip) ask for the scripts names on board, titled by its title, as onboarding files it. → [ask], or [] for none
export const scriptAsks = (names, board) => (names.length ? [askOf(scriptTask(SCRIPTS.filter((name) => names.includes(name)), null, board))] : []);

// Where the board in site last saw its main: data/scripts-main.json {sha}, which refileDropped moves on.
const seenFile = (site) => path.join(site, 'data', 'scripts-main.json');

// docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md
// Each time the hub's tick sees board's main, ref in repo: when main moved since the sha it last saw, by a land, a pull or
// a PR merged on GitHub, files one chore(kickflip) ask again for the scripts the move left the board without
// (droppedScripts) that no open task writes. Its first sight of main only records it, so a script the repo never had is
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
  const open = new Set(board.files.flatMap(({ itemFile }) => itemFile.items).filter((it) => it.lane !== 'done').flatMap((it) => covers(it.onboarding)));
  const names = (await droppedScripts(repo, seen, sha, board.dir)).filter((name) => !open.has(name));
  for (const ask of scriptAsks(names, board.title)) await appendEvent(board.dir, 'ask', ask);
  return names;
}

// Every task onboarding files stays off the tracker.
// [One stored mark keeps a task off the tracker](../docs/adr/2026-12-25-1340-one-stored-mark-keeps-a-task-off-the-tracker.md)
const askOf = ({ onboarding, title, notes }) => ({ text: title, notes, request: 'grill', asked: { by: 'onboarding' }, onboarding, no_ticket: true });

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
