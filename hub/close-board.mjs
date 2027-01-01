import fs from 'node:fs';
import path from 'node:path';
import { gitApart, gitAsync } from '../board/git.mjs';
import { shownFolder } from './folders.mjs';
import { buildsLocally, carryCursor, isBoardSite, listBoards, readManifest, watcherCursor, withManifestLock, writeManifest } from './boards.mjs';
import { currentRoute, routeRecord, validRoute } from './routes.mjs';
import { clearOutage, takeSession, withSessionLock } from './sessions.mjs';
import { openBoardBuilders } from '../board/runs.mjs';
import { closeBoardBuilders } from '../board/runs.mjs';
import { sitesDir } from '../board/files.mjs';
import { allRecordedWorktrees } from '../board/recorded-worktrees.mjs';
import { removeClosedWorktree } from '../board/worktree.mjs';
import { isClone } from './repos.mjs';
import { repoScriptsDir, scriptsUsed } from './repo-scripts.mjs';
import { mainWorktrees } from './try-main.mjs';
import { taskCopiesDir, taskCopiesOf } from './try-copies.mjs';
import { copyOf, localSettings, makeBase, removeBase, saveAside, savedUnder, uncommittedIn, unpushedOn } from './base-worktree.mjs';

const refuse = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const checkRoute = (route) => { if (!validRoute(route)) refuse('Choose a board route.'); };

function boardOf(route, manifest) {
  checkRoute(route);
  const board = listBoards(manifest).find((b) => b.route === route);
  if (!board) refuse('That board is not open.', 404);
  return board;
}

export async function boardClosure(route, manifest = readManifest()) {
  const board = boardOf(route, manifest);
  return { route, title: board.title, prs: board.prs, builders: await openBoardBuilders(board.dir) };
}

export function closedBoards(manifest = readManifest()) {
  return Object.entries(manifest.closed || {}).filter(([, entry]) => isBoardSite(entry?.site))
    .map(([route, entry]) => ({ route, title: entry.title || entry.site.title || route, closedAt: entry.closed_at, dir: entry.site.dir, repo: copyOf(entry.site) || '' }));
}

// Takes the board's session away (sessions.mjs takeSession), stops its builders and moves its site to closed. A board with a base worktree (base-worktree.mjs)
// then gives up its worktrees on disk (removeBaseBoardTrees), never the folder of the owner's they came from; its entry's base {at, settings} is the commit and permissions
// a reopen makes the base worktree again from. → {route, filesKept, buildersClosed, kept: what stayed (stayedAt), next}
/** @param {string} route @param {any} name @param {any} [options] */
export async function closeBoard(route, name, { live, stop, run } = {}) {
  checkRoute(route);
  return withSessionLock(route, async () => {
    if (isClosed(route)) return { route, kept: [], next: '/_hub/', already: 'done' };
    checkClose(route, name);
    const { was: cursor } = await takeSession(route, 'close', { live, stop, run, before: watcherCursor });
    const { site, ...closed } = await closeEntry(route, cursor);
    return { ...closed, kept: site.base ? await removeBaseBoardTrees(route, site) : [], next: '/_hub/' };
  });
}

// A close, reopen or delete is first wins: one of a board already so changes nothing and answers {already: 'done'}.
const isOpen = (route) => Boolean(routeRecord(readManifest().sites, route));
const isClosed = (route) => !isOpen(route) && isBoardSite(routeRecord(readManifest().closed, route)?.site);

// What refuses a close before anything stops.
function checkClose(route, name) {
  const manifest = readManifest();
  if (name !== boardOf(route, manifest).title) refuse('Type the board’s name exactly to close it.');
  if (routeRecord(manifest.closed, route)) refuse('That route already has a closed board.', 409);
}

// Stops the board's builders and saves it as closed, with cursor, its session watcher's place as the session stopped.
const closeEntry = (route, cursor) =>
  withManifestLock(async () => {
    const manifest = readManifest();
    const board = boardOf(route, manifest);
    const site = routeRecord(manifest.sites, route);
    const builders = await closeBoardBuilders(board.dir);
    const base = site.base && { at: (await gitAsync(site.base.path, 'rev-parse', 'HEAD')).out, settings: localSettings(site.base.path) };
    manifest.closed = { ...manifest.closed, [route]: { site, title: board.title, cursor, closed_at: new Date().toISOString(), ...(base ? { base } : {}) } };
    delete manifest.sites[route];
    await writeManifest(manifest);
    return { site, route, filesKept: site.dir, buildersClosed: builders.length };
  });

// What a close or a delete left on this Mac, as its answer names it: {at: the folder, from ~, or the branch, why}.
const stayedAt = (at, why) => ({ at: shownFolder(at), why });

// Removes a closed board's task worktrees and its base worktree, each with its branch, from the copy it shares. One
// holding work that is nowhere else stays, and the base worktree with it while it holds a commit no push took or an
// uncommitted edit ([A close keeps a board's own worktree that holds uncommitted edits](../docs/adr/2026-12-31-1207-a-close-keeps-a-boards-own-worktree-that-holds-uncommitted-edits.md)):
// a delete names them (deleteClosedBoard). → what stayed (stayedAt)
async function removeBaseBoardTrees(route, site) {
  const kept = [];
  const keep = (at, why) => { if (why) kept.push(stayedAt(at, why)); };
  const { trees } = await boardWork({ site });
  for (const t of trees) {
    try { keep(t.path, await removeClosedWorktree(t, { base: site.branch || 'main', lands: site.base })); } catch (e) { keep(t.path, e.message); }
  }
  try {
    const commits = await unpushedOn(site.base, site.branch || 'main');
    const changed = await uncommittedIn(site.base);
    if (commits) keep(site.base.branch, unpushedWords(commits, site));
    if (changed) keep(site.base.path, `${changed} changed file${changed === 1 ? '' : 's'}`);
    if (!commits && !changed) await removeBase(site.base);
  } catch (e) { keep(site.base.path, e.message); }
  return kept;
}
// A board on the owner's folder is safe to go once its work is on the folder's own branch.
const unpushedWords = (count, site) => `${count} commit${count === 1 ? '' : 's'} not on ${site.base.folder ? site.branch || 'main' : 'origin'}`;

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
// Under the route's session lock: restores the closed entry, its recorded session's watcher cursor wound back to the
// one saved at close, and ends its outage record (sessions.mjs clearOutage); the start flow starts its orchestrator
// once a wait needs one. A base worktree the close removed is made again first, at the commit it was on, so the board
// hears what landed since on its next pull. What that or the next pull would lose of a kept one is saved on a branch
// first (saveAside). → {route, session: the recorded one, or null, saved?: that branch}
export async function reopenBoard(route) {
  checkRoute(route);
  return withSessionLock(route, async () => {
    const closed = routeRecord(readManifest().closed, route);
    if (!closed && isOpen(route)) return { route, already: 'done' };
    if (!isBoardSite(closed?.site)) refuse('That board is not closed.', 404);
    const { base } = closed.site;
    const gone = base && !fs.existsSync(base.path);
    // A pull resets the worktree of a board that isn't local to origin's branch, and making one again takes its branch.
    let saved = null;
    if (base && (gone || !buildsLocally(closed.site))) {
      try { saved = await saveAside(base, closed.site.branch || 'main'); }
      catch (e) { refuse(`The work the close kept couldn’t be saved: ${e.message}`, 409); }
    }
    if (gone) {
      try { await makeBase(base, { ref: closed.base.at, settings: closed.base.settings }); }
      catch (e) { refuse(`The board’s worktree couldn’t be made again: ${e.message}`, 409); }
    }
    return { ...await reopenEntry(route), ...(saved ? { saved } : {}) };
  });
}

const reopenEntry = (route) =>
  withManifestLock(async () => {
    const manifest = readManifest();
    const entry = routeRecord(manifest.closed, route);
    if (routeRecord(manifest.sites, route) || routeRecord(manifest.starting, route)) refuse('That route is already in use.', 409);
    if (Object.values(manifest.sites || {}).some((site) => site.port === entry.site.port)) refuse('The board’s recorded port is in use by another site.', 409);
    if (!fs.statSync(entry.site.dir, { throwIfNoEntry: false })?.isDirectory()) refuse('The board’s folder is missing.', 409);
    if (!entry.site.owner?.repo) refuse('The board has no folder recorded for its orchestrator.', 409);
    manifest.sites ||= {};
    manifest.sites[route] = entry.site;
    if (entry.cursor && entry.site.owner.session) carryCursor(boardOf(route, manifest), { from: entry.site.owner.session, mark: entry.cursor });
    delete manifest.closed[route];
    if (!Object.keys(manifest.closed).length) delete manifest.closed;
    await writeManifest(manifest);
    clearOutage(route);
    return { route, session: entry.site.owner.session ?? null };
  });

const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const branchAt = async (repo, branch) => (await gitAsync(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)).ok;

// The worktrees git lists for repo, each {path: its real path, branch: the branch checked out, or null when detached}.
async function worktreesOf(repo) {
  return (await gitAsync(repo, 'worktree', 'list', '--porcelain')).out.split('\n\n').map((entry) => {
    const lines = entry.split('\n');
    const at = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    const branch = lines.find((l) => l.startsWith('branch refs/heads/'))?.slice('branch refs/heads/'.length) ?? null;
    return { path: at && real(at), branch };
  }).filter((w) => w.path);
}

// What deleting the closed board at entry removes: each worktree its builder records name that git still lists on the
// record's branch, with that branch, each {repo, path, branch}; and the branches
// of records whose worktree is already gone and those a reopen saved work on (saveAside), {repo, branch}. A path another
// board's build has since taken (on another branch) is not this board's.
async function boardWork(entry) {
  const records = await allRecordedWorktrees(entry.site.dir);
  const trees = new Map();
  const branches = new Map();
  const listed = new Map();
  const listOf = async (repo) => { if (!listed.has(repo)) listed.set(repo, real(repo) ? await worktreesOf(repo) : []); return listed.get(repo); };
  for (const wt of records.filter((w) => w.repo && w.branch)) {
    const at = real(wt.path);
    if (at && (await listOf(wt.repo)).some((w) => w.path === at && w.branch === wt.branch)) trees.set(at, { repo: wt.repo, path: at, branch: wt.branch });
    else if (real(wt.repo) && await branchAt(wt.repo, wt.branch)) branches.set(`${wt.repo}\0${wt.branch}`, { repo: wt.repo, branch: wt.branch });
  }
  const { base } = entry.site;
  if (base && real(base.copy)) {
    const saved = (await gitAsync(base.copy, 'for-each-ref', '--format=%(refname:lstrip=2)', savedUnder(base))).out;
    for (const branch of saved.split('\n').filter(Boolean)) branches.set(`${base.copy}\0${branch}`, { repo: base.copy, branch });
  }
  return { trees: [...trees.values()], branches: [...branches.values()] };
}

// Removes the checkouts Main and the tasks of the board at route built in, through git, so their repo lists them no more.
// → what stayed (stayedAt), why being git's whole error
async function removeBuildCheckouts(route) {
  const kept = [];
  for (const tree of [...mainWorktrees(route).filter((dir) => fs.existsSync(dir)), ...taskCopiesOf(route)]) {
    const removed = await gitApart(tree, 'worktree', 'remove', '--force', tree);
    if (!removed.ok) kept.push(stayedAt(tree, removed.whole));
  }
  if (!taskCopiesOf(route).length) await fs.promises.rm(taskCopiesDir(route), { recursive: true, force: true });
  return kept;
}

// docs/adr/2026-11-18-2300-a-closed-board-can-be-deleted.md
// Deletes the closed board at route for good: its builder worktrees and their local branches,
// its base worktree (base-worktree.mjs), the checkouts its builds ran in, its site folder, its shared clone under the clone home when no
// other open, closed or starting board records it, the scripts kickflip holds for its repo when no other such board is on
// that repo (repo-scripts.mjs), and last its closed entry, so a delete that fails part way can be run again. It refuses, changing nothing, while a
// builder worktree or the base worktree holds uncommitted work, or a builder branch holds commits on neither base nor a
// remote branch, naming each, and for a site folder outside the hub's sites folder. The owner's
// own folder (`local`, as a join makes, or a base worktree marked folder) even under the
// clone home, and GitHub, are never touched.
// The hub stops a closed board's builds and server on its next pass, so either may still be running. Past the refusals,
// whileTriesStopped(dir, fn) runs fn, which removes what the builds write into, with them ended, Main included, and none
// started (try.mjs whileStopped); and whileStopped(route, fn) runs fn, which removes the folder, once that server is gone
// (hub.mjs). → {route, worktreesRemoved, cloneRemoved, kept: the builds' checkouts that wouldn't go (stayedAt)}
/** @param {string} route @param {{whileTriesStopped?: (dir: string, fn: () => Promise<any>) => Promise<any>, whileStopped?: (route: string, fn: () => any) => Promise<any>}} [options] */
export async function deleteClosedBoard(route, { whileTriesStopped = async (_dir, fn) => fn(), whileStopped = async (_route, fn) => fn() } = {}) {
  checkRoute(route);
  return withSessionLock(route, async () => {
    const entry = routeRecord(readManifest().closed, route);
    if (!entry && !isOpen(route)) return { route, kept: [], already: 'done' };
    if (!isBoardSite(entry?.site)) refuse('That board is not closed.', 404);
    const dir = path.resolve(entry.site.dir);
    if (path.dirname(dir) !== path.resolve(sitesDir())) refuse(`Its folder ${dir} is outside the hub’s sites folder; delete refused.`, 409);
    const { trees, branches } = await boardWork(entry);
    // Builders never push, so commits on a builder branch that are on neither the base branch nor any remote branch
    // exist nowhere else: they refuse the delete as uncommitted work does.
    const base = entry.site.branch || 'main';
    const unlanded = [];
    for (const b of [...trees, ...branches]) {
      const local = [];
      for (const name of [base, entry.site.base?.branch].filter(Boolean)) if (await branchAt(b.repo, name)) local.push(`refs/heads/${name}`);
      const count = Number((await gitAsync(b.repo, 'rev-list', '--count', `refs/heads/${b.branch}`, '--not', '--remotes', ...local)).out);
      if (count) unlanded.push({ ...b, count });
    }
    const dirty = [];
    for (const t of trees) if ((await gitAsync(t.path, 'status', '--porcelain')).out) dirty.push(t);
    // A copy already gone from disk took the base worktree's branch with it.
    const own = entry.site.base && real(entry.site.base.copy) ? entry.site.base : null;
    if (own && await uncommittedIn(own)) dirty.push(own);
    const unpushed = own ? await unpushedOn(own, base) : 0;
    const faults = [...dirty.map((t) => `${t.path} holds uncommitted work`), ...unlanded.map((b) => `${b.branch} has ${b.count} commit${b.count === 1 ? '' : 's'} not on ${base}`), ...(unpushed ? [`${own.branch} has ${unpushedWords(unpushed, entry.site)}`] : [])];
    if (faults.length) refuse(`${faults.join('; ')}. Land, push or remove it, then delete again.`, 409);
    const run = async (cwd, ...args) => { const r = await gitAsync(cwd, ...args); if (!r.ok) refuse(`git ${args.join(' ')} failed: ${r.err}`, 500); };
    // Found before the folder it may be named by goes.
    const scripts = repoScriptsDir(entry.site);
    const kept = await whileTriesStopped(entry.site.dir, async () => {
      // --force takes ignored files (node_modules and the like).
      for (const t of trees) {
        await run(t.repo, 'worktree', 'remove', '--force', t.path);
        await run(t.repo, 'branch', '--quiet', '-D', t.branch);
      }
      for (const b of branches) await run(b.repo, 'branch', '--quiet', '-D', b.branch);
      // While the repos they are worktrees of are all there: the clone goes last.
      const stayed = await removeBuildCheckouts(route);
      if (own) await removeBase(own);
      await whileStopped(route, () => fs.promises.rm(dir, { recursive: true, force: true }));
      return stayed;
    });
    // The names it had before a rename (rename-board.mjs) are free again.
    for (const name of await fs.promises.readdir(sitesDir())) if (name !== route && currentRoute(name) === route) await fs.promises.unlink(path.join(sitesDir(), name));
    return { route, worktreesRemoved: trees.length, cloneRemoved: await dropClosed(route, entry.site, scripts), kept };
  });
}

// Drops route's closed entry, and what no other board uses: its shared clone and its repo's scripts. The manifest's lock
// is held from the look at the other boards on, so no board can start on either meanwhile. → whether the clone went
const dropClosed = (route, own, scripts) => withManifestLock(async () => {
  const manifest = readManifest();
  const clone = copyOf(own);
  const others = [...Object.entries(manifest.sites || {}), ...Object.entries(manifest.closed || {}).map(([r, e]) => [r, e?.site]), ...Object.entries(manifest.starting || {}).map(([r, s]) => [r, { owner: { repo: s?.repo } }])]
    .filter(([other]) => other !== route).map(([, site]) => site && copyOf(site) && real(copyOf(site))).filter(Boolean);
  const cloneRemoved = Boolean(clone && own.local !== true && !own.base?.folder && isClone(clone) && !others.includes(real(clone)));
  if (cloneRemoved) await fs.promises.rm(clone, { recursive: true, force: true });
  if (scripts && !scriptsUsed(scripts, route, manifest)) await fs.promises.rm(scripts, { recursive: true, force: true });
  delete manifest.closed[route];
  if (!Object.keys(manifest.closed).length) delete manifest.closed;
  await writeManifest(manifest);
  return cloneRemoved;
});
