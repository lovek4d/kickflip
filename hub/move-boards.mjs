// [Each board on a hub repo copy works in its own base worktree](../docs/adr/2026-12-18-1500-each-board-on-a-hub-repo-copy-works-in-its-own-base-worktree.md)
// [A board on your own folder works in its own worktree of it](../docs/adr/2026-12-22-0630-a-board-on-your-own-folder-works-in-its-own-worktree-of-it.md)
// Moves each board still working in a hub repo copy itself, or in a folder the owner picked, onto a base worktree of its
// own (base-worktree.mjs), as the hub starts and on its clock: once none of the board's tasks is building, landing or on
// Try. The folder is left exactly as it was. A pass killed partway
// leaves nothing recorded, so the next one finishes it, and a board whose move fails keeps working as before.
import fs from 'node:fs';
import path from 'node:path';
import { isBoardSite, listBoards, readJSON, readManifest, samePath, withManifestLock, writeManifest } from './boards.mjs';
import { boardRepo } from './board-repo.mjs';
import { localSettings, makeBase, newBase, removeBase } from './base-worktree.mjs';
import { isClone } from './repos.mjs';
import { routeRecord } from './routes.mjs';
import { cardName } from '../board/cards.mjs';
import { gitAsync } from '../board/git.mjs';
import { runningLand } from '../board/land-marker.mjs';
import { openBoardBuilders } from '../board/runs.mjs';
import { reposDir } from '../shared/repos.mjs';

// The hub repo copy a board with no base worktree works in, as {at}, or null for a board in a folder of its own.
function hubCopyOf(route, manifest, repos) {
  const site = routeRecord(manifest.sites, route);
  if (!isBoardSite(site) || site.base || !site.owner?.repo || boardRepo(route, manifest).local) return null;
  const at = path.resolve(site.owner.repo);
  return isClone(at, repos) ? { at: fs.realpathSync(at) } : null;
}

// The folder of the owner's a board with no base worktree works in, as {at, folder: true}, or null for a board in a hub
// copy, one whose session's folder isn't the top of a git checkout, or one whose branch has no commit there yet.
async function ownFolderOf(route, manifest) {
  const site = routeRecord(manifest.sites, route);
  if (!isBoardSite(site) || site.base || !site.owner?.repo) return null;
  const at = path.resolve(site.owner.repo);
  const top = await gitAsync(at, 'rev-parse', '--show-toplevel');
  if (!top.ok || !samePath(top.out, at)) return null;
  return (await gitAsync(at, 'rev-parse', '--verify', '--quiet', `refs/heads/${site.branch || 'main'}^{commit}`)).ok ? { at, folder: true } : null;
}

// Whether one of the board's tasks is building, landing or on Try (hub/try.mjs's try.json: a build under way, or a web
// board's task being served).
async function busy(board) {
  if ((await openBoardBuilders(board.dir)).length) return true;
  for (const { slug, itemFile } of board.files) {
    for (const item of itemFile.items.filter((it) => it?.id && it.lane !== 'done')) if (runningLand(await cardName(board.dir, `${slug}/${item.id}`))) return true;
  }
  const tries = readJSON(path.join(board.dir, 'data', 'try.json'), {});
  const cards = Object.values(tries.cards ?? {});
  return [tries.main, ...cards].some((run) => run?.state === 'running') || (tries.kind === 'web' && cards.some((run) => run.state === 'ready'));
}

// Gives the board its base worktree, at the commit its copy's own branch is on, so it hears what it hasn't pulled yet,
// with the permissions its session had there. → whether the board moved: not one closed or changed meanwhile
/** @param {string} route @param {{ at: string, folder?: boolean }} found @param {any} manifest */
async function moveBoard(route, { at: copy, folder }, manifest) {
  const site = routeRecord(manifest.sites, route);
  const branch = site.branch || 'main';
  const own = `refs/heads/${branch}`;
  const ref = (await gitAsync(copy, 'rev-parse', '--verify', '--quiet', own)).ok ? own : `refs/remotes/origin/${branch}`;
  const base = await makeBase(newBase(route, copy, { folder }), { ref, settings: localSettings(copy) });
  const moved = await withManifestLock(async () => {
    const now = readManifest();
    const current = routeRecord(now.sites, route);
    if (!current || current.owner?.repo !== site.owner.repo || current.branch !== site.branch) return false;
    current.base = base;
    await writeManifest(now);
    return true;
  });
  if (!moved) await removeBase(base);
  return moved;
}

// The hub's mover: each call is one pass over the open boards, a call during one joining it. It logs each move, and
// each board's failure once for each new reason. → a promise of the routes moved, which never rejects
export function boardMover({ log, repos = reposDir() }) {
  const faults = new Map();
  let running = null;
  async function pass() {
    const moved = [];
    for (const { route } of listBoards(readManifest())) {
      try {
        const manifest = readManifest();
        const board = listBoards(manifest).find((b) => b.route === route);
        const found = board && (hubCopyOf(route, manifest, repos) ?? await ownFolderOf(route, manifest));
        if (!found || await busy(board) || !await moveBoard(route, found, manifest)) continue;
        moved.push(route);
        faults.delete(route);
        log(`/${route} works in its own worktree now`);
      } catch (e) {
        if (faults.get(route) !== e.message) log(`/${route} couldn't move to its own worktree and works as before: ${e.message}`);
        faults.set(route, e.message);
      }
    }
    return moved;
  }
  return () => (running ||= pass().catch((e) => { log('moving boards to their own worktrees failed:', e.message); return []; }).finally(() => { running = null; }));
}
