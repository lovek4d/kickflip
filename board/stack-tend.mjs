// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// A stack kept up to date, on each of the hub's GitHub checks (hub/auto-merge.mjs stackTurn): once its lowest PR merged,
// the next one targets the base branch and takes in what merged; a change pushed low in it goes up into each PR above.
// Every step is a merge commit and a plain push, never a rebase or a forced one.
import { ghFailure } from '../shared/failure.mjs';
import { gh } from '../shared/gh.mjs';
import { prRefOf, storedPRs } from '../shared/card-prs.mjs';
import { beside } from './agent-kinds.mjs';
import { boardsOwnSince } from './after-approval.mjs';
import { appendStatus, loadToChange, parseKey, shownCard } from './cards.mjs';
import { editItem } from './edit-item.mjs';
import { gitAsync } from './git.mjs';
import { reviewed } from './merge-wait.mjs';
import { keepRefusal } from './pr-refused.mjs';
import { boardRepoOf } from './settings.mjs';
import { mergedInStack } from './stack.mjs';
import { builderRepo } from './worktree.mjs';

const TREE = /^[0-9a-f]{40,64}/;
// How long the base may take to hold a merged PR, such as through a merge queue, before someone has to look.
const LANDS_WITHIN = 60 * 60_000;

async function run(dir, ...args) {
  const r = await gitAsync(dir, ...args);
  if (!r.ok) throw new Error(`git ${args[0]} failed: ${r.err}`);
  return r.out;
}
const fetchBranch = (dir, branch) => run(dir, 'fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`).then(() => run(dir, 'rev-parse', `refs/remotes/origin/${branch}`));
// A merged PR's branch may be gone from origin, where GitHub still keeps its commits by its number.
async function haveCommit(dir, number, sha) {
  if (!(await gitAsync(dir, 'cat-file', '-e', `${sha}^{commit}`)).ok) await run(dir, 'fetch', '--quiet', '--no-tags', 'origin', `refs/pull/${number}/head`);
}
// A commit of tree with parents, for the branch named.
const commitTree = (dir, tree, parents, message) => run(dir, 'commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', message);

// The tip of base once it holds PR number's merge, or null before: a merge queue, for one, merges after it answered. To
// take in a base without it would undo that PR in the one above.
async function tipWith(dir, { repo, number, base }) {
  const viewed = await gh(['pr', 'view', String(number), '--repo', repo, '--json', 'mergeCommit']);
  if (viewed.status !== 0) throw new Error(`gh pr view ${number} failed: ${ghFailure(viewed).reason}`);
  const merge = JSON.parse(viewed.stdout).mergeCommit?.oid;
  const tip = await fetchBranch(dir, base);
  return merge && (await gitAsync(dir, 'merge-base', '--is-ancestor', merge, tip)).ok ? tip : null;
}

// What the PR above a merged one takes in: a commit with the base's files whose parents are the merged PR's last commit,
// head, and the base's tip. A squash leaves the PR's own commits out of the base, so a merge of the base alone would meet
// every line the PR above changed again as a conflict; from here it starts at the merged PR's last commit.
const joined = async (dir, { base, tip, head }) => commitTree(dir, await run(dir, 'rev-parse', `${tip}^{tree}`), [head, tip], `Merge ${base} over the merged branch`);

// Merges onto into the head of entry's branch and pushes it, named name to the owner, for what of names, a commit or a
// merged PR: once for each. A conflict stays on the entry, {head, onto, of}, for a builder's run to merge
// (rebases-due.mjs), and is tried again only once the branch or of moves. fix marks a change to a lower PR on its way
// up. → the branch's newest commit, or null while it conflicts or just moved
/** @param {any} at @param {{of: string, name: string, fix?: boolean, make: () => Promise<string>}} what */
async function takeIn({ site, key, dir, repo, item, entry, view }, { of, name, fix, make }) {
  const head = view.headRefOid;
  const { branch, number: pr, conflict } = entry;
  const kept = conflict?.of === of ? conflict : null;
  if (kept?.head === head) return null;
  // Its push went, or the builder's own merge did, and only the entry is behind.
  if (item.pr_updates?.some((u) => u.repo === repo && u.pr === pr && u.to === head && u.of === of)) return head;
  // Pushed to since GitHub was read: the next check goes by the new commit.
  if (await fetchBranch(dir, branch) !== head) return null;
  const onto = kept?.onto ?? await make();
  if ((await gitAsync(dir, 'merge-base', '--is-ancestor', onto, head)).ok) return head;
  const merged = await gitAsync(dir, 'merge-tree', '--write-tree', '--no-messages', head, onto);
  const tree = TREE.exec(merged.out)?.[0];
  if (!tree) throw new Error(`git merge-tree failed: ${merged.err}`);
  if (!merged.ok) {
    await editItem(site, key, (now) => { now.stack.prs.find((p) => p.number === pr).conflict = { head, onto, of }; });
    await appendStatus(site, key, 'stack-conflict', { pr: prRefOf({ repo, number: pr }, repo), onto: name });
    return null;
  }
  const to = await commitTree(dir, tree, [head, onto], `Merge ${name} into ${branch}`);
  const approved = view.reviewDecision === 'APPROVED' || view.approved;
  // Kept before the push, so no check reads the commit as anyone else's.
  await editItem(site, key, (now) => { now.pr_updates = [...(now.pr_updates ?? []), { repo, pr, from: head, to, of, base: onto, onto: name, ...(fix ? { fix } : {}), ...(approved ? { approved } : {}), at: new Date().toISOString() }]; });
  await run(dir, 'push', '--quiet', '--no-verify', 'origin', `${to}:refs/heads/${branch}`);
  return to;
}

// The owner's Merge still covers the stack: every open PR stands as it did then but for the board's own merges. A change
// anyone pushed since ends it, and the thread says so.
async function tapStands(site, key, repo, item, open) {
  const { tap } = item.stack;
  for (const { entry, view } of open) {
    if (await boardsOwnSince(item, { repo, number: entry.number }, tap.heads[entry.number], view.headRefOid) !== null) continue;
    await editItem(site, key, (now) => { delete now.stack.tap; });
    await appendStatus(site, key, 'stack-tap-ended', { pr: prRefOf({ repo, number: entry.number }, repo) });
    return false;
  }
  return true;
}

// A PR whose approval the repo dropped as the board brought it up to date says so once.
async function sayDropped(site, key, repo, item, { entry, view }, needsApproval) {
  const mine = (u) => u.repo === repo && u.pr === entry.number && u.to === view.headRefOid;
  const update = item.pr_updates?.find(mine);
  if (!update?.approved || update.told || view.reviewDecision === 'CHANGES_REQUESTED' || reviewed(view, needsApproval)) return;
  await editItem(site, key, (now) => { now.pr_updates.find(mine).told = true; });
  await appendStatus(site, key, 'stack-unapproved', { pr: prRefOf({ repo, number: entry.number }, repo) });
}

// Takes card key's stack a step on, prs being its unmerged PRs as GitHub has them, [{repo, pr, view}], view null for one
// it didn't answer for. While an agent works on the task, or a merge of it runs, only what merged is kept. → {lowest: the
// number of the PR that could merge now, as GitHub was read, or null; tapped: whether the owner's Merge covers it}
/** @param {string} site @param {string} key @param {{repo: string, pr: number, view: any}[]} prs */
export async function tendStack(site, key, prs) {
  const none = { lowest: null, tapped: false };
  const { itemFile, item: before } = await loadToChange(site, key);
  if (before.lane === 'done') return none;
  const repo = boardRepoOf(site, itemFile);
  const views = new Map(prs.filter((p) => p.repo === repo).map((p) => [p.pr, p.view]));
  const known = storedPRs(before).filter((p) => p.merged_at).map((p) => p.number);
  const merged = before.stack.prs.filter((p) => !known.includes(p.number) && views.get(p.number)?.state === 'MERGED').map((p) => ({ repo, number: p.number, at: views.get(p.number).mergedAt, head: views.get(p.number).headRefOid, onto: views.get(p.number).baseRefName }));
  if (merged.length) await mergedInStack(site, key, merged, repo);
  const card = await shownCard(site, key);
  if (card.merging || card.waitsOn === 'checking' || (card.agents ?? []).some((a) => a.started && !a.done && !beside(a))) return none;
  /** @type {{item: any}} */
  const { item } = await loadToChange(site, key);
  const { base } = item.stack;
  const { repo: dir } = builderRepo(site, { id: parseKey(key).id });
  const mergedAs = (number) => item.prs.find((p) => p.number === number && p.merged_at);
  const mergedHead = (number) => mergedAs(number)?.head;
  const open = item.stack.prs.filter((p) => !mergedHead(p.number) && views.get(p.number)?.state === 'OPEN').map((entry) => ({ entry, view: views.get(entry.number) }));
  const [lowest] = open;
  if (!lowest) return none;
  const tapped = Boolean(item.stack.tap) && await tapStands(site, key, repo, item, open);
  await sayDropped(site, key, repo, item, lowest, card.reviewers.length > 0);

  // What no step here can bring in order opens the orchestrator's wait on the PR it holds back (pr-waits.mjs), if one is open.
  const holds = async (from, said) => {
    const next = open.find(({ entry }) => item.stack.prs.indexOf(entry) >= from);
    if (next) await keepRefusal(site, key, { repo, pr: next.entry.number, head: next.view.headRefOid, why: 'merge', said });
    return { lowest: next === lowest ? null : lowest.entry.number, tapped };
  };
  let moved = false;
  // The PR under the one at hand, and its newest commit; was, the one it had before this check moved it.
  let under = null;
  for (const [n, entry] of item.stack.prs.entries()) {
    const { number, branch } = entry;
    if (entry.away) continue;
    if (mergedHead(number)) { under = { number, merged: mergedHead(number), at: mergedAs(number).merged_at }; continue; }
    const view = views.get(number);
    // One closed, or unread, holds every PR above it.
    if (view?.state === 'CLOSED') return holds(n, `#${number} under it was closed without merging, so reopen that one, or take its change out of this one and merge by hand`);
    if (view?.state !== 'OPEN') return { lowest: moved || item.stack.prs.indexOf(lowest.entry) > n ? null : lowest.entry.number, tapped };
    const at = { site, key, dir, repo, item, entry, view };
    const now = { on: entry.on, on_base: entry.on_base };
    let head = view.headRefOid;
    if (under?.merged && !entry.on_base) {
      const tip = await tipWith(dir, { repo, number: under.number, base });
      if (!tip) return Date.now() - Date.parse(under.at) < LANDS_WITHIN ? { lowest: null, tapped } : holds(n, `#${under.number} under it reads merged, but ${base} doesn't hold it`);
      if (view.baseRefName !== base) {
        const aimed = await gh(['pr', 'edit', String(number), '--repo', repo, '--base', base]);
        if (aimed.status !== 0) throw new Error(`gh pr edit ${number} failed: ${ghFailure(aimed).reason}`);
      }
      head = await takeIn(at, { of: `#${under.number}`, name: base, make: async () => {
        await haveCommit(dir, under.number, under.merged);
        return joined(dir, { base, tip, head: under.merged });
      } });
      now.on_base = true;
      moved = true;
    } else if (entry.on_base && (entry.conflict || view.mergeable === 'CONFLICTING')) {
      const tip = await fetchBranch(dir, base);
      head = await takeIn(at, { of: entry.conflict?.of ?? tip, name: base, make: async () => tip });
      moved ||= head !== view.headRefOid;
    } else if (under && !under.merged && under.head !== entry.on) {
      // What the board itself brought the lower PR up to date with reaches this one once that PR merges. Anything else is
      // a change to it, which goes up now.
      const { number: below, head: onto, branch: name } = under;
      const level = { ...item, pr_updates: item.pr_updates?.filter((u) => !u.fix) };
      if (under.was !== entry.on && await boardsOwnSince(level, { repo, number: below }, entry.on, onto) === null) head = await takeIn(at, { of: onto, name, fix: true, make: async () => { await fetchBranch(dir, name); return onto; } });
      now.on = onto;
    }
    // The run that merges a conflict by hand pushes, and the PRs above wait for it.
    if (head === null) { moved ||= number === lowest.entry.number; break; }
    await editItem(site, key, (kept) => {
      const mine = kept.stack.prs.find((p) => p.number === number);
      if (now.on) mine.on = now.on;
      if (now.on_base) mine.on_base = true;
      delete mine.conflict;
    });
    under = { number, branch, head, was: under?.merged ? view.headRefOid : undefined };
  }
  return { lowest: moved ? null : lowest.entry.number, tapped };
}
