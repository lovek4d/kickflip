// Bare `kickflip join` (./kickflip-commands.mjs): the git repo the cwd is in as a board, or the boards already on it.
// io is the CLI's own: out and fail(msg, code), which throws its exit, an Exit; args; hubStatus, hubPort, readManifest,
// withLock (the manifest lock), freePort(m), applyHub(m, route, site), siteUrl(route), startRecorded(route, {repo}) and
// openHub(repo); canAsk() and ask(question).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { copyOf, folderOf, localSettings, makeBase, newBase, removeBase } from '../hub/base-worktree.mjs';
import { boardFiles } from '../hub/board-site.mjs';
import { isBoardSite, samePath, writeManifest } from '../hub/boards.mjs';
import { defaultBranch, githubFromOrigin } from '../hub/repos.mjs';
import { nameProblem, routeFromName, routeRecord, routeTaken } from '../hub/routes.mjs';
import { trustFolder } from '../hub/trust.mjs';

const git = (cwd, ...argv) => { const r = spawnSync('git', ['-C', cwd, ...argv], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
const named = ([route, site]) => `${site.title || route} (/${route})`;

// Adds the git repo the cwd is in as a local board
// (docs/adr/2026-11-03-0248-kickflip-join-adds-the-current-repository-as-a-board.md), working in its own worktree of it
// (docs/adr/2026-12-22-0630-a-board-on-your-own-folder-works-in-its-own-worktree-of-it.md), its session starting in the
// background, with --hub attached to this terminal. In a folder boards already use, --name with a new name adds another,
// and one of theirs, or no name with one board there, restarts it (restartFolderBoard).
export async function joinFolder(io) {
  const { args, ask, canAsk, fail, out, readManifest } = io;
  const top = git(process.cwd(), 'rev-parse', '--show-toplevel');
  if (!top) fail(`${process.cwd()} is not in a git repo; run kickflip join in the folder of the repo to add as a board`, 2);
  const folder = fs.realpathSync(top);
  if (!(await io.hubStatus())) fail('the hub is not running; run kickflip init to set it up, then kickflip join here again');
  const boards = Object.entries(readManifest().sites).filter(([, s]) => isBoardSite(s) && copyOf(s) && samePath(copyOf(s), folder));
  const branch = await defaultBranch(folder);
  let name = args.name?.trim();
  const byName = () => boards.find(([route]) => route === routeFromName(name));
  if (boards.length && name === undefined) {
    if (boards.length === 1) return restartFolderBoard(io, ...boards[0], branch);
    out(`This folder has these boards: ${boards.map(named).join(', ')}.`);
    if (!canAsk()) fail('Name one with --name to restart its session, or give a new name to add another board.');
    name = await ask('Board to restart, or a new board’s name: ');
    if (!name) return;
  }
  if (name !== undefined && byName()) return restartFolderBoard(io, ...byName(), branch);
  const fallback = path.basename(folder).replace(/[^A-Za-z0-9]+/g, ' ').trim();
  if (name === undefined && !canAsk()) fail('join needs --name "<Board name>" when it has no terminal to ask in', 2);
  for (;;) {
    if (name === undefined) name = (await ask(`Board name${fallback ? ` (${fallback})` : ''}: `)) || fallback;
    const problem = nameProblem(name, readManifest());
    if (!problem) break;
    if (args.name !== undefined) fail(problem, 2);
    out(problem);
    name = undefined;
  }
  const title = name.replace(/\s+/g, ' ');
  const route = routeFromName(title);
  const origin = git(folder, 'remote', 'get-url', 'origin');
  const github = origin ? githubFromOrigin(origin) : null;
  // Running join in the folder is the owner's consent to Claude Code's workspace trust for it.
  try { trustFolder(folder); } catch (e) { fail(`Couldn't trust this folder for Claude Code: ${e.message}`); }
  // A repo whose branch has no commit yet has nothing to make a worktree from: the board works in the folder until the
  // hub moves it (../hub/move-boards.mjs).
  const ref = `refs/heads/${branch || 'main'}`;
  let base = null;
  if (git(folder, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) {
    try { base = await makeBase(newBase(route, folder, { folder: true }), { ref, settings: localSettings(folder) }); }
    catch (e) { fail(`Couldn't make the board's worktree: ${e.message}`); }
  }
  const repo = base?.path ?? folder;
  try {
    await io.withLock(async () => {
      const m = readManifest();
      if (routeTaken(m, route)) fail(`/${route} is taken; pick another name`, 2);
      const dir = path.join(os.homedir(), '.claude', 'kickflip', 'sites', route);
      const now = new Date().toISOString();
      const site = {
        dir, port: await io.freePort(m), cmd: await boardFiles(dir, { title, items: 'data/items.json', repo, ref: branch || 'HEAD' }), watch: ['data/events.jsonl'], title,
        local: true, ...(github ? { github } : {}), ...(branch ? { branch } : {}), ...(base ? { base } : {}), owner: { repo }, created: now, updated: now,
      };
      m.sites = { ...m.sites, [route]: site };
      io.applyHub(m, route, site);
      await writeManifest(m);
    });
  } catch (e) {
    if (base) await removeBase(base).catch(() => {});
    throw e;
  }
  out(`Made ${title} at ${io.siteUrl(route)}, working ${base ? 'in its own worktree of' : 'in'} ${folder}${github ? ` (${github})` : ''}.`);
  if (args.hub) {
    out('It is the hub board, so its session opens here.');
    return io.openHub(repo);
  }
  try { await io.startRecorded(route, { repo }); }
  catch (e) { if (e instanceof io.Exit) fail(`${e.message}\nThe board is made; run kickflip join here again to start its session.`, e.code); throw e; }
  out('Its session is starting in the background, and joins the board shortly.');
}

// A board already on the folder: names it, records branch (the folder's default branch now) when it changed, and,
// on a yes, stops its session as its Orchestrator panel's Exit does (../hub/exit-orchestrator.mjs), so the next wait
// starts a new one, or starts one when none is recorded; the hub board's then opens here.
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
  if (!canAsk()) fail(site.hub === true ? 'Open its session with kickflip hub.' : 'Run kickflip join in a terminal to restart its session, or tap its name on its page, then Orchestrator, then Exit. kickflip join --name "<Board name>" adds another board on this folder.');
  const answer = (await ask('Restart its session? (Y/n) ')).toLowerCase();
  if (answer && !'yes'.startsWith(answer)) return;
  if (!site.owner.session) {
    if (site.hub === true) return io.openHub(folderOf(site));
    await io.startRecorded(route, { repo: folderOf(site) });
    return out('Its session is starting in the background.');
  }
  const r = await fetch(`http://127.0.0.1:${io.hubPort}/_hub/exit-orchestrator`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route }), signal: AbortSignal.timeout(5 * 60_000) });
  const body = await r.json();
  if (!r.ok) fail(body.error);
  out(site.hub === true ? `Stopped ${title}’s session.` : `Stopped ${title}’s session; the hub starts a new one when something waits on it.`);
  if (site.hub === true) return io.openHub(folderOf(site));
}
