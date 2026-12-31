// [Builder resume takes any task In Review or Done back](../docs/adr/2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md)
// The work a finished build's worktree holds that never landed, taken into the task's next build.
import { randomUUID } from 'node:crypto';
import { fail } from './checks.mjs';
import { gitApart as git } from './git.mjs';
import { baseRefs, branchName, builderRepo, followOwnFolder, heldWork, holdsHead, startName, startRef } from './worktree.mjs';
import { registerMergeDrivers } from '../shared/merge-drivers.mjs';

// The commit whose history a merged or closed PR of the card holds, which a new build's work starts past: of the heads
// GitHub gives for prs, the one the fewest of worktree tree's commits are past, since a branch pushed to after its PR
// ended has commits on origin that no PR holds. With no head known, null when one merged, so nothing is left out, else
// the branch as origin last had it.
async function sentTip({ path: dir, branch, repo }, prs) {
  const ended = [];
  for (const { number, head } of prs.map((p) => ({ number: p.number, head: p.headRefOid ?? p.head }))) {
    if (!head || !await holdsHead(repo, { number, head })) continue;
    const past = await git(dir, 'rev-list', '--count', 'HEAD', '--not', head);
    if (past.ok) ended.push({ head, past: Number(past.out) });
  }
  if (ended.length) return ended.reduce((a, b) => (b.past < a.past ? b : a)).head;
  if (prs.some((p) => p.merged_at)) return null;
  const tip = await git(repo, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`);
  return tip.ok ? tip.out : null;
}

// What worktree tree of card id holds that neither the board's base nor its PRs do, prs being the stored ones and the
// drawn card's. → {work: heldWork's words, or '' for none, sent: sentTip's}
export async function unlandedWork(site, id, tree, prs) {
  const sent = await sentTip(tree, prs);
  return { work: await heldWork(tree, baseRefs(builderRepo(site, { repo: tree.repo, dir: tree.path, id })), sent ? [{ head: sent }] : []), sent };
}

// Worktree tree of card id made its next build's: its branch takes the card's new name (worktree.mjs branchName), and
// its work past sent, the uncommitted changes too, moves onto the base as it is now. Work that conflicts there stays on
// the commits it was on, for the builder to bring up. A tree whose branch isn't checked out, as a rebase stopped partway
// leaves it, stays as it is. → makeWorktree's answer, undo putting the tree back as it was, and how: 'carried',
// 'conflicts' or 'left'
export async function carryWork(site, id, tree, sent) {
  const { path: dir, branch, repo } = tree;
  const run = async (...args) => {
    const r = await git(dir, ...args);
    if (!r.ok) fail(`could not take the work in ${dir} into a new build: git ${args[0]} failed: ${r.err}`);
    return r.out;
  };
  const answer = (how, more) => ({ path: dir, branch, repo, remade: null, reattached: null, how, ...more });
  if ((await git(dir, 'symbolic-ref', '--quiet', '--short', 'HEAD')).out !== branch) return answer('left');
  const at = builderRepo(site, { repo, id });
  await followOwnFolder(at);
  const onto = startRef(at);
  // Offline, the last fetched tip still serves, as it does for a new worktree.
  if (at.remote) await git(repo, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${at.base}:${onto}`);
  const next = await branchName(site, id);
  const tip = await run('rev-parse', 'HEAD');
  const dirty = Boolean(await run('status', '--porcelain'));
  await run('branch', '-m', next);
  // The uncommitted changes ride through the rebase as a commit of their own, known by its subject, since a rebase drops
  // one the base already holds.
  const subject = `chore: uncommitted work ${randomUUID()}`;
  let held = tip;
  if (dirty) {
    try {
      await run('add', '-A');
      await run('commit', '--quiet', '--no-verify', '-m', subject);
      held = await run('rev-parse', 'HEAD');
    } catch (e) {
      await run('reset', '--quiet', '--mixed', tip);
      await run('branch', '-m', branch);
      throw e;
    }
  }
  await registerMergeDrivers(dir);
  const rebased = (await git(dir, 'rebase', '--quiet', ...(sent ? ['--onto', onto, sent] : [onto]))).ok;
  if (!rebased) await git(dir, 'rebase', '--abort');
  if (dirty && await run('log', '-1', '--format=%s') === subject) await run('reset', '--quiet', '--mixed', 'HEAD~1');
  const undo = async () => {
    await run('reset', '--quiet', '--hard', held);
    if (dirty) await run('reset', '--quiet', '--mixed', tip);
    await run('branch', '-m', branch);
  };
  return answer(rebased ? 'carried' : 'conflicts', { branch: next, undo, reattached: rebased ? `Brought its worktree ${dir} up to ${startName(at)} on ${next}.` : null });
}
