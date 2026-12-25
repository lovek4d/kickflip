// [Boards on one repo share the scripts kickflip holds](../docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md)
// Where kickflip keeps a repo's scripts, and which boards run them. The hub's repos folder holds each repo's in
// .scripts/, beside the shared copies and in none of their git trees: .scripts/<owner>/<repo>/, .scripts/<host>/<path…>/
// for another host's, and .scripts/.folders/<name>-<hash of its path>/ for a repo with no remote on record, or whose remote is a
// path. Every board on the repo finds the same folder, one on a folder the owner picked too.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isBoardSite, readJSON, readManifest, samePath } from './boards.mjs';
import { copyOf, folderOf } from './base-worktree.mjs';
import { repoParts } from './repos.mjs';
import { reposDir } from '../shared/repos.mjs';

// The folder that names the repo dir is in: its checkout's top, and for a linked worktree the checkout it came from, so
// boards on two worktrees of one repo share. A dir in no repo names itself.
function repoFolder(dir) {
  let at;
  try { at = fs.realpathSync(dir); } catch { return path.resolve(dir); }
  let top = at;
  while (!fs.existsSync(path.join(top, '.git'))) {
    if (top === path.dirname(top)) return at;
    top = path.dirname(top);
  }
  const git = path.join(top, '.git');
  if (fs.statSync(git).isDirectory()) return top;
  const own = path.resolve(top, fs.readFileSync(git, 'utf8').replace(/^gitdir: /, '').trim());
  // A submodule's git folder names no other checkout.
  if (!fs.existsSync(path.join(own, 'commondir'))) return top;
  const common = path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim());
  return path.basename(common) === '.git' ? path.dirname(common) : common;
}

// The folder parts a repo string gives, or null for none or one that names no host's repo, such as a remote that is a
// path on this machine.
const partsOf = (repo) => { try { return repoParts(repo); } catch { return null; } };

// → the folder kickflip keeps the scripts of a site record's repo in, or null for a record with no repo
/** @param {{ github?: string, remote?: string, base?: any, owner?: any }} site */
export function repoScriptsDir(site) {
  const home = path.join(reposDir(), '.scripts');
  const parts = partsOf(site.github || site.remote);
  if (parts) return path.join(home, ...parts);
  if (!copyOf(site)) return null;
  const folder = repoFolder(copyOf(site));
  const hash = crypto.createHash('sha256').update(folder).digest('hex').slice(0, 12);
  return path.join(home, '.folders', `${path.basename(folder).slice(0, 80)}-${hash}`);
}

const openBoards = (manifest) => Object.entries(manifest.sites || {}).filter(([, site]) => isBoardSite(site));
// → the scripts folder of the repo the open board at dir works on, or null for a dir the manifest has no board at, or
// whose board has no repo
export function scriptsDirAt(dir, manifest = readManifest()) {
  const found = openBoards(manifest).find(([, site]) => samePath(site.dir, dir));
  return found ? repoScriptsDir(found[1]) : null;
}

// Every open board on the repo of the one at dir, that one included. → [{route, title, dir, folder: the folder it works in}]
export function boardsSharing(dir, manifest = readManifest()) {
  const home = scriptsDirAt(dir, manifest);
  if (!home) return [];
  return openBoards(manifest).filter(([, site]) => repoScriptsDir(site) === home)
    .map(([route, site]) => ({ route, title: readJSON(path.join(site.dir, 'board.json'), {}).title || site.title || route, dir: site.dir, folder: folderOf(site) }));
}

// Whether a board other than route, open, closed or starting, is on the repo whose scripts are in home.
export function scriptsUsed(home, route, manifest) {
  const starting = Object.entries(manifest.starting || {}).map(([name, s]) => [name, { github: s?.github, remote: s?.remote, owner: { repo: s?.repo } }]);
  const closed = Object.entries(manifest.closed || {}).map(([name, entry]) => [name, entry?.site]);
  return [...Object.entries(manifest.sites || {}), ...closed, ...starting].some(([name, site]) => name !== route && site && repoScriptsDir(site) === home);
}
