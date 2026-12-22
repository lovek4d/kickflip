// A card's merge: the owner's Merge tap (server.mjs), the hub's auto-merge (hub/github.mjs) and `board.mjs merge`
// (hand-merge.mjs) all run mergeCard.
import { gh, limitWords } from '../shared/gh.mjs';
import { squashBody, subjectFault, withTicket } from './commit-message.mjs';
import { blockWordsOf } from './domain.mjs';
import { mergeAnywayOf, mergeBlockers } from './merge-wait.mjs';
import { fetchPR, reportOf } from '../hub/pr-report.mjs';
import { allLanded, cardPRs, hasPR, prNames } from '../shared/card-prs.mjs';
import { pickedReviewers, readReviewerList } from '../shared/reviewer-list.mjs';
import { reviewersOn } from './review.mjs';
import { boardConfig } from './files.mjs';
import { boardRepoOf } from './settings.mjs';
import { ownerWords } from './owner-words.mjs';
import { onlyRebased } from './runs.mjs';
import { BoardError, fail, needSite, text } from './checks.mjs';
import { appendMessage, appendStatus, commitRefs, loadItem, prsInputs, readThreadLog, setItem, shownCard, threadFile } from './cards.mjs';

// The reasons a merge leaves to the owner's judgment, in the owner's words on a tap's refusal.
const AFTER_APPROVAL = 'commits after the approval';
const MANUAL_STEPS = 'manual steps';
// A merge the card or its PRs hold back, which the hub's auto-merge leaves to the session and reports as no fault.
const notMerged = (why) => { throw Object.assign(new BoardError(`Not merged: ${why}.`), { notMerged: true }); };

// docs/adr/2026-11-03-0003-the-board-records-what-it-knows-and-commands-make-the-rule-calls.md
// Merges the card's PRs with gh --squash, in the card's order, once GitHub reads every open one approved, green and
// CLEAN (merge-wait.mjs mergeBlockers, the test the Merge button uses), then records the card merged
// (docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md). A PR already merged or closed is left as it is. It refuses
// commits after the newest approval unless afterApproval says why they're trivial, and a card with manual steps unless
// confirmed names the owner's message, by its event id, saying they are done. A refusal names every reason, each after its PR's name on a card with several, and also
// goes in the card's thread when tapped, the owner's Merge tap.
// docs/adr/2026-12-10-1210-a-refused-merge-tap-offers-merge-anyway-for-the-owners-judgment.md: a tap refused only for
// commits after the approval or manual steps marks its line with the open PRs' heads, which offers Merge anyway; that
// tap (anyway) merges past those two, and a line says what the owner merged past. Every other reason still refuses it.
/** @param {string} site @param {string} key @param {{afterApproval?: string, confirmed?: string, tapped?: boolean, anyway?: boolean}} [opts] */
export async function mergeCard(site, key, { afterApproval, confirmed, tapped, anyway } = {}) {
  needSite(site);
  const { itemFile, item } = await loadItem(site, key);
  if (!hasPR(item)) fail(`${key} has no PR`);
  const card = await shownCard(site, key);
  if (card.finished) fail(`${key} is done`);
  // docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md: auto-merge's refusal too.
  const blocked = blockWordsOf(card);
  if (blocked) {
    if (tapped) await appendStatus(site, key, 'merge-blocked', { blocked });
    notMerged(`blocked ${blocked}`);
  }
  const repo = boardRepoOf(site, itemFile);
  const prs = cardPRs(item, repo);
  if (!prs.length) fail(`${key} has no repo`);
  const now = new Date().toISOString();
  // docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md: GitHub's limit refusing a read or the merge
  // goes in the card's thread with its reset.
  const limited = (until) => appendStatus(site, key, 'gh-limited', { what: 'Not merged', words: limitWords(until) });
  // A failure after the tap's "Merge requested" line says why in the thread, as the page may have stopped waiting for
  // the answer; one GitHub's limit refused has its line already.
  const failed = async (why, until) => {
    if (until) await limited(until);
    else if (tapped) await appendStatus(site, key, 'merge-refused', { why });
    fail(why);
  };
  let fetched;
  try { fetched = await Promise.all(prs.map((p) => fetchPR({ repo: p.repo, pr: p.number, since: undefined, comments: false }))); } catch (e) {
    await failed(e.message, e.limited);
  }
  const states = fetched.map(({ view }) => view);
  if (allLanded(states)) {
    const merged = prs.map((p, i) => ({ ...p, at: states[i].mergedAt })).filter((_, i) => states[i].state === 'MERGED');
    return setItem(site, key, { merged, closing: ['already-merged', prsInputs(merged, repo)] });
  }
  const open = prs.map((p, i) => ({ ...p, ...fetched[i] })).filter(({ view }) => view.state === 'OPEN');
  // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md: a card no reviewer is on merges with no approval.
  const list = readReviewerList();
  const needsApproval = reviewersOn(item, pickedReviewers(await boardConfig(site), list), list).reviewers.length > 0;
  // Every reason in order, and those of them left to the owner's judgment.
  const reasons = [], judged = [];
  const owners = (reason, cli) => { reasons.push(tapped ? reason : `${reason}: ${cli}`); judged.push(reason); };
  const named = (p, r) => (prs.length > 1 ? `${prNames([p], repo)} ${r}` : r);
  let after = false;
  // docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md: the board's rebase-only pushes
  // after the approval are trivial, and the merge says so.
  let rebasedOnly = false;
  for (const p of open) {
    const { view, reviews } = p;
    const { failing, pending } = reportOf(p, { pr: p.number, since: now, me: null });
    reasons.push(...mergeBlockers({ ...view, checks: { state: failing.length ? 'fail' : pending ? 'pending' : 'pass', failing, pending } }, { needsApproval }).map((r) => named(p, r)));
    const approved = reviews.filter((r) => r.state === 'APPROVED').sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at))).at(-1)?.commit_id;
    let later = Boolean(approved && view.headRefOid && approved !== view.headRefOid);
    if (later && afterApproval === undefined && onlyRebased(item, approved, view.headRefOid)) { later = false; rebasedOnly = true; }
    after ||= later;
    if (later && afterApproval === undefined) owners(named(p, AFTER_APPROVAL), `pass --after-approval "<why they are trivial>" when they are, else pr rereview ${key} asks the approver to look again`);
  }
  if (!open.length) reasons.push(prs.length > 1 ? 'every PR is closed' : 'PR is closed');
  if (afterApproval !== undefined && !after) fail('--after-approval: no commit came after the approval; drop it');
  const steps = item.manual_steps?.length ? (confirmed === undefined ? null : await ownerWords(site, confirmed, '--confirmed')) : undefined;
  if (confirmed !== undefined && steps === undefined) fail(`--confirmed: ${key} has no manual steps; drop it`);
  if (steps === null) owners(MANUAL_STEPS, 'merge only on the owner\'s word, with --confirmed <their message\'s event id>');
  const hard = reasons.length > judged.length;
  // Merge anyway holds only for the heads its refusal named, as the card reads it: a page drawn before a push still
  // sends anyway, and its tap refuses as a plain Merge.
  const offered = anyway && !hard && judged.length > 0 && mergeAnywayOf(await readThreadLog(threadFile(site, key)), open.map((p) => p.view)) !== null;
  if (hard || (judged.length && !offered)) {
    if (tapped) await appendStatus(site, key, 'merge-refused', { why: reasons.join('; ') }, hard ? {} : { anyway: open.map((p) => p.view.headRefOid) });
    notMerged(reasons.join('; '));
  }
  // docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md: the squash commit is the
  // PR's title, ending " (<ticket>)" with the card's ticket and not GitHub's " (#<PR>)"
  // (docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md), over its body
  // and the card's trailers. docs/adr/2026-11-12-0800-a-cards-title-is-its-pr-title.md: every PR's title is a
  // Conventional subject before any merges.
  const sources = [];
  for (const p of open) {
    const viewed = await gh(['pr', 'view', String(p.number), '--repo', p.repo, '--json', 'title,body,commits']);
    if (viewed.status !== 0) await failed(`gh pr view ${prNames([p], repo)} failed: ${viewed.stderr.trim().split('\n')[0] || `gh exited ${viewed.status}`}`, viewed.limited);
    const source = JSON.parse(viewed.stdout);
    const fault = subjectFault(source.title);
    if (fault) await failed(`PR ${prNames([p], repo)}'s title "${source.title}" ${fault}; retitle it with gh pr edit ${p.number} --repo ${p.repo} --title "<type>(<scope>): <summary>" and merge again`);
    sources.push(source);
  }
  const done = [];
  const { ticket, refs } = await commitRefs(site, key);
  for (const [n, p] of open.entries()) {
    const { title, body, commits } = sources[n];
    const message = ['--subject', withTicket(title, ticket), '--body', squashBody(refs, body, commits)];
    const merged = await gh(['pr', 'merge', String(p.number), '--repo', p.repo, '--squash', ...message], { timeout: 120_000 });
    if (merged.status !== 0) await failed(`gh pr merge ${prNames([p], repo)} failed: ${merged.stderr.trim().split('\n')[0] || `gh exited ${merged.status}`}${done.length ? ` (merged ${prNames(done, repo)} before it)` : ''}`, merged.limited);
    done.push(p);
  }
  // The merge is the board's status line, then the owner's words on the manual steps and what a Merge anyway tap merged
  // past, and the orchestrator's words on it, when it gave any, its message after.
  const said = [afterApproval !== undefined && `After the approval: ${text(afterApproval, '--after-approval')}`,
    rebasedOnly && `After the approval: only the board's rebase onto ${item.rebased.at(-1).base}.`].filter(Boolean);
  const set = await setItem(site, key, { merged: done });
  if (steps) await appendStatus(site, key, 'steps-words', { words: steps });
  if (judged.length) await appendStatus(site, key, 'merged-anyway', { why: judged.join('; ') });
  if (said.length) await appendMessage(site, key, { text: said.join(' ') });
  return set;
}
