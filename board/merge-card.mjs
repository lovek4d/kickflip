// A card's merge: the hub's auto-merge (hub/github.mjs) and `board.mjs merge` (hand-merge.mjs) run mergeCard, and the
// owner's Merge tap tapPRMerge, whose merge the board server (taps.mjs) runs after it answers.
import { ghFailure } from '../shared/failure.mjs';
import { gh, limitWords } from '../shared/gh.mjs';
import { squashBody, subjectFault, withTicket } from './commit-message.mjs';
import { PR_STATE } from './domain.mjs';
import { blockSaid } from './block-words.mjs';
import { spoken } from '../shared/refs.mjs';
import { mergeAnywayOf, mergeBlockers } from './merge-wait.mjs';
import { fetchPR, reportOf } from '../hub/pr-report.mjs';
import { allLanded, cardPRs, hasPR, inTurn, missedBy, prNames } from '../shared/card-prs.mjs';
import { mergedInStack, stackWait } from './stack.mjs';
import { pickedReviewers, readReviewerList } from '../shared/reviewer-list.mjs';
import { reviewersOn } from './review.mjs';
import { processStarts } from '../hub/live.mjs';
import { editItem } from './edit-item.mjs';
import { doneAsked, heldNote } from './done-ask.mjs';
import { liftAsk } from './done-lift.mjs';
import { boardConfig, itemSources, readJSON } from './files.mjs';
import { boardRepoOf } from './settings.mjs';
import { ownerWords } from './owner-words.mjs';
import { boardsOwnSince } from './after-approval.mjs';
import { BoardError, fail, needSite, text } from './checks.mjs';
import { appendCommand, appendMessage, appendStatus, commitRefs, loadToChange, prsInputs, readThreadLog, shownCard, threadFile } from './cards.mjs';
import { closeCard } from './close.mjs';
import { mergedBefore } from './close-cause.mjs';

// The reasons a merge leaves to the owner's judgment, in the owner's words on a tap's refusal.
const AFTER_APPROVAL = 'commits after the approval';
const MANUAL_STEPS = 'manual steps';
// A merge the card or its PRs hold back, which the hub's auto-merge leaves to the session and reports as no fault. told,
// here and on a failure, says a tapped merge's thread line has the reason (tapPRMerge). refused, on either, is the PR
// that stays unmerged until someone acts, {repo, pr, head, said}, which the hub's auto-merge keeps on the card.
/** @param {string} why @param {object} [refused] */
const notMerged = (why, refused) => { throw Object.assign(new BoardError(`Not merged: ${why}.`), { notMerged: true, told: true, refused }); };
const refusalOf = (p, said) => ({ repo: p.repo, pr: p.number, head: p.view.headRefOid, said });
// The PRs of prs GitHub merged, each with its time and the commit it merged at, states being GitHub's view of each.
const mergedOf = (prs, states) => prs.map((p, i) => ({ ...p, at: states[i].mergedAt, head: states[i].headRefOid, onto: states[i].baseRefName })).filter((_, i) => states[i].state === 'MERGED');
// The newest commit of each open PR of prs, [{number, view}], by its number.
const headsOf = (prs) => Object.fromEntries(prs.filter((p) => p.view.state === 'OPEN').map((p) => [p.number, p.view.headRefOid]));

// ---- One merge at a time ----
// docs/adr/2026-12-22-1403-a-merge-runs-in-the-background-and-its-task-says-so.md
// The card's stored merging, {at, pid}, is there while process pid merges its PRs. Its set and its check are one edit, so
// of two merges started at once one is refused.

// Refuses a merge of a card with no PR to merge, one that is done or blocked, or, without the owner's tap, one that had no
// Start (go-ahead.mjs).
async function checkMergeable(site, key, tapped) {
  needSite(site);
  const { itemFile, item } = await loadToChange(site, key);
  if (!hasPR(item)) fail(`${key} has no PR`);
  const card = await shownCard(site, key);
  if (card.lane === 'done') fail(`${key} is done`);
  if (!tapped && !item.stack?.tap && !item.go_ahead) notMerged(`${key} had no Start, so its merge is the owner's, from its Merge button`);
  if (!tapped && doneAsked(item)) notMerged(heldNote(key));
  // A reopened task's merged PRs are an earlier round's, and a merge of them alone would close it.
  if (card.reopened && card.prs.every((p) => p.status === PR_STATE.merged)) fail(`${key} has no open PR`);
  // docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md: auto-merge's refusal too.
  const blocked = blockSaid(card);
  if (blocked) {
    if (tapped) await appendStatus(site, key, 'merge-blocked', { blocked });
    notMerged(`blocked ${spoken(blocked)}`);
  }
  if (!cardPRs(item, boardRepoOf(site, itemFile)).length) fail(`${key} has no repo`);
}
const claimMerge = (site, key, { tapped = false } = {}) => editItem(site, key, (item) => {
  if (item.merging) throw Object.assign(new BoardError(`${key} is already merging. Its thread will say how that ends.`), { notMerged: true, merging: true });
  item.merging = { at: new Date().toISOString(), pid: process.pid, ...(tapped ? { tapped } : {}) };
});
// → whether the card was merging
const endMerge = (site, key) => editItem(site, key, (item) => {
  const was = Boolean(item.merging);
  delete item.merging;
  return was;
});

// Merges the card's PRs (runMerge) and answers once they are merged, or throws why not.
/** @param {string} site @param {string} key @param {{afterApproval?: string, confirmed?: string}} [opts] */
export async function mergeCard(site, key, opts) {
  await checkMergeable(site, key, false);
  await claimMerge(site, key);
  try { return await runMerge(site, key, opts); } finally { await endMerge(site, key); }
}

// The owner's Merge tap: the card reads merging and its "Merge requested" line, with sendId, is written, or it throws why
// there is nothing to merge, a refusal with status 409, which the page's outbox drops
// (docs/adr/2026-11-28-0128-a-check-is-its-newest-run.md). → a function that merges, its outcome a thread line, and never
// rejects, or null when another tap's merge runs, as the first one stands. A failure with no line of its own leaves the
// merge to settleMerges, as GitHub may have merged by then.
/** @param {string} site @param {string} key @param {{anyway?: boolean, sendId?: string}} [opts] */
export async function tapPRMerge(site, key, { anyway, sendId } = {}) {
  try {
    await checkMergeable(site, key, true);
    await claimMerge(site, key, { tapped: true });
  } catch (e) {
    if (e.merging) return null;
    throw e instanceof BoardError ? Object.assign(e, { status: 409 }) : e;
  }
  try {
    await appendCommand(site, key, { who: 'love', command: 'merge', sendId });
    await liftAsk(site, key);
  } catch (e) {
    await endMerge(site, key);
    throw e;
  }
  const run = async () => {
    try { await runMerge(site, key, { tapped: true, anyway }); } catch (e) {
      // With no answer from GitHub it may still be merging, so the wait for it starts now.
      if (!e.told) return editItem(site, key, (item) => { if (item.merging) item.merging = { at: new Date().toISOString(), tapped: true, ...(e.unanswered ? {} : { failed: e.message }) }; });
    }
    await endMerge(site, key);
  };
  return () => run().catch((e) => console.error(`Merge of ${key} failed:`, e.message));
}

// How long GitHub may still finish a merge, from its start with its process gone, past gh pr merge's own time limit, or
// from when gh ended with no answer.
const MAY_STILL_MERGE = 3 * 60_000;
// Whether process pid, which began a merge, or a marking ready (ready-tap.mjs), at at, still runs. A pid is reused, so
// one whose process started after that is another's; no answer from ps counts as running.
/** @param {{at: string, pid?: number}} work */
export async function stillRuns({ at, pid }) {
  if (!pid) return false;
  const starts = await processStarts([pid]);
  return starts === null || (starts.has(pid) && starts.get(pid) <= Date.parse(at));
}
// Ends each merge of the board at site whose process is gone, by GitHub's own state: its PRs merged records the card
// merged, else its line says why not, once GitHub can't still be merging. One GitHub gives no answer for waits for the
// next pass.
/** @param {string} site @param {Date} now */
export async function settleMerges(site, now) {
  for (const { slug, file } of await itemSources(site)) {
    const { items = [] } = await readJSON(file, {});
    for (const item of items.filter((it) => it.merging)) {
      if (await stillRuns(item.merging)) continue;
      const key = `${slug}/${item.id}`;
      await settleMerge(site, key, now).catch((e) => console.error(`Merge of ${key} not settled:`, e.message));
    }
  }
}
async function settleMerge(site, key, now) {
  const { itemFile, item } = await loadToChange(site, key);
  // The hub's GitHub check recorded its merge.
  if (item.lane === 'done') return endMerge(site, key);
  const repo = boardRepoOf(site, itemFile);
  const prs = cardPRs(item, repo);
  let states;
  try { states = (await Promise.all(prs.map((p) => fetchPR({ repo: p.repo, pr: p.number, since: undefined, comments: false })))).map(({ view }) => view); } catch { return; }
  const missed = missedBy(item, prs.map((p, i) => ({ ...states[i], number: p.number })));
  if (allLanded(states) && !missed) {
    if (await endMerge(site, key)) await closeCard(site, key, 'merge', { merged: mergedOf(prs, states) });
    return;
  }
  const { at, failed, tapped } = item.merging ?? {};
  // A stack's merge is of its lowest open PR alone.
  const merged = item.stack ? mergedOf(prs, states).filter((p) => !p.merged_at) : [];
  if (merged.length) {
    if (await endMerge(site, key)) await mergedInStack(site, key, merged, repo, tapped ? headsOf(prs.map((p, i) => ({ ...p, view: states[i] }))) : undefined);
    return;
  }
  if (!failed && now.getTime() - Date.parse(at) < MAY_STILL_MERGE) return;
  const open = prs.filter((_, i) => states[i].state === 'OPEN');
  const why = failed ?? `the merge stopped before GitHub merged ${prs.length > 1 ? prNames(open, repo) : 'it'}`;
  if (await endMerge(site, key)) await appendStatus(site, key, 'merge-refused', { why });
}

// docs/adr/2026-11-03-0003-the-board-records-what-it-knows-and-commands-make-the-rule-calls.md
// Merges the card's PRs with gh --squash, in the card's order, once GitHub reads every open one approved, green and
// CLEAN (merge-wait.mjs mergeBlockers, the test the Merge button uses), then records the card merged
// (docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md). A PR already merged or closed is left as it is. A
// stack's lowest open PR merges alone, and the card stays open until its last one has. It refuses
// commits after the newest approval unless afterApproval says why they're trivial, and a card with manual steps unless
// confirmed names the owner's message, by its event id, saying they are done. A refusal names every reason, each after its PR's name on a card with several, and also
// goes in the card's thread when tapped, the owner's Merge tap.
// docs/adr/2026-12-10-1210-a-refused-merge-tap-offers-merge-anyway-for-the-owners-judgment.md: a tap refused only for
// commits after the approval or manual steps marks its line with the open PRs' heads, which offers Merge anyway; that
// tap (anyway) merges past those two, and a line says what the owner merged past. Every other reason still refuses it.
/** @param {string} site @param {string} key @param {{afterApproval?: string, confirmed?: string, tapped?: boolean, anyway?: boolean}} [opts] */
async function runMerge(site, key, { afterApproval, confirmed, tapped, anyway } = {}) {
  const { itemFile, item } = await loadToChange(site, key);
  const repo = boardRepoOf(site, itemFile);
  const prs = cardPRs(item, repo);
  const now = new Date().toISOString();
  // docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md: GitHub's limit refusing a read or the merge
  // goes in the card's thread with its reset.
  const limited = (until) => appendStatus(site, key, 'gh-limited', { what: 'Not merged', words: limitWords(until) });
  // A failure after the tap's "Merge requested" line says why in the thread, as the tap was answered before the merge
  // began; one GitHub's limit refused has its line already.
  /** @param {string} why @param {{limited?: string, whole?: string, refused?: object}} [error] */
  const failed = async (why, { limited: until, whole, refused } = {}) => {
    if (until) await limited(until);
    else if (tapped) await appendStatus(site, key, 'merge-refused', { why, whole });
    throw Object.assign(new BoardError(why), { told: true, refused });
  };
  // command, a gh call, failed with answer; merging the PR it was to merge, which GitHub refused when it answered.
  /** @param {string} command @param {any} answer @param {{merging?: any, after?: string}} [of] */
  const failedAt = (command, answer, { merging, after = '' } = {}) => {
    const { reason, whole } = ghFailure(answer);
    const why = `${command} failed: ${reason}${after}`;
    return failed(why, { limited: answer.limited, whole, refused: merging && !answer.limited && !answer.unanswered ? refusalOf(merging, why) : undefined });
  };
  let fetched;
  try { fetched = await Promise.all(prs.map((p) => fetchPR({ repo: p.repo, pr: p.number, since: undefined, comments: false }))); } catch (e) {
    await failed(e.message, e);
  }
  const states = fetched.map(({ view }) => view);
  const missed = missedBy(item, prs.map((p, i) => ({ ...states[i], number: p.number })));
  if (missed && allLanded(states)) await failed(`${prNames([missed], repo)} merged into ${missed.baseRefName}, not ${item.stack.base}, which lacks its change`);
  if (allLanded(states)) {
    const merged = mergedOf(prs, states);
    if (!tapped && mergedBefore(item, merged)) notMerged(`${prNames(merged, repo)} merged before ${key} was given it, so the task closes on the owner's Done`);
    return closeCard(site, key, 'merge', { merged, closing: ['already-merged', prsInputs(merged, repo)] });
  }
  // Of a stack only the lowest open PR merges, and an earlier Merge tap of the owner's covers the rest (carried).
  const all = prs.map((p, i) => ({ ...p, ...fetched[i], state: states[i].state }));
  const open = inTurn(all).filter((p) => p.state === 'OPEN');
  const above = all.filter((p) => p.state === 'OPEN' && !open.includes(p));
  const carried = Boolean(item.stack?.tap);
  // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md: a card no reviewer is on merges with no approval.
  const list = readReviewerList();
  const { reviewers, lastReviewerOff } = reviewersOn(item, pickedReviewers(await boardConfig(site), list), list);
  if (lastReviewerOff && !tapped && !carried) notMerged(`${key}'s last reviewer was removed, so its merge is the owner's, from its Merge button`);
  const needsApproval = reviewers.length > 0;
  // Every reason in order, and those of them left to the owner's judgment.
  const reasons = [], judged = [];
  const owners = (reason, cli) => { reasons.push(tapped ? reason : `${reason}: ${cli}`); judged.push(reason); };
  const named = (p, r) => (prs.length > 1 ? `${prNames([p], repo)} ${r}` : r);
  let after = null;
  // docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md: the board's rebase-only pushes
  // and branch updates after the approval are trivial, and the merge says so.
  const trivial = new Set();
  for (const p of open) {
    const { view, reviews } = p;
    const waits = p.stacked && stackWait(item, p.number);
    if (waits) reasons.push(named(p, waits));
    const { failing, pending } = reportOf(p, { pr: p.number, since: now, me: null });
    reasons.push(...mergeBlockers({ ...view, checks: { state: failing.length ? 'fail' : pending ? 'pending' : 'pass', failing, pending } }, { needsApproval }).map((r) => named(p, r)));
    const approved = reviews.filter((r) => r.state === 'APPROVED').sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at))).at(-1)?.commit_id;
    let later = Boolean(approved && view.headRefOid && approved !== view.headRefOid);
    if (later && afterApproval === undefined) {
      const did = await boardsOwnSince(item, p, approved, view.headRefOid).catch((e) => failed(e.message, e));
      if (did) { later = false; trivial.add(did); }
    }
    if (later) after ??= p;
    if (later && afterApproval === undefined) owners(named(p, AFTER_APPROVAL), `pass --after-approval "<why they are trivial>" when they are, else pr rereview ${key} asks the approver to look again`);
  }
  if (!open.length) reasons.push(prs.length > 1 ? 'every PR is closed' : 'PR is closed');
  if (afterApproval !== undefined && !after) fail('--after-approval: no commit came after the approval; drop it');
  const steps = item.manual_steps?.length ? (confirmed === undefined ? null : await ownerWords(site, confirmed, '--confirmed')) : undefined;
  if (confirmed !== undefined && steps === undefined) fail(`--confirmed: ${key} has no manual steps; drop it`);
  if (steps === null && !carried) owners(MANUAL_STEPS, 'merge only on the owner\'s word, with --confirmed <their message\'s event id>');
  const hard = reasons.length > judged.length;
  // Merge anyway holds only for the heads its refusal named, as the card reads it: a page drawn before a push still
  // sends anyway, and its tap refuses as a plain Merge.
  const offered = anyway && !hard && judged.length > 0 && mergeAnywayOf(await readThreadLog(threadFile(site, key)), open.map((p) => p.view)) !== null;
  if (hard || (judged.length && !offered)) {
    if (tapped) await appendStatus(site, key, 'merge-refused', { why: reasons.join('; ') }, hard ? {} : { anyway: open.map((p) => p.view.headRefOid) });
    const why = reasons.join('; ');
    notMerged(why, !hard && after ? refusalOf(after, why) : undefined);
  }
  // docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md: the squash commit is the
  // PR's title, ending " (<ticket>)" with the card's ticket and not GitHub's " (#<PR>)"
  // (docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md), over its body
  // and the card's trailers. docs/adr/2026-11-12-0800-a-cards-title-is-its-pr-title.md: every PR's title is a
  // Conventional subject before any merges.
  const sources = [];
  for (const p of open) {
    const viewed = await gh(['pr', 'view', String(p.number), '--repo', p.repo, '--json', 'title,body,commits']);
    if (viewed.status !== 0) await failedAt(`gh pr view ${prNames([p], repo)}`, viewed);
    const source = JSON.parse(viewed.stdout);
    const fault = subjectFault(source.title);
    if (fault) {
      const why = `PR ${prNames([p], repo)}'s title "${source.title}" ${fault}; retitle it with gh pr edit ${p.number} --repo ${p.repo} --title "<type>(<scope>): <summary>" and merge again`;
      await failed(why, { refused: refusalOf(p, why) });
    }
    sources.push(source);
  }
  const done = [];
  const { ticket, refs } = await commitRefs(site, key);
  for (const [n, p] of open.entries()) {
    const { title, body, commits } = sources[n];
    const message = ['--subject', withTicket(title, ticket), '--body', squashBody(refs, body, commits)];
    const merged = await gh(['pr', 'merge', String(p.number), '--repo', p.repo, '--squash', ...message], { timeout: 120_000 });
    if (tapped && merged.unanswered) throw Object.assign(new Error(`gh pr merge ${prNames([p], repo)} ended with no answer from GitHub`), { unanswered: true });
    if (merged.status !== 0) await failedAt(`gh pr merge ${prNames([p], repo)}`, merged, { merging: p, after: done.length ? ` (merged ${prNames(done, repo)} before it)` : '' });
    done.push({ ...p, head: p.view.headRefOid });
  }
  // The merge is the board's status line, then the owner's words on the manual steps and what a Merge anyway tap merged
  // past, and the orchestrator's words on it, when it gave any, its message after.
  const said = [afterApproval !== undefined && `After the approval: ${text(afterApproval, '--after-approval')}`,
    trivial.size > 0 && `After the approval: only the board's ${[...trivial].join(' and ')}.`].filter(Boolean);
  const earlier = item.stack ? mergedOf(prs, states) : [];
  const set = above.length ? { lines: [] } : await closeCard(site, key, 'merge', { merged: [...earlier, ...done] });
  if (above.length) await mergedInStack(site, key, [...earlier.filter((p) => !p.merged_at), ...done], repo, tapped ? headsOf(above) : undefined);
  if (steps) await appendStatus(site, key, 'steps-words', { words: steps });
  if (judged.length) await appendStatus(site, key, 'merged-anyway', { why: judged.join('; ') });
  if (said.length) await appendMessage(site, key, { text: said.join(' ') });
  return set;
}
