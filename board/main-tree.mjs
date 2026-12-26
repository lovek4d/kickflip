// What a ref's tree in a repo holds, read with git ls-tree.
import { execFileAndWait } from '../shared/waiting-command.mjs';

// → the listing of the folder p (the root when '') in ref's tree in repo, '' when it has none
export const lsTree = (repo, ref, p) => {
  try { return execFileAndWait('git', ['-C', repo, 'ls-tree', `${ref}:${p}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }); } catch { return ''; }
};

// docs/adr/2026-12-15-1429-a-root-glossary-md-is-the-repos-glossary.md
// A repo's glossary is a file at its root, the first of these it has.
const GLOSSARIES = ['CONTEXT.md', 'GLOSSARY.md'];
// → the glossary's file name in a root listing, or null
export const glossaryIn = (root) => {
  const blobs = root.split('\n').filter((line) => /^100\d+ blob /.test(line));
  return GLOSSARIES.find((name) => blobs.some((line) => line.endsWith(`\t${name}`))) ?? null;
};
// → the glossary's file name at the root of ref's tree in repo, or null
export const glossaryOf = (repo, ref) => glossaryIn(lsTree(repo, ref, ''));
