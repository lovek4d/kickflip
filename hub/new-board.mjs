import os from 'node:os';
import path from 'node:path';
import { ticketSource } from '../tickets/tickets.mjs';
import { audit, boardAudit } from '../shared/audit.mjs';
import { boardFiles, freePort } from './board-site.mjs';
import { isListening, listBoards, readManifest, withManifestLock, writeManifest } from './boards.mjs';
import { ROUTE_RE, routeFromName, routeRecord, routeTaken } from './routes.mjs';
import { repoService, validateGithub, validateBranch, validateRemote } from './repos.mjs';
import { startHealth, startSession, startSignals, withSessionLock } from './sessions.mjs';
import { liveSessions } from './live.mjs';
import { LINEAR_NEEDS_KEY, linearWorks, savedClient } from '../tickets/linear.mjs';
import { boardOnFolder, folderInfo, makeRepo } from './folders.mjs';

const refuse = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

function details(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some((k) => !['name', 'github', 'remote', 'folder', 'git_init', 'branch', 'purpose', 'tickets'].includes(k))) refuse('Send only name, github, remote or folder, branch, purpose and tickets.');
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 60) refuse('Name must be 1–60 characters.');
  if (typeof input.purpose !== 'string' || !input.purpose.trim() || input.purpose.length > 240) refuse('Description must be 1–240 characters.');
  const title = input.name.trim().replace(/\s+/g, ' ');
  const route = routeFromName(title);
  if (!ROUTE_RE.test(route)) refuse('Name must contain a letter or digit for its route.');
  const { folder } = input;
  if (folder !== undefined && (input.github !== undefined || input.remote !== undefined)) refuse('Send the repo as github, remote or folder.');
  if (input.git_init !== undefined && (folder === undefined || input.git_init !== true)) refuse('Send git_init as true, with a folder.');
  const { github, remote } = folder === undefined ? repoInput(input) : {};
  const branch = folder === undefined || input.branch !== undefined ? validateBranch(input.branch) : undefined;
  let tickets = input.tickets === undefined ? { source: 'none' } : input.tickets;
  if (remote && tickets?.source === 'github') refuse('GitHub issues need a repo on GitHub; pick None or Linear.');
  let newProject;
  if (tickets?.source === 'linear' && typeof tickets === 'object' && Object.hasOwn(tickets, 'new_project')) {
    const { new_project: name, ...rest } = tickets;
    newProject = typeof name === 'string' ? name.trim() : '';
    if (!newProject || newProject.length > 80) refuse('Name the new Linear project.');
    tickets = { ...rest, project: newProject };
  }
  return { route, title, github, remote, folder, gitInit: input.git_init === true, branch, tickets: ticketSource(tickets), newProject, purpose: input.purpose.trim().replace(/\s+/g, ' ') };
}

// A board's repo from a request: {github} on GitHub, or {remote} on any other git host
// (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
export function repoInput(input) {
  if ((input.github === undefined) === (input.remote === undefined)) refuse('Send the repo as github or as remote.');
  return input.github !== undefined ? { github: validateGithub(input.github) } : { remote: validateRemote(input.remote).remote };
}

// A board working in its folder in place, as `kickflip join` and a New board on a folder make: a New board's clone
// there would be reset to origin on every poll, under that board's work. The kickflip board on the checkout
// `kickflip init --fork` makes in the clone home is one (../bin/fork.mjs).
const worksInPlace = (manifest, route) => routeRecord(manifest.sites, route)?.local === true || routeRecord(manifest.starting, route)?.folder === true
  || routeRecord(manifest.closed, route)?.site?.local === true;

const TAKEN = 'That board route already exists. Reopen it from Closed boards if it is closed.';

function errorLine(message) {
  const line = String(message).split('\n').map((l) => l.trim()).find(Boolean) || 'claude did not start';
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

// Records a clone that failed on the route's Starting row as its `error`. A route dismissed meanwhile is left alone.
async function recordError(route, error) {
  await withManifestLock(async () => {
    const m = readManifest();
    const pending = routeRecord(m.starting, route);
    if (!pending) return;
    m.starting[route] = { ...pending, error };
    await writeManifest(m);
  });
}

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
// Makes the route's board from its Starting record once its clone is ready, as `kickflip join` in a folder makes one:
// the board's files in the sites folder (board-site.mjs boardFiles: board.json with the record's tickets, the item file
// with the onboarding tasks in Todo) on a free port, with the record's repo, branch and description, and the folder its
// orchestrator works in as its owner's repo. The Starting record goes in the same write, and the hub serves the board
// from then on. → the site
async function openBoard(route) {
  return withManifestLock(async () => {
    const m = readManifest();
    const pending = routeRecord(m.starting, route);
    if (!pending) throw new Error('Its start was dismissed while it cloned.');
    if (routeRecord(m.sites, route)) throw new Error(`/${route} became another board while it cloned.`);
    const dir = path.join(os.homedir(), '.claude', 'kickflip', 'sites', route);
    const now = new Date().toISOString();
    const { title, purpose, repo, github, remote, folder, branch, tickets } = pending;
    const site = {
      dir, port: await freePort(m), cmd: await boardFiles(dir, { title, items: 'data/items.json', tickets, repo, ref: branch }), watch: ['data/events.jsonl'], title,
      ...(purpose ? { description: purpose, description_source: 'new-board', description_at: now } : {}),
      ...(github ? { github } : remote ? { remote } : {}), ...(folder ? { local: true } : {}), branch, owner: { repo }, created: now, updated: now,
    };
    m.sites = { ...m.sites, [route]: site };
    delete m.starting[route];
    if (!Object.keys(m.starting).length) delete m.starting;
    await writeManifest(m);
    return site;
  });
}

// Starts the open board's orchestrator in its repo (sessions.mjs startSession, which trusts a clone the hub made, and a
// folder the owner picked) and records it as the board's owner, as `kickflip join` in a folder does. When the session
// joined first, its record keeps its since and gains the label; another session that joined keeps its own record.
// → startSession's result
function startOrchestrator(route, { repo, folder }, { run, live, repos }) {
  return withSessionLock(route, async () => {
    const r = await startSession(route, { repo, run, live, clones: repos.base, trust: Boolean(folder) });
    await withManifestLock(async () => {
      const m = readManifest();
      const site = routeRecord(m.sites, route);
      if (!site || (site.owner?.session && site.owner.session !== r.session)) return;
      const since = new Date().toISOString();
      Object.assign(site, { owner: { since, ...site.owner, session: r.session, label: r.name, repo: r.repo }, updated: since });
      await writeManifest(m);
    });
    return r;
  });
}

// The Starting row's record while its clone runs. A start on a folder marks its record `folder`, its repo that folder,
// with github or remote only when its origin has one.
const startingRecord = ({ title, purpose, repo, github, remote, folder, branch, tickets }) => ({
  title, purpose, repo, ...(github ? { github } : remote ? { remote } : {}), ...(folder ? { folder: true } : {}), branch, tickets,
  phase: 'cloning', asked_at: new Date().toISOString(),
});

// A fresh clone's percent by route, in hub memory only while it runs: the sidebar shows it, and the manifest keeps only
// the coarse phase (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md).
const clonePercents = new Map();
export const clonePercent = (route) => clonePercents.get(route);
const PROGRESS_EVERY_MS = 1000;

// Prepares the clone of repo (repos.ensure) for the route's start, a New board's or a New course's
// (new-course.mjs), its percent in hub memory while it runs, calling changed at most once a second. → the clone's path
export async function cloneFor(route, repo, branch, { repos, changed }) {
  let sent = -Infinity;
  const progress = (percent) => {
    clonePercents.set(route, percent);
    if (Date.now() - sent < PROGRESS_EVERY_MS) return;
    sent = Date.now();
    changed();
  };
  try { return await repos.ensure(repo, branch, { progress }); } finally { clonePercents.delete(route); }
}

// docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md
// Prepares the clone, which a start on a folder has none of, and opens the board (openBoard), calling opened then, or
// records the clone's error on its Starting row. Then starts its orchestrator behind the open board (startOrchestrator);
// one that fails to start goes in the board's audit log, and the board reads not listening.
// → a promise that settles once the start's outcome is recorded, as {session} or {error}, and never rejects.
async function start(route, board, { run, live, repos, changed, opened }) {
  let site;
  try {
    if (!board.folder) await cloneFor(route, board.github || board.remote, board.branch, { repos, changed });
    site = await openBoard(route);
  } catch (e) {
    const error = errorLine(e.message);
    try { await recordError(route, error); } catch (r) { return { error: errorLine(`could not record the start: ${r.message}`) }; }
    return { error };
  }
  opened();
  changed();
  try { return { session: (await startOrchestrator(route, board, { run, live, repos })).session }; } catch (e) {
    const error = errorLine(e.message);
    audit(boardAudit(site.dir), { call: 'session-start', result: 'failed', reason: `New board opened the board but couldn't start its orchestrator: ${error}`, inputs: { repo: board.repo } });
    return { error };
  }
}

// A New board's repo from its typed folder (folders.mjs folderInfo), worked in place: the folder, its branch, and its
// origin as github or remote. A folder that isn't a git repo needs git_init, and is made one on main once the route
// is known to be free. → {folder: true, repo, github, remote, branch}
async function onFolder({ route, folder, gitInit, branch, tickets }) {
  const found = await folderInfo(folder, { manifest: readManifest() });
  if (!found.git && !gitInit) refuse('Not a git repo. Turn on Make it a git repo to use it.');
  const chosen = found.git ? branch ?? found.branch : 'main';
  if (!found.branches.includes(chosen)) refuse(`That folder has no branch ${chosen}.`);
  if (tickets?.source === 'github' && !found.github) refuse('GitHub issues need a repo on GitHub; pick None or Linear.');
  if (routeTaken(readManifest(), route)) refuse(TAKEN);
  if (!found.git) await makeRepo(found.path);
  return { folder: true, repo: found.path, github: found.github, remote: found.remote, branch: chosen };
}

// Reserves the route on a Starting row while it clones, then opens the board and starts its session in the background
// (start; docs/adr/2026-10-31-0137-the-hub-starts-a-new-boards-session.md). run and live go to sessions.mjs
// startSession; changed is called as the clone moves and once the board opens, and opened once it is in the manifest,
// for the hub to serve it at once. Tickets with new_project create that Linear project first, through linear
// (tickets/linear.mjs savedClient by default). Linear tickets need Hub's working key, or the linear passed in.
// → {route, started}: started settles once the start's outcome is recorded, as {session} or {error}, and never rejects.
export async function requestBoard(input, { run, live, repos = repoService(), changed = () => {}, opened = () => {}, linear } = {}) {
  const board = details(input);
  const { route, newProject } = board;
  let { tickets } = board;
  if (tickets?.source === 'linear' && !linear && !linearWorks()) refuse(LINEAR_NEEDS_KEY);
  if (board.folder !== undefined) Object.assign(board, await onFolder(board));
  const repo = board.folder ? board.repo : repos.path(board.github || board.remote);
  const client = newProject === undefined ? null : linear || savedClient();
  if (client) {
    if (routeTaken(readManifest(), route)) refuse(TAKEN);
    try { tickets = { ...tickets, project: (await client.createProject(tickets.team, newProject)).id }; }
    catch (e) { refuse(e.message, e.status || 502); }
  }
  await withManifestLock(async () => {
    const manifest = readManifest();
    if (routeTaken(manifest, route)) refuse(TAKEN);
    const other = boardOnFolder(repo, manifest);
    if (other && (board.folder || worksInPlace(manifest, other))) refuse(`Already /${other}’s repo.`, 409);
    manifest.starting = { ...manifest.starting, [route]: startingRecord({ ...board, repo, tickets }) };
    await writeManifest(manifest);
  });
  return { route, started: start(route, { ...board, repo }, { run, live, repos, changed, opened }) };
}

// The route's Starting record when its start failed or stalled (sessions.mjs startHealth, a course's session read in
// running, liveSessions' Map), else refuses with action's verb.
function failedStart(manifest, route, action, running) {
  const pending = routeRecord(manifest.starting, route);
  const health = pending && startHealth(pending, startSignals(pending, { running }));
  if (!pending || routeRecord(manifest.sites, route) || !(health.failed || health.stalled)) refuse(`Only a board that didn’t start can be ${action}.`);
  return pending;
}

// Starts a New board whose clone failed or timed out again from its Starting record, with the same route, repo,
// branch, tickets and purpose (docs/adr/2026-11-02-2006-a-failed-start-retries-from-its-sheet.md). The record loses its
// error, takes a new asked_at, and its repo path again from the repo and the current clone home, so the clone goes to
// that home; a start on a folder keeps its folder. → {route, started} as requestBoard's.
export async function retryBoard(route, { run, live = liveSessions, repos = repoService(), changed = () => {}, opened = () => {} } = {}) {
  const running = live();
  const before = failedStart(readManifest(), route, 'retried', running);
  if (!before.branch) refuse('Only a board asked for with New board can be retried; make it again with New board.');
  const board = await withManifestLock(async () => {
    const manifest = readManifest();
    const pending = failedStart(manifest, route, 'retried', running);
    manifest.starting[route] = startingRecord({ ...pending, repo: pending.folder ? pending.repo : repos.path(pending.github || pending.remote), purpose: pending.purpose || '' });
    await writeManifest(manifest);
    return manifest.starting[route];
  });
  return { route, started: start(route, board, { run, live, repos, changed, opened }) };
}

// Removes a failed start's Starting record.
export async function dismissBoard(route, { live = liveSessions } = {}) {
  const running = live();
  await withManifestLock(async () => {
    const manifest = readManifest();
    failedStart(manifest, route, 'dismissed', running);
    delete manifest.starting[route];
    if (!Object.keys(manifest.starting).length) delete manifest.starting;
    await writeManifest(manifest);
  });
  return { route };
}

// Drops the Starting records whose session has joined, a course's or `kickflip start`'s, once the board it joined is
// listening, or the route is no board (a course's page); a joined record shows no row meanwhile
// (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md). → the routes dropped
export async function settleStarts({ listening = isListening } = {}) {
  if (!Object.values(readManifest().starting || {}).some((rec) => rec.joined_at)) return [];
  return withManifestLock(async () => {
    const manifest = readManifest();
    const boards = new Map(listBoards(manifest).map((b) => [b.route, b]));
    const landed = Object.entries(manifest.starting || {}).filter(([route, rec]) => rec.joined_at && (!boards.has(route) || listening(boards.get(route)))).map(([route]) => route);
    if (!landed.length) return [];
    for (const route of landed) delete manifest.starting[route];
    if (!Object.keys(manifest.starting).length) delete manifest.starting;
    await writeManifest(manifest);
    return landed;
  });
}
