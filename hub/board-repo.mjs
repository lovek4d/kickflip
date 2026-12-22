import { readManifest, withManifestLock, writeManifest, isBoardSite, listBoards, appendEvent, buildsLocally } from './boards.mjs';
import { routeRecord } from './routes.mjs';
import { repoService, validateBranch } from './repos.mjs';
import { folderOf, followBranch } from './base-worktree.mjs';
import { storedPath } from '../bin/install.mjs';

export { githubFromOrigin } from './repos.mjs';

const refuse = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
export function boardRepo(route, manifest = readManifest()) {
  const site = routeRecord(manifest.sites, route);
  if (!isBoardSite(site)) refuse('Board not found.', 404);
  // `local` (boards.mjs buildsLocally): builders branch from the repo's local branch (`branch`, else main). A board's
  // repo is its session's folder, the hub board's too, or its base worktree (base-worktree.mjs), whose answer adds copy,
  // the repo copy it came from, on, the worktree's own branch, which follows `branch`, and folder, that the copy is a
  // folder the owner picked.
  const local = buildsLocally(site);
  return { github: site.github || '', ...(site.remote ? { remote: site.remote } : {}), branch: site.branch || '', repo: storedPath(folderOf(site) || ''), ...(site.base ? { copy: storedPath(site.base.copy), on: site.base.branch, ...(site.base.folder ? { folder: true } : {}) } : {}), ...(local ? { local: true } : {}), ...(site.hub === true ? { hub: true } : {}) };
}

// The ref a board's main builds from: the local branch it lands on for a board building from its folder, else the fetched
// origin branch. source is boardRepo's answer.
export const mainRefOf = (source) => (source.local ? `refs/heads/${source.on ?? (source.branch || 'main')}` : `refs/remotes/origin/${source.branch || 'main'}`);

// A board's repo is fixed when it is made (docs/adr/2026-11-30-1200-a-boards-repo-is-fixed-only-its-branch-changes.md):
// input is {branch}, which the board's clone fetches and its base worktree moves onto. A board on a folder builds from the folder's own branch.
export async function changeBoardRepo(route, input, { repos = repoService(), event = appendEvent } = {}) {
  const was = boardRepo(route);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((k) => k !== 'branch')) refuse('A board’s repo is fixed. Send only branch, or make a new board for another repo.');
  if (was.local) refuse('This board builds from a folder on this Mac, so its branch is the folder’s own.', 409);
  const branch = validateBranch(input.branch);
  await repos.ensure(was.github || was.remote, branch);
  return withManifestLock(async () => {
    const manifest = readManifest();
    const previous = boardRepo(route, manifest);
    const site = routeRecord(manifest.sites, route);
    if (site.base) await followBranch(site.base, branch);
    Object.assign(site, { branch, updated: new Date().toISOString() });
    await writeManifest(manifest);
    const board = listBoards(manifest).find((b) => b.route === route);
    const now = { branch, repo: previous.repo };
    const id = await event(board, 'repo-changed', { ...now, previous });
    return { ...previous, branch, id };
  });
}
