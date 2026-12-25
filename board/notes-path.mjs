// Where an item's notes file is, stored on the item as `plan`.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fail } from './checks.mjs';

// docs/adr/2026-10-29-1639-a-full-plan-opens-as-a-page-on-the-site.md
// The path of rel, a .md file inside dir, else a BoardError. A file directly in dir that is no link can't lead out of it;
// any other is followed to its real path, which every read of the board would otherwise pay for on each card's notes.
// With missingOk, a notes file that doesn't exist yet gives the path it would have.
export async function planPath(dir, rel, { missingOk = false } = {}) {
  const bad = (why) => fail(`a notes file is a .md file inside ${dir}, named relative to it: "${rel}" ${why}`);
  if (typeof rel !== 'string' || !rel.trim()) bad('is empty');
  if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) bad('leaves the folder');
  if (path.extname(rel).toLowerCase() !== '.md') bad('is not a .md file');
  const own = path.join(dir, rel);
  if (path.dirname(own) === path.join(dir) && (await fs.lstat(own).catch(() => null))?.isFile()) return own;
  const root = await fs.realpath(dir);
  const real = await fs.realpath(path.resolve(dir, rel)).catch(() => missingOk ? path.resolve(root, rel) : bad('does not exist'));
  if (!real.startsWith(root + path.sep)) bad('leaves the folder');
  return real;
}
