import { readPermissions } from './permissions.mjs';
import { builderRepo, unpushedLand } from './worktree.mjs';
import { parseKey, readThreadLog, threadFile } from './cards.mjs';

// docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md
// {base, error} when a land of the card from its worktree tree fast-forwarded the board's base and base didn't reach
// origin, on a board that pushes it; error is git's reason from the card's newest push-failed line, or null for a land
// that was stopped. Null otherwise. runs.mjs landable reads it for each card waiting to land.
export async function unpushedOf(site, key, tree) {
  if (!tree.repo || !tree.branch) return null;
  const { base } = builderRepo(site, { repo: tree.repo, id: parseKey(key).id });
  if (!await unpushedLand(tree, base)) return null;
  // A settings file that can't be read grants no push; the finish refuses on it with the reason.
  const permissions = await readPermissions(tree.repo, site).catch(() => ({ pushMain: false }));
  if (!permissions.pushMain) return null;
  return { base, error: (await readThreadLog(threadFile(site, key))).findLast((m) => m.line === 'push-failed')?.detail ?? null };
}
