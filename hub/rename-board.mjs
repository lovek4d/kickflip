// docs/adr/2026-12-02-1100-a-board-is-renamed-with-its-route.md
// Renames a board: its route and its title. The hub runs it (/_hub/rename-board), since only the hub can stop the board's
// server and its try runs; Board Settings' Rename board asks it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnAndWait } from '../shared/waiting-command.mjs';
import { isBoardSite, listBoards, readManifest, samePath, saveJSON, stopPreviousWatcher, withManifestLock, writeManifest } from './boards.mjs';
import { currentRoute, nameProblem, routeFromName, routeRecord, routeTaken, validRoute } from './routes.mjs';
import { clearOutage, sessionOf, settlePending, stopSession, withSessionLock } from './sessions.mjs';
import { restartHeld } from './auto-restarts.mjs';
import { withFileLock } from './locks.mjs';
import { editJSON, itemSources, sitesDir } from '../board/files.mjs';
import { worktreesDir } from '../board/worktree.mjs';

const refuse = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const webDir = () => path.join(os.homedir(), '.claude', 'kickflip');
const names = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };

// Hub state files keyed by route, and those that name routes in their fields.
const KEYED = ['deaf-state.json', 'resume-state.json', 'fresh-state.json', 'logged-out-state.json', 'link-faults.json', 'repo-fetch.json'];
const NAMING = ['wake-state.json', 'suite-state.json', 'github-state.json', 'routed.json', path.join('push', 'queue.json'), path.join('builds', 'turn.json'), 'land.turn', 'landtest.turn'];
const ROUTE_FIELDS = new Set(['route', 'routes', 'board', 'boards', 'failed']);

function moved(text, moves) {
  const move = moves.find(([from]) => text === from || text.startsWith(from + path.sep));
  return move ? move[1] + text.slice(move[0].length) : text;
}
// value with each path under a folder moves names, [[from, to]], moved, and with routes [old, new] each route field and
// /<old>/ URL renamed.
function renamed(value, moves, routes = null, key = null) {
  if (Array.isArray(value)) return value.map((v) => renamed(v, moves, routes, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [moved(k, moves), renamed(v, moves, routes, k)]));
  if (typeof value !== 'string') return value;
  if (routes && value === routes[0] && ROUTE_FIELDS.has(key)) return routes[1];
  if (routes && value.startsWith(`/${routes[0]}/`)) return `/${routes[1]}/${value.slice(routes[0].length + 2)}`;
  return moved(value, moves);
}
const rekeyed = (record, from, to) => Object.fromEntries(Object.entries(record).map(([k, v]) => [k === from ? to : k, v]));

// Saves change(value) over a hub state file, when it has one.
async function rewriteHub(file, change) {
  if (!fs.existsSync(file)) return;
  await withFileLock(file, () => {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    const next = change(value);
    if (JSON.stringify(next) !== JSON.stringify(value)) saveJSON(file, next);
  });
}
// Runs edit on a board's file. One that doesn't parse throws and stays as it is.
const editBoardFile = (file, edit) => editJSON(file, edit, { told: false, strict: true });
// Makes value, an object or a list, hold what next does, in next's order.
function become(value, next) {
  for (const key of Object.keys(value)) delete value[key];
  Object.assign(value, next);
}

// The folders a rename moves, [[from, to]]: the site's, its builders' worktrees, and the worktrees of Main's tries.
const foldersOf = (route, to) => [
  [path.join(sitesDir(), route), path.join(sitesDir(), to)],
  [path.join(worktreesDir(), route), path.join(worktreesDir(), to)],
  ...['', '-a', '-b'].map((side) => [path.join(webDir(), 'try', `${route}-main${side}`), path.join(webDir(), 'try', `${to}-main${side}`)]),
].filter(([from]) => fs.existsSync(from));

function openBoard(route, manifest) {
  if (!validRoute(route)) refuse('Choose a board route.');
  const board = listBoards(manifest).find((b) => b.route === route);
  if (!board) refuse('That board is not open.', 404);
  return board;
}

const setTitle = (dir, title) => editBoardFile(path.join(dir, 'board.json'), (cfg) => { cfg.title = title; });

async function retitle(route, title) {
  if (!title) refuse('Give the board a new route or a title.');
  return withManifestLock(async () => {
    const manifest = readManifest();
    const { dir } = openBoard(route, manifest);
    await setTitle(dir, title);
    routeRecord(manifest.sites, route).title = title;
    await writeManifest(manifest);
    return { route, title };
  });
}

// Refuses a rename that can't run now. → {board, back: whether `to` is a name this board had before}
async function checkRename(route, to) {
  const manifest = readManifest();
  const board = openBoard(route, manifest);
  if (!validRoute(to)) refuse('A route takes lowercase letters, digits and dashes, up to 41 characters.');
  const back = currentRoute(to) === route;
  if (routeTaken(manifest, to) && !back) refuse(`/${to} is taken; pick another name.`, 409);
  const site = routeRecord(manifest.sites, route);
  const home = path.join(sitesDir(), route);
  if (!samePath(board.dir, home)) refuse(`Its folder ${board.dir} is outside the hub’s sites folder; rename refused.`, 409);
  if (!Array.isArray(site.cmd) || !site.cmd.length) refuse(`${board.title} has no server the hub runs; rename refused.`, 409);
  const session = site.owner?.session;
  const shared = session ? listBoards(manifest).filter((other) => other.route !== route && other.owner?.session === session) : [];
  if (shared.length) refuse(`This session is also recorded by ${shared.map((other) => `${other.title} (/${other.route})`).join(', ')}; rename refused.`, 409);
  const held = await restartHeld({ dir: board.dir });
  if (held) refuse(`${board.title} can’t be renamed now: ${held}.`, 409);
  for (const [from, dest] of foldersOf(route, to)) {
    if (!(back && from === home) && names(dest).length) refuse(`${dest} already exists; rename refused.`, 409);
  }
  return { board, back };
}

// Board Settings' Rename sheet asks this for each typed name, before any tap. name, the board's title when absent, is
// tidied as renameBoard tidies a title. → {title: the board's, name, to: its route, problem: what's wrong with the name
// (routes.mjs nameProblem), refused: why a route rename can't run now (checkRename), else null}
export async function renameCheck(route, typed) {
  const manifest = readManifest();
  const { title } = openBoard(route, manifest);
  const name = typed === undefined ? title : typed.trim().replace(/\s+/g, ' ');
  // Its own title, which a join may have kept apart from its route, renames nothing.
  if (name === title) return { title, name, to: route, problem: null, refused: null };
  const to = routeFromName(name);
  const problem = nameProblem(name, manifest, route);
  let refused = null;
  if (!problem && to !== route) await checkRename(route, to).catch((e) => { refused = e.message; });
  return { title, name, to, problem, refused };
}

async function stopWatcher(board, session) {
  const pid = session && await stopPreviousWatcher(board.dir, board.route, session);
  if (!pid) return;
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const deadline = Date.now() + 5000; alive();) {
    if (Date.now() >= deadline) refuse(`Its watcher (pid ${pid}) did not stop; rename refused.`, 500);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// Moves the folders, all or none, and leaves sites/<route> a link to the new one, as each name the board had before.
function moveFolders(route, to, back) {
  const undo = [];
  const step = (act, reverse) => { act(); undo.unshift(reverse); };
  const link = (at, target) => () => fs.symlinkSync(target, path.join(sitesDir(), at));
  const unlink = (at) => () => fs.unlinkSync(path.join(sitesDir(), at));
  try {
    const earlier = names(sitesDir()).filter((name) => name !== to && name !== route && currentRoute(name) === route);
    if (back) step(unlink(to), link(to, route));
    const folders = foldersOf(route, to);
    for (const [from, dest] of folders) {
      // A folder there is empty (checkRename), as a board's removed worktrees leave.
      if (fs.existsSync(dest)) step(() => fs.rmdirSync(dest), () => fs.mkdirSync(dest));
      step(() => fs.renameSync(from, dest), () => fs.renameSync(dest, from));
    }
    step(link(route, to), unlink(route));
    for (const name of earlier) {
      step(unlink(name), link(name, route));
      step(link(name, to), unlink(name));
    }
    return folders;
  } catch (e) {
    for (const reverse of undo) reverse();
    throw e;
  }
}

async function setManifest(route, to, title, moves) {
  const manifest = readManifest();
  const entry = { ...renamed(routeRecord(manifest.sites, route), moves), ...(title ? { title } : {}) };
  manifest.sites = Object.fromEntries(Object.entries(manifest.sites).map(([r, s]) => (r === route ? [to, entry] : [r, s])));
  await writeManifest(manifest);
}

// What else names the board by its old route or paths: each worktree's link with its repo, the board's own records, other
// boards' Blocked by, and the hub's state. A step that fails is left, named in the answer, as the manifest already has
// the new route. → each failure, as a line
async function follow(route, to, title, moves) {
  const left = [];
  const attempt = async (what, act) => { try { await act(); } catch (e) { left.push(`${what}: ${e.message}`); } };
  const [[was, dir], ...trees] = moves;
  if (title) await attempt('its board.json title', () => setTitle(dir, title));
  for (const [, dest] of trees) {
    for (const tree of dest === path.join(worktreesDir(), to) ? names(dest).map((name) => path.join(dest, name)) : [dest]) {
      if (!fs.existsSync(path.join(tree, '.git'))) continue;
      await attempt(tree, () => {
        const r = spawnAndWait('git', ['-C', tree, 'worktree', 'repair'], { encoding: 'utf8' });
        if (r.status !== 0) throw new Error((r.stderr || r.error?.message || '').trim());
      });
    }
  }
  const jsonIn = (folder) => names(folder).filter((n) => n.endsWith('.json')).map((n) => path.join(folder, n));
  const own = [path.join(dir, 'board.json'), ...jsonIn(path.join(dir, 'data')), ...(await itemSources(dir)).flatMap((s) => [s.file, ...jsonIn(path.join(s.dir, 'agents'))])];
  for (const file of new Set(own)) await attempt(file, () => editBoardFile(file, (value) => become(value, renamed(value, moves))));

  const manifest = readManifest();
  const boards = [...Object.values(manifest.sites), ...Object.values(manifest.closed || {}).map((c) => c.site)].filter(isBoardSite);
  const dep = (d) => (String(d).startsWith(`${route}:`) ? to + String(d).slice(route.length) : d);
  const itemFiles = new Set((await Promise.all(boards.map((board) => itemSources(board.dir)))).flat().map((s) => s.file));
  for (const file of itemFiles) {
    if (!fs.existsSync(file)) continue;
    await attempt(file, () => editBoardFile(file, ({ items }) => {
      for (const item of items) {
        if (item.deps) item.deps = item.deps.map(dep);
        if (item.deps_ended) item.deps_ended = Object.fromEntries(Object.entries(item.deps_ended).map(([d, end]) => [dep(d), end]));
      }
    }));
  }

  const web = webDir();
  for (const name of KEYED) await attempt(name, () => rewriteHub(path.join(web, name), (value) => renamed(rekeyed(value, route, to), moves, [route, to])));
  for (const name of NAMING) await attempt(name, () => rewriteHub(path.join(web, name), (value) => renamed(value, moves, [route, to])));
  const buildOf = (site) => path.join(web, 'builds', `${encodeURIComponent(site)}.json`);
  await attempt('its build turn', () => { if (fs.existsSync(buildOf(was))) fs.renameSync(buildOf(was), buildOf(dir)); });
  return left;
}

// Renames the board at route to route `to`, titled title (else its title stays); to the route it has is a new title alone.
// It refuses while a builder of the board is open or a land is queued or landing on the host. Under both routes' session
// locks it stops the board's try runs (stopTries(route)), session (a start's pending one too, sessions.mjs settlePending) and watcher, then its server (whileStopped(route, fn)
// runs fn once it is gone), moves its folders and its manifest entry, and starts its server (serverUp(to)). Its outage
// record ends under both routes (sessions.mjs clearOutage), and the start flow starts its orchestrator under the new
// route, or the old one after a refusal, once a wait needs one
// (docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md). sites/<route> stays, a link to
// the new folder: it keeps paths, --site and /<route>/ working (routes.mjs currentRoute).
// → {route, title, left: what still names the old route}
export async function renameBoard(route, to, { title: typed, live, stop, stopTries, whileStopped, serverUp } = {}) {
  if (typed !== undefined && typeof typed !== 'string') refuse('A title is text.');
  const title = typed?.trim().replace(/\s+/g, ' ');
  if (to === route) return retitle(route, title);
  await checkRename(route, to);
  return withSessionLock(route, () => withSessionLock(to, async () => {
    const { board, back } = await checkRename(route, to);
    await settlePending(route, { live });
    const owner = sessionOf(readManifest(), route);
    let left;
    try {
      await stopTries(route);
      await stopSession(owner, { live, stop });
      await stopWatcher(board, owner?.session);
      left = await whileStopped(route, () => withManifestLock(async () => {
        // A builder or land may have started until the server stopped.
        await checkRename(route, to);
        const folders = moveFolders(route, to, back);
        await setManifest(route, to, title, folders);
        return folders;
      }).then((folders) => follow(route, to, title, folders)));
    } finally {
      clearOutage(route);
      clearOutage(to);
    }
    await serverUp(to);
    return { route: to, title: title || board.title, left };
  }));
}
