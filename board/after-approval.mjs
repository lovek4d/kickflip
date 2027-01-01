// Whether what came onto a PR after its approval is only the board's own doing: its rebases (rebase-run.mjs recordRebase),
// the branch updates its auto merge asked GitHub for (hub/auto-merge.mjs) and the merges it made itself to bring a stack
// up to date (stack-tend.mjs), each kept with the commit it made, to.
import { commitOf } from '../hub/pr-report.mjs';

// Walks back from head, the PR's newest commit, to approved, the one its approval was given at: a rebase that only
// replayed the PR's commits leads to the head before it, and so does a merge commit GitHub made on a head the board
// asked it to update. → what they were, in words, or null when anything else came between. Throws when GitHub can't be
// asked for a commit.
// ([Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md))
/** @param {any} item @param {{repo: string, number: number}} pr @param {string} approved @param {string} head @returns {Promise<string | null>} */
export async function boardsOwnSince(item, { repo, number }, approved, head) {
  const rebased = new Map((item.rebased || []).filter((r) => r.replayed).map((r) => [r.to, r]));
  const all = (item.pr_updates || []).filter((u) => u.repo === repo && u.pr === number);
  const made = new Map(all.filter((u) => u.to).map((u) => [u.to, u]));
  const updates = new Map(all.filter((u) => !u.to).map((u) => [u.from, u]));
  const did = new Set();
  const seen = new Set();
  let at = head;
  while (at !== approved) {
    if (seen.has(at)) return null;
    seen.add(at);
    const rebase = rebased.get(at);
    if (rebase) {
      did.add(`rebase onto ${rebase.base}`);
      at = rebase.from;
      continue;
    }
    const own = made.get(at);
    if (own) {
      did.add(`update with ${own.onto}`);
      at = own.from;
      continue;
    }
    if (!updates.size) return null;
    const { parents, byGitHub } = await commitOf({ repo, sha: at });
    const update = byGitHub && parents.length === 2 ? updates.get(parents[0]) : null;
    if (!update) return null;
    did.add(`update with ${update.onto}`);
    at = update.from;
  }
  return [...did].reverse().join(' and ');
}
