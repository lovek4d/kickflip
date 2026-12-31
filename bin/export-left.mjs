// [An export closes the old boards first and names what stays behind](../docs/adr/2026-12-31-1203-an-export-closes-the-old-boards-first-and-names-what-stays-behind.md)
// What an export leaves on this host, which its README and its output name: the work only git here holds, and the
// scripts kickflip holds for a board (../board/build-script.mjs). Only names and paths, never a script's text.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitAsync } from '../board/git.mjs';
import { allRecordedWorktrees } from '../board/recorded-worktrees.mjs';
import { scriptsHeldIn } from '../board/build-script.mjs';
import { copyOf } from '../hub/base-worktree.mjs';
import { repoScriptsDir } from '../hub/repo-scripts.mjs';

const counted = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const named = (routes) => routes.map((r) => `/${r}`).join(', ');

async function read(dir, ...args) {
  const r = await gitAsync(dir, ...args);
  if (!r.ok) throw new Error(r.err);
  return r.out;
}

// The folder Main's builds are worktrees in (../hub/try-main.mjs), which the hub makes again.
const mainBuilds = () => real(path.join(os.homedir(), '.claude', 'kickflip', 'try'));

// The work in repo that no other host has: each branch's commits on no remote branch, a branch boards land on (bases)
// counted whole and any other past those; and each worktree's uncommitted changes, with the commits a detached one has
// on no branch. → lines
async function repoWork(repo, bases) {
  const lines = [];
  const refs = (await read(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads')).split('\n').filter(Boolean);
  const landed = [...bases].map((b) => `refs/heads/${b}`).filter((ref) => refs.includes(ref));
  for (const ref of refs) {
    const commits = Number(await read(repo, 'rev-list', '--count', ref, '--not', '--remotes', ...(landed.includes(ref) ? [] : landed)));
    if (commits) lines.push(`branch ${ref.slice('refs/heads/'.length)} in ${repo} has ${counted(commits, 'commit')} not pushed`);
  }
  const builds = mainBuilds();
  for (const entry of (await read(repo, 'worktree', 'list', '--porcelain')).split('\n\n')) {
    const fields = entry.split('\n');
    const dir = fields.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    // One whose folder is gone holds nothing more than its branch.
    if (!dir || fields.includes('bare') || !fs.existsSync(dir) || (builds && real(dir)?.startsWith(builds + path.sep))) continue;
    const changed = (await read(dir, 'status', '--porcelain')).split('\n').filter(Boolean).length;
    if (changed) lines.push(`${dir} has ${counted(changed, 'changed file')} not committed`);
    if (!fields.includes('detached')) continue;
    const loose = Number(await read(dir, 'rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes'));
    if (loose) lines.push(`${dir} has ${counted(loose, 'commit')} on no branch`);
  }
  return lines;
}

// Each repo boards work in or have built from, by the git folder its worktrees share, so boards on one repo name its work
// once. → lines, each starting with the routes of its boards
async function onlyHere(boards) {
  const repos = new Map();
  const lines = [];
  for (const { route, site, dir } of boards) {
    const at = [copyOf(site), ...(await allRecordedWorktrees(dir)).map((w) => w.repo)];
    for (const repo of new Set(at.filter((r) => r && fs.existsSync(r)))) {
      const common = await gitAsync(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir');
      const key = common.ok ? real(common.out) : repo;
      const found = repos.get(key) ?? { repo, routes: new Set(), bases: new Set() };
      found.routes.add(route);
      found.bases.add(site.branch || 'main');
      repos.set(key, found);
    }
  }
  for (const { repo, routes, bases } of repos.values()) {
    const who = named([...routes]);
    try { lines.push(...(await repoWork(repo, bases)).map((line) => `${who}: ${line}`)); }
    catch (e) { lines.push(`${who}: git couldn’t read ${repo} (${e.message}), so look there yourself`); }
  }
  return lines;
}

// The scripts kickflip holds for boards that the export carries none of: those for a repo, and, with carriesBoard false,
// those a board with no repo keeps in its own folder. → lines
function scriptsLeft(boards, carriesBoard) {
  const folders = new Map();
  for (const { route, site, dir } of boards) {
    const shared = repoScriptsDir(site);
    if (!shared && carriesBoard) continue;
    const folder = shared ?? path.join(dir, 'scripts');
    folders.set(folder, [...folders.get(folder) ?? [], route]);
  }
  return [...folders].flatMap(([folder, routes]) => {
    const names = scriptsHeldIn(folder);
    return names.length ? [`${named(routes)}: ${names.join(', ')} in ${folder}`] : [];
  });
}

// boards: each [{route, site: its manifest entry, dir: its folder}]; carriesBoard: whether the export takes each board's
// folder whole. → {only_here, scripts_left}
export async function leftBehind(boards, { carriesBoard }) {
  return { only_here: await onlyHere(boards), scripts_left: scriptsLeft(boards, carriesBoard) };
}
