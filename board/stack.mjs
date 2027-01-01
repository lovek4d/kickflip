// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// A task's stack, item.stack: its PRs from the bottom up, each built on the one before, merged one at a time in that
// order. stack-open.mjs stores it as it opens them, stack-tend.mjs keeps it up to date, and the merges go by it here.
import { markedMerged, prRefOf } from '../shared/card-prs.mjs';
import { appendStatus } from './cards.mjs';
import { editItem } from './edit-item.mjs';

// The branch part n of a build on branch is made on. The last part's PR is from the build's own branch.
export const partBranch = (branch, n) => `${branch}-part-${n}`;

const entryOf = (item, number) => item.stack.prs.find((p) => p.number === number);

// Why the stack's PR number can't merge though it is its lowest open one, or null: it isn't built on the base branch yet.
export const stackWait = (item, number) => (entryOf(item, number)?.on_base ? null : `it waits to be brought up to date with ${item.stack.base}`);

// The stack keeps merged, [{repo, number, head, at?, onto?}], as merged, with more of it still open. One merged onto
// another branch than the base, by hand, is away: its change is in the branch under it, and goes in with that. heads, {<number>: head}, when
// the owner's Merge did it, which covers the rest as they stand (stack-tend.mjs tapStands).
/** @param {string} site @param {string} key @param {any[]} merged @param {string} repo @param {Record<string, string>} [heads] */
export async function mergedInStack(site, key, merged, repo, heads) {
  const stack = await editItem(site, key, (item) => {
    item.prs = markedMerged(item, merged, repo);
    for (const p of merged) if (p.onto && p.onto !== item.stack.base) entryOf(item, p.number).away = true;
    if (heads) item.stack.tap = { at: new Date().toISOString(), heads };
    return item.stack;
  });
  for (const { number } of merged) await appendStatus(site, key, 'stack-merged', { pr: prRefOf({ repo, number }, repo), n: stack.prs.findIndex((p) => p.number === number) + 1, of: stack.prs.length });
}
