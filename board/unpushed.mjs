import { readPermissions } from './permissions.mjs';
import { builderRepo, testedRef } from './worktree.mjs';
import { gitAsync } from './git.mjs';
import { parseKey, readThreadLog, threadFile } from './cards.mjs';

// docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md
// {base, error} when a land of the card from its worktree tree fast-forwarded the board's base and base didn't reach
// origin, on a board that pushes it; error is git's reason from the card's newest push-failed line, or null for a land
// that was stopped. Null otherwise. land-moves.mjs settleLand stores it as the card's land.
export async function unpushedOf(site, key, tree) {
  if (!tree.repo || !tree.branch) return null;
  const { base, lands } = builderRepo(site, { repo: tree.repo, id: parseKey(key).id });
  if (!await unpushedLand(tree, base, lands.branch)) return null;
  // A settings file that can't be read grants no push; the finish refuses on it with the reason.
  const permissions = await readPermissions(lands.dir, site).catch(() => ({ pushMain: false }));
  if (!permissions.pushMain) return null;
  return { base, error: (await readThreadLog(threadFile(site, key))).findLast((m) => m.line === 'push-failed')?.detail ?? null };
}

// Whether a land fast-forwarded onto, the branch the board lands on for base (worktree.mjs builderRepo's lands), to
// branch's tested commit and stopped before origin had it: the commit is on it and not on origin's base as the repo last
// saw it, and the branch, when it is still there, has nothing past it. → a promise of true or false
async function unpushedLand({ repo, branch }, base, onto) {
  const tested = await gitAsync(repo, 'rev-parse', '--verify', '--quiet', testedRef(branch));
  if (!tested.ok) return false;
  const tip = await gitAsync(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`);
  if (tip.ok && tip.out !== tested.out) return false;
  const on = async (ref) => (await gitAsync(repo, 'merge-base', '--is-ancestor', tested.out, ref)).ok;
  return await on(`refs/heads/${onto}`) && !await on(`refs/remotes/origin/${base}`);
}
