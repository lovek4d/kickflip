// A land's reset of the size ceilings after its rebase, for land.mjs
// (docs/adr/2026-12-10-1100-size-ceilings-merge-by-their-minimum.md).
import fs from 'node:fs';
import path from 'node:path';
import { git } from './git.mjs';

const CEILINGS = 'shared/source-ceilings.json';
const LIMIT = 48 * 1024;

// The merge driver keeps each file's lower ceiling of the two sides, so a ceiling a build lowered on its old base sits
// under a file another land has since grown. This sets each ceiling the branch holds to the lower of base's ceiling and
// the file's size now, and drops it once the file is under the limit: what the build removed stays, on top of base,
// and a file past base's ceiling still fails the size check. The change is amended into the branch's commit.
export function resetCeilings(dir, base) {
  const file = path.join(dir, CEILINGS);
  if (!fs.existsSync(file)) return;
  const onBase = git(dir, 'show', `${base}:${CEILINGS}`);
  const baseCeilings = onBase.ok ? JSON.parse(onBase.out) : {};
  const held = JSON.parse(fs.readFileSync(file, 'utf8'));
  const reset = {};
  for (const [name, ceiling] of Object.entries(held)) {
    const size = fs.existsSync(path.join(dir, name)) ? fs.statSync(path.join(dir, name)).size : 0;
    if (size > LIMIT) reset[name] = Math.min(baseCeilings[name] ?? ceiling, size);
  }
  const text = JSON.stringify(reset, null, 2) + '\n';
  if (text === fs.readFileSync(file, 'utf8')) return;
  fs.writeFileSync(file, text);
  git(dir, 'add', CEILINGS);
  git(dir, 'commit', '--quiet', '--amend', '--no-edit');
}
