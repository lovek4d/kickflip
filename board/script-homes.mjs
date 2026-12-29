// [Board Settings turns kickflip's copy of a script off](../docs/adr/2026-12-16-1432-board-settings-turns-kickflips-copy-of-a-script-off.md):
// Board Settings' Scripts, GET and POST api/scripts. Each script's code box saves or deletes kickflip's copy, for every
// board on the repo ([Boards on one repo share the scripts kickflip
// holds](../docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md)). The rest is each board's
// own: "Use kickflip’s copy" turns that copy off while main has the repo's, so the repo's runs; "Add to repo" files the
// task that writes the repo's from kickflip's. The state is the site's data/scripts-home.json (build-script.mjs
// readScriptsHome): off, the scripts whose kickflip copy is off; back_on, those the hub turned back on since Board
// Settings last showed it; to_repo, the Add to repo task filed for each script.
import fs from 'node:fs';
import path from 'node:path';
import { boardRepo, mainRefOf } from '../hub/board-repo.mjs';
import { samePath } from '../hub/boards.mjs';
import { boardsSharing } from '../hub/repo-scripts.mjs';
import { BoardError } from './checks.mjs';
import { checkName, deleteScript, kickflipScripts, listRepoScripts, readRepoScripts, readScriptsHome, scriptsDirOf, scriptsHomeFile, writeScript } from './build-script.mjs';
import { appendEvents, editJSON, eventId } from './files.mjs';
import { fileAsk } from './asks.mjs';
import { askCardOf, loadItemFile, parseKey } from './cards.mjs';
import { followReleaseHome } from './permissions.mjs';
import { releaseShownOf } from './release.mjs';

const without = (list, name) => (list || []).filter((n) => n !== name);
const holdsCopy = (site, name) => { checkName(name); return fs.existsSync(path.join(scriptsDirOf(site), name)); };
// The other open boards on the repo of the board in site.
const othersOn = (site) => boardsSharing(site).filter((board) => !samePath(board.dir, site));

// Runs change, which may move the release script a board on this repo runs, then keeps each such board's on Run release
// script switch on (permissions.mjs followReleaseHome). → change's answer
export async function keepReleaseSwitch(site, change) {
  const boards = boardsSharing(site).map((board) => ({ ...board, was: releaseShownOf(board.dir) }));
  const out = await change();
  for (const { folder, dir, was } of boards) await followReleaseHome(folder, dir, was);
  return out;
}

// Delete: kickflip's copy goes for every board on the repo, and each one's off with it. Refused while a board's main has
// no .kickflip/<name>, this one's (repo) or another's, which may be on another branch.
async function deleteForAll(site, name, repo) {
  checkName(name);
  const others = othersOn(site);
  for (const { route, title } of others) {
    const source = boardRepo(route);
    if (!(await listRepoScripts(source.repo, mainRefOf(source))).includes(name)) throw new BoardError(`${title} shares kickflip's ${name} and its main has no .kickflip/${name}, so it stays: deleting it would leave that board without one`);
  }
  await deleteScript(site, name, repo);
  for (const dir of [site, ...others.map((board) => board.dir)]) {
    if (readScriptsHome(dir).off?.includes(name)) await editJSON(scriptsHomeFile(dir), (s) => { s.off = without(s.off, name); });
  }
}

// Turns kickflip's copy of script name on or off. Off is refused while main (repo, listRepoScripts) has no
// .kickflip/<name>, which would leave the board without one.
export async function useKickflipCopy(site, name, on, repo) {
  if (!holdsCopy(site, name)) throw new BoardError(`this board has no ${name} script in kickflip`);
  if (!on && !repo.includes(name)) throw new BoardError(`the repo's main has no .kickflip/${name}, so kickflip's ${name} stays on: turning it off would leave the board without one`);
  await editJSON(scriptsHomeFile(site), (s) => { s.off = on ? without(s.off, name) : [...without(s.off, name), name].sort(); });
}

// Turns kickflip's copy back on for each script that is off while main (repo) has no .kickflip/<name>, and keeps each
// in back_on for Board Settings to say once. → [name] turned back on
export async function turnBackOn(site, repo) {
  if (!readScriptsHome(site).off?.some((name) => !repo.includes(name))) return [];
  return editJSON(scriptsHomeFile(site), (s) => {
    const back = (s.off || []).filter((name) => !repo.includes(name));
    s.off = (s.off || []).filter((name) => repo.includes(name));
    s.back_on = [...new Set([...(s.back_on || []), ...back])].sort();
    return back;
  });
}

export const toRepoTitle = (name, board) => `chore(kickflip): ${name} script into the repo for ${board}`;
const toRepoNotes = (name) => `This board's \`${name}\` script is kickflip's copy only: the repo has no \`.kickflip/${name}\`. The owner tapped Add to repo in Board Settings to put it in the repo.

What this task does:
- Write \`.kickflip/${name}\` from kickflip's copy (\`board.mjs script show ${name}\`), executable (mode 755), and land it as any change.
- Adapt it for the repo rather than copy its bytes: a path into one of kickflip's own folders, or anything else only this host has, becomes one that works from any checkout.
- kickflip's copy runs over the repo's on this task's branch, so run the new \`.kickflip/${name}\` by hand in the worktree before landing.
- Leave kickflip's copy alone: once this lands, Board Settings offers "Use kickflip’s copy" to turn it off, and Delete.
`;

// The open Add to repo task of each script: {name: {key, title}}, its card live and not Done.
async function openToRepo(site, toRepo = {}) {
  const open = {};
  for (const [name, key] of Object.entries(toRepo)) {
    const { file, id } = parseKey(key);
    let item;
    try { item = (await loadItemFile(site, file)).itemFile.items.find((it) => it.id === id); } catch {}
    if (item && item.lane !== 'done') open[name] = { key, title: item.title };
  }
  return open;
}

// Add to repo: files the owner's ask for the task that writes .kickflip/<name> from kickflip's copy, its card filed at
// once (asks.mjs fileAsk), and records its key. Refused when kickflip holds no copy, main (repo) has one, or the task
// filed before is still open. board is the board's title. → the card's key
export async function addToRepo(site, name, repo, board) {
  if (!holdsCopy(site, name)) throw new BoardError(`this board has no ${name} script in kickflip to add to the repo`);
  if (repo.includes(name)) throw new BoardError(`the repo's main already has .kickflip/${name}`);
  const filed = (await openToRepo(site, readScriptsHome(site).to_repo))[name];
  if (filed) throw new BoardError(`${filed.title} is already filed`);
  const id = eventId();
  const data = { text: toRepoTitle(name, board), notes: toRepoNotes(name), no_ticket: true };
  await fileAsk(site, id, { id, ts: new Date().toISOString(), kind: 'ask', data });
  await appendEvents(site, [['ask', data, id]]);
  const key = (await askCardOf(site, id)).key;
  await editJSON(scriptsHomeFile(site), (s) => { s.to_repo = { ...s.to_repo, [name]: key }; });
  return key;
}

// GET api/scripts: {repo: [name], repo_text: {name: text}, scripts: [{name, text}], saved_at: {name: iso}, off: [name],
// back_on: [name], to_repo: {name: {key, title}}, shared: [title]}. repo_text is the repo's scripts at ref in folder,
// without one git can't read; saved_at when each of kickflip's was last saved; shared the other boards on the repo, which
// a save or a Delete changes too. Each script main lost while kickflip's copy was off is turned back on first, and
// back_on is said once: reading it clears it.
async function scriptsView(site, repo, folder, ref) {
  await turnBackOn(site, repo);
  const state = readScriptsHome(site);
  if (state.back_on?.length) await editJSON(scriptsHomeFile(site), (s) => { delete s.back_on; });
  const scripts = kickflipScripts(site);
  const saved_at = Object.fromEntries(scripts.filter(({ text }) => text).map(({ name }) => [name, fs.statSync(path.join(scriptsDirOf(site), name)).mtime.toISOString()]));
  return { repo, repo_text: await readRepoScripts(folder, ref, repo), scripts, saved_at, off: state.off || [], back_on: state.back_on || [], to_repo: await openToRepo(site, state.to_repo), shared: othersOn(site).map((board) => board.title) };
}

// GET and POST api/scripts for the board in site, whose repo checkout is folder and main ref: body, a POST's, is
// {name, text} to save kickflip's copy (writeScript), {name, delete: true} to delete it while main has its own
// (deleteForAll), {name, use_kickflip: boolean} to turn it on or off (useKickflipCopy), or {name, to_repo: true} for
// Add to repo (addToRepo). → the scripts view; a refused POST throws a BoardError
/**
 * @param {string} site
 * @param {{ folder: string, ref: string, board: string, body: any }} request
 */
export async function scriptsRequest(site, { folder, ref, board, body }) {
  const repo = await listRepoScripts(folder, ref);
  if (body) {
    const { name } = body;
    await keepReleaseSwitch(site, async () => {
      if (body.delete === true) await deleteForAll(site, name, repo);
      else if (typeof body.use_kickflip === 'boolean') await useKickflipCopy(site, name, body.use_kickflip, repo);
      else if (body.to_repo === true) await addToRepo(site, name, repo, board);
      else await writeScript(site, name, body.text);
    });
  }
  return scriptsView(site, repo, folder, ref);
}
