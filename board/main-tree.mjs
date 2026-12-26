// What a ref's tree in a repo holds, read with git ls-tree.
import { gitUnless } from './git.mjs';

// docs/adr/2026-12-15-1429-a-root-glossary-md-is-the-repos-glossary.md
// A repo's glossary is a file at its root, the first of these it has.
const GLOSSARIES = ['CONTEXT.md', 'GLOSSARY.md'];
// → the glossary's file name in a root listing, or null
export const glossaryIn = (root) => {
  const blobs = root.split('\n').filter((line) => /^100\d+ blob /.test(line));
  return GLOSSARIES.find((name) => blobs.some((line) => line.endsWith(`\t${name}`))) ?? null;
};
const LOOK_MS = 3000;
// → a promise of the glossary's file name at the root of ref's tree in repo, null with none or no answer in LOOK_MS
export const glossaryOf = async (repo, ref) => glossaryIn((await gitUnless(AbortSignal.timeout(LOOK_MS), repo, 'ls-tree', `${ref}:`)).out);
