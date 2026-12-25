// [Boards on one repo share the scripts kickflip holds](../docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md)
// The migration that moves the scripts each board, open or closed, held in its own <site>/scripts/ to its repo's folder
// (hub/repo-scripts.mjs). Of the boards' versions of one script, the one changed last is the repo's, and each other that
// differs is kept beside it as kept-<name>-from-<route>, which nothing runs. A run cut short goes on from what is left.
import fs from 'node:fs';
import path from 'node:path';
import { folderOf } from '../hub/base-worktree.mjs';
import { isBoardSite } from '../hub/boards.mjs';
import { repoScriptsDir } from '../hub/repo-scripts.mjs';
import { scriptsHeldIn } from './build-script.mjs';
import { followReleaseHome } from './permissions.mjs';

const oldDir = (site) => path.join(site.dir, 'scripts');

// → a line per script moved, kept beside or dropped as the same text
export async function scriptsToRepo(manifest) {
  const open = Object.entries(manifest.sites || {});
  const closed = Object.entries(manifest.closed || {}).map(([route, entry]) => [route, entry?.site]);
  const boards = [...open, ...closed].filter(([, site]) => isBoardSite(site) && repoScriptsDir(site));
  /** @type {Map<string, {route: string, name: string, file: string, at: number}[]>} */
  const versions = new Map();
  for (const [route, site] of boards) {
    for (const name of scriptsHeldIn(oldDir(site))) {
      const to = path.join(repoScriptsDir(site), name);
      const file = path.join(oldDir(site), name);
      versions.set(to, [...(versions.get(to) || []), { route, name, file, at: fs.statSync(file).mtimeMs }]);
    }
  }
  const lines = [];
  for (const [to, found] of versions) {
    found.sort((a, b) => b.at - a.at);
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    // One already there is an earlier run's newest, or a save since.
    const newest = fs.existsSync(to) ? null : found.shift();
    const text = fs.readFileSync(newest?.file ?? to, 'utf8');
    // The others first, so a run cut short still finds the newest of what is left.
    for (const { route, name, file } of found) {
      if (fs.readFileSync(file, 'utf8') === text) {
        fs.rmSync(file);
        lines.push(`/${route}: its ${name} script is the same as ${to}`);
        continue;
      }
      const kept = path.join(path.dirname(to), `kept-${name}-from-${route}`);
      fs.renameSync(file, kept);
      lines.push(`/${route}: its ${name} script isn't its repo's newest, so it is kept as ${kept}`);
    }
    if (!newest) continue;
    fs.renameSync(newest.file, to);
    lines.push(`/${newest.route}: its ${newest.name} script is its repo's now, ${to}`);
  }
  for (const [route, site] of boards) {
    try { fs.rmdirSync(oldDir(site)); } catch (e) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e; }
    if (!fs.existsSync(path.join(repoScriptsDir(site), 'release'))) continue;
    // A board that ran its own copy, or the repo's while another board held one, runs the shared one now.
    try { for (const was of [path.join(oldDir(site), 'release'), '.kickflip/release']) await followReleaseHome(folderOf(site), site.dir, was); }
    catch (e) { lines.push(`/${route}: Run release script couldn't follow its script: ${e.message}`); }
  }
  return lines;
}
