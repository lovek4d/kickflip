// Bare `kickflip join` (./kickflip-commands.mjs): the git repo the cwd is in as a board, an imported board's folder, or
// the boards already on it.
// io is the CLI's own: out and fail(msg, code), which throws its exit, an Exit; args; hubStatus, hubPort, readManifest,
// withLock (the manifest lock), freePort(m), siteUrl(route) and start(route), the hub's one start of a board's
// orchestrator (../hub/sessions.mjs startOrchestrator); canAsk() and ask(question).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnAndWait } from '../shared/waiting-command.mjs';
import { copyOf, localSettings, makeBase, newBase, removeBase } from '../hub/base-worktree.mjs';
import { boardFiles } from '../hub/board-site.mjs';
import { isBoardSite, samePath, writeManifest } from '../hub/boards.mjs';
import { defaultBranch, githubFromOrigin, remoteFromInput } from '../hub/repos.mjs';
import { joinName, nameProblem, routeFromName, routeRecord, routeTaken } from '../hub/routes.mjs';
import { trustFolder } from '../hub/trust.mjs';
import { homeStamp, writeBoardJSON } from '../board/settings.mjs';

const git = (cwd, ...argv) => { const r = spawnAndWait('git', ['-C', cwd, ...argv], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
const holds = (folder, ref) => git(folder, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`) !== null;
const named = ([route, site]) => `${site.title || route} (/${route})`;
const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

// The line that adds the folder it runs in as the board named, or gives an imported board that folder.
export const joinLine = (route, title) => `kickflip join --name ${quote(joinName(route, title))}`;
// The top of the git repo dir is in, or null outside one.
export const topOf = (dir) => { const top = git(dir, 'rev-parse', '--show-toplevel'); return top && fs.realpathSync(top); };
const boardSites = (manifest) => Object.entries(manifest.sites).filter(([, s]) => isBoardSite(s));
// The boards on the folder. → [[route, site]]
export const boardsOn = (manifest, folder) => boardSites(manifest).filter(([, s]) => copyOf(s) && samePath(copyOf(s), folder));

// The folder's origin as a site records it: one of the two, or neither.
/** @returns {{github?: string, remote?: string}} */
function originOf(folder) {
  const origin = git(folder, 'remote', 'get-url', 'origin');
  const github = origin ? githubFromOrigin(origin) : null;
  if (github) return { github };
  const remote = origin ? remoteFromInput(origin)?.remote : null;
  return remote ? { remote } : {};
}
/** @param {{github?: string, remote?: string}} site */
const repoOf = ({ github, remote }) => github?.toLowerCase() ?? remote;

// Marks the folder trusted for Claude Code, since running join in it is the owner's consent, and makes the board's base
// worktree of it at ref (../hub/base-worktree.mjs), or none for a repo with no commit there yet: the board then works in
// the folder until the hub moves it (../hub/move-boards.mjs). Then runs record({repo, base}), whose failure takes the
// worktree away again. → {repo: the folder the board works in, base}
async function settleIn({ fail }, route, folder, ref, record) {
  try { trustFolder(folder); } catch (e) { fail(`Couldn't trust this folder for Claude Code: ${e.message}`); }
  let base = null;
  if (holds(folder, ref)) {
    try { base = await makeBase(newBase(route, folder, { folder: true }), { ref, settings: localSettings(folder) }); }
    catch (e) { fail(`Couldn't make the board's worktree: ${e.message}`); }
  }
  const place = { repo: base?.path ?? folder, base };
  try { await record(place); } catch (e) {
    if (base) await removeBase(base).catch(() => {});
    throw e;
  }
  return place;
}

const workingIn = ({ base }, folder) => `working ${base ? 'in its own worktree of' : 'in'} ${folder}`;

async function startBoard(io, route) {
  try { await io.start(route); }
  catch (e) { if (e instanceof io.Exit) io.fail(`${e.message}\nThe board is made, and the hub starts its orchestrator when something waits on it; kickflip attach ${route} tries again now.`, e.code); throw e; }
  io.out(`Its orchestrator is starting in the background; kickflip attach ${route} opens it.`);
}

// Adds the git repo the cwd is in as a local board
// (docs/adr/2026-11-03-0248-kickflip-join-adds-the-current-repository-as-a-board.md), working in its own worktree of it
// (docs/adr/2026-12-22-0630-a-board-on-your-own-folder-works-in-its-own-worktree-of-it.md), its orchestrator starting in
// the background. In a folder boards already use, --name with a new name adds another,
// and one of theirs, or no name with one board there, restarts it (restartFolderBoard). An imported board no folder is
// recorded for takes this one, by its name, or with no name when it is the one such board on this repo (takeFolder).
export async function joinFolder(io) {
  const { args, ask, canAsk, fail, out, readManifest } = io;
  const folder = topOf(process.cwd());
  if (!folder) fail(`${process.cwd()} is not in a git repo; run kickflip join in the folder of the repo to add as a board`, 2);
  if (!(await io.hubStatus())) fail('the hub is not running; run kickflip init to set it up, then kickflip join here again');
  const boards = boardsOn(readManifest(), folder);
  const imported = boardSites(readManifest()).filter(([, s]) => !copyOf(s));
  const branch = await defaultBranch(folder);
  const origin = originOf(folder);
  let name = args.name?.trim();
  const byName = (list) => list.find(([route]) => route === routeFromName(name));
  if (boards.length && name === undefined) {
    if (boards.length === 1) return restartFolderBoard(io, ...boards[0], branch);
    out(`This folder has these boards: ${boards.map(named).join(', ')}.`);
    if (!canAsk()) fail('Name one with --name to restart its session, or give a new name to add another board.');
    name = await ask('Board to restart, or a new board’s name: ');
    if (!name) return;
  }
  if (name !== undefined && byName(boards)) return restartFolderBoard(io, ...byName(boards), branch);
  if (name === undefined) {
    const here = imported.filter(([, s]) => repoOf(s) && repoOf(s) === repoOf(origin));
    if (here.length === 1) return takeFolder(io, ...here[0], { folder, branch, origin });
    if (here.length) out(`These imported boards on this repo have no folder yet: ${here.map(named).join(', ')}.`);
  }
  const fallback = path.basename(folder).replace(/[^A-Za-z0-9]+/g, ' ').trim();
  if (name === undefined && !canAsk()) fail('join needs --name "<Board name>" when it has no terminal to ask in', 2);
  for (;;) {
    if (name === undefined) name = (await ask(`Board name${fallback ? ` (${fallback})` : ''}: `)) || fallback;
    if (byName(imported)) return takeFolder(io, ...byName(imported), { folder, branch, origin });
    const problem = nameProblem(name, readManifest());
    if (!problem) break;
    if (args.name !== undefined) fail(problem, 2);
    out(problem);
    name = undefined;
  }
  const title = name.replace(/\s+/g, ' ');
  const route = routeFromName(title);
  const place = await settleIn(io, route, folder, `refs/heads/${branch || 'main'}`, ({ repo, base }) => io.withLock(async () => {
    const m = readManifest();
    if (routeTaken(m, route)) fail(`/${route} is taken; pick another name`, 2);
    const dir = path.join(os.homedir(), '.claude', 'kickflip', 'sites', route);
    const now = new Date().toISOString();
    const site = {
      dir, port: await io.freePort(m), cmd: await boardFiles(dir, { title, items: 'data/items.json', repo, ref: branch || 'HEAD', ...origin, base }), watch: ['data/events.jsonl'], title,
      local: true, ...origin, ...(branch ? { branch } : {}), ...(base ? { base } : {}), owner: { repo }, created: now, updated: now,
    };
    m.sites = { ...m.sites, [route]: site };
    await writeManifest(m);
  }));
  out(`Made ${title} at ${await io.siteUrl(route)}, ${workingIn(place, folder)}${origin.github ? ` (${origin.github})` : ''}.`);
  await startBoard(io, route);
}

// Gives an imported board, which has no folder recorded, this one, and starts its orchestrator there as a new board's.
// It keeps the branch, and the way of landing, it was exported with. From here on it is this HOME's board, so a stamp of
// the HOME it came from (../board/settings.mjs homeStamp), under which it would do nothing, is replaced.
async function takeFolder(io, route, site, { folder, branch: checkedOut, origin }) {
  const { fail, out, readManifest } = io;
  const title = site.title || route;
  if (repoOf(site) && repoOf(site) !== repoOf(origin)) fail(`${title} (/${route}) works on ${site.github || site.remote}, and this folder's origin is ${origin.github || origin.remote || 'not set'}; run ${joinLine(route, title)} in a clone of its repo`, 2);
  const branch = site.branch || checkedOut || 'main';
  const own = `refs/heads/${branch}`;
  // A local board lands on the folder's own branch, so it needs one; any other also starts from origin's.
  const ref = !holds(folder, own) && !site.local && holds(folder, `refs/remotes/origin/${branch}`) ? `refs/remotes/origin/${branch}` : own;
  if (!holds(folder, ref) && holds(folder, 'HEAD')) fail(`${title} (/${route}) works on the branch ${branch}, which this folder doesn't have; fetch or make it, then run ${joinLine(route, title)} here again`, 2);
  const place = await settleIn(io, route, folder, ref, ({ repo, base }) => io.withLock(async () => {
    const m = readManifest();
    const current = routeRecord(m.sites, route);
    if (!current || copyOf(current)) fail(`/${route} has a folder now; kickflip attach ${route} opens its orchestrator`, 2);
    Object.assign(current, { branch, ...(base ? { base } : {}), owner: { ...current.owner, repo }, updated: new Date().toISOString() });
    await writeBoardJSON(current.dir, () => ({ set: { home: homeStamp() } }), { told: false, strict: true });
    await writeManifest(m);
  }));
  out(`${title} (/${route}) is ${workingIn(place, folder)} now, at ${await io.siteUrl(route)}.`);
  await startBoard(io, route);
}

// A board already on the folder: names it, records branch (the folder's default branch now) when it changed, and,
// on a yes, stops its session as its Orchestrator panel's Exit does (../hub/exit-orchestrator.mjs), so the next wait
// starts a new one, or starts one when none is recorded.
async function restartFolderBoard(io, route, site, branch) {
  const { ask, canAsk, fail, out } = io;
  const title = site.title || route;
  out(`This folder already has a board: ${title} (/${route}).`);
  if (branch && branch !== site.branch) {
    await io.withLock(async () => {
      const m = io.readManifest();
      Object.assign(routeRecord(m.sites, route), { branch, updated: new Date().toISOString() });
      await writeManifest(m);
    });
    out(`Its branch is now ${branch}${site.branch ? ` (it was ${site.branch})` : ''}.`);
  }
  if (!canAsk()) fail(`Run kickflip join in a terminal to restart its session, or tap its name on its page, then Orchestrator, then Exit; kickflip attach ${route} opens it. kickflip join --name "<Board name>" adds another board on this folder.`);
  const answer = (await ask('Restart its session? (Y/n) ')).toLowerCase();
  if (answer && !'yes'.startsWith(answer)) return;
  if (!site.owner.session) return startBoard(io, route);
  const r = await fetch(`http://127.0.0.1:${io.hubPort}/_hub/exit-orchestrator`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route }), signal: AbortSignal.timeout(5 * 60_000) });
  const body = await r.json();
  if (!r.ok) fail(body.error);
  out(`Stopped ${title}’s session; the hub starts a new one when something waits on it.`);
}
