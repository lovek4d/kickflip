import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ticketSource } from '../board/tickets.mjs';
import { boardFiles, freePort } from './board-site.mjs';
import { isListening, listBoards, readManifest, withManifestLock, writeManifest } from './boards.mjs';
import { ROUTE_RE, routeFromName, routeRecord } from './routes.mjs';
import { repoService, validateGithub, validateBranch, validateRemote } from './repos.mjs';
import { startHealth, startSession, startSignals, stopSession } from './sessions.mjs';
import { liveSessions } from './live.mjs';
import { LINEAR_NEEDS_KEY, linearWorks, savedClient } from './linear.mjs';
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
// there would be reset to origin on every poll, under that board's work. The Kickflip Hub board on the checkout
// `kickflip init --fork` makes in the clone home is one (../bin/fork.mjs).
const worksInPlace = (manifest, route) => routeRecord(manifest.sites, route)?.local === true || routeRecord(manifest.starting, route)?.folder === true
  || routeRecord(manifest.closed, route)?.site?.local === true;

const taken = (manifest, route) => Object.hasOwn(manifest.sites || {}, route) || Object.hasOwn(manifest.starting || {}, route) || Object.hasOwn(manifest.closed || {}, route);
const TAKEN = 'That board route already exists. Reopen it from Closed boards if it is closed.';

// The new session runs these join flags through its shell, so each value must stay one quoted word. The board's name,
// which gives its title and route, comes first in the prompt, after /kickflip board (sessions.mjs startArgv).
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const joinFlags = ({ purpose }) => (purpose ? `--description ${quote(purpose)}` : '');

function errorLine(message) {
  const line = String(message).split('\n').map((l) => l.trim()).find(Boolean) || 'claude did not start';
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

// Records the start's outcome on the route's Starting row: a new phase, with when it began in phase_at, its session as
// `kickflip start` records one, or `error`. A route that has joined or been dismissed meanwhile is left alone.
async function recordStart(route, outcome) {
  await withManifestLock(async () => {
    const m = readManifest();
    const pending = routeRecord(m.starting, route);
    if (!pending || routeRecord(m.sites, route)) return;
    if (outcome.phase && outcome.phase === pending.phase) return;
    m.starting[route] = outcome.phase ? { ...pending, phase: outcome.phase, phase_at: new Date().toISOString() } : outcome.error ? { ...pending, error: outcome.error }
      : { ...pending, session: outcome.session, label: outcome.name, since: new Date().toISOString(), repo: outcome.repo };
    await writeManifest(m);
  });
}

// docs/adr/2026-11-17-0254-a-new-board-opens-empty-while-its-orchestrator-starts.md
// Gives the route's Starting record its board site, {dir, port, cmd}: the board's files in the sites folder, as
// `kickflip board` makes them, and a free port. The hub serves it from then on (boards.mjs servedSites), an empty board
// whose New takes asks, until the session's join takes the site over. A record that has one keeps it, so a Retry serves
// the same board. A route that joined or left meanwhile is left alone.
async function serveStart(route) {
  await withManifestLock(async () => {
    const m = readManifest();
    const pending = routeRecord(m.starting, route);
    if (!pending || routeRecord(m.sites, route) || pending.site) return;
    const dir = path.join(os.homedir(), '.claude', 'kickflip', 'sites', route);
    const cmd = boardFiles(dir, { title: pending.title, items: 'data/items.json', tickets: pending.tickets, repo: pending.repo, ref: pending.branch });
    m.starting[route] = { ...pending, site: { dir, port: await freePort(m), cmd } };
    await writeManifest(m);
  });
}

// The Starting row's record before its start has an outcome. A served start's site stays. A start on a folder
// marks its record `folder`, its repo that folder, with github or remote only when its origin has one.
const startingRecord = ({ title, purpose, repo, github, remote, folder, branch, tickets, site }, repos) => ({
  title, purpose, repo, ...(github ? { github } : remote ? { remote } : {}), ...(folder ? { folder: true } : {}), branch, tickets, ...(site ? { site } : {}),
  phase: folder || repos.cloned(github || remote) ? 'starting' : 'cloning', asked_at: new Date().toISOString(),
});

// A fresh clone's percent by route, in hub memory only while it runs: the sidebar shows it, and the manifest keeps only
// the coarse phase (docs/adr/2026-11-04-1914-a-new-board-shows-its-start-steps-and-clone-progress.md).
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

// Prepares the clone, which a start on a folder has none of, and starts the route's session, recording the outcome on its
// Starting row. → a promise that settles once the outcome is recorded, as {session} or {error}, and never rejects.
async function start(route, { purpose, repo, github, remote, folder, branch }, { run, live, repos, changed }) {
  let outcome;
  try {
    if (!folder) await cloneFor(route, github || remote, branch, { repos, changed });
    await serveStart(route);
    await recordStart(route, { phase: 'starting' });
    changed();
    // The owner picked the folder in New, so the hub trusts it for Claude Code as it does the clones it makes.
    const r = await startSession(route, { repo, prompt: joinFlags({ purpose }), run, live, clones: repos.base, trust: Boolean(folder) });
    outcome = { session: r.session, name: r.name, repo: r.repo };
  } catch (e) { outcome = { error: errorLine(e.message) }; }
  try { await recordStart(route, outcome); } catch (e) { return { error: errorLine(`could not record the start: ${e.message}`) }; }
  return outcome.error ? { error: outcome.error } : { session: outcome.session };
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
  if (taken(readManifest(), route)) refuse(TAKEN);
  if (!found.git) await makeRepo(found.path);
  return { folder: true, repo: found.path, github: found.github, remote: found.remote, branch: chosen };
}

// Reserves the route on a Starting row, then starts the board's session in the background
// (docs/adr/2026-10-31-0137-the-hub-starts-a-new-boards-session.md). run and live go to sessions.mjs startSession. Tickets with
// new_project create that Linear project first, through linear (linear.mjs savedClient by default). Linear tickets
// need Hub's working key, or the linear passed in.
// → {route, started}: started settles once the outcome is on the Starting row, as {session} or {error}, and never rejects.
export async function requestBoard(input, { run, live, repos = repoService(), changed = () => {}, linear } = {}) {
  const board = details(input);
  const { route, newProject } = board;
  let { tickets } = board;
  if (tickets?.source === 'linear' && !linear && !linearWorks()) refuse(LINEAR_NEEDS_KEY);
  if (board.folder !== undefined) Object.assign(board, await onFolder(board));
  const repo = board.folder ? board.repo : repos.path(board.github || board.remote);
  const client = newProject === undefined ? null : linear || savedClient();
  if (client) {
    if (taken(readManifest(), route)) refuse(TAKEN);
    try { tickets = { ...tickets, project: (await client.createProject(tickets.team, newProject)).id }; }
    catch (e) { refuse(e.message, e.status || 502); }
  }
  await withManifestLock(async () => {
    const manifest = readManifest();
    if (taken(manifest, route)) refuse(TAKEN);
    const other = boardOnFolder(repo, manifest);
    if (other && (board.folder || worksInPlace(manifest, other))) refuse(`Already /${other}’s repo.`, 409);
    manifest.starting = { ...manifest.starting, [route]: startingRecord({ ...board, repo, tickets }, repos) };
    await writeManifest(manifest);
  });
  return { route, started: start(route, { ...board, repo }, { run, live, repos, changed }) };
}

// The route's Starting record when its start failed or stalled (sessions.mjs startHealth, its session read in running,
// liveSessions' Map), else refuses with action's verb.
function failedStart(manifest, route, action, running) {
  const pending = routeRecord(manifest.starting, route);
  const health = pending && startHealth(pending, startSignals(pending, { running }));
  if (!pending || (routeRecord(manifest.sites, route) && !pending.joined_at) || !(health.failed || health.stalled)) refuse(`Only a board that didn’t start can be ${action}.`);
  return pending;
}

// Starts a failed New board start again from its Starting record, with the same route, repo, branch, tickets and
// purpose (docs/adr/2026-11-02-2006-a-failed-start-retries-from-its-sheet.md). A start that timed out or stalled first has its recorded
// session stopped (sessions.mjs stopSession, with live and stop), so the route never has two. The record loses its
// error and session, and takes a new phase and asked_at, and its repo path again from the repo and the current clone
// home, so the session starts in the folder the clone goes to; a start on a folder keeps its folder. → {route, started} as
// requestBoard's.
export async function retryBoard(route, { run, live = liveSessions, stop, repos = repoService(), changed = () => {} } = {}) {
  const running = live();
  const before = failedStart(readManifest(), route, 'retried', running);
  if (before.joined_at) refuse('Its session joined; a board that is not listening yet can only be dismissed.');
  if (!before.branch) refuse('Only a board asked for with New board can be retried; make it again with New board.');
  try { await stopSession(before, { live, stop }); } catch (e) { refuse(`Couldn’t stop its earlier session: ${e.message}`, 502); }
  const board = await withManifestLock(async () => {
    const manifest = readManifest();
    const pending = failedStart(manifest, route, 'retried', running);
    manifest.starting[route] = startingRecord({ ...pending, repo: pending.folder ? pending.repo : repos.path(pending.github || pending.remote), purpose: pending.purpose || '' }, repos);
    await writeManifest(manifest);
    return manifest.starting[route];
  });
  return { route, started: start(route, board, { run, live, repos, changed }) };
}

// Removes a failed start's Starting record, and with it the board the hub served for it: its folder goes, and the
// hub's reconcile stops its server once the route leaves the manifest.
export async function dismissBoard(route, { live = liveSessions } = {}) {
  const running = live();
  const served = await withManifestLock(async () => {
    const manifest = readManifest();
    const pending = failedStart(manifest, route, 'dismissed', running);
    delete manifest.starting[route];
    if (!Object.keys(manifest.starting).length) delete manifest.starting;
    await writeManifest(manifest);
    return routeRecord(manifest.sites, route) ? null : pending.site;
  });
  if (served) fs.rmSync(served.dir, { recursive: true, force: true });
  return { route };
}

// Drops the Starting records of boards that have landed: joined, and now listening (docs/adr/2026-11-04-2030-landing-it-lasts-until-the-board-listens.md),
// or whose board is gone. → the routes dropped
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
