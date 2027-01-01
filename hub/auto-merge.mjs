// Auto merge, run on each of the hub's GitHub checks (github.mjs) for a board that has it on
// ([The merge tap and auto-merge run in code](../docs/adr/2026-11-04-2045-the-merge-tap-and-auto-merge-run-in-code.md),
// [Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md)).
import { appendRecord, loadToChange, shownCard } from '../board/cards.mjs';
import { blockWordsOf } from '../board/block-words.mjs';
import { editItem } from '../board/edit-item.mjs';
import { mergeCard } from '../board/merge-card.mjs';
import { reviewed } from '../board/merge-wait.mjs';
import { keepRefusal, refusalAt } from '../board/pr-refused.mjs';
import { tendStack } from '../board/stack-tend.mjs';
import { checksPassed, updateBranch } from './pr-report.mjs';

// How long a PR has to have stood as it is, since the first check that read it so, before no failing check counts as
// passing: GitHub lists a push's checks, or those of a PR just marked ready, some seconds after it.
const SETTLES_MS = 45_000;
const standsAs = (view) => `${view.headRefOid}${view.isDraft ? ' draft' : ''}`;
// What the check at at keeps on a PR, before what the last one kept: its head and whether it is a draft, and since when.
export const seenAs = (before, view, at) => (before?.as === standsAs(view) ? before : { as: standsAs(view), at });
const settled = (seen, view) => seen?.as === standsAs(view) && Date.now() - Date.parse(seen.at) >= SETTLES_MS;

// The merge states auto merge acts on: GitHub would merge it, its branch is behind its base, or the base's rules hold it.
const ACTS_ON = ['CLEAN', 'BEHIND', 'BLOCKED'];

// Takes card key of board a step on once every open PR of it could merge by the Merge button's test (merge-wait.mjs
// reviewed): merges them, or has GitHub bring each that is behind up to date first. prs is every PR on the card,
// [{repo, pr, view, seen}], view GitHub's or null when it didn't answer, seen what an earlier check kept of it
// (seenAs). A task with no Start, with manual steps or whose last reviewer was removed is the owner's to merge, a block or an ask for Done holds it, and
// one a builder works on waits for its push. What GitHub or the merge refuses stays on the card for the orchestrator (pr-refused.mjs), and isn't
// tried again until the PR changes; a failure of the call itself goes in failed.
// carried: the PR is a stack's next, and the owner's Merge of an earlier one covers it, so it needs no Auto merge, Start or
// reviewer left on, and its manual steps were theirs to merge past.
export async function autoMerge(board, key, prs, failed, carried = false) {
  if (!prs.every((p) => p.view)) return;
  const open = prs.filter((p) => p.view.state === 'OPEN');
  if (!open.length || !open.every(({ view, seen }) => !view.isDraft && ACTS_ON.includes(view.mergeStateStatus) && reviewed(view, false) && checksPassed(view.statusCheckRollup) && settled(seen, view))) return;
  const card = await shownCard(board.dir, key);
  if (!carried && (!card.goAhead || card.lastReviewerOff || card.manualSteps.length)) return;
  if (card.merging || card.doneAsked || blockWordsOf(card) || ['builder', 'checking'].includes(card.waitsOn)) return;
  const needsApproval = card.reviewers.length > 0;
  if (!open.every((p) => reviewed(p.view, needsApproval))) return;
  const { item } = await loadToChange(board.dir, key);
  const on = (state) => open.filter((p) => p.view.mergeStateStatus === state);
  const why = carried ? 'Your Merge covers the whole stack' : 'Auto merge is on';
  for (const p of on('BEHIND')) await bringUp(board, key, item, p, why, failed);
  for (const p of on('BLOCKED')) await keepRefusal(board.dir, key, { repo: p.repo, pr: p.pr, head: p.view.headRefOid, why: 'merge', state: 'BLOCKED', said: `GitHub's rules for ${p.view.baseRefName} hold it back` });
  if (on('CLEAN').length === open.length) await merge(board, key, item, open, { why, needsApproval }, failed);
}

// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
// The PRs of card key auto merge may take on now, prs for a card with no stack. A stack is brought up to date first
// (board/stack-tend.mjs), on every board, and its lowest open PR is the only one, unless this check moved it.
// → {prs, carried: autoMerge's}
export async function stackTurn(board, key, prs, failed) {
  const [slug, id] = key.split('/');
  const stack = board.files.find((f) => f.slug === slug)?.itemFile.items.find((it) => it.id === id)?.stack;
  if (!stack) return { prs, carried: false };
  try {
    const { lowest, tapped } = await tendStack(board.dir, key, prs);
    return { prs: lowest === null ? [] : prs.filter((p) => p.pr === lowest || !stack.prs.some((s) => s.number === p.pr)), carried: tapped };
  } catch (err) {
    failed.push(`${board.route}: could not bring ${key}'s stack up to date (${err.message})`);
    return { prs: [], carried: false };
  }
}

async function merge(board, key, item, open, { why, needsApproval }, failed) {
  const refused = open.some((p) => refusalAt(item, { repo: p.repo, pr: p.pr, head: p.view.headRefOid, why: 'merge' })?.read === p.view.updatedAt);
  if (refused) return;
  const [{ repo, pr, view }] = open;
  const entry = { call: 'auto-merge', reason: `${why} and PR #${pr} is ${needsApproval ? 'approved, green and clean' : 'green and clean, with no reviewer on the task'}.`, inputs: { repo, pr, reviewDecision: view.reviewDecision, mergeStateStatus: view.mergeStateStatus, checks: 'passed' } };
  try {
    await mergeCard(board.dir, key);
    await appendRecord(board.dir, key, { ...entry, result: 'merged' });
  } catch (err) {
    await appendRecord(board.dir, key, { ...entry, result: 'not merged', reason: `${entry.reason} ${err.message}` });
    if (err.refused) await keepRefusal(board.dir, key, { ...err.refused, why: 'merge', read: open.find((p) => p.repo === err.refused.repo && p.pr === err.refused.pr).view.updatedAt });
    if (!err.notMerged) failed.push(`${board.route}: could not merge ${key} (${err.message})`);
  }
}

// Has GitHub bring PR p's branch up to date with its base, once for each tip of the base on the head it has. The card
// keeps it, so the merge commit that makes is no commit after the approval (after-approval.mjs).
async function bringUp(board, key, item, { repo, pr, view }, why, failed) {
  const { headRefOid: head, baseTip: base, baseRefName: onto } = view;
  const asked = item.pr_updates?.some((u) => u.repo === repo && u.pr === pr && u.from === head && u.base === base);
  if (asked || refusalAt(item, { repo, pr, head, why: 'update' })?.base === base) return;
  const entry = { call: 'auto-update', reason: `${why} and PR #${pr} is behind ${onto}.`, inputs: { repo, pr, head, base } };
  try { await updateBranch({ repo, pr, head }); }
  catch (err) {
    await appendRecord(board.dir, key, { ...entry, result: 'not updated', reason: `${entry.reason} ${err.message}` });
    if (err.refused) await keepRefusal(board.dir, key, { repo, pr, head, why: 'update', state: 'BEHIND', said: err.message, base, onto });
    else failed.push(`${board.route}: could not update ${key}'s PR #${pr} (${err.message})`);
    return;
  }
  await editItem(board.dir, key, (kept) => { kept.pr_updates = [...(kept.pr_updates ?? []), { repo, pr, from: head, base, onto, at: new Date().toISOString() }]; });
  await appendRecord(board.dir, key, { ...entry, result: 'updated' });
}
