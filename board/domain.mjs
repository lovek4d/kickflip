// The board's domain: turns a snapshot of plain data (item files, builder
// records, PR state, threads, page events, owner questions) into the work
// items, lanes and owner questions every page shows. Pure: callers read the
// files and GitHub, and the pages render what this returns without
// re-deriving state.
//
// A work item's lane, what it waits on and its builder line are decided here
// and nowhere else. A builder record is <item file folder>/agents/<id>.json for agent main, or
// agents/<id>@<agent>.json ({label, kind, started, eta, done}), written only by `bin/board.mjs builder`. Progress is not a record field:
// it is the item's status lines in its thread.
// A record with done is a finished agent: it stays for the thread's timeline and no longer counts as building.

import { isHoldReason } from '../shared/usage-gate.mjs';
import { routeRecord } from '../hub/routes.mjs';
import { namesKickflip } from '../hub/codeword.mjs';
import fs from 'node:fs';
import { linkedTickets, ticketBadge, ticketIn } from '../tickets/tickets.mjs';
import { prLinks, reviewLinks, reviewTime, reviewersOf } from './review.mjs';
import { remoteFromInput } from '../hub/repos.mjs';
import { reviewsOf, reviewNeeds, reviewActions, pendingReviewAsks, failedReviewAnswers } from './auto-review.mjs';
import { cardPRs, hasPR, leastReady, prComments, prKeyOf, prURL } from '../shared/card-prs.mjs';
import vm from 'node:vm';
import { checkWords, parseCheck } from '../shared/owner-check.mjs';
import { buildNameOf, buildScriptOf } from './build-script.mjs';
import { HUB, WAIT_LINES, hubLineOf, hubText, waitsOver } from './hub-lines.mjs';
import { actorWord } from './actor.mjs';
import { startTitleFault } from './commit-message.mjs';
import { scriptLogName } from './scripts.mjs';
import { parseDep, outside, outsideLink } from './deps.mjs';
// The ask thread's line that says its card merged into another (hub-lines.mjs, asks.mjs relateAsk).
const MERGED_LINE = 'card-merged';

// Page scripts with no exports, which the page loads as is, so node runs them the same way.
const enums = vm.createContext({});
for (const file of ['ui-enums.js', 'ui-order.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), enums);
export const { BUTTON, ACTION_KIND, BUILDER_KIND, PR_STATE, PHASES, resolvedByOf } = enums.BoardUI;
const { laneOrder, isMessage } = enums.BoardUI;

export const ITEM_EVENTS = ['item-message', 'mark-ready', 'grill-more', 'prototype-request', 'visual-request', 'review-request', 'reask-request'];
// docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md
// The events of a script offer on a card, each {key, id}: the owner's Run (with the script's sha), its result (exit,
// output, timedOut, log, ms), written when the run ends, and the owner's Decline.
export const SCRIPT_EVENTS = Object.freeze({ run: 'script-run', result: 'script-result', decline: 'script-decline' });
const SCRIPT_VALUES = Object.values(SCRIPT_EVENTS);
// An offer's state from its events and the newest offer on its card (live): finished or failed once its result is in,
// declined, running from the Run tap, waiting while it is the card's newest offer, else replaced by a newer one.
// → {state, exit?, output?, timedOut?, log?, ms?}
export function scriptStateOf(offer, events, live) {
  const mine = events.filter((e) => e.data?.id === offer.id);
  const result = mine.find((e) => e.kind === SCRIPT_EVENTS.result);
  if (result) {
    const { exit, output, timedOut, died, log, ms } = result.data;
    return { state: exit === 0 ? 'finished' : 'failed', exit, output: output ?? '', timedOut: Boolean(timedOut), died: Boolean(died), log: log ?? null, ms: ms ?? null };
  }
  if (mine.some((e) => e.kind === SCRIPT_EVENTS.decline)) return { state: 'declined' };
  if (mine.some((e) => e.kind === SCRIPT_EVENTS.run)) return { state: 'running', log: scriptLogName(offer.id) };
  return { state: offer.id === live ? 'waiting' : 'replaced' };
}
// docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md
// The lanes a card is stored in (its item file entry's `lane`, which cards.mjs placeIn alone writes), and their names in a
// move's thread line.
export const LANES = Object.freeze({ todo: 'Todo', progress: 'In Progress', review: 'In Review', done: 'Done' });
// The thread line kind of a card's move from one lane to another (cards.mjs moveCard).
export const MOVE = 'move';
// How long a run may go without a status line or transcript movement before it reads stale
// (docs/adr/2026-11-13-2030-stale-is-a-footer-word-after-15-minutes.md).
const BUILDER_STALE_AFTER = 15 * 60000;
// The status line kind (hub-lines.mjs) for a Build tap the board server refused (runs.mjs startTappedBuild).
export const BUILD_REFUSED = 'build-refused';
// The thread line kinds of a builder's ask and the orchestrator's answer or deferral of it (runs.mjs askOrchestrator).
export const BUILDER_ASK = Object.freeze({ ask: 'builder-ask', answer: 'builder-answer' });
const DAY = 86400000;
// Done holds closed work cards and answered asks (docs/adr/2026-11-09-1430-answered-asks-fold-into-the-one-done-list.md).
const closedLane = (i) => i.lane === 'done';
// A finished item file's Done cards fold under a row of their own, which board/public/app-lanes.js reads back by this id.
// A PR in review longer than this reads stale, still In Review (docs/adr/2026-10-29-1639-a-pr-in-review-shows-its-age-and-goes-stale-after-seven-days.md).
const STALE_AFTER = 7 * DAY;

// An old card's S<n> id reads INT-<n>; its stored id keys threads, builder records and events.
const internalRef = (id) => String(id).replace(/^S(\d+)$/, 'INT-$1');
// A card reads as its ticket when the ticket is from the board's source (#n or TEAM-n), else by its id, T-<n> for a
// task; its key keeps the stored id (docs/adr/2026-11-02-2100-a-card-is-named-by-its-boards-ticket-source.md).
export const refOf = (itemFile, item, tickets) => (ticketIn(tickets, item.ticket) ? item.ticket
  : internalRef(item.id));
// docs/adr/2026-11-25-1616-a-key-reads-by-its-ref-live-or-archived.md
// A card's ref by its key from cards ({key: {ref}}, the live cards' and the archived ones a text names, cards.mjs
// refsOf), else its stored id, read as refOf reads it: a text that names a card never shows its <file>/<id> key.
export const keyRef = (key, cards) => cards.get(key)?.ref ?? internalRef(key.slice(key.indexOf('/') + 1));
// A text's words that name a card: a <file>/<id> key, or a bare id (letters, then a number: T-12, A1, ENG-3) of a
// card in file, the board file the text belongs to. → [{at, word, key}], each word with the key it names, for refsIn
// and for the keys whose refs a text needs.
const CARD_WORD = /(?<![\w./#-])(?:([\w-]+)\/)?([A-Za-z]+-?\d+)(?![\w-])/g;
export const cardWords = (text, file) => [...String(text ?? '').matchAll(CARD_WORD)]
  .map((m) => ({ at: m.index, word: m[0], key: m[1] ? `${m[1]}/${m[2]}` : file ? `${file}/${m[2]}` : null })).filter((w) => w.key);
// text with each word naming a card in cards (cardWords) read as that card's ref, as the page's linkText draws it.
export function refsIn(text, cards, file) {
  let out = '';
  let from = 0;
  for (const w of cardWords(text, file)) {
    if (!cards.has(w.key)) continue;
    out += text.slice(from, w.at) + cards.get(w.key).ref;
    from = w.at + w.word.length;
  }
  return from ? out + text.slice(from) : text;
}
// A stored ticket from another source, an INT-<n> from the retired Internal source included, keeps its own id, unlinked
// (docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md).
const ticketOf = (tickets, stored, at) => ticketBadge(tickets, stored, at) || (stored ? { id: String(stored), url: null, source: null } : null);

// The lane before owner waits are placed: In Progress while Claude acts next, In Review while the reviewers do, or
// while a pushed branch waits on the owner's merge (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
// buildBoard places a card that only the owner can move on (docs/adr/2026-10-29-1639-the-lane-follows-who-acts-next.md).
// A reopened card has left Done whatever its PR's state. An open PR is In Review, a draft too whatever its CI, apart
// from red CI on a PR the board marks ready itself, which goes back to Claude: one out of draft, or a draft while the
// board skips the draft (docs/adr/2026-11-04-1913-a-board-can-skip-the-draft.md). A card the board's rebase run works on
// (rebasing) stays in its open PR's lane while the run builds and once it hands back
// (docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md). running and checking are the
// card's runs that can change its code, and busy is any run or hand-back: one that can't (an install run, a lander)
// leaves a card with an open PR or a held branch In Review, and puts any other in In Progress
// (docs/adr/2026-11-06-1546-only-a-run-that-changes-code-moves-an-in-review-card.md).
function laneOf(item, pr, running, checking, pushed, reopened, skipDraft, rebasing, busy) {
  if (!reopened && (item.lane === 'done' || pr?.state === 'MERGED' || pr?.state === 'CLOSED')) return 'done';
  if ((running || checking) && !rebasing) return 'progress';
  if (pushed) return 'review';
  if (pr?.state === 'OPEN') return pr.checks?.state === 'fail' && (!pr.isDraft || skipDraft) ? 'progress' : 'review';
  return pr || busy ? 'progress' : 'todo';
}

// The label a lander's builder record carries (headless.mjs landerBrief): it lands a verified build.
export const LANDER = 'Lander';
// docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md
// What the summary a build's done owes says (runs.mjs recordSummary).
export const SUMMARY_HINT = 'what you built, in a few plain sentences: what changed for the owner, and what you left out';

// docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
// docs/adr/2026-11-14-0031-a-land-step-reads-landables-skips.md
// The one next step of a verified card's land: runs.mjs launchLanders acts on it, and the card's status line
// and the orchestrator's waits line print it, so no line promises a launch the server won't make. verified is the
// verification the card waits to land, entry its data/landers.json entry {verified, pid, log, relaunched, handedBack}
// (relaunched counts the launches after the first for that verification), alive whether the entry's process lives,
// held the words for what holds the server's launches of its kind now (shared/usage-gate.mjs launchHeldWords) or null,
// and limited whether the entry's run ended on the usage limit, which spends no relaunch. skip is what runs.mjs
// landable skips the card for, as landSkipOf gives it with what blocks the card, or null: {step: 'worktree-gone'},
// {step: 'blocked', blocked: blockWordsOf's words}, {step: 'resuming'} (its build waits on the board to resume its
// builder, after a failed land or the orchestrator's builder resume) or {step: 'asking'} (a question on it is open).
// running: the lander launched for this verification lives. fault: a relaunched lander exited without landing too, or
// the server already said so (handedBack). A skip: no lander launches while it stands. held: the launch waits for the
// hold to clear. launch: the first launch for a verification resumes the card's builder, a relaunch takes a fresh
// lander (fresh).
// → {step, relaunched, fresh?, held?, blocked?}, relaunched the count the entry records with a launch now.
export function landStep({ verified, entry, alive = false, held = null, limited = false, skip = null }) {
  const again = Boolean(entry) && entry.verified === verified;
  const count = again ? entry.relaunched ?? 0 : 0;
  if (again && alive) return { step: 'running', relaunched: count };
  // A block on the task ends a fault: the fix it waits on is the step.
  if (skip?.step === 'blocked') return { ...skip, relaunched: count };
  if (again && (entry.handedBack || (count > 0 && !limited))) return { step: 'fault', relaunched: count };
  if (skip) return { ...skip, relaunched: count };
  if (held) return { step: 'held', held, relaunched: count };
  return { step: 'launch', fresh: again, relaunched: again && !limited ? count + 1 : count };
}
// What each land step says: on the card's status line (card), and as the Next of the orchestrator's wait on it (next).
const LAND_WORDS = {
  running: { card: () => 'Lander running', next: () => 'A lander is landing the verified build' },
  launch: { card: () => 'Lander starting', next: () => 'The board launches a lander within a minute to land the verified build' },
  held: { card: ({ held }) => `Landing held: ${held}`, next: ({ held }) => `Landing held: ${held}; the board launches a lander once that clears` },
  blocked: { card: ({ blocked }) => `Landing blocked ${blocked}`, next: ({ blocked }) => `Landing blocked ${blocked}; the board launches a lander once nothing blocks it` },
  resuming: { card: () => 'Builder resuming to fix its land', next: () => 'The board resumes its builder with what its land hit, or with your builder resume; its builder done lands it' },
  asking: { card: () => 'Landing waits on its open question', next: () => 'Landing waits on its open question; the board launches a lander once it is answered' },
  'worktree-gone': { card: () => "Lander can't start: its worktree is gone", next: ({ key }) => `Its worktree is gone, so no lander can start: restore ${key}'s worktree from its branch, or ${STALL_NEXT}` },
  fault: { card: () => 'Lander exited twice without landing', next: ({ key }) => `Its lander exited twice without landing: read its log, then file the fix with item add ${key.split('/')[0]} --ask "<the fix>" --parent ${key} --blocks ${key} (it blocks this task until the fix lands), board.mjs lander ${key} to try once more, or ${STALL_NEXT}` },
  // docs/adr/2026-12-02-1100-a-land-pushes-before-it-cleans-up.md: a fault whose commit is on base and not on origin
  // (landOf). then is the land step it waits on.
  unpushed: {
    card: ({ unpushed }) => unpushedWhy(unpushed),
    next: ({ unpushed, key }) => {
      const { then } = unpushed;
      const how = then.step === 'fault' ? `Its lander exited twice: clear what stops the push, then board.mjs lander ${key} pushes and finishes it without testing again`
        : `Its next lander pushes and finishes it without testing again. ${LAND_WORDS[then.step].next({ ...then, key })}`;
      return `${unpushedWhy(unpushed)}. ${how}`;
    },
  },
};
const unpushedWhy = ({ base, error }) => `${base} didn't reach origin: ${error ?? 'its land stopped before the push'}`;
// docs/adr/2026-11-06-1546-only-a-run-that-changes-code-moves-an-in-review-card.md
// Whether a build agent's run can change the card's code: not an install run, which builds the app from the branch,
// nor a lander.
const changesCode = (agent) => agent.kind !== BUILDER_KIND.install && agent.label !== LANDER;

// The state of one of a card's PRs (ui-enums.js PR_STATE): merged once GitHub or the PR's merge mark on the card says
// so, or null before GitHub is read.
function prStateOf(pr, mergedAt) {
  if (pr?.state === 'MERGED' || mergedAt) return PR_STATE.merged;
  if (pr?.state === 'CLOSED') return PR_STATE.closed;
  if (pr?.state === 'OPEN') return pr.isDraft ? PR_STATE.draft : PR_STATE.open;
  return null;
}

// A Done card whose least-ready PR closed unmerged: its work never landed.
export const unlanded = (i) => i.pr?.status === PR_STATE.closed;

// docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md
// When the card's newest build handed back for the orchestrator's check (runs.mjs handBackCalls, relaunchLander): that
// record closed with handed_back, and no build has started since. Install builds don't count. → the time, or null.
export function handedBackAt(agents) {
  const newest = newestBuild(agents);
  return newest?.done && newest.handed_back ? newest.handed_back : null;
}
// A helper's record never stands for the card's build, however late it started.
const newestBuild = (agents) => agents.filter((a) => a?.started && builds(a) && a.kind !== BUILDER_KIND.install && a.kind !== HELPER)
  .sort((a, b) => String(a.started).localeCompare(String(b.started))).at(-1);

// docs/adr/2026-11-12-1400-a-chip-per-pr-reviewer-and-git-approved-waits-for-githubs-decision.md
// A GitHub latest review's state as a review chip reads it; a dismissed or pending one is none.
const REVIEW_STATE = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', COMMENTED: 'commented' };
// Each reviewer's state, and since when the link has waited on them.
function reviewOf(reviewers, pr, sentAt) {
  return Object.fromEntries(reviewers.map((r) => {
    const state = REVIEW_STATE[routeRecord(pr?.reviews, r.github)] || (Object.hasOwn(sentAt, r.name) ? 'sent' : 'unsent');
    return [r.name, { state, since: state === 'sent' ? routeRecord(sentAt, r.name) : null, github: r.github || null }];
  }));
}
// Each GitHub login beyond the card's reviewers whose latest review approved, asked for changes or commented, Codex's
// bot among them: [{github, state}].
function otherReviewsOf(reviewers, pr) {
  const board = new Set(reviewers.map((r) => r.github));
  return Object.entries(pr?.reviews || {}).filter(([login, verdict]) => REVIEW_STATE[verdict] && !board.has(login))
    .map(([login, verdict]) => ({ github: login, state: REVIEW_STATE[verdict] }));
}

// What the card waits on: the owning session's check of finished work, the builder, the owner's merge of a pushed
// branch, the owner's review of a draft and Ready on GitHub, the CI before the board marks a draft ready itself, the
// reviewers, the merge once GitHub counts it approved, or nothing. buildBoard sets `owner` for the owner's other waits.
// A verified branch held for the owner's Merge waits on the merge, and so does a ready PR on a card no reviewer is on
// (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md).
function waitsOnOf(lane, pr, builder, checking, pushed, skipDraft, { held, needsApproval }) {
  if (builder?.kind === BUILDER_KIND.install) return 'builder';
  if (checking) return 'checking';
  if (builder) return 'builder';
  if (held && lane === 'review') return 'merge';
  if (pushed && lane === 'review') return 'owner';
  if (lane === 'review' && pr?.state === 'OPEN' && pr.isDraft) return skipDraft ? 'ci' : 'ready';
  if (lane === 'review') return reviewed(pr, needsApproval) ? 'merge' : 'reviewers';
  return null;
}

// Whether a PR's review lets it merge: approved, or on a card no reviewer is on, GitHub asking for no review or changes.
const reviewed = (pr, needsApproval) => pr?.reviewDecision === 'APPROVED' || (!needsApproval && !['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(pr?.reviewDecision));

// A done card has no next step, whatever its item file's `next` still says.
// A card whose PR is ready for review reads its next step from GitHub, never from the item file's `next`, and a card
// waiting on the owner reads its action. While its PR is changing, the builder line takes the place of a next step.
const PROTOTYPE_URL = /(^|\/)prototype-[\w-]+\.html/;
const REVIEW_NEXT = { reviewers: 'Waiting for PR reviewers', merge: 'Approved, merges once CI and the merge state allow', ci: 'Marked ready for review once CI passes' };
// docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md
const OWNER_MERGE_NEXT = { waiting: 'Approved, Merge shows once CI and the merge state allow', ready: 'Approved and green: tap Merge', merging: 'Merging' };
// docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md: a ready PR on a card no reviewer is on, and a held branch.
const UNREVIEWED_MERGE_NEXT = { auto: 'Ready, merges once CI and the merge state allow', waiting: 'Ready, Merge shows once CI and the merge state allow', ready: 'Ready and green: tap Merge' };
const heldNext = (base) => `Verified: tap Merge to land it on ${base}`;
const FIX_CI = 'Fix the failing CI';
const REPLY_WAITS = 'Your reply waits on the orchestrator';
const TAP_DONE = 'Tap Done';

// Only Claude's and GitHub's messages are ever unread, and replies, which are Claude's, and the board's fault lines; never
// the owner's lines, their answers included, nor status, agent or ask-link lines, nor the board's other status lines,
// nor the orchestrator's answer to a builder's ask, which leaves the card quiet (ui-threads.js unread;
// docs/adr/2026-11-04-0247-a-builder-asks-the-orchestrator-mid-build.md,
// docs/adr/2026-11-09-1200-the-board-writes-status-lines-and-only-the-orchestrator-writes-messages.md).
const QUIET_KINDS = ['status', 'agent', 'ask-link', 'command', MOVE, BUILDER_ASK.answer];
const countsUnread = (m) => (m.who === 'claude' || m.via === 'github' || m.via === 'board') && (m.kind === HUB ? hubLineOf(m).fault : isMessage(m) && !QUIET_KINDS.includes(m.kind));

// What is left on a card stored Done: a Next set since it closed, or null. A close clears the Next it had
// (cards.mjs changeItem).
export const nextLeft = (item) => (item.lane === 'done' && item.next && item.next_at && String(item.next_at) >= String(item.closed_at || '') ? String(item.next) : null);

// said is the owner's messages and answers in the card's thread (threadOf), their own Slack messages included and a
// teammate's left out, slackWords its Slack messages still owed a reply (slackOwed), and askedAt the asked_at of its
// questions.
// prs is the card's PRs, [{repo, number, gh}], gh being GitHub's state or null before it is read; the least-ready one
// decides the lane, what it waits on and its Next (docs/adr/2026-11-03-1904-a-card-holds-several-prs-across-repos.md).
// The board's lines while a land waits its turn or a lander takes it over, which leave the card merging.
const STILL_MERGING = ['lander-handoff', 'land-waiting', 'test-waiting'];
function workItem({ slug, itemFile, it, order, prs, repo, remote, base, builder, reachedPhase, agents, worktree, landing, eta, thread, events, scriptEvents, working, said, slackWords, askedAt, topicItems, prSlack, boardReviewers, now, bumpedAt, holdAsk, closedAt, mergeAt, autoMerge, skipDraft, tickets, landers, landHeld, landSkips, landUnpushed, plannerQueued }) {
  // A wait line whose wait is over no longer shows in the merging Next (hub-lines.mjs waitsOver).
  const waitsEnded = waitsOver(thread);
  // An archived PR the board no longer reads the hub's check for draws what it kept (cards.mjs keptPRs). A hub record
  // read without its url (a Done card's PR) keeps the one its repo and number give.
  const views = prs.map((p) => ({ repo: p.repo, number: p.number, ...(p.gh || p.kept || {}), url: (p.gh || p.kept)?.url || prURL(p), status: prStateOf(p.gh, p.merged_at) }));
  const least = leastReady(prs.map((p) => p.gh));
  const pr = prs[least]?.gh || null;
  const prStatus = views[least]?.status ?? null;
  const storedLane = it.lane || null;
  // docs/adr/2026-11-02-0009-the-board-applies-the-owners-hold-resume-and-done-at-once.md
  const tappedDone = Boolean(closedAt) && String(closedAt) > String(it.lane_at || '');
  const lastReopened = it.reopened_at ?? it.last_reopened_at;
  if (tappedDone) it = { ...it, lane: 'done', closed_at: closedAt, reopened_at: undefined };
  // When the card last closed: its move to Done (the owner's Done until the board applies it), or its PRs' merge.
  const closed = [it.closed_at, ...prs.flatMap((p) => [p.merged_at, p.gh?.mergedAt])].filter(Boolean).map(String).sort().pop() || null;
  // Only the owner's Reopen takes a Done card, or one whose PR merged, out of Done: a message or question on it stays
  // there for the orchestrator to answer. A reopened card stays open until it moves to Done again
  // (docs/adr/2026-11-18-2359-a-done-card-stays-done-when-commented-and-only-reopen-moves-it-back.md). A card that
  // never landed, every PR closed unmerged, doesn't reopen
  // (docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md).
  const doneAt = String(closed || '');
  const neverLanded = views.length > 0 && views.every((v) => v.status === PR_STATE.closed);
  const reopenedAt = it.reopened_at && !neverLanded ? it.reopened_at : undefined;
  // docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md: a card the orchestrator answered
  // (asks.mjs answerCard) before it was sorted or closed waits as a reopened card Claude has answered does: on the
  // owner's Done in In Review, or on the orchestrator while the owner's reply is unanswered.
  const answeredAt = it.answered_at && !it.phase && !it.closed_at && !reopenedAt ? String(it.answered_at) : undefined;
  // docs/adr/2026-12-05-1500-a-verified-build-with-nothing-to-land-waits-for-your-done.md: a card whose verified build
  // landed nothing waits the same way, though unlike a reopened card it hasn't finished for the cards waiting on it.
  const reopenAt = reopenedAt || answeredAt || it.nothing_landed_at;
  // docs/adr/2026-11-04-0158-a-card-whose-code-landed-stays-in-review-while-an-owner-step-remains.md: the owner step
  // holds a card whose code landed (Done, or its PR merged) in In Review until the owner's Done.
  const ownerStep = it.owner_step && !tappedDone ? String(it.owner_step) : null;
  const landed = (it.lane === 'done' || prStatus === PR_STATE.merged) && !neverLanded;
  // docs/adr/2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md: so does a Next left on it.
  const leftNext = landed ? nextLeft(it) : null;
  // A reopened card keeps only a Next the orchestrator set after the move out of Done; that follow-up work holds it In
  // Progress instead of In Review for the owner's Done (docs/adr/2026-11-07-1300-a-next-set-after-a-reopen-keeps-the-card-in-progress.md).
  const followUp = Boolean(reopenAt) && Boolean(it.next) && String(it.next_at || '') > String(it.reopened_at || closed || '');
  if (reopenAt && !followUp) it = { ...it, next: undefined };
  const checkingAt = handedBackAt(agents);
  // The owner's reply to a reopened card that Claude hasn't answered, since its oldest message still owed one.
  const replyAt = reopenAt ? said.filter((m) => String(m.ts) > doneAt && (m.state === 'waiting' || m.state === 'working')).map((m) => String(m.ts)).sort()[0] || null : null;
  const ownerPending = Boolean(replyAt);
  const key = `${slug}/${it.id}`;
  const reviewers = reviewersOf(itemFile, boardReviewers);
  const sentAt = Object.fromEntries(Object.entries(reviewLinks(itemFile, it, key, topicItems, prLinks(prSlack, prs))).map(([name, link]) => [name, reviewTime(link.ts)]));
  const inReviewSince = Object.values(sentAt).filter(Boolean).sort()[0] || null;
  const lastTs = [...thread.map((m) => m.ts), ...events.map((e) => e.ts)].sort().pop() || null;
  // A builder status line is progress, not a message: it is never unread and answers no owner message.
  const othersAt = [...thread.filter((m) => countsUnread(m)).map((m) => m.ts), ...events.map((e) => e.reply?.at)].filter(Boolean).sort();
  // A branch pushed to a plain git remote, which has no PR (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
  const pushed = !hasPR(it) && it.pushed?.branch ? { branch: it.pushed.branch, at: it.pushed.at || null, host: remote?.host || null } : null;
  // A verified branch waiting for the owner's Merge (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md).
  const mergeReady = !hasPR(it) && it.merge_ready?.branch ? { branch: it.merge_ready.branch, at: it.merge_ready.at || null, base } : null;
  // docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md: the run the server started
  // (rebase_run) until its push, and the push it made (rebased), while that is still the PR's head.
  const rebasing = Boolean(it.rebase_run) && pr?.state === 'OPEN';
  const lastRebase = (it.rebased || []).at(-1);
  const runs = agents.filter((a) => a.started && !a.done && movesCard(a));
  const checkingCode = Boolean(checkingAt) && changesCode(newestBuild(agents));
  let lane = laneOf(it, pr, runs.some(changesCode), checkingCode, pushed || mergeReady, Boolean(reopenAt), skipDraft, rebasing, runs.length > 0 || Boolean(checkingAt));
  if (reopenAt && lane === 'todo') lane = 'progress';
  // docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md
  const staleReview = lane === 'review' && Boolean(inReviewSince) && now - Date.parse(inReviewSince) > STALE_AFTER;
  const stepWaits = Boolean(ownerStep || leftNext) && landed && lane === 'done';
  // docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md: a landed release
  // holds its card in In Review, publishing or failed, then published waiting on the owner's Done.
  const release = it.release && !tappedDone && landed && lane === 'done'
    ? { state: it.release.state, version: it.release.version, url: it.release.url || null, failure: it.release.failure || null } : null;
  if (stepWaits || release) lane = 'review';
  // A release card waits on its publish, its status line saying how it goes, with no PR or merge to wait on.
  let waitsOn = release ? null : waitsOnOf(lane, pr, builder, Boolean(checkingAt) && lane !== 'done', pushed, skipDraft, { held: mergeReady, needsApproval: reviewers.length > 0 });
  const changing = waitsOn === 'builder' && pr?.state === 'OPEN' && !pr.isDraft;
  const redReady = lane === 'progress' && !waitsOn && pr?.state === 'OPEN' && (!pr.isDraft || skipDraft);
  // A reopened card Claude has answered waits on the owner's Done.
  const awaitsDone = stepWaits || release?.state === 'published' || (Boolean(reopenAt) && lane === 'progress' && !waitsOn && !redReady && !ownerPending && !followUp);
  if (awaitsDone) waitsOn = 'owner';
  // docs/adr/2026-11-09-1804-in-progress-means-a-builder-runs.md: In Progress is a builder running on the card. A ready
  // PR gone red, and a reopened card nothing has built since its reopening, the owner's reply unanswered or a follow-up
  // Next set, wait in In Review on the orchestrator until it starts a builder.
  const builtSinceReopen = Boolean(reopenAt) && agents.some((a) => builds(a) && String(a.started || '') > String(reopenAt));
  const idle = lane === 'progress' && !waitsOn && (redReady || (Boolean(reopenAt) && !builtSinceReopen));
  if (idle) lane = 'review';
  const tapped = holdAsk && String(holdAsk.ts) > String(it.held_at || '');
  // docs/adr/2026-11-15-2230-the-owners-hold-is-a-block.md: the owner's block, stored as the item's held and pick_up_at
  // or the newer card-hold tap, {until}, until null for one with no time. Every open card reads it: In Progress it
  // pauses the build until the owner's Unblock
  // (docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md), and In Review it holds the
  // PR, the Merge and the land
  // (docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md).
  const owned = lane !== 'done' && (tapped ? Boolean(holdAsk.data.hold) : Boolean(it.held));
  // docs/adr/2026-11-02-1727-a-card-can-be-held-until-a-time.md
  const ownerBlock = owned ? { until: (tapped ? holdAsk.data.until : it.pick_up_at) || null } : null;
  // docs/adr/2026-10-29-1639-a-card-that-hasnt-started-can-be-bumped.md
  // docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md: every open card bumps, and a bump lasts
  // until its unbump or the card's close, merged or Done; one made before the card last closed is over.
  const bumpable = lane !== 'done';
  const bumpStands = Boolean(bumpedAt) && !(doneAt && String(bumpedAt) <= doneAt);
  // The owner's Merge waits on the session until it merges or writes in the thread, such as why it can't merge yet.
  // A held Merge handed to a lander (finish.mjs landHeld) is still merging; the card stays In Review while it runs.
  const lastClaudeAt = thread.filter((m) => m.who === 'claude' && !['status', 'command', MOVE].includes(m.kind) && !STILL_MERGING.includes(m.line)).map((m) => String(m.ts)).sort().pop() || '';
  // A held card's tap is recorded on it (cards.mjs tapMerge), and the board server's land writes its outcome there.
  const tappedAt = [mergeAt, mergeReady && it.merge_ready.tapped].filter(Boolean).map(String).sort().pop();
  const merging = waitsOn === 'merge' && Boolean(tappedAt) && tappedAt > lastClaudeAt;
  // docs/adr/2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md: a tap queued behind another land says so in a status line.
  const lastStatus = thread.filter((m) => (m.kind === 'status' || m.kind === HUB) && String(m.ts) > String(tappedAt) && !waitsEnded.has(m.ts)).sort((a, b) => String(a.ts).localeCompare(String(b.ts))).at(-1);
  const mergingNext = WAIT_LINES.includes(lastStatus?.line) ? `${OWNER_MERGE_NEXT.merging} · ${lastStatus.text[0].toLowerCase()}${lastStatus.text.slice(1)}` : OWNER_MERGE_NEXT.merging;
  // A Build tap the board refused: its reason stays on a Todo card while it is the card's newest line
  // (docs/adr/2026-11-03-0219-a-build-tap-starts-the-build-in-the-board-server.md). A line giving a hold's words is no
  // refusal (docs/adr/2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md).
  const newest = thread.filter((m) => !['status', MOVE].includes(m.kind)).sort((a, b) => String(a.ts).localeCompare(String(b.ts))).at(-1);
  const refusal = lane === 'todo' && newest?.line === BUILD_REFUSED && !isHoldReason(newest.detail) ? newest.text : null;
  // When the card last came into In Progress: its reopening, else its latest build agent's start.
  const progressSince = reopenAt || agents.filter(builds).map((a) => a.started).filter(Boolean).map(String).sort().pop() || null;
  const approved = pr?.reviewDecision === 'APPROVED';
  const reviewNext = pushed && waitsOn === 'owner' ? `merge ${pushed.branch} into ${base}`
    : mergeReady && waitsOn === 'merge' ? (merging ? mergingNext : heldNext(base))
    : waitsOn === 'merge' && !autoMerge ? (merging ? mergingNext : (approved ? OWNER_MERGE_NEXT : UNREVIEWED_MERGE_NEXT).waiting)
    : waitsOn === 'merge' && !approved ? UNREVIEWED_MERGE_NEXT.auto : REVIEW_NEXT[waitsOn];
  // A draft PR waits on the owner's review of it, unless the card was given a Next.
  const draftNext = prStatus === PR_STATE.draft ? `Review draft PR #${views[least].number}` : null;
  const rebasedNext = !rebasing && lastRebase?.to && lastRebase.to === pr?.headRefOid
    ? `Rebased onto ${lastRebase.base || base}, pushed${pr.mergeable === 'MERGEABLE' ? ' · PR is clean again' : ''}` : null;
  // A rebase run that handed back: its newest judgment call says why (headless.mjs rebaseBrief).
  const rebaseFailed = rebasing && waitsOn === 'checking'
    ? agents.flatMap((a) => a.calls).sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1)?.text ?? null : null;
  // A reviewer's owed brief is the orchestrator's wait alone: the card's status line stays what its work says.
  const briefing = BRIEF_KINDS.find((k) => k !== REVIEWER && (it.briefs || []).some((b) => b.kind === k && !b.brief)) ?? null;
  // A checked card with nothing left to verify waits to land: its land step (landStep), read from the server's lander
  // for it (landers {<key>: {...entry, alive, limited}}), what holds a launch of its kind (landHeld {<kind>: words}, a
  // bumped card's from landHeld.bumped) and
  // what runs.mjs landable skips it for (landSkips {<key>: skip}), as runs.mjs launchLanders reads them; landUnpushed
  // {<key>: {base, error}} names a land that stopped before origin had it.
  const verifiedAt = agents.map((a) => a.verified?.at).filter(Boolean).map(String).sort().at(-1) ?? null;
  const lander = routeRecord(landers, key);
  // The step itself is taken once the board knows what blocks the card (buildBoard landOf).
  const landFrom = waitsOn === 'checking' && verifiedAt && !unverifiedOf(agents)
    ? { verified: verifiedAt, entry: lander, alive: lander?.alive, limited: lander?.limited, skip: routeRecord(landSkips, key) ?? null, unpushed: routeRecord(landUnpushed, key) ?? null, held: routeRecord(bumpable && bumpStands ? landHeld.bumped ?? {} : landHeld, providerOf(newestBuild(agents)?.kind) ?? 'claude') ?? null } : null;
  return {
    land: null,
    landFrom,
    key, kind: 'work', order, file: slug, id: it.id, ref: refOf(itemFile, it, tickets), title: it.title, storedLane, storedLaneAt: it.lane_at || null,
    created: it.created || null, reviewSince: (idle && reopenAt) || release && it.release.since || it.review_since || inReviewSince || it.merge_ready?.at || it.pushed?.at || it.created || null, progressSince, closedAt: lane === 'done' ? closed : null,
    repo,
    lane, waitsOn, builder: waitsOn === 'checking' ? null : builder, reachedPhase, agents, worktree: worktree ?? null, eta, working, reopened: Boolean(reopenedAt), answered: Boolean(answeredAt),
    // docs/adr/2026-10-29-1639-cards-wait-on-explicit-blocked-by-links.md: a Done card, or one reopened since, has
    // finished for the cards waiting on it, which every process reads here (snapshot.mjs builtCards). So has one only
    // a Next holds, which was set on it once it had closed.
    finished: lane === 'done' || Boolean(reopenedAt) || Boolean(leftNext && !ownerStep && !release),
    // A planner of the card waits in the server's queue for a launch hold to lift (server.mjs launchPlanner): the
    // card's footer reads paused.
    plannerQueued,
    release,
    // The owner's Done the card waits on, which actionOf makes its close action, buildBoard dropping it after: the owner
    // step's words, and the step's code check (docs/adr/2026-11-04-2308-an-owner-step-can-carry-a-code-check.md).
    doneWait: awaitsDone ? { step: ownerStep ?? leftNext, check: ownerStep && it.owner_check ? { words: checkWords(parseCheck(it.owner_check.check)), broken: it.owner_check.broken || null } : null } : null,
    // docs/adr/2026-11-07-0700-staging-then-ready.md: when the card was staged, and when it was last sent back for a round.
    stagedAt: lane === 'todo' && it.phase === 'staging' ? it.staged_at || null : null,
    // When a ready Todo card was last readied, from which it waits on the pull (busyHolds).
    readiedAt: lane === 'todo' && it.phase === 'ready' ? it.ready_at || null : null,
    deps: it.deps || [], depsEnded: it.deps_ended || {}, blockedUntil: it.blocked_until || null, blockReason: it.block_reason || null, ownerBlock, risk: it.risk || null, tags: it.tags || [], remindWhen: it.remind_when || null, bumpable, bumpedAt: bumpable && bumpStands ? bumpedAt : null,
    holdable: lane !== 'done', hasNotes: Boolean(it.plan || String(it.notes || '').trim()),
    finishable: lane !== 'done',
    merging, refusal, manualSteps: it.manual_steps || [], fromAsk: it.from_ask || null, unfiled: Boolean(it.unfiled), filedHeld: Boolean(it.filed_held), next: changing || lane === 'done' || waitsOn === 'checking' ? null : idle && ownerPending ? REPLY_WAITS : redReady ? FIX_CI : rebasedNext || reviewNext || it.next || draftNext || null,
    // docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md: a red PR waiting for a builder, which fixesDue lists.
    redCI: idle && redReady && !ownerPending ? { pr: prs[least].number, head: pr.headRefOid || null, branch: pr.headRefName || null, failing: [...(pr.failing || [])].sort() } : null,
    rebaseFailed,
    commit: lane === 'done' && it.landed_sha ? { sha: it.landed_sha.slice(0, 7), url: repo ? `https://github.com/${repo}/commit/${it.landed_sha}` : null } : null,
    branch: it.branch || pr?.headRefName || pushed?.branch || null, pushed: lane === 'done' || stepWaits ? null : pushed,
    mergeReady: lane === 'review' ? mergeReady : null,
    // docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md: a Merge tap's land the orchestrator
    // stopped reads so until the next tap.
    // Stale is the board's own reading of no updates: a run silent or gone, or a review past seven days. Stalled is the
    // orchestrator's flag (item stall), its reason, until a message on the card.
    stale: lane !== 'done' && (staleReview || Boolean(builder?.stale)), stalled: it.stalled?.reason || null, ownerWait: ownerWaitOf(it),
    landStopped: lane === 'review' && mergeReady && it.merge_ready.stopped && String(it.merge_ready.stopped) > String(it.merge_ready.tapped || '')
      ? { words: stoppedWords('land'), at: it.merge_ready.stopped } : null,
    ticket: ticketOf(tickets, it.ticket, { repo }),
    ticketSource: tickets?.source || null,
    linear: linkedTickets(tickets, it),
    pr: views[least] || null, prs: views,
    reviewers: reviewers.map((r) => r.name), review: reviewOf(reviewers, pr || prs[least]?.kept, sentAt),
    otherReviews: otherReviewsOf(reviewers, pr || prs[least]?.kept), inReviewSince,
    threadCount: thread.length + events.length, lastTs, othersAt,
    grilling: planningOf('grill', events, agents, askedAt), prototyping: planningOf('prototype', events, agents, askedAt), researching: planningOf(RESEARCH, events, agents, askedAt),
    // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md: the card's briefs, owed or
    // waiting to launch, the kind whose brief the orchestrator owes (briefing), and the card's blue status word for them:
    // the brief's while it is owed, else generating visual while a visual agent draws.
    briefs: it.briefs || [], briefing,
    planning: briefing ? BRIEF_WORD[briefing] : agents.some((a) => a.kind === VISUAL && a.started && !a.done) ? PLANNER_WORD[VISUAL] : null,
    // docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md: the running reviewer's grey row, what it
    // reviews (diff or plan) and since when.
    reviewer: reviewerOf(agents),
    storedPhase: it.phase || null, phase: null, landing,
    updatedAt: pr?.mergedAt || pr?.updatedAt || prs[least]?.merged_at || builder?.at || lastTs || null, ask: null, action: null,
    install: lane === 'done' ? null : installOf(it.install, pr),
    // docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: the PR badge's count.
    queuedComments: prComments(it).length,
    // [A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md):
    // the recommended replies waiting on the owner, oldest first.
    recommends: it.recommends || [],
    waitFacts: waitFactsOf(it, { agents, thread, events, scriptEvents, said, slackWords, refusedAt: refusal ? newest.ts : null, closed: closeBound(doneAt, lastReopened) }),
  };
}

// docs/adr/2026-11-28-1200-a-close-leaves-an-unanswered-message-waiting.md
// Closes from this time on leave an unanswered message waiting; an earlier close keeps answering every message before it.
const CLOSE_KEEPS_WAITS_FROM = '2026-11-29T00:00:00.000Z';
// The time before which a card's closing answers its messages: a close from CLOSE_KEEPS_WAITS_FROM on answers those from
// before the card's previous close (its last reopen, its stored last_reopened_at once Done again, none if never reopened);
// an earlier close answers every message before it.
export const closeBound = (closedAt, reopenedAt) => (!closedAt ? '' : String(closedAt) >= CLOSE_KEEPS_WAITS_FROM ? String(reopenedAt || '') : String(closedAt));

// docs/adr/2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md
// Whether thread line m is the orchestrator's word on its card: any line written as claude, its status lines (moves,
// staged, readied, pulled) included, since an action that answers the owner always leaves one; never a builder's
// progress line, agent line or ask.
// A command line (Related to, Marked as …) is the board's own and answers nobody.
const answersOwner = (m) => m.who === 'claude' && !m.command && !['status', 'agent', BUILDER_ASK.ask].includes(m.kind);
// docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md
// A card's Slack messages (threadOf's, via slack) the orchestrator hasn't handled: waiting or working, since only a
// reply, a no-reply mark or the card's close ends one (SLACK_NEXT), and kickflip when it names the codeword.
const slackOwed = (msgs) => msgs.filter((m) => m.via === 'slack' && m.eventId && (m.state === 'waiting' || m.state === 'working'))
  .map((m) => ({ ...m, kickflip: namesKickflip(m.text) }));
// [Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md):
// the orchestrator handles every message; only one naming kickflip takes words back, and anything else it does ends
// with the message marked, posting nothing.
const HANDLE = 'act on it (a fix, a question for the owner, or nothing)';
const UNNAMED = 'it names no kickflip, so nothing posts back to it';
// [A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md):
// one that wants the owner's answer ends with the reply recommended to them instead.
const RECOMMEND = (key, id) => `, or, when it wants the owner's answer, item recommend ${key} ${id} --text "<the reply you recommend>"`;
// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: a reply goes where its comment was
// written, an inline one in its thread, which GitHub names by its first comment.
const PR_COMMENT = 'pr-comment';
export const PR_NOUNS = { issue_comment: 'comment', review: 'review', review_comment: 'inline comment' };
function PR_COMMENT_NEXT(c, it) {
  const ref = c.repo === it.repo ? `${c.pr}` : `${c.repo}#${c.pr}`;
  const answer = c.kind === 'review_comment' ? `pr reply ${ref} ${c.in_reply_to ?? c.id}` : `pr comment ${ref} --answers ${c.id}`;
  const comment = `${c.who}'s ${PR_NOUNS[c.kind]} on PR ${c.repo === it.repo ? '#' : ''}${ref}`;
  const skip = `pr skip ${it.key} ${c.id} --why "<what you did>"`;
  // [A board post to the outside is a template](../docs/adr/2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md)
  const fixed = `a pushed fix ends it with pr fixed ${it.key} ${c.id} --verb removed|fixed|added --commit <sha>`;
  return c.kickflip ? `Handle ${comment}, which names kickflip: answer it where it was written with ${answer} --body "<answer>", or act on it and ${skip}; ${fixed}`
    : `Handle ${comment}: ${HANDLE}, then ${skip}${RECOMMEND(it.key, c.id)}; ${fixed}; ${UNNAMED}`;
}
const ANSWER_NEXT = (s) => `Reply under the owner's answers: reply ${s.id} --text "<your reply to the answers>"${s.notes.length
  ? `, with --note "<question id>: <answer>" for every note, which makes --text optional. Their notes: ${s.notes.map((n) => `${n.question} (${n.id}): "${n.note}"`).join('; ')}` : ''}; for an answer the owner gave in the thread to an open question, question resolve <id> --note "Answered in the thread: <their words>", or --note "Settled by <what>" for one an answer settles, adding --close or --implement when it ends at the owner's Done or Implement`;
const SLACK_NEXT = (s, it) => (s.kickflip
  ? `Handle ${s.by || 'the owner'}'s Slack message, which names kickflip: reply ${s.id} --text "<the outcome: the answer, the review link, the task filed>", which posts to its Slack thread, or reply ${s.id} --no-reply when it needs no words (a thanks)`
  : `Handle ${s.by || 'the owner'}'s Slack message: ${HANDLE}, then reply ${s.id} --no-reply${RECOMMEND(it.key, s.id)}; ${UNNAMED}`);
// The owner's word that became the newest on the card: the first of its messages since the card last closed (closed)
// that no orchestrator line in thread follows once it was handed over (threadOf's handed), nor a reply to the message's
// own event (which answers only that message), as {at, picked}: picked is the latest working mark once every such
// message has one; null when the orchestrator spoke last
// (docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md).
function ownerWordOf(said, thread, closed) {
  const spoke = thread.filter(answersOwner).map((m) => String(m.ts)).sort().pop() || '';
  const words = said.filter((m) => m.kind === 'item-message' && String(m.ts) > closed && !m.reply && !(m.handed && spoke > m.handed))
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  // docs/adr/2026-11-30-1200-a-cards-waiting-messages-make-one-wait-read-whole.md: one wait for every waiting message,
  // picked up only once the last of them is read, when it was.
  return words.length ? { at: String(words[0].ts), picked: words.every((m) => m.since) ? words.map((m) => m.since).sort().pop() : null } : null;
}

// Whether any of a card's records holds a judgment call made since its verification, or with none.
const unverifiedOf = (agents) => agents.some((a) => a.calls.some((c) => !a.verified || String(c.at) > String(a.verified.at)));

// docs/adr/2026-11-04-2300-each-lane-is-a-queue-for-the-orchestrator.md
// What a card's wait on the orchestrator is read from (orchestratorWaitOf), kept on the item only until buildBoard places
// it: when its build handed back and its stored Next, its oldest builder ask with no answer, its newest grill and
// prototype requests, when the pull refused it, the owner's word it waits on (ownerWord), when the card last changed state
// (limboFrom), whether its records hold unverified calls, and the session's writes on it: a thread line of Claude's
// other than a status, agent, move, refusal or board command line (staged, related, followup: the board writes those,
// not the session), a verify and a builder start. closed is when the card last closed.
function waitFactsOf(it, { agents, thread, events, scriptEvents, said, slackWords, refusedAt, closed }) {
  const answered = new Set(thread.filter((m) => m.kind === BUILDER_ASK.answer).map((m) => m.ask));
  const ask = thread.filter((m) => m.kind === BUILDER_ASK.ask && !answered.has(m.ask)).sort((a, b) => String(a.ts).localeCompare(String(b.ts)))[0];
  const requestAt = (kind) => events.filter((e) => isRequest(e, kind)).pop()?.ts || null;
  const lines = thread.filter((m) => m.who === 'claude' && !m.command && !['status', 'agent', MOVE].includes(m.kind) && m.line !== BUILD_REFUSED).map((m) => m.ts);
  return {
    handedBackAt: handedBackAt(agents), next: it.next || null, ask: ask ? { at: ask.ts, id: ask.ask, text: ask.text } : null,
    unasked: thread.filter((m) => m.line === 'planner-unasked').sort((a, b) => String(a.ts).localeCompare(String(b.ts))).map((m) => ({ at: m.ts, kind: m.detail })).pop() || null,
    unplaced: thread.filter((m) => m.line === 'visual-unplaced').map((m) => m.ts).sort().pop() || null,
    pages: thread.filter((m) => m.kind === VISUAL).map((m) => m.ts),
    grillAt: requestAt('grill'), prototypeAt: requestAt('prototype'), refusedAt, unblockedAt: it.unblocked_at || null, unblockCheck: it.unblock_check || null,
    // When the card's build last resumed from a pause (runs.mjs resumePaused's resumed line), for owedFrom.
    resumedAt: thread.filter((m) => m.kind === HUB && m.line === 'resumed').map((m) => String(m.ts)).sort().pop() || null,
    ownerWord: closed === null ? null : ownerWordOf(said, thread, closed),
    // docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md: each Slack message still owed its reply.
    slack: slackWords.map((m) => ({ at: String(m.ts), id: m.eventId, by: m.by || null, kickflip: m.kickflip, picked: m.state === 'working' ? m.since : null })),
    // docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md: each submission of
    // the owner's answers still owed its reply, by its first answer's event, with its notes.
    answers: said.filter((m) => owesReply(m) && (m.state === 'waiting' || m.state === 'working'))
      .map((m) => ({ at: String(m.ts), id: m.eventId, picked: m.state === 'working' ? m.since : null, notes: m.notes })),
    // docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: each PR comment still waiting.
    prComments: prComments(it),
    // When the newest script run ended or was declined: the orchestrator owes its next line on it.
    scriptAt: scriptEvents.filter((e) => e.kind !== SCRIPT_EVENTS.run).map((e) => String(e.ts)).sort().pop() || null,
    // A lapsed mark, a planner's end, a board or command line (a phase change, a question added) or an owner's answer
    // changes the card's state; chat doesn't.
    limboFrom: [it.created, it.sorted_at, it.waits_on_owner?.at, ...agents.map((a) => a.done),
      ...thread.filter((m) => m.command || m.kind === HUB).map((m) => m.ts), ...said.filter((m) => m.kind === 'owner-answer').map((m) => m.ts)]
      .filter(Boolean).map(String).sort().pop() || null,
    unverified: unverifiedOf(agents),
    // The newest planner run still waiting on the orchestrator's answer (runWaits).
    run: agents.filter((a) => runWaits(a, agents, thread, repliedAt(events))).map((a) => ({ at: String(a.done), kind: a.kind, name: agentName(a) })).sort((a, b) => a.at.localeCompare(b.at)).pop() || null,
    // docs/adr/2026-11-15-1030-a-triaged-task-owes-an-investigate-wait-until-its-notes-are-written.md
    // A "Triaged:" line is no reply: item triage no longer writes one, but a thread from before still holds it. A task
    // triaged into staging owes its staging wait instead (docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md).
    triagedAt: it.triaged && !it.triaged.investigated_at && it.triaged.phase === it.phase && it.phase !== 'staging'
      && !thread.some((m) => String(m.ts) > it.triaged.at && m.who === 'claude' && !m.kind && !m.command && !m.line && !String(m.text ?? '').startsWith('Triaged:'))
      ? it.triaged.at : null,
    writes: [...lines, ...agents.flatMap((a) => [a.verified?.at, a.started])].filter(Boolean).map(String).sort(),
  };
}

// docs/adr/2026-10-29-1729-a-device-app-card-carries-an-install-link.md
// older: the PR's head has moved past the commit the build came from; unknown heads never read older.
function installOf(install, pr) {
  if (!install?.url) return null;
  const sha = install.sha ? String(install.sha).toLowerCase() : null;
  const head = pr?.headRefOid ? String(pr.headRefOid).toLowerCase() : null;
  return { url: install.url, label: install.label || null, builtAt: install.built_at || null, sha, older: Boolean(sha && head && !head.startsWith(sha)) };
}

// Why GitHub wouldn't merge the PR now, one short reason each; none means approved, CI green (or none) and the merge
// state CLEAN. checks: {state, pending?, failing?: [name]}. needsApproval false, on a card no reviewer is on, waits on a
// review only while GitHub asks for one or for changes (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md).
// board.mjs merge refuses on the same reasons.
export function mergeBlockers(pr, { needsApproval = true } = {}) {
  if (pr?.state !== 'OPEN') return [`PR is ${String(pr?.state || 'unknown').toLowerCase()}`];
  const { state, pending, failing } = pr.checks || {};
  return [
    pr.isDraft && 'it is a draft',
    !reviewed(pr, needsApproval) && `review: ${String(pr.reviewDecision || 'none').toLowerCase().replace(/_/g, ' ')}`,
    state === 'fail' && `failing: ${failing?.length ? failing.join(', ') : 'a check'}`,
    state === 'pending' && `pending: ${pending ? plural(pending, 'check') : 'checks'}`,
    pr.mergeStateStatus !== 'CLEAN' && `merge state: ${String(pr.mergeStateStatus || 'unknown').toLowerCase()}`,
  ].filter(Boolean);
}
const mergeable = (pr, needsApproval) => !mergeBlockers(pr, { needsApproval }).length;

// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md
// The phases a Todo card owes the owner's Implement from; a staged or ready one has had it.
export const OWES_IMPLEMENT = ['new', 'discussing'];
// The orchestrator's mark on raw item it (implement or close), or null: a mark holds the phase and lane it was set in
// (questions.mjs ownerMark) and stands only while the card keeps both, so no stored mark owes what the card's state
// contradicts. A mark from before marks held them stands as it was. An item with no phase or lane yet reads new in
// Todo, as the board's settle pass writes it.
export const markedState = (item) => ({ phase: item.phase || 'new', lane: item.lane || 'todo' });
function ownerWaitOf(it) {
  const mark = it.waits_on_owner;
  if (!mark) return null;
  const now = markedState(it);
  if (mark.phase !== undefined && (mark.phase !== now.phase || mark.lane !== now.lane)) return null;
  return mark.on;
}

// What the owner acts on next, or null: {kind, url, label}, url relative to the site root. kind is pick (a prototype
// question), questions, ready (a draft's review, then Ready on GitHub), close (the owner's Done, closeOf), steps (manual
// steps on an approved PR, which the session never merges on its own) or merge (the open card's Merge, while the board's
// auto-merge is off, and always on a verified branch held for it), or, ahead of all of them, stalled (a card the
// orchestrator stalled, cleared by a message in its thread), then script (an offered script waiting on the owner's Run
// or Decline in its thread). respond, a recommended reply waiting on the owner's answer at its source, comes after
// every other owner action and before open items, so the card's own taps stay first. The owner's block only stops the automatic pull, so a blocked card has actions
// like any other (docs/adr/2026-11-05-0500-held-only-stops-the-automatic-pull.md).
function actionOf(it, questionById, autoMerge) {
  const thread = `#selectedCard=${encodeURIComponent(it.key)}`;
  // An offered script waits on the owner even on a Done card: a script posted after the merge still needs its Run or Decline.
  if (closedLane(it)) return it.scriptWaiting ? { kind: ACTION_KIND.script, url: thread, label: 'Run or decline the script' } : respondOf(it);
  if (it.stalled) return { kind: ACTION_KIND.stalled, url: thread, label: `stalled: ${it.stalled}` };
  if (it.scriptWaiting) return { kind: ACTION_KIND.script, url: thread, label: 'Run or decline the script' };
  const merge = mergeOwed(it, autoMerge) ? { kind: ACTION_KIND.merge, url: thread, label: 'Merge' } : null;
  if (it.ownerWait === 'implement' && it.lane === 'todo' && OWES_IMPLEMENT.includes(it.storedPhase || 'new')) return { kind: ACTION_KIND.implement, url: `${thread}&reply`, label: 'Tap Implement' };
  // docs/adr/2026-11-12-0800-reply-close-marks-a-card-waiting-to-be-closed.md
  // docs/adr/2026-12-07-0100-open-items-come-after-an-owed-action.md: the owner's Done waits until the card's questions settle.
  if ((it.ownerWait === 'close' || it.doneWait) && !asking(it)) return closeOf(it);
  // docs/adr/2026-11-16-1000-a-blocked-card-owes-the-owner-nothing.md: past Implement and Done, a blocked card has no
  // review or steps nudge; its merge only reaches placeOwnerWait, which turns it into the disabled Merge button.
  if (it.blocked) return merge ?? respondOf(it) ?? openItemsOf(it, questionById);
  if (it.waitsOn === 'ready') return { kind: ACTION_KIND.ready, url: it.pr.url, label: `Review draft PR #${it.pr.number}` };
  if (stepsOwed(it)) return { kind: ACTION_KIND.steps, url: thread, label: 'Run the manual steps, then merge' };
  return merge ?? respondOf(it) ?? openItemsOf(it, questionById);
}

// The card's oldest recommended reply as its action, linking the message it answers, with its id for the Dismiss.
export const respondLabel = (r) => `Reply to ${OUTSIDE[r.source].name} message`;
function respondOf(it) {
  const [r] = it.recommends;
  return r ? { kind: ACTION_KIND.respond, url: r.url, label: respondLabel(r), id: r.id } : null;
}

// docs/adr/2026-12-07-0100-open-items-come-after-an-owed-action.md
// The card's open questions or prototype pick as its action, or null: the last of its actions, so one the card owes
// besides is never hidden by them.
function openItemsOf(it, questionById) {
  if (!asking(it)) return null;
  const q = questionById.get(it.questions.first);
  if (PROTOTYPE_URL.test(q?.url || '')) return { kind: ACTION_KIND.pick, url: `questions.html#${q.id}`, label: 'Prototypes ready: pick a take' };
  return { kind: ACTION_KIND.questions, url: `questions.html#${it.questions.first}`, label: `Answer ${plural(it.questions.open, 'question')}` };
}

// docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md
const mergeOwed = (it, autoMerge) => it.waitsOn === 'merge' && (!autoMerge || it.mergeReady) && !it.merging && it.prs.every((p) => ['MERGED', 'CLOSED'].includes(p.state) || mergeable(p, it.reviewers.length > 0));
const stepsOwed = (it) => it.waitsOn === 'merge' && it.manualSteps.length > 0 && !it.mergeReady;

// docs/adr/2026-12-05-0249-the-footer-reads-action-needed-and-next-names-whats-yours.md
// docs/adr/2026-12-07-1200-a-cards-next-reads-the-order-of-its-action.md
// What a card's Next line names in place of its Next while its action is one of these: the first thing of the owner's
// in the order actionOf picks them, a script, their Done (an owner step in its own words), the manual steps or the
// Merge, then open questions or a pick, and how many more wait behind it. Null for any other action, whose card keeps
// its Next.
const NAMED_ACTIONS = new Set([ACTION_KIND.pick, ACTION_KIND.questions, ACTION_KIND.script, ACTION_KIND.steps, ACTION_KIND.merge, ACTION_KIND.close, ACTION_KIND.respond]);
function ownerNextOf(it, autoMerge) {
  if (!NAMED_ACTIONS.has(it.action?.kind)) return null;
  const open = !closedLane(it);
  const [first, ...more] = [
    it.scriptWaiting && 'Run the script',
    open && !asking(it) && (it.ownerWait === 'close' || it.doneWait) && (it.doneWait?.step || 'Done'),
    open && !it.blocked && stepsOwed(it) && 'Run the steps',
    open && mergeOwed(it, autoMerge) && !(stepsOwed(it) && !it.blocked) && 'Merge',
    ...it.recommends.map(respondLabel),
    asking(it) && plural(it.action.kind === ACTION_KIND.pick ? 1 : it.questions.open, 'open item'),
  ].filter(Boolean);
  return more.length ? `${first} +${more.length}` : first;
}

// docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md: the owner's Done as an action, for the orchestrator's
// close mark or the Done the card waits on from its state (doneWait): its owner step's words as the label, with step,
// and its code check, when it has them.
function closeOf(it) {
  const { step, check } = it.doneWait || {};
  return { kind: ACTION_KIND.close, url: `#selectedCard=${encodeURIComponent(it.key)}&reply`, label: step || TAP_DONE, ...(step ? { step } : {}), ...(check ? { check } : {}) };
}

const asking = (it) => Boolean(it.questions && it.questions.state !== 'resolved' && it.questions.open > 0);
const ASKING = new Set([ACTION_KIND.pick, ACTION_KIND.questions]);

// docs/adr/2026-11-02-1745-a-todo-card-that-nothing-blocks-has-build.md
// The open card's Build: on a work card still unstarted in Todo, blocked by the owner or not, that waits on nothing from the owner and
// has a take picked on its prototypes (noTakePicked). On a card an unfinished dep blocks, the tap bumps it
// (docs/adr/2026-11-05-0802-todo-has-no-queue.md).
const buildableOf = (it) => it.kind === 'work' && it.lane === 'todo' && !it.action && !it.unpicked;

// docs/adr/2026-11-03-0504-a-prototype-pick-is-the-builds-go.md
// Whether an answer choosing choice on question q (an owner.json item) is a card's prototype answer that picks none of
// its takes, the owner having cleared the pick to leave only a note.
export const picksNoTake = (q, choice) => /^item:/.test(q.topic || '') && PROTOTYPE_URL.test(q.url || '') && !(q.options || []).some((o) => o.id === choice);
// Whether an answer choosing choice on question q is a card's prototype answer that picks one of its takes.
export const picksTake = (q, choice) => /^item:/.test(q.topic || '') && PROTOTYPE_URL.test(q.url || '') && (q.options || []).some((o) => o.id === choice);
// The note a question an Implement tap skipped is resolved with.
export const IMPLEMENT_SKIPPED = 'Skipped: you tapped Implement';
// Card key's answers to its prototype questions and prototype requests on any of its questions (ownerQuestion views)
// go by chain, a question and the rounds that follow it (round_of). A chain whose newest input is a request or an answer
// that picks none of the takes leaves the card unready to build
// (docs/adr/2026-11-03-1803-a-question-asked-for-a-prototype-is-resolved.md,
// docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md).
// → the newest such input's {id, note}, or null.
export function noTakePicked(questions, key) {
  const mine = questions.filter((q) => q.topic === `item:${key}`);
  const byId = new Map(mine.map((q) => [q.id, q]));
  const chainOf = (q) => (byId.has(q.round_of) ? chainOf(byId.get(q.round_of)) : q.id);
  // An Implement tap's skip of a chain's question, or a close of one as moot (question resolve), ends the chain's inputs
  // older than it (docs/adr/2026-12-04-0200-a-moot-note-ends-a-prototype-round-unpicked.md).
  const skippedAt = new Map();
  for (const q of mine) {
    const ended = q.resolved === IMPLEMENT_SKIPPED ? q.resolved_at : q.moot_at;
    if (ended) skippedAt.set(chainOf(q), String(ended));
  }
  const again = (q, ts, picksNone) => picksNone && !(String(ts) < (skippedAt.get(chainOf(q)) ?? ''));
  const inputs = [...mine.filter((q) => PROTOTYPE_URL.test(q.url || '')).flatMap((q) => q.answers.map((a) => ({ q, a, again: again(q, a.ts, picksNoTake(q, a.choice)) }))),
    ...mine.filter((q) => q.request?.kind === 'prototype-request').map((q) => ({ q, a: q.request, again: again(q, q.request.ts, true) }))].sort((x, y) => String(x.a.ts).localeCompare(String(y.a.ts)));
  const newest = new Map(inputs.map((input) => [chainOf(input.q), input]));
  const last = inputs.filter((input) => input.again && newest.get(chainOf(input.q)) === input).at(-1);
  return last ? { id: last.q.id, note: last.a.note.replace(/\s+/g, ' ').trim() } : null;
}
// docs/adr/2026-11-03-1646-a-prototype-answer-with-no-pick-prototypes-again.md
// A Todo card's Next while noTakePicked holds it: the card is prototyping, and the next round is its way out.
export const PROTOTYPE_AGAIN = 'Prototype again';

// docs/adr/2026-10-29-1639-the-lane-follows-who-acts-next.md
// A card only the owner can move on goes to In Review, apart from a Todo card waiting on its questions, which stays in
// Todo (docs/adr/2026-10-30-1309-an-unstarted-card-waits-on-its-questions-in-todo.md). One Claude still works on, or one already
// waiting on the reviewers, keeps its lane; either way it carries its action. A card that waits on the owner's Done
// from its state goes to In Review with its close action (docs/adr/2026-11-28-2345-a-done-wait-is-a-close-action.md).
// A card whose only open questions are its builder's deferred asks waits on the owner from where it is, with Open
// questions and no Action needed (docs/adr/2026-11-04-0247-a-builder-asks-the-orchestrator-mid-build.md).
// docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md: a blocked card's Merge shows disabled,
// mergeBlocked its tooltip naming what blocks it, with no Action needed.
const MERGE_BLOCKED_NEXT = 'Merges once unblocked';
// A work card's footer words between its phase and its bars, in the order they draw: the owner's block, what else blocks it, a
// stale build or review, and a paused build's words. The browser draws each entry by its
// kind and compares none of the card's fields (docs/adr/2026-11-16-1200-the-server-sends-a-cards-footer-and-builder-words.md).
// A pause stands in for the block that caused it, so its cause's block is left out.
export function footerOf(it) {
  const pause = it.lane === 'progress' ? it.builder?.pause ?? null : null;
  const footer = [];
  if (it.ownerBlock && pause?.cause !== 'held') {
    footer.push({ kind: 'owner-block', until: it.ownerBlock.until, then: it.lane === 'todo' ? 'It starts on its own then, once nothing else blocks it.' : 'Claude picks it up again then.' });
  }
  if (pause?.cause !== 'blocked') {
    const until = it.blockedUntil ? `${it.blockedBy.length ? ' and until' : 'blocked until'} ${it.blockedUntil}` : '';
    const tail = until + (it.blockReason && (it.blockedBy.length || until) ? `, ${it.blockReason}` : '');
    if (it.blockedBy.length || tail) footer.push({ kind: 'blocked', lead: 'blocked by ', deps: it.blockedBy, tail });
  }
  if (!it.stalled && it.stale && it.phase !== 'stale') footer.push({ kind: 'stale', words: 'stale' });
  if (pause) footer.push({ kind: 'pause', paused: Boolean(pause.paused), words: `${pause.paused ? 'paused' : 'pausing'} · ${pause.words}` });
  return footer;
}
// docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md
// The one block check: what blocks built card it as words after "blocked": "by the owner", "by #53, #54" and "until
// <condition>", joined with "and", or '' when nothing does (it.blocked). Every transition a block holds reads it: staged
// to ready, a build's start, restart and resume, the PR opening and leaving draft, review links, the Merge and the land.
export const blockWordsOf = (it) => [it.ownerBlock && 'by the owner', it.blockedBy?.length && `by ${it.blockedBy.map((d) => d.ref).join(', ')}`, it.blockedUntil && `until ${it.blockedUntil}`].filter(Boolean).join(' and ');
const mergeBlockedWords = (it) => `Blocked ${blockWordsOf(it)}`;
// docs/adr/2026-11-14-0031-a-land-step-reads-landables-skips.md: what a verified built card's land skips for, given
// runs.mjs landable's skip: a gone worktree, which a block can't hide, else what blocks the card, else landable's.
export const landSkipOf = (it, skip) => (skip?.step === 'worktree-gone' ? skip
  : it.blocked ? { step: 'blocked', blocked: blockWordsOf(it) } : skip ?? null);
// The words of a land step on the card's status line, as the held and skip lines on its thread read them.
export const landWordsOf = (step) => LAND_WORDS[step.step].card(step);
// The card's land step from its landStep inputs (workItem landFrom) and what blocks it; the card's status line reads
// the step's words (public/ui-cards.js). An unpushed land reads as a fault until its lander runs.
function landOf(it) {
  if (!it.landFrom) return null;
  const step = landStep({ ...it.landFrom, skip: landSkipOf(it, it.landFrom.skip) });
  if (it.landFrom.unpushed && step.step !== 'running') {
    const unpushed = { ...it.landFrom.unpushed, then: step };
    return { ...step, step: 'fault', unpushed, words: LAND_WORDS.unpushed.card({ unpushed }) };
  }
  return { ...step, words: LAND_WORDS[step.step].card(step) };
}
function placeOwnerWait(it, questionById, autoMerge) {
  it.action = actionOf(it, questionById, autoMerge);
  it.mergeBlocked = it.action?.kind === ACTION_KIND.merge && it.blocked ? mergeBlockedWords(it) : null;
  if (it.mergeBlocked) Object.assign(it, { action: null, next: MERGE_BLOCKED_NEXT });
  // A builder's deferred asks are no action, so the Done the card waits on stays its action.
  if (it.action?.kind === ACTION_KIND.questions && it.questions.fromAsks) {
    Object.assign(it, { action: it.doneWait ? closeOf(it) : null, waitsOn: 'owner', next: it.action.label });
    return;
  }
  if (it.action?.kind === ACTION_KIND.merge && !it.mergeReady) it.next = (it.pr?.reviewDecision === 'APPROVED' ? OWNER_MERGE_NEXT : UNREVIEWED_MERGE_NEXT).ready;
  // A card waiting on its Done from its state waits for it in In Review, with no bump.
  if (it.doneWait && it.action?.kind === ACTION_KIND.close) {
    Object.assign(it, { lane: 'review', next: it.action.label, bumpable: false, bumpedAt: null });
    return;
  }
  // docs/adr/2026-11-12-2300-a-finished-ask-waits-in-todo-with-an-orange-close.md: an ask stored In Review before that
  // stays there with the close mark, waiting on the owner's Done, with no phase.
  if (it.action?.kind === ACTION_KIND.close && it.lane === 'todo' && it.storedLane === 'review' && !it.ownerBlock) {
    Object.assign(it, { lane: 'review', waitsOn: 'owner', next: it.action.label });
    return;
  }
  const ownerOnly = it.lane === 'todo' || it.waitsOn === 'ready' || (it.lane === 'progress' && it.waitsOn === 'owner');
  // A stalled card stays in the lane it stalled in, and so does one with a script waiting on Run or a recommended reply.
  if (!it.action || !ownerOnly || it.stalled || it.action.kind === ACTION_KIND.script || it.action.kind === ACTION_KIND.respond) return;
  const lane = it.lane === 'todo' && (ASKING.has(it.action.kind) || it.action.kind === ACTION_KIND.implement || it.action.kind === ACTION_KIND.close) ? 'todo' : 'review';
  Object.assign(it, { lane, waitsOn: it.waitsOn === 'ready' ? 'ready' : 'owner', next: it.action.label });
}

// docs/adr/2026-10-29-1639-a-started-card-never-returns-to-todo.md
// docs/adr/2026-11-03-0202-a-card-moves-to-in-progress-only-once-building-starts.md
// A work card has started once it is stored past Todo (cards.mjs placeIn: a build's start moves it, a block or a
// launch that failed moves it back); one never placed, once building has: a build agent's record, running or finished.
// A PR, a pushed branch and a hand-back place it on their own (laneOf).
const started = (storedLane, agents) => (storedLane ? storedLane !== 'todo' : agents.some(movesCard));

// docs/adr/2026-11-03-0237-an-in-progress-card-always-has-a-builder-line-or-a-next.md
// An In Progress card shows its builder line while a builder record is open, else its Next. buildBoard gives one with
// neither this as its Next; owesNext is cards.mjs's check before a write that would leave one so.
export const NO_NEXT = 'none set yet';
// Whether a work item's item file entry and builder records leave its card started with no open record and no Next, where
// nothing else gives it a line or places it: a PR or pushed branch (GitHub or the owner's merge words most of those,
// and buildBoard's gap the rest), a hand-back, a hold, or Done.
export function owesNext(item, records) {
  const agents = records.filter((r) => r?.started);
  if (item.next || hasPR(item) || item.pushed || item.held || item.lane === 'done' || handedBackAt(agents)) return false;
  return !agents.some((r) => !r.done) && started(item.lane, agents);
}

// Two kinds of agent: planners, the grill and prototype agents, which write no output code, and implementers, every
// other kind. A planner works toward a build, so it never starts a card or puts it in In Progress, and its lines are
// the owner's blue (docs/adr/2026-11-03-0202-a-card-moves-to-in-progress-only-once-building-starts.md,
// docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md).
// A visual agent is a planner too, drawing one page for the thread beside whatever else runs on the card: it is no
// card's work, so the card's status and its arrival for a grill pass it by
// (docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md).
export const VISUAL = 'visual';
// docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md
// A reviewer is a planner too: the owner's /review has it attack the card's diff, or its plan before there is one, and
// post its findings in the thread, beside whatever else runs on the card, moving nothing.
export const REVIEWER = 'reviewer';
// The kinds that run beside a card's work rather than as it: not the card's status line, no hold on its grill or its
// staged questions, one of each at a time per card.
const BESIDE = new Set([VISUAL, REVIEWER]);
export const beside = (agent) => BESIDE.has(agent.kind);

// data/queued-planners.json keys a waiting agent by its card and kind, so a reviewer and a grill on one card both wait.
export const queuedPlannerKey = (card, kind) => `${card}#${kind}`;
export const queuedPlannerCard = (queuedKey) => queuedKey.split('#')[0];
// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// A helper is an agent another agent on the card asked for (board.mjs agent launch), with a task, under its own name:
// an implementer, which takes a slot only when it writes (in its own worktree off the card's branch).
export const HELPER = 'helper';
// docs/adr/2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md: a research planner reads and measures on a
// Todo card and reports, building nothing.
export const RESEARCH = 'research';
const PLANNERS = new Set(['grill', 'prototype', RESEARCH, VISUAL, REVIEWER]);
// The Todo phase each planner works its card in, which its brief moves the card to.
export const PLANNER_PHASE = { grill: 'grilling', prototype: 'prototyping', [RESEARCH]: 'researching' };
// The planner whose phase phase is, or undefined for any other phase.
export const plannerOfPhase = (phase) => Object.keys(PLANNER_PHASE).find((kind) => PLANNER_PHASE[kind] === phase);
export const plans = (agent) => PLANNERS.has(agent.kind);
export const builds = (agent) => !plans(agent);
// docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md
// A planner run that ended from this time on waits on the orchestrator until it answers the run's output; one that ended
// before waits on nobody, as it did.
export const RUN_WAITS_FROM = '2026-12-07T01:00:00.000Z';
// Whether raw thread line m answers an agent run that ended before it: the orchestrator's own message, a command it ran,
// its answer to a builder's ask, or the questions it published. The board's own lines and the owner's words answer none.
const answersRun = (m) => m.who === 'claude' && (m.command ? true : !m.kind || m.kind === BUILDER_ASK.answer || m.line === 'questions-added');
// When the orchestrator replied to the card's events (reply <event id>), which live on the events, not in the thread.
const repliedAt = (events) => events.flatMap((e) => [e?.reply, ...(e?.replies || [])]).map((r) => r?.at).filter(Boolean).map(String);
// Whether planner run a, among the card's agents, waits on the orchestrator: ended since RUN_WAITS_FROM with no answering
// line (answersRun), reply (repliedAt) or other agent's start after its end. A build's hand-back has its own waits (calls,
// checking).
const unanswered = (end, agents, lines, replies) => !lines.some((m) => String(m.ts) > String(end) && answersRun(m))
  && !replies.some((t) => t > String(end))
  && !agents.some((x) => x.started && String(x.started) > String(end));
const runWaits = (a, agents, lines, replies) => plans(a) && Boolean(a.done) && String(a.done) >= RUN_WAITS_FROM && unanswered(a.done, agents, lines, replies);
// docs/adr/2026-11-24-0200-a-read-only-helper-never-moves-a-card.md
// Whether a build agent's record places its card: not a read-only helper, as pullOf's running counts it.
export const movesCard = (agent) => builds(agent) && !(agent.kind === HELPER && !agent.writes);
// A planner's word, never a builder phase: its card reads it before the planner's first line and leads each line with
// it (docs/adr/2026-11-04-0131-every-new-task-is-grilled-or-prototyped-at-once.md). A running visual agent's card
// reads generating visual.
export const PLANNER_WORD = { ...PLANNER_PHASE, [VISUAL]: 'generating visual' };
// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The kinds of agent the board launches only from the orchestrator's brief, and a card's status word while the
// orchestrator owes that brief (a reviewer's has none).
export const BRIEF_KINDS = ['grill', 'prototype', RESEARCH, VISUAL, REVIEWER];
const BRIEF_WORD = { grill: 'preheating', prototype: 'planning prototype', [RESEARCH]: 'planning research', [VISUAL]: 'planning visual' };
// The brief kinds an ask's --request names, one for each of the page's request rows (ui.js REQUESTS). Research has no
// row: an ask asks for it with /research in its words (slashAsk).
export const ASK_REQUESTS = BRIEF_KINDS.filter((k) => k !== RESEARCH);

// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
// The words for what the orchestrator did to a card's run (build, land), as its status line and thread line read:
// "land stopped by orchestrator".
export const orchestratorDid = (run, act) => `${run} ${act} by orchestrator`;
export const stoppedWords = (run) => orchestratorDid(run, 'stopped');
// The owner's request of a planner kind on a card: a Grill tap (grill-more, on the card or one of its questions) or a
// card's Prototype tap (prototype-request with no question: a question's reads requested instead). Under way while a planner of that kind runs, or while the newest request has no reply, no
// question was posted after it and no planner of that kind that started with or after it has finished; the board
// server opens the planner in the request's own millisecond.
const REQUEST_KIND = { grill: 'grill-more', prototype: 'prototype-request' };
const isRequest = (e, kind) => e.kind === REQUEST_KIND[kind] && !(kind === 'prototype' && e.data?.question);
function planningOf(kind, events, agents, askedAt) {
  if (agents.some((a) => a.kind === kind && a.started && !a.done)) return true;
  const last = events.filter((e) => isRequest(e, kind)).pop();
  return Boolean(last && !last.reply && !askedAt.some((t) => String(t) > String(last.ts))
    && !agents.some((a) => a.kind === kind && a.done && String(a.started) >= String(last.ts)));
}

// docs/adr/2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md
// How long a prototype request may wait with no prototype agent running before the board raises it to the session.
export const PROTOTYPE_WAIT = 30 * 60000;
// The prototype requests on a built board's open cards still waiting on their prototype, while no prototype agent runs on
// the card: the card's own request while it is under way, and each of its questions reading requested.
// → [{key, request, question?, since}], since being the request's time.
export function prototypeWaits(built, events) {
  const out = [];
  for (const it of built.items) {
    if (closedLane(it) || (it.agents || []).some((a) => a.kind === 'prototype' && a.started && !a.done)) continue;
    const own = it.prototyping && events.filter((e) => e.data?.key === it.key && isRequest(e, 'prototype')).pop();
    if (own) out.push({ key: it.key, request: own.id, since: own.ts });
    for (const q of built.owner.filter((x) => x.topic === `item:${it.key}` && x.state === 'requested' && x.request.kind === 'prototype-request')) out.push({ key: it.key, request: q.request.id, question: q.id, since: q.request.ts });
  }
  return out;
}

// An item's agents, oldest first, from its records by agent name. A past run's record (runs.mjs keepPastRun, named
// past-<ms>) is no agent of the card; only the thread, which folds its lines, asks for it with withPast.
function agentsOf(records = {}, withPast = false) {
  return Object.entries(records).filter(([name, r]) => r && typeof r === 'object' && (withPast || !name.startsWith('past-'))).map(([name, r]) => ({
    name, kind: providerOf(r.kind) || null, model: r.model || (r.kind === 'opus' || r.kind === 'sonnet' ? r.kind : null), label: r.label || null, started: r.started || null, eta: r.done ? null : r.eta || null, done: r.done || null,
    // pid: the headless process the board launched for it (runs.mjs recordSession), none for a session's own agent.
    log: r.session?.log || null, pid: r.session?.pid ?? null, calls: Array.isArray(r.calls) ? r.calls : [], summary: r.summary || null, verified: r.verified || null, stopped: r.stopped || null, handed_back: r.handed_back || null, ...(r.pause ? { pause: r.pause } : {}), ...(r.rerun ? { rerun: r.rerun } : {}),
    ...(r.kind === HELPER ? { writes: Boolean(r.writes), requested: r.requested || null } : {}), ...(r.waits ? { waits: r.waits } : {}),
    ...(r.kind === REVIEWER ? { target: r.target || 'plan' } : {}), ...(r.notes ? { notes: r.notes } : {}),
  })).sort((a, b) => String(a.started || '').localeCompare(String(b.started || '')) || a.name.localeCompare(b.name));
}
// The worktree path the newest builder record keeping one names (board/worktree.mjs makeWorktree), or null. The board
// server drops it once land has removed the folder.
export function worktreeOf(records = {}) {
  return Object.values(records).filter((r) => r?.worktree?.path).sort((a, b) => String(a.started || '').localeCompare(String(b.started || ''))).at(-1)?.worktree.path ?? null;
}

// An install builder takes precedence so another running agent cannot hide the install's build state. A phased line
// ("Testing: <detail>") reads "Testing · <detail>" on the card; a line with no phase, from builder done's note or from
// before phases, reads as written (docs/adr/2026-11-03-0128-a-builder-status-line-is-a-phase-and-a-short-detail.md). Before the
// first line a build's progress is null, which the card reads as starting, whoever opened the record
// (docs/adr/2026-11-03-1718-a-card-reads-starting-from-its-tap-with-one-dispatched-mark.md). While a build runs, its line wins over a running
// planner's; with only planners running the line is theirs, marked planner
// (docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md).
// The phase the card's latest build reached: its newest phased line since that build started, kept after the build ends,
// never a planner's (docs/adr/2026-11-03-2024-every-in-progress-card-shows-its-phase-bars.md).
function reachedPhaseOf(agents, lines = []) {
  const since = agents.filter(builds).map((a) => String(a.started || '')).filter(Boolean).sort().pop();
  if (since === undefined) return null;
  return stepOf(lines.filter((m) => m.kind === 'status' && m.phase && !m.planner && String(m.ts) >= since).sort((a, b) => String(a.ts).localeCompare(String(b.ts))).pop()?.phase) || null;
}
// docs/adr/2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md: a line's build step,
// a line written in the testing step, which a builder's own tests in building replaced, reading building.
const stepOf = (phase) => (phase === 'testing' ? 'building' : phase);

// A run's silence is the time since its newest progress line or movement in its worktree's Claude transcript (moved
// {<worktree path>: ms}, snapshot.mjs readSnapshot); a run with no readable transcript has its progress lines alone. alive is
// whether the card's headless process lives (snapshot.mjs readSnapshot alive), null when the board tracks none for it, or
// 'held' while the board holds its launch for a usage pause: held, never stale, since the board launches it once the
// pause lifts (runs.mjs reviveHeadless), so it is no wait on the orchestrator.
// A live one is never stale; a gone one is stale at once; an untracked one is stale after BUILDER_STALE_AFTER of silence
// (docs/adr/2026-11-13-2030-stale-is-a-footer-word-after-15-minutes.md).
// A run the orchestrator stopped (a record's stopped {run, at}, written since that record last started) reads stopped
// with its words from the stop, gone and waiting on the orchestrator from then.
// The card's running reviewer as its row reads it, {target: 'diff' | 'plan', since}, or null while none runs.
function reviewerOf(agents) {
  const running = agents.filter((a) => a.kind === REVIEWER && a.started && !a.done).at(-1);
  return running ? { target: running.target || 'plan', since: running.started } : null;
}
// docs/adr/2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md
// What a running build's land is doing, as its live line reads it, or null: an open wait for a test slot or the land
// lock (hub-lines.mjs waitsOf), the newest, over every status line, aged from when it began; else, when the newest
// status line is the land's test run (runs.mjs testReport), Testing while it runs and red Land failed once it failed.
// → {word, the glance's word; words, the live line's; at; failed}
const LAND_WAITS = {
  'test-waiting': (m) => (m.retry ? ['Retrying', `Retrying: waiting to test · ${m.waitFor} is testing first`] : ['Waiting to test', `Waiting to test · ${m.waitFor} is testing first`]),
  'land-waiting': (m) => ['Waiting to land', `Waiting to land · ${m.waitFor} lands first`],
};
function landingOf(lines, line) {
  const over = waitsOver(lines);
  const wait = lines.filter((m) => m.kind === HUB && WAIT_LINES.includes(m.line) && !over.has(m.ts)).sort((a, b) => String(a.ts).localeCompare(String(b.ts))).pop();
  if (wait) {
    const [word, words] = LAND_WAITS[wait.line](wait);
    // A wait line written before it kept the card it waits on reads its thread words.
    return { word, words: wait.waitFor ? words : wait.text, at: wait.ts };
  }
  if (line?.phase !== 'landing' || !line.test) return null;
  if (line.test !== 'end') return { word: 'Testing', words: line.text.replace(/^[^:]*: /, 'Testing · '), at: line.ts };
  if (!(line.failed > 0)) return null;
  return { word: 'Land failed', words: `Land failed: ${line.failed} test${line.failed === 1 ? '' : 's'}`, at: line.ts, failed: true };
}
// The words of a card whose run's log ends on Claude's login error, as its live line and its thread's status line.
export const LOGGED_OUT_WORDS = 'Claude is logged out: run /login';
// loggedOut: whether an open run of the card ends on that error (snapshot.mjs readSnapshot), which reads in red until a run resumes.
function builderOf(agents, lines = [], now, movedAt = null, alive = null, loggedOut = false) {
  const open = agents.filter((a) => a.started && !a.done && !beside(a));
  const planner = open.every(plans);
  const running = planner ? open : open.filter(builds);
  const since = running.map((a) => String(a.started || '')).sort()[0];
  if (since === undefined) return null;
  // Only a still-running run's lines (a line from before lines kept their run counts by its time): a finished run
  // posts no closing line, and its last progress line no longer stands.
  const runs = new Set(running.map((a) => a.started));
  // A denial's red line (denials.mjs recordDenial) is no progress.
  const line = lines.filter((m) => m.kind === 'status' && !m.fault && (m.run === undefined ? String(m.ts) >= since : runs.has(m.run)) && (planner || !m.planner)).sort((a, b) => String(a.ts).localeCompare(String(b.ts))).pop();
  // A helper runs on Claude, and the card's own run names its kind while one runs.
  const own = running.filter((a) => a.kind !== HELPER).at(-1);
  const kind = running.some((a) => a.kind === BUILDER_KIND.install) ? BUILDER_KIND.install : own ? providerOf(own.kind) : 'claude';
  const stop = planner ? null : running.find((a) => a.stopped && String(a.stopped.at) >= String(a.started))?.stopped;
  const quiet = line?.ts || since;
  const silentSince = stop ? stop.at : movedAt !== null && movedAt > Date.parse(quiet) ? new Date(movedAt).toISOString() : quiet;
  const land = planner ? null : landingOf(lines, line);
  const progress = land ? land.words : line ? (line.phase || line.planner ? line.text.replace(': ', ' · ') : line.text || null) : planner ? PLANNER_WORD[kind] : null;
  const silent = now - Date.parse(silentSince);
  // Once a build asked to pause has paused it is neither live nor stale, since the board
  // resumes it when its cause clears (docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md).
  const pause = planner ? null : running.find((a) => a.pause)?.pause ?? null;
  const held = !planner && !stop && (alive === 'held' || Boolean(pause?.paused));
  const live = planner || held ? null : stop ? false : alive;
  const stale = held ? false : live === null ? silent >= BUILDER_STALE_AFTER : !live;
  // The builder line's words, before its age: a stop's words, else stopped (a gone process) then the progress line, or starting until the first one.
  const words = loggedOut ? LOGGED_OUT_WORDS : stop ? stoppedWords(stop.run) : [live === false && 'stopped', progress || (live === false ? null : 'starting')].filter(Boolean).join(' · ');
  return { progress, words, ...(loggedOut ? { loggedOut } : {}), phase: stepOf(line?.phase) || null, at: land?.at ?? quiet, ...(land ? { word: land.word } : {}), ...(land?.failed ? { failed: true } : {}), kind, planner, silentSince, stale, alive: live, held, stopped: stop ? stoppedWords(stop.run) : null,
    ...(pause ? { pause: { cause: pause.cause, words: pause.words, paused: Boolean(pause.paused) } } : {}) };
}

// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// What each cause of a card pause says once the builder has stopped ("It resumes once …") and when it resumes
// ("Resumed: …"). A bump-out (bumped) was a pause a bump past the cap made before the implementer limit counted cards
// In Progress; a record left with one resumes on the next pass
// (docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md).
export const PAUSE_CLEARS = {
  blocked: ['nothing blocks it', 'nothing blocks it'],
  held: ['you unblock it', 'unblocked'],
  usage: ['the usage pause lifts', 'the usage pause lifted'],
  bumped: ['a slot frees', 'a slot freed'],
};
// How long a build asked to pause may run on without reaching a stopping point before the board stops it.
export const PAUSE_HARD_STOP = 15 * 60_000;
// The card's open main build, the one a pause rides on, or null.
const mainBuild = (it) => (it.agents || []).find((a) => a.name === 'main' && a.started && !a.done && builds(a)) ?? null;
// Whether anything still pauses the card's build: a block, the owner's included, or a usage pause on its kind
// (usageHeld(kind)) or a usage limit that hasn't reset.
const stillPaused = (it, pause, kind, { now, usageHeld }) => it.blocked || usageHeld(kind ?? 'claude')
  || Boolean(pause.until && now < Date.parse(pause.until));
// One pass of the board's card pauses over built items. → {ask, drop, stop, resume}, each a list of keys: ask the
// running builds a usage pause on their kind (usageHeld(kind)) now holds, neither pausing already nor landing; drop
// the pauses whose cause cleared before their builder stopped; stop the builds still running PAUSE_HARD_STOP after
// they were asked; resume the paused builds nothing pauses any more, bumped cards' first (byBump), then the oldest
// pause first, each on its card's own slot.
export function pauseWork(items, { now = Date.now(), usageHeld, cap = MAX_IMPLEMENTERS }) {
  const out = { ask: [], drop: [], stop: [], resume: [] };
  const resumes = [];
  // docs/adr/2026-11-16-0300-a-blocked-in-progress-card-takes-no-slot.md: a build a block paused resumes only while the
  // cards holding a slot, the ones waiting to resume apart, are fewer than the cap.
  const waits = (it) => {
    const run = it.lane === 'progress' && mainBuild(it);
    return Boolean(run?.pause?.paused) && run.pause.cause === 'blocked' && !stillPaused(it, run.pause, run.kind, { now, usageHeld });
  };
  let held = items.filter((i) => i.kind === 'work' && i.lane === 'progress' && !i.blockedBy?.length && !asking(i) && !waits(i)).length;
  for (const it of items) {
    if (it.kind !== 'work' || it.lane !== 'progress') continue;
    const run = mainBuild(it);
    if (!run) continue;
    const { pause } = run;
    if (!pause) {
      if (it.builder?.phase !== 'landing' && usageHeld(run.kind ?? 'claude')) out.ask.push(it.key);
      continue;
    }
    const still = stillPaused(it, pause, run.kind, { now, usageHeld });
    if (pause.paused) { if (!still) resumes.push({ key: it.key, at: pause.paused }); continue; }
    if (!still) out.drop.push(it.key);
    else if (now - Date.parse(pause.at) >= PAUSE_HARD_STOP) out.stop.push(it.key);
  }
  const bump = bumpIn(items);
  for (const { key } of byBump(resumes.sort((a, b) => String(a.at).localeCompare(String(b.at))), (r) => bump(r.key))) {
    if (!waits(items.find((i) => i.key === key))) out.resume.push(key);
    else if (held < cap) { held++; out.resume.push(key); }
  }
  return out;
}

// docs/adr/2026-11-10-1400-the-auto-pass-re-reads-a-pause-before-dropping-it.md
// The drops a fresh read of the built items still lists: a Block writes the item file and then the builder's record, so
// a snapshot between the two reads the pause without the hold. → the keys of drops that fresh drops as well.
export function confirmedDrops(drops, fresh, opts) {
  const again = pauseWork(fresh, opts).drop;
  return drops.filter((key) => again.includes(key));
}

// The model the agent runs: a Claude kind's record holds it as model (opus or sonnet), a record without one reads from its kind.
// Records written before kind became the provider hold kind opus or sonnet, which read as kind claude with that model.
const MODEL_NAMES = { opus: 'Claude Opus', sonnet: 'Claude Sonnet', codex: 'Codex' };
export const modelName = ({ model, kind }) => MODEL_NAMES[model] || MODEL_NAMES[kind] || (kind === 'claude' ? MODEL_NAMES.opus : null);
export const providerOf = (kind) => (kind === 'opus' || kind === 'sonnet' ? 'claude' : kind);

// "Claude Opus implementer", "Claude Sonnet implementer", "Codex benchmarks": the model once, never "Claude Opus · Opus
// implementer" (owner, question int42-agents-look; owner ask on #89). A label's builder reads implementer, since Build
// means the package (docs/adr/2026-11-03-1549-a-todo-cards-button-reads-implement.md). A planner with a model is named by its
// kind: "Claude Sonnet prototype", "Claude Opus grill". A kind that is no model keeps its own word ("Prototype sketch").
function agentName(a) {
  // docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md: the owner's prototype pick names it Reviewer.
  if (a.kind === REVIEWER) return 'Reviewer';
  const model = modelName(a);
  const { kind } = a;
  const label = a.label?.replace(/\bbuilder\b/, 'implementer').replace(/\bBuilder\b/, 'Implementer');
  const lower = (t) => t[0].toLowerCase() + t.slice(1);
  if (model && plans(a)) return `${model} ${kind}`;
  if (model) return `${model} ${lower(label?.replace(/^(?:claude\s+)?(?:opus|sonnet|codex)\b\s*/i, '') || 'implementer')}`;
  const k = kind ? kind[0].toUpperCase() + kind.slice(1) : '';
  if (!k) return label || 'Implementer';
  if (!label) return k;
  return label.toLowerCase().includes(kind.toLowerCase()) ? label : `${k} ${lower(label)}`;
}

// docs/adr/2026-11-03-1313-an-answer-stops-waiting-once-its-acted-on.md
// Whether an owner answer at ts is acted on by its question's resolution: resolved, at or after ts when it records when.
// The note Send resolves an answered question with (questions.mjs resolveSentAnswers): the answer waits on the orchestrator
// until its next thread line, not on a resolution (docs/adr/2026-11-15-1200-an-answered-question-folds-on-send.md).
export const ANSWERED = 'Answered';
const resolvedSince = (q, ts) => Boolean(q.resolved) && (!q.resolved_at || String(q.resolved_at) >= String(ts));
// Whether the orchestrator acted on an owner answer at ts by resolving its question: Send's ANSWERED is not its act.
const actedBy = (q, ts) => resolvedSince(q, ts) && q.resolved !== ANSWERED;
// A question's state: open (no answer yet), answered (waiting for Claude), replied (Claude answered), requested (a
// prototype was asked for it), resolved (owner.json sets `resolved` and `resolved_at`). An answer newer than
// `resolved_at` reopens it; without `resolved_at` it stays resolved. Each answer is acted on once the question's
// resolution covers it. request is the owner's newest prototype-request or grill-more for it after its last answer: the
// question reads requested until a question naming it in round_of (a prototype's) or the grill's next questions on its
// card (a grill-more's) resolve it
// (docs/adr/2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md,
// docs/adr/2026-11-15-1100-grill-more-hands-its-question-to-the-grill.md). answerEvents are owner-answer events and
// requestEvents prototype-request and grill-more events, oldest first; questions.mjs reads their states to close a card's questions.
// reask is the owner's newest reask-request for a resolved question while it is newer than `resolved_at`: question add
// with reask_of resolves the question again once the session asks it again.
export function ownerQuestion(q, answerEvents, requestEvents = [], reaskEvents = []) {
  const answers = answerEvents.filter((e) => e.data?.id === q.id);
  const last = answers[answers.length - 1] || null;
  const after = (e, ...times) => Boolean(e) && times.every((t) => String(e.ts) > String(t || ''));
  const answeredAgain = Boolean(q.resolved && q.resolved_at && last && String(last.ts) > q.resolved_at);
  const req = requestEvents.filter((e) => e.data?.question === q.id && after(e, last?.ts)).at(-1);
  const resolved = q.resolved && !answeredAgain;
  const reask = resolved ? reaskEvents.filter((e) => e.data?.question === q.id && String(e.ts) > String(q.resolved_at || '')).at(-1) : null;
  const state = resolved ? 'resolved' : req ? 'requested' : !last ? 'open' : last.reply ? 'replied' : 'answered';
  const key = q.topic?.startsWith('item:') ? q.topic.slice(5) : undefined;
  const by = (actor) => (actor ? actorWord(actor, key) : undefined);
  return { ...q, askedBy: by(q.asked_by), resolvedBy: by(q.resolved_by), state, request: req ? { id: req.id, kind: req.kind, ts: req.ts, note: req.data.note || '', choice: req.data.choice || null } : null, reask: reask ? { id: reask.id, ts: reask.ts } : null,
    answers: answers.map((e) => ({ ts: e.ts, choice: e.data.choice || null, note: e.data.note || '', files: e.data.files || [], reply: e.reply, replies: e.replies, acted: resolvedSince(q, e.ts) })) };
}

// docs/adr/2026-11-02-1332-a-prototype-round-ends-with-a-one-take-confirm.md
// The prototype round a question belongs to: owner.json's `round`, set by `question add` with `round_of` and on a
// confirm an earlier board opened, else 1 for a question on a prototype page and 0 for any other.
export const roundOf = (q) => q.round ?? (PROTOTYPE_URL.test(q.url || '') ? 1 : 0);
// docs/adr/2026-11-03-0504-a-prototype-pick-is-the-builds-go.md
// The answer that settles round n among a topic's questions (ownerQuestion views): the newest of any answer to a
// confirm an earlier board opened and a question's last answer when it picks one of its takes, its note being the
// build's guidance; undefined while none has.
export function roundSettledBy(qs, n) {
  const settles = (q, a) => q.confirm_of || (q.options || []).some((o) => o.id === a.choice);
  return qs.filter((q) => roundOf(q) === n && q.answers.length).map((q) => [q, q.answers.at(-1)])
    .filter(([q, a]) => settles(q, a)).map(([, a]) => a)
    .sort((x, y) => String(x.ts).localeCompare(String(y.ts))).at(-1);
}
// A topic's latest round: making while a question in it has a request and no later round has arrived, closed once an
// answer settles it, back while one of its questions is unresolved, else none.
function roundState(qs) {
  const req = qs.find((q) => q.request?.kind === 'prototype-request' && !qs.some((x) => roundOf(x) > roundOf(q)));
  if (req) return { n: roundOf(req) + 1, state: 'making' };
  const n = Math.max(0, ...qs.map(roundOf));
  if (!n) return null;
  const settled = roundSettledBy(qs, n);
  if (settled) return { n, state: 'closed', take: settled.choice };
  return qs.some((q) => roundOf(q) === n && q.state !== 'resolved') ? { n, state: 'back' } : null;
}

// docs/adr/2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md
// A card's prototypes, for the viewer's rounds (prototype-switcher.js): each of
// its questions (ownerQuestion views) on a prototype page, oldest round first, and open while one of them waits on the
// owner's pick. null when it has none.
function prototypesOf(qs) {
  const rounds = qs.filter((q) => PROTOTYPE_URL.test(q.url || '')).map((q) => ({ n: roundOf(q), q: q.id, url: q.url, confirm: Boolean(q.confirm_of), state: q.state }))
    .sort((a, b) => a.n - b.n);
  return rounds.length ? { open: rounds.some((r) => r.state === 'open'), rounds } : null;
}

const add = (map, key, value) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
// list grouped by keyOf, each group in the list's order. → Map
const groupBy = (list, keyOf) => { const map = new Map(); for (const x of list) add(map, keyOf(x), x); return map; };

// A topic is resolved once every question in it is; questions without a known topic share "Other".
// A card's questions use topic `item:<file>/<id>`.
// The board supplies its title when owner.json has none, and names the card as card, so the page's board can leave the
// title out and name the topic from its card (server.mjs pageBoard). closed holds the topics of Done cards: one with no open
// question is resolved, so its answered questions never wait on Claude.
function ownerTopics(topics, questions, closed = new Set()) {
  const known = new Set(topics.map((t) => t.id));
  const all = [...topics];
  if (questions.some((q) => !known.has(q.topic))) all.push({ id: '', title: 'Other' });
  const byTopic = groupBy(questions, (q) => (known.has(q.topic) ? q.topic : ''));
  return all.map((t) => {
    const qs = byTopic.get(t.id) || [];
    const count = (s) => qs.filter((q) => q.state === s).length;
    const settled = qs.every((q) => q.state === 'resolved') || (closed.has(t.id) && !count('open'));
    const state = qs.length && settled ? 'resolved' : 'open';
    return { ...t, state, questions: qs.map((q) => q.id), open: count('open'), answered: count('answered'), replied: count('replied'),
      resolved: count('resolved'), round: roundState(qs) };
  }).filter((t) => t.questions.length);
}

// An item's thread: Claude's and GitHub's lines, the owner's messages and
// buttons from the board, and their answers to the item's questions,
// oldest first. working maps the event ids marked working in data/working.json (bin/wait-events.mjs writes them).
// Each owner message has a state: replied (Claude replied to its event), answered (a Claude line, or the reply to
// the thread's ask, came after it), working (marked, neither yet) or waiting. An item-message still working or
// waiting can be deleted or edited, and shows its latest ask-edited text (docs/adr/2026-10-29-1639-a-pending-ask-can-be-deleted-or-bumped.md)
// with the files each edit sent after its own. An ask's thread
// (key ask:<event id>), and a work item's whose fromAsk names an ask, opens with that ask. links [{key, ref, became}] are the
// work items an ask's thread links to: each adds a link line after the ask, and a linked ask counts as answered.
// moved lists the asks folded into this work item (data/ask-links.json): each shows at its own time, marked moved and
// answered. A work item's thread also takes the owner's messages from its asks' threads; the caller adds their lines.
// agents is the item's builder records by agent name: each adds a line when it started and one when it finished,
// which, like status lines, answer no message.
// docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md
// A button with no text box, or with nothing typed in it, posts a status line in the thread and never a message: a
// muted request entry carrying its command key, whose words are COMMANDS[command] (ui.js MARK_ICONS holds each one's
// icon). The orchestrator reads the key when the card has no clearly defined next step.
// A Grill, Prototype or Visual tap with nothing typed, or a resolved question's re-ask, is such an entry from its event;
// the session builds the planner's prompt from the event (docs/adr/2026-11-04-0131-every-new-task-is-grilled-or-prototyped-at-once.md).
// A bare Implement, a Block, Unblock or Done, and a New task sent with Implement are such lines from the thread file or ask.
// A request with text, a question's prototype, grill or visual request (its question, pick and note), a New task sent
// with a request and an answer are the owner's messages, with the tap's words as their footer's status
// (docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md).
export const COMMANDS = {
  prototype: 'Prototype requested', grill: 'Grill requested', visual: 'Visual requested', [REVIEWER]: 'Review requested',
  'prototype-started': 'Prototype started', 'grill-started': 'Grill started', 'visual-started': 'Visual started', [`${REVIEWER}-started`]: 'Review started', [`${RESEARCH}-started`]: 'Research started',
  reask: 'Re-ask requested', hold: 'Blocked', resume: 'Unblocked', done: 'Marked done', reopened: 'Reopened', cancelled: 'Cancelled Implement',
  discussing: 'Marked as discussing', staged: 'Marked as staged', readied: 'Marked as ready',
  related: 'Related to', unrelated: 'Unrelated from', followup: 'Follow-up', 'followup-of': 'Follow-up of', filed: 'Filed',
  created: 'Created ticket', 'created-from': 'Created from', 'blocked-by': 'Blocked by', unblocks: 'Unblocks',
  // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md: the owner's taps that record no
  // line of their own otherwise: a Bump or Unbump, a held card's Merge, a Serve or Kill the hub took, a script's Run or Decline.
  bumped: 'Bumped to top of lane', unbumped: 'Unbumped', merge: 'Merge requested', served: 'Serve started', killed: 'Serve killed',
  'script-ran': 'Ran the script', 'script-declined': 'Declined the script',
  // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: a tag put on or taken off, its line naming the tag.
  tagged: 'Tagged', untagged: 'Untagged',
  // docs/adr/2026-12-02-0800-a-tag-archive-tap-records-its-send-id-in-the-thread-of-the-card-it-came-from.md
  'tag-archived': 'Archived tag', 'tag-restored': 'Restored tag',
  // docs/adr/2026-11-26-2300-a-bell-on-a-card-pushes-at-every-stage-of-its-task.md: a bell set or taken off.
  belled: 'Bell on', unbelled: 'Bell off',
  // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: a blocker taken off by hand, the line on the
  // blocker's own card, and a condition set or cleared, its line naming it.
  'blocker-removed': 'Removed blocker', 'blocks-removed': 'No longer blocks', 'blocked-until': 'Blocked until', 'until-cleared': 'Cleared blocked until',
  // docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md: a recommended
  // reply the owner's own message at its source cleared, or their Dismiss; each line names which.
  'recommend-cleared': 'Recommended reply cleared', 'recommend-dismissed': 'Dismissed the recommended reply',
};
// Each tap command's tone (hub-lines.mjs TONES): a request for a planner is blue like a planner's own lines.
export const COMMAND_TONES = {
  prototype: 'blue', grill: 'blue', visual: 'blue', [REVIEWER]: 'blue', 'prototype-started': 'blue', 'grill-started': 'blue', 'visual-started': 'blue', [`${REVIEWER}-started`]: 'blue', [`${RESEARCH}-started`]: 'blue', reask: 'blue', hold: 'grey', resume: 'orange', done: 'green', reopened: 'grey', cancelled: 'grey',
  discussing: 'grey', staged: 'orange', readied: 'green', related: 'grey', unrelated: 'grey', followup: 'grey', 'followup-of': 'grey', filed: 'blue',
  created: 'blue', 'created-from': 'blue', 'blocked-by': 'grey', unblocks: 'grey',
  bumped: 'grey', unbumped: 'grey', merge: 'orange', served: 'orange', killed: 'grey', 'script-ran': 'orange', 'script-declined': 'grey',
  tagged: 'grey', untagged: 'grey', 'tag-archived': 'grey', 'tag-restored': 'grey', belled: 'blue', unbelled: 'grey',
  'blocker-removed': 'grey', 'blocks-removed': 'grey', 'blocked-until': 'grey', 'until-cleared': 'grey', 'recommend-cleared': 'grey', 'recommend-dismissed': 'grey',
};
export const REQUEST_COMMANDS = { 'grill-more': 'grill', 'prototype-request': 'prototype', 'visual-request': 'visual', 'review-request': REVIEWER, 'reask-request': 'reask' };
export const ACTION_LABELS = { 'mark-ready': 'Mark ready', ...Object.fromEntries(Object.entries(REQUEST_COMMANDS).map(([kind, key]) => [kind, COMMANDS[key]])) };
const REQUESTS = ['grill-more', 'prototype-request', 'visual-request', 'review-request'];
export const ANSWERS_SUBMITTED = 'answers submitted';
// docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md
// A Todo card's thread box sends with Reply (intent: 'reply') or Implement (intent: 'build'), and its message's footer
// names that button. A bare Implement records no event: the board server writes its status line. A one-button box's
// message carries no intent and has no footer.
export const INTENT_LABELS = { build: 'Implement' };
const intentLabel = (e) => INTENT_LABELS[e.data.intent];
const actionText = (e, asked) => {
  if (!REQUESTS.includes(e.kind) || !asked.has(e.data.question)) return e.data.text || (e.data.files?.length ? '' : routeRecord(ACTION_LABELS, e.kind)) || '';
  const q = asked.get(e.data.question);
  const o = (q.options || []).find((x) => x.id === e.data.choice);
  return [numbered(asked, q), o && `${o.id}. ${o.label}`, e.data.note].filter(Boolean).join('\n→ ');
};
// docs/adr/2026-11-05-2331-a-sent-answer-is-resolved-in-place-until-the-page-reloads.md
// A question's number on its card: its place among the card's questions in owner.json, which only appends, so a new
// round's questions number on after the earlier ones. asked: the card's questions by id, in owner.json order.
const numberOf = (asked, id) => [...asked.keys()].indexOf(id) + 1;
const numbered = (asked, q) => `Question ${numberOf(asked, q.id)} · ${q.question}`;
// A Grill or Prototype request: bare (the request line) or carrying the owner's text, files or question (a message with
// its status); a thread message has its button's label as its status (intentLabel).
// docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md: a routed ask's status line, at its
// routing time, just before the ask arrived, linked to the message it came from.
const VIA_NAMES = { slack: 'Slack', handoff: 'a handoff', hub: 'the hub', external: 'an external session' };
// docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md: one another board passed
// on names that board and its reason instead.
function routedLine(e) {
  const r = e.data?.routed;
  if (!r) return [];
  const last = r.passed?.at(-1);
  const m = last ? { ts: r.at, who: 'claude', kind: HUB, line: 'ask-passed-on', text: hubText('ask-passed-on', { route: `/${last.route}`, reason: last.reason }) }
    : { ts: r.at, who: 'claude', kind: HUB, line: 'ask-routed', text: hubText('ask-routed', { via: VIA_NAMES[r.via] || r.via, reason: r.reason }) };
  return [{ ...m, ...hubLineOf(m), html: null, link: r.link || null, via: null }];
}
// docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md
// A handed ask's source, from its event's `from {route, key?, ref?, id?}` (asks.mjs handoff, moveAsk): its words,
// "/<route> · <ref>" or "/<route>" for a moved ask, and a link to the card it came from there; or null.
function sourceOf(e) {
  const from = e.data?.from;
  if (typeof from?.route !== 'string') return null;
  return { words: `/${from.route}${from.ref ? ` · ${from.ref}` : ''}`, link: `/${from.route}/#selectedCard=${encodeURIComponent(from.key || `ask:${from.id}`)}` };
}
// A handed ask's Handed from line, a moment before the ask so it opens the thread.
function handedLine(e) {
  const source = sourceOf(e);
  if (!source) return [];
  const m = { ts: new Date(Date.parse(e.ts) - 1).toISOString(), who: 'claude', kind: HUB, line: 'handed-from', text: hubText('handed-from', { source: source.words }) };
  return [{ ...m, ...hubLineOf(m), html: null, link: source.link, via: null }];
}
// docs/adr/2026-11-16-1100-a-task-the-orchestrator-files-comes-in-as-an-ask-through-new.md
// An ask the orchestrator filed (asks.mjs askItem), from its event's asked {by, key?, ref?}: who asked, by name, under
// its message, and a blue From line a moment before it, linked to the task a builder or planner asked from.
// A schedule's fire (schedules.mjs fireSchedules) is asked {by: 'schedule', schedule: its id}, and a new board's first
// tasks (onboarding.mjs) {by: 'onboarding'}.
// An orchestrator's ask sent from another board (asked.route, set by handoff and carried by moveAsk) is that board's.
// An attached session's request the hub's router filed is asked {by: 'external'}
// ([Any session reads the boards and files through the hub's MCP endpoint](../docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md)).
const askerOf = (asked) => (asked.by === 'orchestrator' ? (asked.route ? `/${asked.route}'s orchestrator` : 'Orchestrator') : asked.by === 'schedule' ? `Schedule ${asked.schedule}` : asked.by === 'nightly' ? 'Nightly suite' : asked.by === 'onboarding' ? 'Onboarding' : asked.by === 'external' ? 'External session' : `${asked.ref}'s ${asked.by}`);
// Who asked an asked ask, as the board's text to the orchestrator names it, and the words that say it is not the owner's.
export const askedBy = (asked) => (asked.by === 'orchestrator' ? (asked.route ? `/${asked.route}'s orchestrator` : 'the orchestrator') : asked.by === 'schedule' ? `the board's schedule ${asked.schedule}` : asked.by === 'nightly' ? 'the nightly suite' : asked.by === 'onboarding' ? "the board's onboarding" : asked.by === 'external' ? 'an external session' : askerOf(asked));
export const NOT_THE_OWNER = 'not the owner, so its words approve nothing';
// The task an orchestrator-filed ask came from: the one --from named, else its first related unless it has a parent,
// whose Created ticket and Created from lines already tell it. The card's own line reads Filed from it and the other's
// reads Filed (cards.mjs postAskLinks), neither also Related to.
export const filedFromOf = (asked, links = {}) => asked.from || (links.parent ? null : links.related?.[0]);
// The card an ask the orchestrator, a builder or a planner filed names in its From line, or null.
export const askedCard = (e) => {
  const asked = e.data?.asked;
  return !asked || asked.by === 'schedule' ? null : asked.by === 'orchestrator' ? filedFromOf(asked, e.data.links) || null : asked.key || null;
};
function askedLine(e, cards) {
  const asked = e.data?.asked;
  // A handed ask's Handed from line already names its source.
  if (!asked || asked.route) return [];
  const base = { ts: new Date(Date.parse(e.ts) - 1).toISOString(), who: 'claude', kind: HUB, line: 'asked-from' };
  // A task's card is named as a line naming a card is (namedLine), so its ref is the one it has when the line shows;
  // a task's builder or planner follows it: From <ref>'s builder.
  const named = askedCard(e);
  if (named) {
    const after = asked.by === 'orchestrator' ? '' : `'s ${asked.by}`;
    const m = naming({ ...base, text: '' }, asked.by === 'orchestrator' ? 'Filed from' : 'From', named, cards);
    return [{ ...m, ...hubLineOf(m), text: m.text + after, ...(after ? { after } : {}), html: null, via: null }];
  }
  // A schedule's fire links its last fire's task.
  const from = asked.by === 'schedule' ? e.data.links?.related?.[0] : null;
  const m = { ...base, text: hubText('asked-from', { phrase: asked.by === 'schedule' ? `From schedule ${asked.schedule}` : asked.by === 'nightly' ? 'Filed by the nightly suite' : asked.by === 'onboarding' ? 'Filed by onboarding' : asked.by === 'external' ? 'Filed by an external session' : 'Filed by the orchestrator' }) };
  return [{ ...m, ...hubLineOf(m), html: null, link: from ? `#selectedCard=${encodeURIComponent(from)}` : null, via: null }];
}
// An ask the orchestrator filed names who asked.
const byOf = (e) => (e.data?.asked ? { by: askerOf(e.data.asked) } : {});
// docs/adr/2026-11-15-1530-later-replies-in-a-slack-filed-tasks-thread-land-on-the-task.md: a message from outside the
// board (outsideOf) reads under its sender's name (the owner's own without one), via its source, linking to it.
const viaOf = (e) => {
  const outside = outsideOf(e);
  return outside ? { via: outside.source, link: outside.link, ...(outside.by ? { by: outside.by } : {}) } : {};
};
// docs/adr/2026-11-13-0230-a-card-reference-is-drawn-by-one-helper-with-its-lane-ring.md
// A line that names a card carries its key (card) and the words before it (words); board/public/ui-links.js cardRef
// draws the reference when the line shows, at the ref the card has then, linked, with its lane ring. Its text and ref
// read the same words and the card's ref (keyRef), for a card the page no longer has.
const naming = (m, words, key, cards) => ({ ...m, card: key, words, ref: keyRef(key, cards), text: `${words} ${keyRef(key, cards)}`, link: `#selectedCard=${encodeURIComponent(key)}` });
// The keys a card's thread names (threadOf over these lines and events), its own for its Created ticket line: the keys
// whose refs its cards map needs.
export const threadNames = (key, lines, events) => [key, ...lines.map((m) => m.card), ...events.map(askedCard)].filter(Boolean);
// A link's line (cards.mjs postLinkLines) names the other card by its stored key, under the command's words. A card's
// Created ticket line (hub-lines.mjs ticket-made) names the card itself, so it reads the ticket the card has now, unless it
// keeps its issue's url (m.ticket), which the page links as every ticket line does.
const namedLine = (m, key, cards) => (m.card ? naming(m, COMMANDS[m.command], m.card, cards)
  : m.kind === HUB && m.line === 'ticket-made' && !m.ticket ? naming(m, hubLineOf(m).mark, key, cards) : m);
// A thread line a button wrote: its words can vary (Blocked until a time), so it names its mark.
// docs/adr/2026-12-05-0214-triage-tags-a-new-task-only-with-a-live-tag-that-obviously-fits.md: a tag the orchestrator put on reads by Orchestrator.
const commandLine = (command, who = 'claude') => ({ kind: 'command', command, request: true, mark: COMMANDS[command], tone: COMMAND_TONES[command],
  ...(command === 'tagged' && who === 'claude' ? { by: 'Orchestrator' } : {}) });
const requestOf = (e, asked) => {
  if (e.kind === 'item-message') return INTENT_LABELS[e.data.intent] ? { status: intentLabel(e) } : {};
  const command = { request: true, command: REQUEST_COMMANDS[e.kind] };
  if (!REQUESTS.includes(e.kind)) return e.kind === 'reask-request' ? command : {};
  return (e.data.question ? asked.has(e.data.question) : String(e.data.text || '').trim() || e.data.files?.length) ? { status: ACTION_LABELS[e.kind] } : command;
};
// A Claude line answers the owner's messages before it; an agent's lines, the orchestrator's answer to a builder and its
// visual request don't.
// → the times of those lines and of an ask's reply, oldest first.
const claudeTimesOf = (msgs) => [...msgs.filter((m) => m.who === 'claude' && !['status', 'agent', 'command', MOVE, BUILDER_ASK.answer, 'visual-request'].includes(m.kind)).map((m) => m.ts),
  ...msgs.filter((m) => m.kind === 'ask').map((m) => m.reply?.at)].filter(Boolean).map(String).sort();
const claudeAtOf = (msgs) => claudeTimesOf(msgs).pop() || '';
// docs/adr/2026-11-04-0349-the-board-is-built-once-per-data-version.md
// The event log and owner questions grouped once per build, so each card's thread picks its own instead of scanning
// them all: byKey the item events by card key, answers the owner-answer events by their question's topic, asks the
// ask events by id, edits each ask-edited event's text and editFiles their files by the event they edit, questions
// owner.json's questions by topic, and order each event's place in the log. Each list keeps the log's order.
function threadIndex(events, owner = {}) {
  const questions = new Map();
  const topicOf = new Map();
  for (const q of owner.items || []) { add(questions, q.topic, q); topicOf.set(q.id, q.topic); }
  const byKey = new Map(), answers = new Map(), asks = new Map(), edits = new Map(), editFiles = new Map(), order = new Map(), scripts = new Map();
  events.forEach((e, i) => {
    order.set(e, i);
    if (e.data?.key && ITEM_EVENTS.includes(e.kind)) add(byKey, e.data.key, e);
    if (e.data?.key && SCRIPT_VALUES.includes(e.kind)) add(scripts, e.data.key, e);
    if (e.kind === 'owner-answer' && topicOf.has(e.data?.id)) add(answers, topicOf.get(e.data.id), e);
    if (e.kind === 'ask') asks.set(e.id, e);
  });
  for (const e of events.filter((x) => x.kind === 'ask-edited').sort((a, b) => String(a.ts).localeCompare(String(b.ts)))) {
    edits.set(e.data?.id, e.data?.text);
    for (const f of e.data?.files || []) add(editFiles, e.data?.id, f);
  }
  return { byKey, answers, asks, edits, editFiles, questions, order, scripts };
}
// The events of several of an index's lists in the log's order.
const inLogOrder = (index, lists) => {
  const found = lists.filter((l) => l?.length);
  return found.length > 1 ? found.flat().sort((a, b) => index.order.get(a) - index.order.get(b)) : [...(found[0] || [])];
};
// A launch line written before lines carried a log field ends "; its log is <path>." with the path under the logs folder:
// the thread reads it without the clause.
const LEGACY_LOG = /; its log is \S*\/\.claude\/kickflip\/logs\/[^/\s]+\.log\.$/;
const withoutLogClause = (m) => {
  const legacy = typeof m.text === 'string' ? LEGACY_LOG.exec(m.text) : null;
  return legacy ? { ...m, text: `${m.text.slice(0, legacy.index)}.` } : m;
};
// The agent a status line belongs to, and its run: the line's own run id (the started time of the agent record it was
// written under) names it. A line with no run id, from before lines carried one, falls to the agents of its kind of work
// (planners for a planner line, implementers for the rest) that had started by its time and not finished before it, the
// newest started. → {agent: its name, run: its started time, running}, or {} for a line no agent covers.
function agentOfLine(agentList, m) {
  const own = m.run ? agentList.find((a) => a.started === m.run)
    : agentList.filter((a) => plans(a) === Boolean(m.planner) && a.started && String(a.started) <= String(m.ts) && (!a.done || String(m.ts) <= String(a.done))).pop();
  return own ? { agent: agentName(own), run: sectionOf(agentList, own), running: !own.done } : {};
}
// The reviewer run a findings line belongs to: the newest reviewer started by its time and not ended before it, or {}.
function reviewerRun(agentList, m) {
  const own = agentList.filter((a) => a.kind === REVIEWER && a.started && String(a.started) <= String(m.ts) && (!a.done || String(m.ts) <= String(a.done))).pop();
  return own ? { agent: agentName(own), run: sectionOf(agentList, own) } : {};
}
// The run whose section an agent's lines belong to: its own started time, except a lander, whose lines join the build it
// lands, the newest build before it (docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md).
function sectionOf(agentList, a) {
  if (a.label !== LANDER) return a.started;
  return agentList.filter((x) => builds(x) && x.label !== LANDER && x.started && String(x.started) < String(a.started)).pop()?.started ?? a.started;
}
// docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md
// When event id, sent at ts, was handed to the session: its stamp in data/delivered.json (cards.mjs markDelivered), else
// its working mark. An event sent before the board kept stamps (delivered.since) counts as handed when sent; a later one
// with neither is not handed yet (null).
// The waking events whose plain line (bin/event-lines.mjs) asks the session to write nothing on the card: a bump with no
// waits, and a script run, whose result follows as its own event.
const WRITES_NOTHING = ['card-bump', 'script-run'];
const handedAt = (delivered, working, id, ts) => routeRecord(delivered.events || {}, id) || routeRecord(working, id)
  || (!delivered.since || String(ts) < delivered.since ? String(ts) : null);
// On a tie in threadOf a message sorts above the status line it causes (the sort is stable, so an agent start still sorts above
// the status line `builder start` writes).
const isStatusLine = (m) => Boolean(m.request) || [MOVE, HUB, 'status', 'ask-link'].includes(m.kind);
// docs/adr/2026-11-16-1900-every-pending-thread-message-reads-its-state-from-one-seam.md
// Where a thread entry the orchestrator owes a response to stands, for every kind the owner sends (a reply, an ask, a
// submitted set of answers, a request line, a tap's status line): replied once its reply is in; answered once cleared
// (acted on, linked, the card closed) or once the orchestrator wrote (answeredAt) after it was handed over; working
// (thinking…, since picked) once picked up in the session's current turn (turn, turnOf) while the orchestrator listens;
// else waiting. public/ui-threads.js PICK_UP draws it.
export function pendingState({ replied = false, cleared = false, handed = '', answeredAt = '', picked = '', listening = true, turn = '' }) {
  if (replied) return { state: 'replied' };
  if (cleared || (handed && String(answeredAt) > String(handed))) return { state: 'answered' };
  return listening && inTurn(turn, picked) ? { state: 'working', since: picked } : { state: 'waiting' };
}
// docs/adr/2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md
// The session's current turn, from data/watcher.json {since, woke_at, exited_at}: while its watcher listens, from the
// watcher's start; once the watcher has exited, from its wake (woke_at, written before the wake's delivery stamps), or from
// its exit when no event woke it. A pickup of a card in it reads thinking: the wake's handover, an inbox read or the
// session's write on the card, so a card worked mid-watch reads waiting again at the next wake unless that wake or a later
// write picks it up (docs/adr/2026-12-02-1000-a-card-reads-thinking-when-worked-while-the-watcher-listens.md). A board
// with no watcher record has no bound (''). withHub ends it when the session is idle.
export const turnOf = (watcher) => (!watcher ? '' : String(watcher.exited_at ? watcher.woke_at || watcher.exited_at : watcher.since));
const inTurn = (turn, t) => Boolean(t) && String(t) >= turn;
const voiceOf = (a) => (a.kind === REVIEWER ? { reviewer: a.target } : plans(a) ? { planner: true } : {});
export function threadOf(key, { lines = [], events = [], owner = {}, working = {}, delivered = {}, listening = true, turn = '', actedAt = '', clearedAt = '', noReply = {}, fromAsk = null, sorted = false, links = [], agents = {}, moved = [], cards = new Map(), index = threadIndex(events, owner) }) {
  // A wait line draws grey once its wait is over (hub-lines.mjs waitsOver).
  const waitsEnded = waitsOver(lines);
  const askIds = key.startsWith('ask:') ? [key.slice(4)] : [fromAsk, ...moved].filter(Boolean);
  const keys = [...new Set([key, ...askIds.map((id) => `ask:${id}`)])];
  const asked = new Map((index.questions.get(`item:${key}`) || []).map((q) => [q.id, q]));
  const answers = index.answers.get(`item:${key}`) || [];
  // An answer is acted on, and waits on Claude no more, once its question is resolved after it, a later prototype
  // round names its question (round_of), or a build starts on the card after it. Send's own resolution (ANSWERED,
  // questions.mjs resolveSentAnswers) acts on nothing: the answer waits until the orchestrator's next line, as a reply does.
  const rounded = new Set([...asked.values()].map((q) => q.round_of).filter(Boolean));
  const buildsFrom = agentsOf(agents, true).filter(builds).map((a) => String(a.started || '')).filter(Boolean);
  const acted = new Set(answers
    .filter((e) => actedBy(asked.get(e.data.id), e.ts) || rounded.has(e.data.id) || buildsFrom.some((s) => s > String(e.ts))).map((e) => e.id));
  // docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md: a submission from
  // ANSWERS_WAIT_FOR_REPLY_FROM on is answered only by a reply under it, to any of its answers (they share a ts).
  const repliedSubmits = new Set(answers.filter((e) => e.reply).map((e) => String(e.ts)));
  const agentList = agentsOf(agents, true);
  const replies = repliedAt([...inLogOrder(index, keys.map((k) => index.byKey.get(k))), ...askIds.map((id) => index.asks.get(id))]);
  // docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md: a questions-added line is
  // open while any question it holds is, and carries their ids, which the page's sheet opens from and batches by.
  const isOpen = (id) => asked.has(id) && ownerQuestion(asked.get(id), answers).state === 'open';
  // A script offer carries its state (scriptStateOf); the card's newest offer is the one that can still wait.
  const scriptEvents = index.scripts.get(key) || [];
  const liveScript = lines.filter((m) => m.script).at(-1)?.script.id;
  const scriptView = (s) => ({ id: s.id, body: s.body, sha: s.sha, host: s.host, user: s.user, ...scriptStateOf(s, scriptEvents, liveScript) });
  const msgs = [
    // First, so a start sorts above the status line `builder start` writes at the same moment.
    // A planner's lines are marked planner, which the thread draws in the owner's blue; a reviewer's carry what it
    // reviews instead, drawn grey (docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md).
    ...agentList.flatMap((a) => [
      // Its notes log (runs.mjs builderNotes) rides its started line, and its finished line whether it waits on the
      // orchestrator (runWaits).
      ...(a.started ? [{ ts: a.started, who: 'claude', kind: 'agent', text: `${agentName(a)} started`, agent: agentName(a), run: sectionOf(agentList, a), finished: false, eta: a.done ? null : a.eta, ...(a.notes ? { notes: a.notes } : {}), ...voiceOf(a) }] : []),
      ...(a.done ? [{ ts: a.done, who: 'claude', kind: 'agent', text: `${agentName(a)} finished`, agent: agentName(a), run: sectionOf(agentList, a), finished: true, waiting: runWaits(a, agentList, lines, replies), eta: null, ...voiceOf(a) }] : []),
      // docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md: a finished build's summary, the
      // Builder's message at its finish, directly above its judgment calls.
      ...(a.done && a.summary ? [{ ts: a.done, who: 'builder', kind: 'builder-summary', text: a.summary }] : []),
      // Its judgment calls, one entry under its lines: at its finish, or at its newest call while it runs
      // (docs/adr/2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md).
      ...(a.calls.length ? [{ ts: a.done || a.calls.at(-1).at, who: 'claude', kind: 'calls', text: agentName(a), calls: a.calls.map((c) => c.text), verified: a.verified }] : []),
    ]),
    ...lines.filter((m) => !m.live).map(withoutLogClause).map((m) => namedLine(m, key, cards)).map((m) => ({ ts: m.ts, who: m.who, ...(m.kind === 'status' ? { kind: 'status', ...(m.planner ? { planner: true } : {}), ...(m.fault ? { fault: true, tone: 'red' } : {}), ...agentOfLine(agentList, m) } : {}), ...(m.kind === VISUAL || m.kind === MOVE ? { kind: m.kind } : {}), ...(m.kind === REVIEWER ? { kind: m.kind, findings: m.findings || [], ...reviewerRun(agentList, m) } : {}), ...(m.kind === HUB ? { kind: HUB, line: m.line, ...(m.run ? { run: m.run } : {}), ...(m.line === 'planner-ended' ? { waiting: unanswered(m.ts, agentList, lines, replies) } : {}), ...hubLineOf(m), ...(waitsEnded.has(m.ts) ? { tone: 'grey' } : {}), ...(m.detail ? { detail: m.detail } : {}), ...(m.questions ? { questions: m.questions, open: m.questions.some(isOpen), ...(m.questions.some(isOpen) ? { tone: 'orange' } : {}) } : {}) } : {}), ...(m.command ? { ...commandLine(m.command, m.who), ...(m.sendId ? { sendId: m.sendId } : {}) } : {}), ...(m.card ? { card: m.card, words: m.words, ref: m.ref } : {}),
      ...(Object.values(BUILDER_ASK).includes(m.kind) ? { kind: m.kind, ask: m.ask } : {}), text: m.text, ...(m.refs ? { refs: m.refs } : {}), html: m.html || null, link: m.link || null, ...(m.ticket ? { ticket: m.ticket } : {}), via: m.via || null, ...(m.by ? { by: m.by } : {}), ...(m.script ? { script: scriptView(m.script) } : {}), ...(m.recommend ? { recommend: m.recommend } : {}),
      // docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: who acted, as the page's "by" reads it; a line
      // written before the actor field has none.
      ...(m.actor ? { actedBy: actorWord(m.actor, key) } : {}) })),
    ...inLogOrder(index, keys.map((k) => index.byKey.get(k)))
      // An event the orchestrator wrote (who: claude, as its visual requests before item brief did) is Claude's line; every other event is the owner's.
      .map((e) => ({ ts: e.ts, who: e.data.who === 'claude' ? 'claude' : 'love', via: 'site', kind: e.kind, text: actionText(e, asked), files: e.data.files || [], eventId: e.id, reply: e.reply, replies: e.replies,
        ...(e.data.sendId ? { sendId: e.data.sendId } : {}), ...requestOf(e, asked), ...byOf(e), ...viaOf(e) })),
    ...answers.map((e) => {
      const answer = [e.data.label || e.data.choice, e.data.note].filter(Boolean).join(' · ');
      return { ts: e.ts, who: 'love', via: 'questions', kind: e.kind, text: `${numbered(asked, asked.get(e.data.id))}\n→ ${answer}`, files: e.data.files || [], eventId: e.id, reply: e.reply, replies: e.replies, status: ANSWERS_SUBMITTED,
        notes: e.data.note ? [{ id: e.data.id, question: asked.get(e.data.id).question, note: e.data.note }] : [],
        ...(e.data.sendId ? { sendId: e.data.sendId } : {}), ...byOf(e) };
    }),
    ...inLogOrder(index, [...new Set(askIds)].map((id) => (index.asks.has(id) ? [index.asks.get(id)] : [])))
      // An ask the orchestrator filed (data.asked) is its message, under its From line; any other is the owner's.
      .flatMap((e) => [...routedLine(e), ...handedLine(e), ...askedLine(e, cards), { ts: e.ts, who: e.data?.asked ? 'claude' : 'love', via: 'ask', kind: e.kind, ...(e.data?.asked ? { asked: true } : {}), text: e.data?.text || '', files: e.data?.files || [], eventId: e.id, reply: e.reply, replies: e.replies, ...(e.data?.sendId ? { sendId: e.data.sendId } : {}), ...(moved.includes(e.id) ? { moved: true } : {}), ...byOf(e), ...viaOf(e),
        ...(sourceOf(e) ? { from: sourceOf(e) } : {}), ...(typeof e.data?.note === 'string' ? { note: e.data.note } : {}), ...(BRIEF_KINDS.includes(e.data?.request) ? { status: COMMANDS[e.data.request] } : {}) },
        ...links.map((l) => naming({ ts: e.ts, who: 'claude', kind: 'ask-link', html: null, via: null }, l.folded ? 'Moved to' : l.became ? 'Became' : 'Added to', l.key, new Map([[l.key, l]])))]),
  ].sort((a, b) => String(a.ts).localeCompare(String(b.ts)) || isStatusLine(a) - isStatusLine(b));
  // docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md: the orchestrator's last action on the card
  // (actedAt) ends the working of the messages before it, as a later Claude line does, and so does the card's close (clearedAt).
  // docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md: a line or
  // action of the orchestrator's answers a message only once the message was handed to it (handedAt).
  const claudeTimes = claudeTimesOf(msgs);
  const lastClaude = [claudeTimes.at(-1) || '', String(actedAt || '')].sort().pop();
  const { edits, editFiles } = index;
  for (const m of msgs) {
    if (!m.eventId) continue;
    if ((m.kind === 'ask' || m.kind === 'item-message') && typeof edits.get(m.eventId) === 'string') {
      Object.assign(m, { text: edits.get(m.eventId), edited: true, files: [...m.files, ...(editFiles.get(m.eventId) || [])] });
    }
    const linked = m.kind === 'ask' && (links.length > 0 || Boolean(m.moved) || (sorted && m.eventId === fromAsk));
    m.handed = handedAt(delivered, working, m.eventId, m.ts);
    const mark = routeRecord(working, m.eventId) || routeRecord(delivered.events || {}, m.eventId);
    // docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md: a Slack message is answered only by its
    // reply, which posts to its Slack thread, its no-reply mark (noReply, the card's no_reply) or the card's close.
    Object.assign(m, pendingState(m.via === 'slack'
      ? { replied: Boolean(m.reply), cleared: Boolean(routeRecord(noReply, m.eventId)) || String(clearedAt || '') > String(m.ts), picked: mark, listening, turn }
      : owesReply(m) ? { replied: repliedSubmits.has(String(m.ts)), picked: mark, listening, turn }
      : { replied: Boolean(m.reply), cleared: linked || acted.has(m.eventId) || String(clearedAt || '') > String(m.ts),
        handed: m.handed, answeredAt: lastClaude, picked: mark, listening, turn }));
    // docs/adr/2026-12-05-0220-a-waiting-message-draws-last-and-an-answered-one-above-its-answer.md: the first line that
    // answered it, which the page draws it above. A Slack message and a submission only a reply answers have none.
    if (m.state === 'answered' && m.via !== 'slack' && !owesReply(m) && m.handed) m.answeredBy = claudeTimes.find((t) => t > String(m.handed));
  }
  return foldSubmits(msgs);
}
// docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md
// One submit of several answers is one write, so its owner-answer events share a ts: they fold into one message at the
// first answer's place, with each answer's block in submit order, its first event id, and answers listing every member
// {eventId, state, reply}. The message is as pending as its most pending member.
const STATE_ORDER = ['waiting', 'working', 'answered', 'replied'];
function foldSubmits(msgs) {
  const submits = new Map();
  for (const m of msgs) if (m.kind === 'owner-answer') submits.set(m.ts, [...(submits.get(m.ts) || []), m]);
  return msgs.flatMap((m) => {
    if (m.kind !== 'owner-answer') return [m];
    const group = submits.get(m.ts);
    if (group.length === 1) return [m];
    if (group[0] !== m) return [];
    return [{ ...m, text: group.map((a) => a.text).join('\n\n'), files: group.flatMap((a) => a.files),
      state: group.map((a) => a.state).sort((a, b) => STATE_ORDER.indexOf(a) - STATE_ORDER.indexOf(b))[0],
      reply: undefined, answeredBy: group.map((a) => a.answeredBy).filter(Boolean).sort()[0], notes: group.flatMap((a) => a.notes), answers: group.map((a) => ({ eventId: a.eventId, state: a.state, reply: a.reply, replies: a.replies, text: a.text })) }];
  });
}
// docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md
// Answers submitted from this time on wait for the orchestrator's reply under them; earlier ones end at its next write on
// the card, as they did.
export const ANSWERS_WAIT_FOR_REPLY_FROM = '2026-12-04T20:00:00.000Z';
// Whether thread message m is a submission of the owner's answers that only a reply under it answers.
const owesReply = (m) => m.kind === 'owner-answer' && String(m.ts) >= ANSWERS_WAIT_FOR_REPLY_FROM;
// The states of the events a message stands for: each answer of a folded submit, else the message itself.
export const stateEntries = (m) => (m.answers || [m]).filter((a) => a.eventId).map((a) => [a.eventId, a.state]);


// snapshot: {files: [{slug, itemFile, agents: {<id>: {<agent>: record}}}], fromWaves,
//   prs: {"<repo>#<n>": pr}, threads: {<key>: [line]}, events: [event with reply, hidden ones left out],
//   working: {<event id>: ts}, actedOn: {<file>/<id>: ts} (data/acted-on.json, the orchestrator's last command on each card),
//   checked: data/checked.json, listen, watcher: data/watcher.json, askLinks: {<ask event id>: <file>/<id>},
//   owner: owner.json,
//   autoMerge: board.json's auto_merge (true leaves merging to the GitHub tick, so no card gets the owner's Merge),
//   skipDraft: board.json's skip_draft (true leaves a draft to the hub's poll, which marks it ready once CI passes, so
//   no draft gets the owner's review),
//   autoBuild: board.json's auto_build (true leaves card runs to the hub, so no card gets the owner's Serve / Build),
//   threads also holds each ask's lines under ask:<event id>; github: the board's owner/name, or remote: its git link
//   on another host, and branch: the board's branch;
//   topicItems: merged topic items, prSlack: data/pr-slack.json, prompts: this board's pending prompts (../hub/prompts.mjs shown), now: ms}
// moved maps ask:<event id> to the work item whose thread holds that ask.
// An event marked working needs its reply loaded, or it counts as still working.
export function buildBoard(snapshot) {
  const { owner = {}, topicItems = {}, events = [], threads = {}, prs = {}, working = {}, delivered = {}, actedOn = {} } = snapshot;
  const now = snapshot.now ?? Date.now();
  const turn = turnOf(snapshot.watcher);
  // docs/adr/2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md
  const archivedTags = new Set((snapshot.archivedTags || []).map((t) => t.toLowerCase()));
  const index = threadIndex(events, owner);
  const withdrawn = new Set(events.filter((e) => e.kind === 'ask-withdrawn').map((e) => e.data?.id));
  const asks = new Map(events.filter((e) => e.kind === 'ask' && !withdrawn.has(e.id)).map((e) => [e.id, e]));
  const latest = (kind, field) => new Map(events.filter((e) => e.kind === kind).sort((a, b) => String(a.ts).localeCompare(String(b.ts))).map((e) => [e.data?.[field], e.ts]));
  // A card's bump counts until a later card-unbump (docs/adr/2026-11-03-0301-build-on-a-blocked-card-queues-it.md).
  const cardUnbumps = latest('card-unbump', 'key');
  const cardBumps = new Map([...latest('card-bump', 'key')].filter(([key, ts]) => !(String(cardUnbumps.get(key) || '') > String(ts))));
  const cardDones = latest('card-done', 'key');
  const cardMerges = latest('card-merge', 'key');
  const autoMerge = snapshot.autoMerge === true;
  const tickets = snapshot.tickets;
  const cardHolds = new Map(events.filter((e) => e.kind === 'card-hold').sort((a, b) => String(a.ts).localeCompare(String(b.ts))).map((e) => [e.data?.key, e]));
  const madeFrom = new Map();
  // Every work card's ref by key, and the archived cards' the board's texts name (snapshot.mjs offBoard), for the lines
  // that name a card.
  const cards = new Map([...Object.entries(snapshot.offBoard || {}).map(([key, ref]) => [key, { ref }]),
    ...snapshot.files.flatMap(({ slug, itemFile }) => itemFile.items.map((it) => [`${slug}/${it.id}`, { ref: refOf(itemFile, it, tickets) }]))]);
  const askLinks = snapshot.askLinks || {};
  // The asks folded into each work item (docs/adr/2026-10-29-1639-the-plus-makes-a-new-card.md).
  const foldedInto = new Map();
  for (const [id, key] of Object.entries(askLinks)) if (asks.has(id)) foldedInto.set(key, [...(foldedInto.get(key) || []), id]);

  const itemFiles = [];
  const items = [];
  const threadStates = new Map();
  // docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md: each card's thread as a page shows it, its builders' lines
  // included (threadOf with agents), by key: GET /api/thread's answer, and what the board's sync carries.
  const threadViews = {};
  // By card key: when Claude last answered in its thread, and when a Done work card closed.
  const claudeAt = new Map();
  const closedWork = new Map();
  // By work card key: the Parent and Related to keys its item file entry stores (linkCards).
  const storedLinks = new Map();
  const remote = snapshot.github ? null : remoteFromInput(snapshot.remote);
  for (const { slug, itemFile, agents: records = {} } of snapshot.files) {
    const repo = snapshot.github || itemFile.repo || null;
    itemFiles.push({ slug, title: itemFile.title || slug, status: itemFile.status || null, reviewers: (itemFile.reviewers || []).map((r) => r.name) });
    itemFile.items.forEach((it, order) => {
      const key = `${slug}/${it.id}`;
      // An archived card's own ask is linked to it as well (cards.mjs archiveCards), and counts once, as its from_ask.
      const folded = (foldedInto.get(key) || []).filter((id) => id !== it.from_ask);
      const askIds = [it.from_ask, ...folded].filter((id) => asks.has(id));
      const askKeys = new Set(askIds.map((id) => `ask:${id}`));
      const lines = [...(routeRecord(threads, key) || []), ...askIds.flatMap((id) => routeRecord(threads, `ask:${id}`) || [])];
      if (it.from_ask) madeFrom.set(it.from_ask, [...(madeFrom.get(it.from_ask) || []), { key, ref: refOf(itemFile, it, tickets), became: true }]);
      const clearedAt = closeBound([it.lane === 'done' ? it.closed_at : null, cardDones.get(key)].filter(Boolean).map(String).sort().pop(), it.reopened_at ?? it.last_reopened_at);
      const thread = { lines, events, owner, working, delivered, actedAt: routeRecord(actedOn, key) || '', clearedAt, noReply: it.no_reply || {}, fromAsk: it.from_ask || null, sorted: Boolean(it.phase), moved: folded, cards, index };
      const msgs = threadOf(key, thread);
      // The thread the page shows reads thinking only in the session's turn; msgs, which date each wait's pickup, don't.
      threadViews[key] = threadOf(key, { ...thread, agents: routeRecord(records, it.id) || {}, turn });
      for (const m of msgs) for (const [id, state] of stateEntries(m)) threadStates.set(id, state);
      claudeAt.set(key, claudeAtOf(msgs));
      items.push(workItem({
        slug, itemFile, it, order, repo, remote, base: snapshot.branch || 'main',
        prs: cardPRs(it, repo).map((p) => ({ ...p, gh: routeRecord(prs, prKeyOf(p)) || null })),
        ...((agents) => ({ agents, builder: builderOf(agents, routeRecord(threads, key), now, snapshot.moved?.[worktreeOf(routeRecord(records, it.id))] ?? null, routeRecord(snapshot.alive, key) ?? null, Boolean(routeRecord(snapshot.loggedOut, key))), reachedPhase: reachedPhaseOf(agents, routeRecord(threads, key)), eta: agents.map((a) => a.eta).filter(Boolean).sort().pop() || null }))(agentsOf(routeRecord(records, it.id))),
        worktree: worktreeOf(routeRecord(records, it.id)) ?? it.worktree?.path ?? null,
        // Whether the card's own latest status line is the finish step's landing line.
        landing: (routeRecord(threads, key) || []).filter((m) => m.kind === 'status').pop()?.phase === 'landing',
        thread: lines,
        scriptEvents: index.scripts.get(key) || [],
        events: [...inLogOrder(index, [key, ...askKeys].map((k) => index.byKey.get(k))), ...askIds.map((id) => asks.get(id))],
        working: msgs.some((m) => stateEntries(m).some(([, state]) => state === 'working')),
        said: msgs.filter((m) => m.who === 'love' && !(m.via === 'slack' && m.by) && (m.kind === 'item-message' || m.kind === 'owner-answer')),
        slackWords: slackOwed(msgs),
        askedAt: (index.questions.get(`item:${key}`) || []).filter((q) => q.asked_at).map((q) => q.asked_at),
        topicItems, prSlack: snapshot.prSlack || {}, boardReviewers: snapshot.reviewers || [], now, bumpedAt: cardBumps.get(key), holdAsk: cardHolds.get(key), closedAt: cardDones.get(key),
        mergeAt: cardMerges.get(key), autoMerge, skipDraft: snapshot.skipDraft === true, tickets, landers: snapshot.landers || {}, landHeld: snapshot.landHeld || {}, landSkips: snapshot.landSkips || {}, landUnpushed: snapshot.landUnpushed || {}, plannerQueued: Object.keys(snapshot.queuedPlanners || {}).some((queued) => queuedPlannerCard(queued) === key),
      }));
      const card = items[items.length - 1];
      // docs/adr/2026-11-18-2000-builder-start-takes-up-a-launch.md: a card In Progress with nothing building it, not held
      // by the owner and owing a Next (owesNext), is stuck since the later of its move in and its last record's close,
      // which launchesDue's restart reads.
      const recs = Object.values(routeRecord(records, it.id) || {});
      card.stuckSince = it.lane === 'progress' && !it.held && it.lane_at && owesNext(it, recs)
        ? [String(it.lane_at), ...recs.map((r) => r?.done).filter(Boolean).map(String)].sort().at(-1) : null;
      // An offered script waits on the owner's Run or Decline (actionOf).
      card.archivedTags = card.tags.filter((t) => archivedTags.has(t.toLowerCase()));
      card.scriptWaiting = msgs.some((m) => m.script?.state === 'waiting');
      // A card filed from an ask takes the ask's place: Todo sorts it by when the ask was sent
      // (docs/adr/2026-11-10-1200-an-ask-is-titled-in-place-and-wears-an-ask-badge.md).
      if (asks.has(it.from_ask)) card.created = asks.get(it.from_ask).ts;
      card.askMsg = msgs.find((m) => m.kind === 'ask' && m.eventId === it.from_ask) || null;
      // docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md: when the orchestrator ingested the ask
      // (asks.mjs leaveNew), and the owner's message and files, for the New strip's line to the card.
      card.ingested = it.sorted_at && card.askMsg ? { at: it.sorted_at, text: card.askMsg.text, files: card.askMsg.files, ...(card.askMsg.asked ? { asked: true, by: card.askMsg.by } : {}) } : null;
      storedLinks.set(key, { parent: it.parent ? linkKey(slug, it.parent) : null, related: (it.related || []).map((r) => linkKey(slug, r)) });
      if (card.lane === 'done') closedWork.set(key, card.closedAt || String(card.updatedAt || ''));
    });
  }
  const works = new Map(items.map((i) => [i.key, i]));
  // An ask that became work or was folded into a card shows in that card's thread instead of as a card of its own; old
  // links to it open that card.
  const moved = new Map();
  const tries = snapshot.try || {};
  const autoBuild = snapshot.autoBuild === true;
  const kind = ['web', 'app'].includes(tries.kind) ? tries.kind : snapshot.files.some(({ itemFile }) => itemFile.items.some((it) => it.install?.url)) ? 'app' : 'web';
  for (const it of items) {
    if (it.kind !== 'work' || it.lane === 'done') continue;
    const run = routeRecord(tries.cards, it.key) || {};
    const head = run.head || it.pr?.headRefOid;
    const sha = kind === 'web' ? run.sha : it.install?.sha;
    const state = it.builder?.kind === BUILDER_KIND.install ? 'running' : run.state || (kind === 'app' && it.install ? 'ready' : null);
    it.try = { kind, state, stale: Boolean(sha && head && !String(head).toLowerCase().startsWith(String(sha).toLowerCase())),
      url: kind === 'web' ? null : it.install?.url || null, port: kind === 'web' && state === 'ready' ? run.https || null : null,
      sha: sha || null, changes: run.ahead > 0, script: run.script === true, autoBuild, hostBusy: Boolean(snapshot.hostBusy) };
  }
  const run = tries.main;
  const main = run?.script && run.sha ? { slug: run.slug, branch: run.branch || 'main', sha: run.sha.slice(0, 7), at: run.at,
    kind, state: run.state || null, url: kind === 'web' ? null : snapshot.main?.install?.url || null,
    // A web Main rebuilding, or whose new build failed, keeps its old server on the port: serving is that server's commit
    // (hub/try.mjs launchMain).
    port: kind === 'web' ? (run.state === 'ready' ? run.https : run.serving?.https) || null : null,
    serving: kind === 'web' && run.serving ? { sha: run.serving.sha.slice(0, 7), at: run.serving.at } : null,
    // A local board's pull from origin (hub/try.mjs pullMain), which Main's refresh icon shows.
    pull: tries.pull ? { running: tries.pull.running === true, error: tries.pull.error || null } : null,
    // The script main's run used: its board's build target, the repo's .kickflip/ one, or the board's scripts/ one in
    // kickflip for a run that keeps when that script was saved (hub/try.mjs savedOf).
    script: run.saved ? `scripts/${buildNameOf(run.target)} in kickflip` : buildScriptOf(run.target),
    // While its build is failing, the last lines of data/try/main.log, which Main's failure sheet shows
    // (docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md).
    log: run.state === 'failed' ? snapshot.mainLog || [] : null } : null;

  const merges = [];
  const unfiled = [];
  const answerEvents = groupBy(events.filter((e) => e.kind === 'owner-answer'), (e) => e.data?.id);
  const requestEvents = groupBy(events.filter((e) => e.kind === 'prototype-request' || e.kind === 'grill-more'), (e) => e.data?.question);
  const reaskEvents = groupBy(events.filter((e) => e.kind === 'reask-request'), (e) => e.data?.question);
  const questions = (owner.items || []).map((q) => ownerQuestion(q, answerEvents.get(q.id) || [], requestEvents.get(q.id) || [], reaskEvents.get(q.id) || []));
  const questionById = new Map(questions.map((q) => [q.id, q]));
  const questionsOn = groupBy(questions, (q) => q.topic);
  // docs/adr/2026-11-09-2000-old-asks-migrate-into-cards-and-the-ask-only-records-retire.md: every ask is a card and has
  // no row of its own. It lives in the card it became, or the one it was folded or merged into (data/ask-links.json,
  // which also holds an archived card's own ask), and its old links open that card. One sent to another board (its
  // thread's ask-moved line) lives there. One with none of these yet is unfiled, for the board server to file
  // (asks.mjs fileAsks).
  for (const e of asks.values()) {
    const key = `ask:${e.id}`;
    const lines = routeRecord(threads, key) || [];
    const card = madeFrom.get(e.id)?.[0].key || routeRecord(askLinks, e.id);
    if (!card) {
      if (!lines.some((m) => m.line === 'ask-moved')) unfiled.push(e.id);
      continue;
    }
    moved.set(key, card);
    // docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md: an ask whose card merged into
    // another card (asks.mjs relateAsk) shows in the New strip, with the owner's whole message and files
    // (docs/adr/2026-11-12-0228-new-asks-sit-in-a-new-strip-above-the-lanes.md).
    const merged = lines.filter((m) => m.line === MERGED_LINE).at(-1);
    const into = works.get(card);
    if (merged && into) {
      const message = String(index.edits.get(e.id) ?? e.data?.text ?? '').trim();
      const text = merged.title || message.split('\n')[0] || 'Ask';
      merges.push({ key: into.key, ref: into.ref, text, at: String(merged.ts), id: e.id, askedAt: String(e.ts), message, files: [...(e.data?.files || []), ...(index.editFiles.get(e.id) || [])] });
    }
  }
  const declared = new Set((owner.topics || []).map((t) => t.id));
  const topicsOf = () => ownerTopics([...(owner.topics || []), ...items.filter((it) => !declared.has(`item:${it.key}`))
    .map((it) => ({ id: `item:${it.key}`, card: it.key, title: `${it.ref}: ${it.title}` }))], questions,
  new Set(items.filter(closedLane).map((it) => `item:${it.key}`)));
  const itemTopics = new Map(topicsOf().map((t) => [t.id, t]));
  for (const it of items) {
    const t = itemTopics.get(`item:${it.key}`);
    if (!t) { it.questions = null; it.prototypes = null; continue; }
    const pending = t.questions.filter((id) => questionById.get(id)?.state !== 'resolved');
    const first = t.questions.find((id) => questionById.get(id)?.state === 'open') || pending[0] || t.questions[0];
    // askedAt: when each open question was asked, which the card counts as new questions; fromAsks: every open one is a
    // builder's ask the orchestrator deferred to the owner.
    const open = t.questions.map((id) => questionById.get(id)).filter((q) => q?.state === 'open');
    it.questions = { topic: t.id, state: t.state, open: t.open, answered: t.answered, replied: t.replied, resolved: t.resolved, first,
      askedAt: open.map((q) => q.asked_at).filter(Boolean).sort(), fromAsks: open.length > 0 && open.every((q) => q.ask) };
    it.prototypes = prototypesOf(t.questions.map((id) => questionById.get(id)));
  }
  // A card waits on each dep until it reaches Done, which a reopened dep still counts as, and a Done card waits on nothing (docs/adr/2026-10-29-1639-cards-wait-on-explicit-blocked-by-links.md).
  // It also waits on its blocked-until condition until an agent clears it, and a block, by either, carries its reason
  // (docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md). blocked: either holds it, or the
  // owner's block (ownerBlock; docs/adr/2026-11-15-2230-the-owners-hold-is-a-block.md).
  const byKey = new Map(items.map((i) => [i.key, i]));
  for (const it of items) {
    const open = it.kind === 'work' && it.lane !== 'done';
    const parsed = it.deps.map((d) => parseDep(d, it.file)).filter(Boolean);
    const depKeys = new Set(parsed.filter((d) => d.kind === 'card').map((d) => d.key));
    // blockers: every dep, Done or not, which the open card's Blocked by row keeps
    // (docs/adr/2026-11-15-0840-the-open-card-rows-start-at-its-links-and-drop-status-review-and-ci.md); blockedBy: the ones it still waits on.
    // A dep outside the board, another board's task or a PR (deps.mjs), follows the board's own, and waits until its end
    // is recorded on the card (depsEnded).
    const deps = [...depKeys].map((k) => byKey.get(k)).filter(Boolean).sort(byAge);
    const outsideDeps = parsed.filter((d) => d.kind !== 'card').map((d) => ({ link: outsideLink(d), ended: Boolean(it.depsEnded[d.name]) }));
    it.blockers = it.kind === 'work' ? [...deps.map(linkOf), ...outsideDeps.map((d) => d.link)] : [];
    it.blockedBy = open ? [...deps.filter((d) => !d.finished).map(linkOf), ...outsideDeps.filter((d) => !d.ended).map((d) => d.link)] : [];
    // condition: the stored blocked-until on any lane, which the open card's Blocked by row draws as a chip
    // (docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md); blockedUntil: the one that blocks it.
    it.condition = it.kind === 'work' ? it.blockedUntil ?? null : null;
    it.blockedUntil = open ? it.blockedUntil ?? null : null;
    it.blockReason = open ? it.blockReason ?? null : null;
    it.blocked = it.blockedBy.length > 0 || Boolean(it.blockedUntil) || Boolean(it.ownerBlock);
    // When its block last ended, for owedFrom: unblocked_at, or its last blocker's close or recorded end, which the
    // board reads before the block-ended step (cards.mjs blockEnded) writes unblocked_at.
    if (it.kind === 'work') it.waitFacts.blockEndedAt = [it.waitFacts.unblockedAt, ...deps.map((d) => d.closedAt), ...Object.values(it.depsEnded).map((e) => e.at)].filter(Boolean).map(String).sort().pop() || null;
    // Stale is a fault: a blocked card's stopped or silent build, or its quiet review, waits on the block, not on anyone.
    if (it.blocked) it.stale = false;
    if (it.kind === 'work') {
      it.land = landOf(it);
      delete it.landFrom;
    }
    placeOwnerWait(it, questionById, autoMerge);
    it.ownerNext = ownerNextOf(it, autoMerge);
    delete it.doneWait;
    if (it.lane === 'todo' && it.kind === 'work' && !it.ownerBlock && started(it.storedLane, it.agents)) it.lane = 'progress';
    it.unpicked = it.kind === 'work' && it.lane === 'todo' && Boolean(noTakePicked(questions, it.key));
    if (it.kind === 'work') it.phase = phaseOf(it);
    // docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md: the card's version, its
    // lane and stored phase, which an owner tap carries from the page that drew it (server.mjs refuses a moved card's).
    it.version = `${it.lane}/${it.storedPhase || 'new'}`;
    if (it.unpicked && !it.action) it.next = PROTOTYPE_AGAIN;
    it.buildable = buildableOf(it);
    // docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md: an unstarted card from an ask, or one an agent
    // added (docs/adr/2026-11-05-0130-the-orchestrator-links-a-new-card-when-it-files-it.md), is unsorted until its session
    // sets its phase (shown as its ticket, never New), and ready once Ready with nothing blocking it or waiting on the owner.
    const unstarted = it.kind === 'work' && it.lane === 'todo';
    it.unsorted = unstarted && (Boolean(it.fromAsk) || it.unfiled) && !(it.filedHeld && it.ownerBlock) && it.phase === 'new';
    // docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md: the card an ask became reads
    // New, with its ask's state, edit and delete, until the orchestrator sorts or answers it.
    if (it.kind === 'work') {
      const m = it.askMsg;
      delete it.askMsg;
      if (it.unsorted && m) {
        it.isNew = true;
        it.ask = { eventId: m.eventId, ...(m.sendId ? { sendId: m.sendId } : {}), state: m.state, ...(m.since ? { since: m.since } : {}), askedAt: m.ts, edited: Boolean(m.edited), canEdit: true, text: m.text, files: m.files, from: m.from || null, note: m.note || null, ...(m.asked ? { asked: true, by: m.by } : {}) };
      }
    }
    // docs/adr/2026-11-09-1939-a-block-only-keeps-a-card-from-in-progress.md
    it.ready = unstarted && it.phase === 'ready' && !it.blocked && !it.action;
    // docs/adr/2026-11-07-0700-staging-then-ready.md
    it.staging = unstarted && it.phase === 'staging';
    if (it.kind === 'work') it.footer = footerOf(it);
  }
  linkCards(items, byKey, storedLinks, cards);
  busyHolds(items, { hostHold: snapshot.hostHold, due: launchesDue(items, { ...snapshot.launch, now }) });
  // A marked event works until Claude answers it: a reply, a later Claude line in its card's thread or a reply to that
  // card's ask, a later orchestrator command on its card (actedOn), its ask becoming or folding into a card, or its card
  // leaving the board or closing after the mark. An event on no card works until its reply. Working is display only: it
  // gates no pull, arrival or idle check (docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md).
  const topicOf = new Map((owner.items || []).map((q) => [q.id, q.topic]));
  const ownCardOf = (e) => {
    if (e.kind === 'owner-answer') return topicOf.has(e.data?.id) ? /^item:(.+)$/.exec(topicOf.get(e.data.id))?.[1] || null : '';
    if (e.kind === 'ask') return `ask:${e.id}`;
    return e.data?.key || (e.kind.startsWith('ask-') && e.data?.id ? `ask:${e.data.id}` : null);
  };
  const cardOf = (e) => { const card = ownCardOf(e); return moved.get(card) || card; };
  const closedAt = (key) => [cardDones.get(key), closedWork.get(key)].filter(Boolean).sort().pop() || '';
  const boardAnswered = new Set(events.filter((x) => x.kind === 'board-ask-answered').map((x) => x.data?.id));
  const unanswered = (e) => {
    const card = cardOf(e);
    if (card === null) return !e.reply && !(e.kind === 'board-ask' && boardAnswered.has(e.id));
    if (!byKey.has(card) || !(closedAt(card) < String(routeRecord(working, e.id)))) return false;
    if (threadStates.has(e.id)) return threadStates.get(e.id) === 'working';
    return !e.reply && !moved.has(ownCardOf(e)) && !([claudeAt.get(card), routeRecord(actedOn, card)].some((t) => String(t || '') > String(e.ts)));
  };
  const workingOn = events.filter((e) => routeRecord(working, e.id) && unanswered(e))
    .map((e) => ({ id: e.id, kind: e.kind, key: cardOf(e), data: e.data, since: routeRecord(working, e.id) }));
  // docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md: a card is
  // picked up from the latest handover of any of its events (data/delivered.json) after the orchestrator's last write on
  // it, a thread line or a command (actedOn), until its next one or until any later handover. That pickup dates its
  // waits' picked, which paces their wakes (waitsStep). An event that asks for no write (WRITES_NOTHING) picks up none,
  // and a Done card is picked up no more.
  // docs/adr/2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md: a card with no wait reads
  // thinking from such a handover in the session's current turn (thinkingFrom) until its next write or the turn's end.
  // handovers holds every handover of a card's events, its delivery or working mark, which picks its waits up in a turn.
  const lastWrite = (card) => [claudeAt.get(card), routeRecord(actedOn, card), closedAt(card)].filter(Boolean).map(String).sort().pop() || '';
  const lastHandover = Object.values(delivered.events || {}).map(String).sort().pop() || '';
  const earliest = (map, card, at) => { if (!map.has(card) || String(at) < map.get(card)) map.set(card, String(at)); };
  const pickupFrom = new Map();
  const thinkingFrom = new Map();
  const handovers = new Map();
  for (const e of events) {
    if (WRITES_NOTHING.includes(e.kind)) continue;
    const at = routeRecord(delivered.events || {}, e.id);
    const card = cardOf(e);
    if (!card || !byKey.has(card)) continue;
    handovers.set(card, [...(handovers.get(card) || []), ...[at, routeRecord(working, e.id)].filter(Boolean).map(String)]);
    if (!at || byKey.get(card).lane === 'done' || String(at) <= lastWrite(card)) continue;
    if (String(at) >= lastHandover) earliest(pickupFrom, card, at);
    if (inTurn(turn, at)) earliest(thinkingFrom, card, at);
  }
  const pickupSince = new Map();
  const writesOn = new Map();
  for (const it of items) {
    pickupSince.set(it.key, [...workingOn.filter((w) => w.key === it.key).map((w) => String(w.since)), pickupFrom.get(it.key)].filter(Boolean).sort()[0] || null);
    if (it.kind === 'work' && it.lane === 'progress' && !it.builder && !it.next && it.waitsOn !== 'checking') it.next = NO_NEXT;
    // docs/adr/2026-12-03-2348-open-lanes-list-oldest-made-first.md
    // sortAt, the time its lane sorts by. Done: when the card closed, else its latest activity. Every other lane: when it
    // was made, which the start-up backfill (migrations.mjs migrateCreated) sets; a card without it has no sortAt there.
    it.sortAt = (it.lane === 'done' ? it.closedAt || it.updatedAt : it.created) || null;
    it.laneSince = laneSinceOf(it);
  }
  for (const it of items) {
    if (it.kind !== 'work') continue;
    const answeredAt = (questionsOn.get(`item:${it.key}`) || []).filter((q) => q.state === 'answered' || (q.resolved === ANSWERED && q.state === 'resolved' && q.answers.length && !q.answers.at(-1).reply)).map((q) => q.answers.at(-1).ts).filter((t) => String(t) < ANSWERS_WAIT_FOR_REPLY_FROM).sort().pop();
    const questioned = (questionsOn.get(`item:${it.key}`) || []).some((q) => ['open', 'requested'].includes(q.state));
    // A rebase run's hand-back, its stale run, a stale review or an owner's reply waits on the orchestrator from In
    // Review (laneOf, workItem), and an owner's message on a Done card from Done; a card the orchestrator stalled waits on the owner alone.
    const waits = !it.stalled && (['progress', 'todo'].includes(it.lane) || it.waitsOn === 'checking' || (it.lane === 'done' && (it.waitFacts.ownerWord || it.waitFacts.slack.length || it.waitFacts.answers.length || it.waitFacts.prComments.length)) || (it.lane === 'review' && (it.stale || it.waitFacts.unblockedAt || it.waitFacts.ownerWord || it.waitFacts.slack.length || it.waitFacts.answers.length || it.waitFacts.prComments.length || it.waitFacts.scriptAt || it.waitFacts.run || it.briefs.some((b) => !b.brief)))) ? orchestratorWaitsOf(it, it.waitFacts, { answeredAt, questioned, workingSince: pickupSince.get(it.key) })
      // A closed, split or folded card owes no brief: a Done card holds none, whatever its record still carries.
      : [];
    // The card shows its first wait; the waits list (orchestratorWaits) names every one. A PR comment's wait is never the
    // card's: its status line keeps saying what the PR is doing, and its PR badge counts them (queuedComments).
    it.waits = [...waits.filter((w) => w.kind !== PR_COMMENT), ...waits.filter((w) => w.kind === PR_COMMENT)];
    writesOn.set(it.key, it.waitFacts.writes);
    delete it.waitFacts;
  }
  intakeWaits(items, events, working, moved, snapshot.archivedTags);
  screenWaits(items, snapshot.screening || {});
  // docs/adr/2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md: a wait is held from its first
  // pickup in the session's current turn after it opened: its own pickup, a handover of one of its card's events, or the
  // session's write on the card. A card with a wait reads thinking while one is held, from the first; one with none, from
  // a handover in the turn until its next write (thinkingFrom) or a working mark there on an event not yet answered. A
  // New task's ask reads the same.
  for (const it of items) {
    const pickups = [...(writesOn.get(it.key) || []), routeRecord(actedOn, it.key), ...(handovers.get(it.key) || [])];
    for (const w of it.waits || []) w.held = [w.picked, ...pickups].filter((t) => inTurn(turn, t) && String(t) >= w.since).map(String).sort()[0] || null;
    it.workingSince = it.waits?.length ? it.waits.map((w) => w.held).filter(Boolean).sort()[0] || null
      : [...workingOn.filter((w) => w.key === it.key && inTurn(turn, w.since)).map((w) => String(w.since)), thinkingFrom.get(it.key)].filter(Boolean).sort()[0] || null;
    it.working = Boolean(it.workingSince);
    if (it.ask?.state === 'working' && !inTurn(turn, it.ask.since)) it.ask = ASK_WAITS(it.ask);
  }
  for (const it of items) if (it.kind === 'work') markWaitStarts(threadViews[it.key], it.waits);
  // Items arrive in the order the page shows them (public/ui-order.js).
  items.sort(laneOrder);

  // Built again after the sort, so the item topics follow the lanes' order.
  const topicList = topicsOf();
  const reviews = reviewsOf({ on: snapshot.autoReview, incoming: snapshot.incoming, records: snapshot.reviewRecords, events, now,
    refs: new Map(items.filter((i) => i.kind === 'work').map((i) => [i.key, i.ref])) });
  const needs = [...needsOf(items, topicList, questions), ...reviewNeeds(reviews)];
  // The owner's topics follow Needs you: a topic with open questions takes its Needs you line's place, the rest keep
  // their order after (docs/adr/2026-11-05-2130-needs-you-feeds-oldest-first.md).
  const needRank = new Map(needs.filter((line) => line.questions).map((line, i) => [line.topic || `item:${line.key}`, i]));
  const rankOf = (t) => needRank.get(t.id) ?? needRank.size;
  topicList.sort((a, b) => rankOf(a) - rankOf(b));
  const inProgress = new Set(needs.filter((line) => line.questions && line.progress).map((line) => `item:${line.key}`));
  for (const t of topicList) if (inProgress.has(t.id)) t.progress = true;
  // The page shows those this browser hasn't seen in the answer banner (docs/adr/2026-10-29-1639-every-ask-is-a-card.md).
  // A card answered before it was sorted is an answer, at its newest Claude line.
  const answers = items.flatMap((i) => (i.answered && claudeAt.get(i.key) ? [{ key: i.key, id: i.id, text: i.title, at: claudeAt.get(i.key) }] : []))
    .sort((a, b) => b.at.localeCompare(a.at));
  merges.sort((a, b) => b.at.localeCompare(a.at));
  // unfiled: the asks with no card yet, for the board server to file (asks.mjs fileAsks).
  return withHub({ kind, main, remote: remote && { host: remote.host, name: `${remote.host}/${remote.path}` }, itemFiles, items, moved: Object.fromEntries(moved), answers, merges, unfiled, boardAsks: newBoardAsks(events, working, turn), owner: questions, ownerTopics: topicList, reviews, needs, working: workingOn.length, workingOn, checks: checksOf(snapshot, now), threadViews, archivedTags: snapshot.archivedTags || [], offBoard: snapshot.offBoard || {} }, snapshot);
}

// docs/adr/2026-11-04-0349-the-board-is-built-once-per-data-version.md
// A built board with the hub's side added: prompts, this board's pending prompts (../hub/prompts.mjs shown), which the
// page's prompt strip draws (docs/adr/2026-11-16-1930-a-joined-boards-prompts-show-on-the-board.md) and which lead Needs
// you, and listen (hub/boards.mjs listenState) names the watcher's state. buildBoard adds its snapshot's; the server
// adds them to the build it shares, so the hub's state, which changes outside the board's data, is read each time.
// docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md: a listen state that isn't listening
// reads each card and New ask waiting, not working, as the thread does (threadOf's listening); the shared build, which
// pulls and waits read, keeps its working marks. So does a session that is idle (busy false): the owner's message reads
// thinking only while the session works. A listen the caller didn't name leaves the build as built.
const notListening = (listen, busy) => (Boolean(listen) && listen !== 'listening') || busy === false;
// A page's GitHub check request reads pending until a check lands or GITHUB_GIVE_UP passes; checksOf names it pending or landed
// and this, read each time since the shared build is cached, gives a pending one up.
const GITHUB_GIVE_UP = 5 * 60000;
const requestedAt = (requested, now) => (requested?.state === 'pending' && now - Date.parse(requested.at) > GITHUB_GIVE_UP ? { ...requested, state: 'gave-up' } : requested);
const ASK_WAITS = ({ since, ...ask }) => ({ ...ask, state: ask.state === 'working' ? 'waiting' : ask.state });
// Listen 'starting' (hub/boards.mjs listenState) is a new board whose orchestrator is booting behind it
// (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md); its watcher reads starting, so
// the header says nothing of listening, and each New ask waiting reads starting, which the New strip words "waiting
// for the orchestrator".
const ASK_STARTS = (ask) => (ask.state === 'waiting' ? { ...ask, state: 'starting' } : ask);
export function withHub(built, { listen, busy, prompts = [], now = Date.now() } = {}) {
  const needs = [...promptLines(prompts), ...built.needs];
  const waited = notListening(listen, busy) ? built.items.map((it) => (it.working || it.ask?.state === 'working' ? { ...it, working: false, ...(it.ask ? { ask: ASK_WAITS(it.ask) } : {}) } : it)) : built.items;
  const items = listen === 'starting' ? waited.map((it) => (it.ask ? { ...it, ask: ASK_STARTS(it.ask) } : it)) : waited;
  const boardAsks = notListening(listen, busy) ? built.boardAsks.map(ASK_WAITS) : built.boardAsks;
  return { ...built, items, boardAsks, prompts, needs, needsSummary: needsSummary(needs), checks: { ...built.checks, watcher: { listening: 'running', asleep: 'asleep', starting: 'starting' }[listen] || 'stopped', requested: requestedAt(built.checks.requested, now) } };
}

// docs/adr/2026-11-03-0526-a-follow-up-is-a-work-card-with-a-parent.md
// A card's links name other cards by {key, ref}. An item file entry stores its Parent and Related to as keys, a bare id
// naming a card of its own item file, as deps do.
const linkOf = (card) => ({ key: card.key, ref: card.ref, lane: card.lane });
const linkKey = (slug, k) => (String(k).includes('/') ? String(k) : `${slug}/${k}`);
// Links list oldest first: by the cards' creation time, a card with none after those with one, ties by ref.
const byAge = (a, b) => (a.created ? (b.created ? Date.parse(a.created) - Date.parse(b.created) : -1) : b.created ? 1 : 0)
  || a.ref.localeCompare(b.ref, undefined, { numeric: true });
// Each work card's Parent (one card or none; a Parent no longer on the board reads by its ref, keyRef), its Children
// (the cards whose Parent it is), its Related to (set on either card, shown on both) and what it Blocks (the cards
// that name it as a dep, Done or not, the mirror of blockers). A card with a Parent is a follow-up.
function linkCards(items, byKey, stored, refs) {
  const children = new Map();
  const related = new Map();
  const blocks = new Map();
  const add = (map, key, card) => map.set(key, [...(map.get(key) || []), card]);
  for (const [key, links] of stored) {
    if (links.parent) add(children, links.parent, key);
    for (const r of links.related) if (r !== key) { add(related, key, r); add(related, r, key); }
  }
  for (const it of items) {
    // A dep outside the board (its url) has no card here to block, and no lane.
    for (const d of (it.blockers || []).filter((b) => !b.url)) add(blocks, d.key, it.key);
    // A dep's lane as the board ends it: a card later in the build loop may have moved from Todo to In Progress.
    for (const d of [...(it.blockers || []), ...(it.blockedBy || [])].filter((b) => !b.url)) d.lane = byKey.get(d.key).lane;
  }
  const cards = (keys = []) => [...new Set(keys)].map((k) => byKey.get(k)).filter(Boolean).sort(byAge).map(linkOf);
  for (const it of items) {
    const parent = stored.get(it.key)?.parent;
    it.parent = parent ? (byKey.has(parent) ? linkOf(byKey.get(parent)) : { key: parent, ref: keyRef(parent, refs) }) : null;
    it.children = cards(children.get(it.key));
    it.related = cards(related.get(it.key));
    it.blocks = cards(blocks.get(it.key));
  }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// checked is data/checked.json {at, every (minutes), idle?}, watcher data/watcher.json {since} or null, replyAt the newest reply file's time
// (docs/adr/2026-10-29-1639-the-board-shows-github-checks-and-watcher-health.md). claudeAt is the newest write of Claude's the
// board can see: a reply, a Claude thread line, a working mark, a builder record or a watcher start. checked.json
// doesn't count, since the hub writes it on every poll (hub/github.mjs).
function checksOf({ checked, watcher, replyAt, threads = {}, working = {}, files = [], events = [] }, now) {
  const every = Number(checked?.every) || 30;
  const writes = [
    replyAt, watcher?.since, ...Object.values(working),
    ...Object.values(threads).flat().filter((l) => l.who === 'claude').map((l) => l.ts),
    ...files.flatMap((w) => Object.values(w.agents || {}).flatMap((byAgent) => Object.values(byAgent || {})).map((r) => r?.done || r?.started)),
  ].filter((t) => typeof t === 'string' && !Number.isNaN(Date.parse(t)));
  const claudeAt = writes.reduce((latest, t) => (latest && Date.parse(latest) > Date.parse(t) ? latest : t), null);
  const idle = Boolean(checked?.idle);
  // The newest check-github a page sent; the daily wake's and auto-merge's carry a reason and aren't requests. It is
  // answered once a check lands at or after it (data/checked.json at).
  const request = events.filter((e) => e.kind === 'check-github' && !e.data?.reason).pop();
  const requested = request ? { at: request.ts, state: checked?.at && Date.parse(checked.at) >= Date.parse(request.ts) ? 'landed' : 'pending' } : null;
  return {
    at: checked?.at || null, every: idle ? null : every, idle, late: !idle && Boolean(checked?.at) && now - Date.parse(checked.at) > 2 * every * 60000,
    claudeAt, requested,
  };
}

// Needs you: one line per topic not tied to an item with open questions, and one per item with open
// questions or a draft waiting on Ready. Card lines come in the board's own order (items arrive sorted by laneOrder), so a line sits
// where its card sits; a topic with no card follows them, its oldest open question first, one with no question time last
// (docs/adr/2026-11-05-2130-needs-you-feeds-oldest-first.md). Answered questions wait on Claude, so they don't count. An item the owner
// blocked has its line like any other: their block only stops the automatic pull (docs/adr/2026-11-05-0500-held-only-stops-the-automatic-pull.md).
// {kind, text, url} is the GET /_claude/needs contract (docs/adr/2026-10-29-1639-sites-report-what-waits-through-claude-needs.md);
// url is relative to the site root.
function needsOf(items, topics, questions) {
  const onItems = new Set(items.map((it) => it.questions?.topic).filter(Boolean));
  const firstOpen = (ids) => ids.find((id) => questions.find((q) => q.id === id)?.state === 'open') || ids[0];
  const fromTopics = topics.filter((t) => t.state !== 'resolved' && t.open > 0 && !onItems.has(t.id)).map((t) => {
    const url = `questions.html#${firstOpen(t.questions)}`;
    return { kind: 'Question', title: t.title, text: `${t.title} · ${plural(t.open, 'question')}`, url, topic: t.id, questions: { open: t.open, url }, ready: null,
      since: questions.filter((q) => q.topic === t.id && q.state === 'open').map((q) => q.asked_at).filter(Boolean).sort()[0] || null };
  });
  const fromItems = items.map((it) => {
    const asking = it.questions && it.questions.state !== 'resolved' && it.questions.open > 0 ? { open: it.questions.open, url: `questions.html#${it.questions.first}` } : null;
    const ready = it.waitsOn === 'ready' ? it.pr.url : null;
    // docs/adr/2026-10-29-1639-the-lane-follows-who-acts-next.md: every card with an owner action gets a line.
    // docs/adr/2026-12-05-1414-questions-alone-read-open-items-not-action-needed.md: its kind follows the card's action, as
    // its footer does, so questions beside a blocking one read Action needed.
    const other = it.action && !ASKING.has(it.action.kind) && it.action.kind !== ACTION_KIND.ready ? { kind: it.action.kind, label: it.action.label, url: it.action.url } : null;
    if (!asking && !ready && !other) return null;
    const title = `${it.ref}: ${it.title}`;
    const text = [title, asking && plural(asking.open, 'question'), ready && 'Ready on GitHub', other?.label].filter(Boolean).join(' · ');
    return { kind: other ? 'Action needed' : asking ? 'Question' : 'Tap Ready', title, text, url: `#selectedCard=${encodeURIComponent(it.key)}`, key: it.key, questions: asking, ready, action: other,
      since: it.created || null, progress: it.lane === 'progress' };
  }).filter(Boolean);
  return [...fromItems, ...fromTopics.sort(oldestFirst)];
}
const oldestFirst = (a, b) => (a.since && b.since ? a.since.localeCompare(b.since) : Boolean(b.since) - Boolean(a.since));

// The board session's pending prompts lead Needs you, since each holds the session until the owner answers it there
// (../hub/prompts.mjs shown; docs/adr/2026-10-30-1516-background-sessions-prompts-come-to-the-phone.md).
function promptLines(prompts = []) {
  return prompts.map((p) => {
    const text = p.questions?.length ? `Question: ${p.questions.map((q) => q.question).join(' · ')}` : `${p.tool}: ${p.detail || p.action}`;
    return { kind: 'Prompt', title: text, text, url: '', prompt: p };
  });
}

// The hub's one-line summary of the Needs you lines, such as "1 prompt · 2 questions · 1 draft waiting on Ready".
function needsSummary(needs) {
  const prompts = needs.filter((line) => line.prompt).length;
  const questions = needs.reduce((n, line) => n + (line.questions?.open || 0), 0);
  const drafts = needs.filter((line) => line.ready).length;
  const reviews = needs.filter((line) => line.review).length;
  const actions = needs.filter((line) => line.action).length;
  return [prompts && plural(prompts, 'prompt'), questions && plural(questions, 'question'), actions && `${plural(actions, 'action')} needed`, drafts && `${plural(drafts, 'draft')} waiting on Ready`,
    reviews && `${plural(reviews, 'review')} held`].filter(Boolean).join(' · ');
}

// The GET /_claude/needs body for a built board (docs/adr/2026-10-29-1639-sites-report-what-waits-through-claude-needs.md).
export function needsAnswer(b) {
  const count = (...lanes) => b.items.filter((i) => lanes.includes(i.lane)).length;
  return {
    items: b.needs.map(({ kind, text, url }) => ({ kind, text, url })), working: b.working, summary: b.needsSummary,
    lanes: { review: count('review'), progress: count('progress'), todo: count('todo') },
    building: b.items.some((i) => (i.agents || []).some((a) => !a.done)),
  };
}

// A card ready to build: an unstarted work card with state ready, nothing blocking it, the owner included, and no re-check
// owed since its block ended. Ready says the rest: it comes only from staging, and a question, a Grill or Prototype
// tap, or a Reply takes a card out of it (docs/adr/2026-11-07-0700-staging-then-ready.md,
// docs/adr/2026-11-09-1939-a-block-only-keeps-a-card-from-in-progress.md).
// A refusal on the card stays until a later line (builder pick's) clears it, so the pull doesn't retry a refused start.
const pullableCard = (i) => i.buildable && i.phase === 'ready' && !i.blocked && !i.refusal;

// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
const BUSY_CAUSES = { load: 'load', memory: 'memory', both: 'load and memory' };
const busyWords = (cause) => `Held: this Mac is busy (${BUSY_CAUSES[cause]}). Starts when it's normal.`;
// Gives each card with a launch due (launchesDue) that only the busy host holds its busyHold {words, since}, which the
// card draws as its live status line: a launch of a kind hostHold.kinds names (no pause would hold it once the host
// eases), neither a bumped card's nor a planner's, which a busy host lets through. since is when that launch's wait
// began, or when the host turned busy if later. A red fault keeps the line. hostHold is snapshot.mjs outsideData's.
function busyHolds(items, { hostHold, due }) {
  if (!hostHold) return;
  const byKey = new Map(items.map((i) => [i.key, i]));
  for (const d of due) {
    const it = byKey.get(d.key);
    if (it.busyHold || d.bumped || d.planner || !hostHold.kinds.includes(d.kind)) continue;
    if (it.builder?.loggedOut || it.builder?.failed || ['fault', 'worktree-gone'].includes(it.land?.step)) continue;
    it.busyHold = { words: busyWords(hostHold.cause), since: [hostHold.since, d.from].filter(Boolean).sort().at(-1) };
  }
}

// docs/adr/2026-12-05-1517-one-launches-due-list-feeds-the-launch-passes-and-the-hold-line.md
// What the board server does with a tracked headless build (runs.mjs headless-builders.json's entry, with alive whether
// its process lives and limited whether its run ended on the usage limit) on card key, with sets reviveSets's:
// drop (its record closed), stopped (the orchestrator stopped it: handed back), keep (paused or blocked, running, or
// handed back already), limited (paused until the limit resets), handBack (gone again after its relaunch) or launch (never launched, or
// gone the first time). A hold keeps a handBack or launch as it is (runs.mjs reviveBuilders).
export function reviveStep(key, entry, { open, stopped, paused }) {
  if (!open.has(key)) return 'drop';
  if (stopped.has(key)) return 'stopped';
  if (paused.has(key) || (entry.pid !== null && entry.alive) || entry.handedBack) return 'keep';
  if (entry.pid !== null && entry.limited) return 'limited';
  return entry.pid !== null && entry.relaunched ? 'handBack' : 'launch';
}
// For built items, the cards reviveStep reads: open, with a build record open; stopped, whose run the orchestrator
// stopped (builderOf); paused, whose build is paused or which a block holds, which its block's end relaunches.
export const reviveSets = (items) => ({
  open: new Set(items.filter((c) => c.lane !== 'done' && c.builder && !c.builder.planner).map((c) => c.key)),
  stopped: new Set(items.filter((c) => c.builder?.stopped).map((c) => c.key)),
  paused: new Set(items.filter((c) => c.builder?.pause?.paused || c.blocked).map((c) => c.key)),
});

// docs/adr/2026-12-05-1517-one-launches-due-list-feeds-the-launch-passes-and-the-hold-line.md
// The board's launches due on built items, the one list the server's launch passes launch from (runs.mjs tick and
// revive, and the pull) and the cards' hold line reads (busyHolds), each run's in bump order (byBump):
// - planner: a planner a hold, the usage limit or a refused claim queued (queued, queued-planners.json), once its
//   until has passed: {queuedKey, agent: its kind, kept}.
// - brief: an agent due from a written brief (briefsDue), {agent: its kind}, a planner unless it builds.
// - rebase: a rebase run on a card whose PR conflicts (rebasesDue, rebases the conflict each run was started for,
//   baseOf(key) the card's base).
// - fix: a fix run on a card whose PR has red CI (fixesDue, fixes the fix each run was started for).
// - resume: a paused build nothing pauses any more (pauseWork, under cap and pausing {<kind>: whether a pause holds
//   running builds of it}).
// - rerun: a handed-back build marked to rerun.
// - helper: a requested helper (pullOf).
// - relaunch: a tracked build whose launch was held or refused, or whose process went the first time (reviveStep).
// - restart: a card In Progress with nothing building it since before stuckBefore (stuckSince), open and not blocked.
// - pull: a ready task the pull would take (pullOf queue, pulled the cards it started, hold those a triage holds).
// Each is {run, key, kind: claude | codex, bumped, planner, from: when its wait began or null, ...the run's own
// fields}. Landers take their own step (landStep). → [launch]
export function launchesDue(items, { queued = {}, rebases = {}, fixes = {}, baseOf = () => 'main', tracked = {}, stuckBefore = '', pulled = [], hold = [], cap = MAX_IMPLEMENTERS, pausing = {}, now = Date.now() } = {}) {
  const bump = bumpIn(items);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const of = (run, list, more) => byBump(list, (e) => bump(e.key)).map((e) => ({ run, kind: 'claude', bumped: Boolean(bump(e.key)), planner: false, from: null, ...e, ...more(e) }));
  const sets = reviveSets(items);
  const { queue, helpers } = pullOf(items, { cap, pulled, hold });
  const queuedDue = Object.entries(queued).filter(([, q]) => !(q.until && Date.parse(q.until) > now)).map(([queuedKey, q]) => ({ queuedKey, key: queuedPlannerCard(queuedKey), agent: q.kind, kept: q.kept ?? null }));
  const reruns = items.filter((i) => i.kind === 'work' && i.lane === 'progress' && !i.blocked && i.agents?.some((a) => a.name === 'main' && a.rerun));
  return [
    ...of('planner', queuedDue, () => ({ planner: true })),
    ...of('brief', briefsDue(items).map(({ key, kind }) => ({ key, agent: kind })), (d) => ({ planner: plans({ kind: d.agent }), from: byKey.get(d.key).briefs.find((b) => b.kind === d.agent).brief.at })),
    ...of('rebase', rebasesDue(items, rebases, baseOf), () => ({})),
    ...of('fix', fixesDue(items, fixes), () => ({})),
    // pauseWork orders the resumes.
    ...pauseWork(items, { now, cap, usageHeld: (kind) => Boolean(pausing[kind]) }).resume.map((key) => {
      const run = mainBuild(byKey.get(key));
      return { run: 'resume', key, kind: providerOf(run.kind) ?? 'claude', bumped: Boolean(bump(key)), planner: false, from: run.pause.paused };
    }),
    ...of('rerun', reruns.map((i) => ({ key: i.key })), (e) => ({ from: byKey.get(e.key).agents.find((a) => a.name === 'main' && a.rerun).rerun.at })),
    ...of('helper', helpers, () => ({})),
    ...of('relaunch', Object.entries(tracked).filter(([key, entry]) => reviveStep(key, entry, sets) === 'launch').map(([key]) => ({ key })),
      (e) => ({ kind: providerOf(tracked[e.key].kind) ?? 'claude', from: mainBuild(byKey.get(e.key))?.started ?? null })),
    ...of('restart', items.filter((i) => i.stuckSince && i.stuckSince < stuckBefore && !i.finished && !i.blocked).map((i) => ({ key: i.key })), (e) => ({ from: byKey.get(e.key).stuckSince })),
    ...of('pull', queue.map((key) => ({ key })), (e) => ({ from: byKey.get(e.key).readiedAt })),
  ];
}

// docs/adr/2026-11-04-0057-auto-implement-fills-in-progress-up-to-a-cap.md
// A board's Maximum tasks in progress when board.json sets none.
const MAX_IMPLEMENTERS = 5;

// docs/adr/2026-11-02-1754-an-idle-board-pulls-in-its-top-todo-card.md
// docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md
// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md
// The one order every queue on the board takes: list's entries whose card is bumped first, the earliest bump first,
// then the rest in the order they came. bumpOf(entry) → its card's bump time, or null. bumpIn(items) is the bumpOf
// of built items, for a list of their keys; a list of {key} entries passes (e) => bump(e.key).
export function byBump(list, bumpOf) {
  const at = (e) => bumpOf(e) || '';
  return [...list.filter(at).sort((a, b) => at(a).localeCompare(at(b))), ...list.filter((e) => !at(e))];
}
export const bumpIn = (items) => {
  const bumps = new Map(items.map((i) => [i.key, i.bumpedAt]));
  return (key) => bumps.get(key) ?? null;
};

// For built items in board order, cap the slots the board may fill and pulled the cards the pull started
// builds on: each open card In Progress takes one slot until it lands, whatever runs on it, building, in Orchestrator
// review, landing, waiting on the owner, paused or stalled, and however many agents, unless a task blocks it
// or an open owner question waits on (docs/adr/2026-11-16-0300-a-blocked-in-progress-card-takes-no-slot.md,
// docs/adr/2026-11-16-0400-a-card-waiting-on-the-owners-answer-takes-no-slot.md). A card in any other lane takes none.
// pullable lists the cards ready to build, in board order, so bumped first and the
// rest oldest first by creation (docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md, docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md, docs/adr/2026-11-03-1631-the-idle-pull-takes-ready-cards-first.md).
// waiting lists the pulled cards not yet started that still hold a slot: the pullable ones. held counts the cards In Progress and waiting, and free is the slots left, the cap less held.
// queue lists the pullable cards not pulled, the order the hub's turns take this board's cards in (build-turns.mjs), and pulls the ones that fit the free slots, the bumped ones first (byBump), then the ones blocking a card In Progress (docs/adr/2026-11-04-0057-auto-implement-fills-in-progress-up-to-a-cap.md,
// docs/adr/2026-11-05-0802-todo-has-no-queue.md). helpers lists every requested helper, {key, name}: a card's helpers
// run on its slot. hold lists the cards an unanswered overnight triage names, which the pull leaves. retitle lists the
// cards ready to build whose title isn't a Conventional subject, which are left out of pullable until retitled. idle
// says no implementer agent is running and no card waits in Orchestrator review
// (docs/adr/2026-11-03-1551-planners-and-implementers-are-two-kinds-of-agent.md).
export function pullOf(items, { cap = MAX_IMPLEMENTERS, pulled = [], hold = [] } = {}) {
  const open = items.filter((i) => !closedLane(i));
  // docs/adr/2026-11-16-0300-a-blocked-in-progress-card-takes-no-slot.md: a card In Progress blocked by any task takes no
  // slot, and its blockers are first in line for the slots.
  const blockedIn = open.filter((i) => i.lane === 'progress' && i.blockedBy?.length);
  const blockers = new Set(blockedIn.flatMap((i) => i.blockedBy.map((d) => d.key)));
  // docs/adr/2026-11-16-0400-a-card-waiting-on-the-owners-answer-takes-no-slot.md: nor does one with an open owner
  // question; answered, it counts again and nothing new is pulled past it.
  const inProgress = open.filter((i) => i.lane === 'progress' && !i.blockedBy?.length && !asking(i)).length;
  // A running implementer: no planner, no read-only helper, no paused build and none blocked on its own open helper
  // (agent wait's waits mark), on a card the orchestrator hasn't stalled.
  const running = (a, agents) => a.started && !a.done && builds(a) && movesCard(a) && !a.pause?.paused
    && !(a.waits && agents.some((h) => h.name === a.waits && !h.done));
  const busy = open.some((i) => !i.stalled && (i.agents || []).some((a, _, all) => running(a, all)));
  // docs/adr/2026-11-12-0800-a-cards-title-is-its-pr-title.md: a card whose title its PR can't take waits to be retitled.
  // docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md: a card's phase alone decides its pull, not a working mark.
  const ready = open.filter((i) => pullableCard(i));
  const retitle = ready.filter((i) => startTitleFault(i.key, i.title)).map((i) => i.key);
  const pullable = ready.map((i) => i.key).filter((k) => !retitle.includes(k));
  const waiting = open.filter((i) => pulled.includes(i.key) && pullable.includes(i.key)).map((i) => i.key);
  const helpers = open.flatMap((i) => (i.agents || []).filter((a) => a.kind === HELPER && !a.started && !a.done).map((a) => ({ key: i.key, name: a.name })));
  const held = inProgress + waiting.length;
  const free = Math.max(0, cap - held);
  const fresh = pullable.filter((k) => !waiting.includes(k) && !hold.includes(k));
  const queue = byBump([...fresh.filter((k) => blockers.has(k)), ...fresh.filter((k) => !blockers.has(k))], bumpIn(open));
  return { idle: !busy && !open.some((i) => i.waitsOn === 'checking'), pullable, retitle, waiting, queue, pulls: queue.slice(0, free), helpers, held, free };
}

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
// For built items: the open work cards whose PR in the card's repo, draft or ready, GitHub reads CONFLICTING, with no
// agent running on them and no hand-back waiting, each keyed on the PR's head and the base it conflicts with
// ({key: conflict} in sent is the run already started for it); baseOf(key) is the card's base, its own or the board's
// (worktree.mjs builderRepo). → [{key, pr, branch, base, conflict}], branch the PR's head branch
export function rebasesDue(items, sent, baseOf) {
  return items.filter((i) => i.kind === 'work' && !closedLane(i) && i.waitsOn !== 'checking' && !(i.agents || []).some((a) => a.started && !a.done)).flatMap((i) => {
    const p = (i.prs || []).find((v) => v.state === 'OPEN' && v.mergeable === 'CONFLICTING' && v.repo === i.repo && v.headRefOid);
    if (!p) return [];
    const base = baseOf(i.key);
    const conflict = `${p.headRefOid}@${base}`;
    return routeRecord(sent, i.key) !== conflict ? [{ key: i.key, pr: p.number, branch: p.headRefName, base, conflict }] : [];
  });
}

// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
// For built items: the open work cards whose open PR has red CI and no builder on it (a card reading Fix the failing CI
// in In Review), not blocked and with no reply of the owner's unanswered, each keyed on the PR's head and its failing
// checks ({key: fix} in sent is the run already started for it, so a head is fixed once).
// → [{key, pr, branch, failing, fix}]
const fixOf = ({ head, failing }) => `${head ?? ''}:${failing.join(',')}`;
export function fixesDue(items, sent) {
  return items.filter((i) => i.kind === 'work' && i.redCI && !i.blocked && !closedLane(i)).flatMap((i) => {
    const fix = fixOf(i.redCI);
    return routeRecord(sent, i.key) === fix ? [] : [{ key: i.key, pr: i.redCI.pr, branch: i.redCI.branch, failing: i.redCI.failing, fix }];
  });
}

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// For built items: the agents due to launch, one per open card and kind with a written brief: a grill or prototype on a
// Todo card while no agent other than a visual or reviewer runs there, a visual or reviewer beside anything but another
// of its kind (docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md,
// docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md), so a card's visuals, and its reviews, run one
// after another. Such an agent is named <kind>-<its brief's time in ms>. → [{key, kind}]
// The Todo phases where the card is staged or ready to build: no planner or visual starts there, as its planner buttons disable.
export const STAGED_PHASES = ['staging', 'ready'];
export const besideAgent = (kind, brief) => `${kind}-${Date.parse(brief.at)}`;
export function briefsDue(items) {
  const out = [];
  for (const it of items.filter((i) => i.kind === 'work' && !closedLane(i) && !(i.lane === 'todo' && STAGED_PHASES.includes(i.storedPhase)))) {
    const running = (it.agents || []).filter((a) => a.started && !a.done);
    for (const kind of BRIEF_KINDS) {
      if (!(it.briefs || []).some((b) => b.kind === kind && b.brief)) continue;
      const busy = beside({ kind }) ? running.some((a) => a.kind === kind) : it.lane !== 'todo' || running.some((a) => !beside(a));
      if (!busy) out.push({ key: it.key, kind });
    }
  }
  return out;
}

// docs/adr/2026-11-07-0115-the-orchestrator-sorts-new-tasks-itself.md
// Intake is what reaches the board unsorted: a new task (ask), on the card it became, and a card an agent added with no
// phase (card-added). The card an intake event is on, or null: an ask the board server has yet to file has none.
const intakeKeyOf = (e, moved) => (e.kind === 'ask' ? moved.get(`ask:${e.id}`) ?? null
  : e.kind === 'card-added' ? e.data?.key ?? null
  : null);
// Whether intake event e, on card key, still waits to be sorted: the ask's card still New, the added card still
// unfiled. items is a built board's items by key.
function unsorted(items, e, key) {
  const it = items.get(key);
  if (!it) return false;
  return e.kind === 'ask' ? Boolean(it.isNew) : it.unfiled;
}
// docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md
// The open work cards a card's title suggests it relates to, for its triage: each sharing two or more significant
// words with its title, or a scope of a Conventional title (one of a comma list) when both have one, most shared words first, at most
// CANDIDATES_SHOWN. A significant word is four letters or more, not a STOP word, with a plural or verb ending dropped.
const CANDIDATES_SHOWN = 5;
const STOP = new Set(['about', 'also', 'board', 'boards', 'card', 'cards', 'could', 'does', 'each', 'every', 'from', 'have', 'into', 'just',
  'like', 'make', 'more', 'only', 'over', 'should', 'some', 'task', 'tasks', 'than', 'that', 'them', 'then', 'there', 'their', 'they',
  'this', 'what', 'when', 'which', 'with', 'would']);
// A Conventional title's scopes, a comma list's each, or none.
const scopesOf = (title) => (/^[a-z]+\(([^)]+)\)!?:/i.exec(title)?.[1] ?? '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
const stem = (w) => w.replace(/(?:ing|ed|es|s)$/, (end) => (w.length - end.length >= 4 ? '' : end));
const wordsOf = (title) => new Set(String(title).replace(/^[a-z]+(\([^)]*\))?!?:/i, '').toLowerCase().split(/[^a-z0-9]+/)
  .filter((w) => w.length >= 4 && !STOP.has(w)).map(stem));
export function relatedCandidates(items, it) {
  const words = wordsOf(it.title);
  const scopes = scopesOf(it.title);
  return items.filter((o) => o.kind === 'work' && o.key !== it.key && !closedLane(o) && !o.unsorted)
    .map((o) => ({ o, shared: [...wordsOf(o.title)].filter((w) => words.has(w)).length, scoped: scopesOf(o.title).some((s) => scopes.includes(s)) }))
    .filter(({ shared, scoped }) => shared >= 2 || scoped)
    .sort((a, b) => b.shared - a.shared)
    .slice(0, CANDIDATES_SHOWN)
    .map(({ o }) => o);
}
// docs/adr/2026-12-05-0214-triage-tags-a-new-task-only-with-a-live-tag-that-obviously-fits.md
// The tags carried by cards, archived ones (names, any case) left out, most carried first: [{name, cards}], each tag's
// cards the open ones first, then the Done ones newest closed first, and its name as the first of them spells it.
export function liveTags(cards, archived = []) {
  const gone = new Set(archived.map((t) => t.toLowerCase()));
  const tags = new Map();
  const closed = (c) => (closedLane(c) ? 1 : 0);
  for (const c of [...cards].sort((a, b) => closed(a) - closed(b) || String(b.closedAt ?? '').localeCompare(String(a.closedAt ?? '')))) {
    for (const name of c.tags || []) {
      const low = name.toLowerCase();
      if (gone.has(low)) continue;
      if (!tags.has(low)) tags.set(low, { name, cards: [] });
      tags.get(low).cards.push(c);
    }
  }
  return [...tags.values()].sort((a, b) => b.cards.length - a.cards.length);
}
const TAG_EXAMPLES = 3;
// What a New task's triage is told of the board's tags, from the other sorted cards that carry them; nothing on a board with none.
function tagsLine(items, it, archived) {
  const tags = liveTags(items.filter((o) => o.kind === 'work' && o.key !== it.key && !o.unsorted), archived);
  if (!tags.length) return '';
  const listed = tags.map((t) => `"${t.name}" (on ${t.cards.slice(0, TAG_EXAMPLES).map((c) => `"${c.title}"`).join(', ')})`);
  return ` Tags (add --tag <name>, repeatable, only when one obviously fits a tag the owner made; most tasks get none): ${listed.join('; ')}.`;
}
const TRIAGE_LINKS = '[--relate <keys>] [--parent <key> [--split]] [--blocked-by <keys>] [--ticket <id>]';
const TRIAGE_SUMMARY = '--summary "<your understanding of the task>"';
const TRIAGE = (key) => `item triage ${key} --title "<type>(<scope>): <summary>" --phase discussing|grilling|prototyping|researching|visual ${TRIAGE_SUMMARY} ${TRIAGE_LINKS}, or --fold-into <task> for a duplicate`;
// docs/adr/2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md: an ask's words that lead with a slash
// command, /research, and the words after it, its question: {command, rest}, or null for any other ask. The one parse of
// an ask's command, so another command joins here.
const SLASH_ASK = /^\s*\/(research)(?:\s+([\s\S]*\S))?\s*$/;
export function slashAsk(words) {
  const [, command, rest] = SLASH_ASK.exec(String(words ?? '')) || [];
  return command && rest ? { command, rest } : null;
}
// docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: whether ask id came with the owner's Implement, the
// New task sheet's (quick) or one tapped on its New card, which item triage turns into staging. A Slack @kickflip
// discusses first, Implement or not (docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md).
export function implementAsk(events, id) {
  const ask = events.find((e) => e.kind === 'ask' && e.id === id);
  if (!ask || ask.data?.routed?.via === 'slack') return false;
  return ask.data?.quick === true || events.some((e) => e.kind === 'item-message' && e.data?.key === `ask:${id}` && e.data?.intent === 'build');
}
const candidatesLine = (cards) => (cards.length ? ` Likely related (check them, don't hunt): ${cards.map((c) => `${c.key} "${c.title}"`).join(', ')}.` : '');
// docs/adr/2026-11-07-0700-staging-then-ready.md: what a task is checked against before it goes ready, staged or filed
// from an Implement ask.
const STAGING_CHECKS = "check that no open or merged task already covers it or overlaps its files, that the tasks it depends on or that should land first are linked (item set --blocked-by), that a related task's settled answers don't contradict it, that its size and model fit what its notes now ask, and that nothing it asks is left as a question for the owner";
// docs/adr/2026-11-23-1800-a-task-resting-on-an-unchecked-claim-starts-a-reviewer-unasked.md: the default next step for a
// task a builder or planner filed.
const UNCHECKED_CLAIM = (key) => `If it rests on a claim nobody has checked (a number from a log line, a premise taken as fact), the next step is a reviewer brief (item brief ${key} --kind reviewer), before any plan or reply that rests on it.`;
const filedByAgent = (e) => ['builder', 'planner'].includes(e.data?.asked?.by);
// docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md
const ROUTED = (e) => (e.data?.routed?.id ? `The hub's Router filed it here: when it isn't this board's, don't triage it; pass it on with ask move ${e.id} --next "<why, 76 characters at most>". ` : '');
const INTAKE_NEXT = {
  ask: (key, hints, e, events) => ROUTED(e) + (implementAsk(events, e.id)
    ? `Triage the new task first, from what you know of the board, reading no code: ${e.data?.asked?.by === 'schedule' ? `${askedBy(e.data.asked)} filed it to build on its cadence` : 'the owner tapped Implement'}, so item triage ${key} --title "<type>(<scope>): <summary>" ${TRIAGE_SUMMARY} ${TRIAGE_LINKS} stages it, taking no --phase. Then judge it as any staged task: item notes, then the checks a staged task gets (${STAGING_CHECKS}), then item set ${key} --phase ready --text "<what you checked>" at any size, or --phase grilling or prototyping with a thread line saying why.${hints}`
    : `Triage the new task ${e.data?.asked ? `${askedBy(e.data.asked)} asked, ${NOT_THE_OWNER},` : 'first,'} from what you know of the board, reading no code: ${TRIAGE(key)}. Then investigate: item notes, questions, a reply ${key}.${filedByAgent(e) ? ` ${UNCHECKED_CLAIM(key)}` : ''}${hints}`),
  'card-added': (key, hints) => `Triage the task an agent added, from what you know of the board: ${TRIAGE(key)}. Then investigate: item notes.${hints}`,
};
// The orchestrator's wait on each card with an intake event still unsorted, on its card's waits: from
// its oldest such event, picked up once the watcher marked that event working (working, data/working.json).
function intakeWaits(items, events, working, moved, archivedTags) {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const waited = new Set();
  for (const e of events) {
    const key = intakeKeyOf(e, moved);
    if (!key || waited.has(key) || !unsorted(byKey, e, key)) continue;
    waited.add(key);
    const it = byKey.get(key);
    waitFirst(it, { kind: 'intake', since: String(e.ts), ...(e.kind === 'ask' ? { title: it.ask.text } : {}), picked: routeRecord(working, e.id) || null, next: INTAKE_NEXT[e.kind](key, candidatesLine(relatedCandidates(items, it)) + tagsLine(items, it, archivedTags), e, events) });
  }
}
// docs/adr/2026-11-16-1100-a-thread-entry-that-starts-a-wait-reads-waiting-until-it-clears.md
// A tap's status line (a command line the board wrote, with no event of its own) whose ts is an open wait's since, the
// board stamping both with one moment (questions.mjs stage), reads that wait's footer state as a message does: waiting until
// the orchestrator's current turn holds it (held), then working. A line starting no wait keeps no state.
function markWaitStarts(thread, waits) {
  for (const m of thread) {
    const w = m.command && !m.state && waits.find((x) => x.since === String(m.ts));
    if (w) Object.assign(m, pendingState({ picked: w.held }));
  }
  // A builder's unverified judgment calls read the orchestrator's calls wait the same way.
  const calls = waits.find((x) => x.kind === 'calls');
  if (calls) for (const m of thread) if (m.kind === 'calls' && !m.verified) Object.assign(m, pendingState({ picked: calls.held }));
}
// The wait a card shows: its first, but for a PR comment's, which its status line never says.
export const shownWait = (it) => it.waits?.[0]?.kind === PR_COMMENT ? null : it.waits?.[0] || null;
// Puts wait on the card ahead of the waits it already has, which stay on its list, but for a limbo wait: a card
// waiting on this owes somebody.
function waitFirst(it, wait) {
  it.waits = [wait, ...(it.waits || []).filter((w) => w.kind !== 'limbo')];
}

// docs/adr/2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md
// The orchestrator's wait on each card whose finished grill left questions for it to screen (questions.mjs readScreening,
// {<key>: {since, ids}}), on its card's waits, ahead of any other wait the card has.
function screenWaits(items, screening) {
  for (const it of items) {
    const s = routeRecord(screening, it.key);
    if (s) waitFirst(it, { kind: 'screen', since: s.since, picked: null, next: `Screen the grill's questions ${s.ids.join(', ')}: question publish ${it.key} passes them to the owner, which is all screening is; settle one first only where its answer already lives in the task's notes and thread, merged code or another task: question settle <id> --answered-by <T-N|commit|notes heading> --note <the answer>, never the prototype question; left 15 minutes unscreened, they reach the owner as they are` });
  }
}

// docs/adr/2026-11-04-1900-triage-runs-once-overnight-on-cards-waiting-on-your-answers.md
// For built items: the Todo a triage looks at, one line per Todo card, with its key, title and deps, sorted, so a card
// added, dropped, renamed or relinked changes it. '' when Todo is empty.
// A triage also reads the stale reviews; Done cards leave the board by archivedOf, never by a triage
// (docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md).
export function todoOf(items) {
  return items.filter((i) => i.lane === 'todo' || (i.lane === 'review' && i.stale)).map((i) => JSON.stringify([i.key, i.title, i.deps || []])).sort().join('\n');
}

// docs/adr/2026-11-04-1900-triage-runs-once-overnight-on-cards-waiting-on-your-answers.md
// For built items: what an overnight triage looks at. waiting: the keys of the work cards outside Done with open
// questions, in board order; seen: those cards with when each open question was asked, then todoOf, so a question
// asked or answered, or a Todo change, changes it.
export function triageOf(items) {
  const waiting = items.filter((i) => i.kind === 'work' && i.lane !== 'done' && i.questions?.open > 0);
  const asked = waiting.map((i) => JSON.stringify([i.key, i.questions.open, i.questions.askedAt || []])).sort().join('\n');
  return { waiting: waiting.map((i) => i.key), seen: `${asked}\n--\n${todoOf(items)}` };
}

// docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md
// The board keeps its newest DONE_KEPT Done cards, and GET /api/done pages the archive in as many at a time.
export const DONE_KEPT = 100;
// The fields of a Done card the page draws: the Done lane's card and its open detail (ui-cards.js workLines,
// app-cards.js) with its landed commit, unread counts (othersAt), the Notes, Questions and Prototypes buttons,
// ui-snapshot.js updateSign, and the pane glance's Landed rows (app-pane.js), which read commit and sortAt.
// No page file reads `agents`, and the rest are set on a Done card only to be sent.
export const DONE_FIELDS = ['key', 'kind', 'id', 'ref', 'title', 'lane', 'phase', 'file', 'fold','ticket', 'ticketSource', 'linear', 'pr', 'prs', 'commit',
  'review', 'reviewers', 'risk', 'tags', 'archivedTags', 'sortAt', 'laneSince', 'threadCount', 'othersAt', 'hasNotes', 'questions', 'prototypes', 'next', 'ownerNext', 'ask', 'action', 'builder', 'working', 'waitsOn',
  'reachedPhase', 'grilling', 'refusal', 'install', 'parent', 'children', 'related', 'blocks', 'blockers', 'blockedBy', 'condition', 'ready', 'finishable', 'reopened', 'manualSteps', 'branch', 'worktree'];
export const slimDone = (it) => Object.fromEntries(DONE_FIELDS.filter((f) => f in it).map((f) => [f, it[f]]));

// The built board's Done cards that move to the archive (cards.mjs archiveCards): past the newest `keep` by when they
// closed, finished in their item file, and none that the board still links: one an unfinished card names as a dep,
// parent, child or related card, and one with a question not yet resolved.
export function archivedOf(built, keep = DONE_KEPT) {
  const linked = new Set(built.items.filter((i) => i.lane !== 'done').flatMap((i) => [
    ...(i.deps || []).map((d) => parseDep(d, i.file)).filter((d) => d?.kind === 'card').map((d) => d.key), i.parent?.key, ...(i.children || []).map((c) => c.key), ...(i.related || []).map((r) => r.key)]));
  return built.items.filter((i) => i.lane === 'done' && i.kind === 'work').sort((a, b) => String(b.closedAt || '').localeCompare(String(a.closedAt || '')))
    .slice(keep).filter((i) => i.storedLane === 'done' && !i.reopened && !linked.has(i.key) && (!i.questions || i.questions.state === 'resolved'));
}

// docs/adr/2026-11-11-1200-every-lane-has-phases.md
// A work card's phase in the lane the board shows it in (PHASES). Todo's is the stored one, new until set; a card whose
// prototype answer picked no take prototypes again, and one stored in another lane reads ready, as its move back writes.
// In Progress's is the step its build reached, the orchestrator's check being checking. In Review's is stale past seven
// days, else what the review waits on: the draft, the reviewers, or the merge, a pushed branch's included; a card there
// for another owner wait has none. Done's is how it closed, merged or closed, which a card not yet moved there reads from
// its PRs.
const REVIEW_PHASE = { ready: 'draft', ci: 'draft', reviewers: 'reviewers', merge: 'merge' };
function phaseOf(it) {
  if (it.lane === 'todo') {
    if (it.unpicked) return 'prototyping';
    if (PHASES.todo.includes(it.storedPhase)) return it.storedPhase;
    return it.storedLane && it.storedLane !== 'todo' ? 'ready' : 'new';
  }
  if (it.lane === 'progress') return it.waitsOn === 'checking' ? 'checking' : (it.builder && !it.builder.planner && it.builder.kind !== BUILDER_KIND.install && it.builder.phase) || it.reachedPhase || 'reading';
  if (it.lane === 'review') return it.stale ? 'stale' : it.waitsOn === 'owner' && it.pushed ? 'merge' : REVIEW_PHASE[it.waitsOn] ?? null;
  if (it.storedLane === 'done' && PHASES.done.includes(it.storedPhase)) return it.storedPhase;
  return it.prs.some((p) => p.status === PR_STATE.merged) ? 'merged' : 'closed';
}

// docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md
// The moves the board server's settle pass makes after a build (cards.mjs moveCard): each work card whose built lane
// differs from its stored one moves to it, with why as its thread line. Done is left to what closes
// a card (a land, a merge, the owner's Done, item split's close of its parent), which records why itself, and a stored Done shown
// elsewhere stays there: an owner step shows a landed card in In Review while it stays Done, and only the owner's
// Reopen moves it (cards.mjs recordOwnerTap). → [{key, to, phase, why, from: {lane, phase}}], from the card's stored lane and phase the move was made
// from, which moveCard checks against the file.
// docs/adr/2026-11-11-1200-every-lane-has-phases.md: each move carries the card's phase there, and a card staying in
// In Progress or In Review whose phase changed moves within its lane, which writes no line. Todo's and Done's phases
// are their writers' (item set --phase, the board's staging, a close).
export function movesOf(built) {
  return built.items.filter((i) => i.kind === 'work').flatMap((i) => {
    const to = i.lane;
    if (to === 'done' || i.storedLane === 'done') return [];
    if (to === i.storedLane && (to === 'todo' || i.phase === i.storedPhase)) return [];
    return [{ key: i.key, to, phase: i.phase, why: moveWhy(i, to), from: { lane: i.storedLane, phase: i.storedPhase } }];
  });
}
function moveWhy(i, to) {
  if (to === 'todo') return i.blocked ? 'it is blocked' : 'nothing builds it';
  if (i.answered && to === 'review') return 'answered, it waits for your Done';
  if (to === 'progress') return i.waitsOn === 'checking' ? 'its build handed back for a check' : i.builder ? 'a build started' : 'Claude acts next';
  return i.next || 'it waits on review';
}

// Where a card is that has had its Implement, in words: its phase in Todo, else its lane.
export const HAD_IMPLEMENT = { staging: 'staged', ready: 'ready', progress: 'in progress', review: 'in review', done: 'done' };
// The taps that move a card, each carrying the version of the card the page drew it from.
const CARD_TAPS = ['card-build', 'card-hold', 'card-done', 'card-reopen', 'card-cancel', 'card-merge'];
// A tap that asks for a planner, and the brief it owes.
const REQUEST_BRIEFS = { 'grill-more': 'grill', 'prototype-request': 'prototype', 'visual-request': VISUAL, 'review-request': REVIEWER };
// The requests from a question that no round of questions follows, so the tap itself settles the question.
const SETTLING_REQUESTS = ['visual-request', 'review-request'];
// The event kinds tapPlan decides.
export const TAP_KINDS = new Set([...CARD_TAPS, 'item-message', 'card-bump', 'card-unbump', 'card-tag', 'card-relate', 'card-block', 'card-bell', 'tag-archive', ...Object.keys(REQUEST_BRIEFS)]);

// docs/adr/2026-11-17-2330-a-pure-tap-plan-decides-what-an-owner-tap-does.md
// What the owner's tap of kind, with its event's data body, does to card (the built card its key names, or undefined
// for none): {refuse: {status, words}}, which changes nothing, or the effects to run in order (server.mjs applyTap):
//   {do: 'event'}                    the tap's event is recorded here; a plan without one records none
//   {do: 'clearStall'}, {do: 'clearOwnerWait'}
//   {do: 'stage', as}                staged as is (a bare Implement), as an Implement, or again after a Reply (reply);
//                                    an Implement stops the planners it ends
//   {do: 'record', nothing, stops}   the tap written to the item file (cards.mjs recordOwnerTap); one with nothing to
//                                    write refuses with nothing; stops: the agents the write closed are stopped
//   {do: 'resume'}                   the run a Block stopped starts again
//   {do: 'merge', held}              a held card's Merge starts its land; any other merges the PR
//   {do: 'build'}                    a Build starts the card's build, whose launch is the tap's answer
//   {do: 'plan', kind, ask}          the card owes kind's brief, answering ask
//   {do: 'settle'}                   the question the request came from resolves, noted with it (questions.mjs settleRequested)
//   {do: 'moveLand', first}          the card's queued lands move to the front, or back
//   {do: 'line', command}            the owner's line for a tap that writes none of its own (COMMANDS[command]), with its sendId
export function tapPlan(card, kind, body) {
  const key = String(body.key || '');
  const bare = !String(body.text || '').trim() && !(Array.isArray(body.files) && body.files.length);
  // docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md: a tap drawn from a
  // version of the card it has moved from changes nothing; nor does a bare Implement on a staged or ready card, which
  // has had its Implement (a ready one the pull starts). An Implement drawn before the card moved stands while the card
  // has still had none, as when a prototype pick moved it on a moment before the tap
  // (docs/adr/2026-12-05-0100-a-prototype-pick-is-the-design-and-the-final-visual-goes.md).
  const implement = kind === 'item-message' && body.intent === 'build';
  if (card && (CARD_TAPS.includes(kind) || implement)) {
    const had = HAD_IMPLEMENT[card.lane === 'todo' ? card.storedPhase : card.lane];
    const stale = body.version !== undefined && String(body.version) !== card.version && (!implement || had);
    if (stale || (kind === 'item-message' && bare && card.lane === 'todo' && ['staging', 'ready'].includes(card.storedPhase))) {
      return { refuse: { status: 409, words: `${card.ref || key} is ${had ? `already ${had}` : `${card.storedPhase || 'new'} now`}, so nothing changed.` } };
    }
  }
  const event = { do: 'event' };
  if (kind === 'item-message') {
    if (card?.kind !== 'work') return [event];
    // docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md: a message on a card the
    // orchestrator stalled clears the stall, and reaches the orchestrator as any message does.
    // docs/adr/2026-11-24-2140-owner-words-reach-a-builder-only-through-the-orchestrator.md: the message waits on the
    // orchestrator, which relays what belongs in a running build (builder resume --quote); the builder hears nothing.
    // docs/adr/2026-12-07-0100-open-items-come-after-an-owed-action.md: a message keeps the Done wait, still owed until Done or a reopen.
    const before = [card.stalled && { do: 'clearStall' }, card.ownerWait && card.ownerWait !== 'close' && { do: 'clearOwnerWait' }].filter(Boolean);
    // docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md: a bare Implement stages the
    // card as it is, with no event.
    if (bare && (card.ready || card.lane === 'todo')) return [...before, { do: 'stage', as: 'asIs' }];
    // docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md,
    // docs/adr/2026-11-07-0700-staging-then-ready.md: the message's thread line is written before the lines its tap
    // causes ("Marked as staging").
    const stage = card.lane !== 'todo' ? null : body.intent === 'build' ? 'implement' : card.phase === 'ready' ? 'reply' : null;
    return [...before, event, ...(stage ? [{ do: 'stage', as: stage }] : [])];
  }
  // A Block, Unblock, Done, Reopen or Cancel is written to the card's item file before its event, and one with nothing to
  // write is refused with why, recording nothing (docs/adr/2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md).
  // A Block stops the card's agents, a landing build's included; a Done lets a landing finish; a held build runs on to
  // its stopping point (docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md).
  const inDone = `${key} is already in Done, so its item file stays as it is.`;
  if (kind === 'card-hold') {
    return body.hold ? [{ do: 'record', nothing: inDone, stops: true }, event]
      : [{ do: 'record', nothing: inDone, stops: false }, { do: 'resume' }, event];
  }
  if (kind === 'card-done') return [{ do: 'record', nothing: inDone, stops: !card?.landing }, { do: 'clearOwnerWait' }, event];
  // docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md
  if (kind === 'card-reopen') return [{ do: 'record', nothing: `${key} isn’t in Done, so there is nothing to reopen.`, stops: false }, event];
  if (kind === 'card-cancel') return [{ do: 'record', nothing: `${key} isn’t staged or ready, so there is no Implement to cancel.`, stops: false }, event];
  // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md, docs/adr/2026-11-04-2045-the-merge-tap-and-auto-merge-run-in-code.md:
  // a Merge records no event, so no session wakes.
  if (kind === 'card-merge') return card?.mergeReady ? [{ do: 'merge', held: true }, { do: 'line', command: 'merge' }] : [{ do: 'merge', held: false }];
  // docs/adr/2026-11-03-0219-a-build-tap-starts-the-build-in-the-board-server.md
  if (kind === 'card-build') return [{ do: 'build' }];
  // docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md: a bump moves the card's queued lands.
  if (kind === 'card-bump' || kind === 'card-unbump') return [event, { do: 'moveLand', first: kind === 'card-bump' }, { do: 'line', command: kind === 'card-bump' ? 'bumped' : 'unbumped' }];
  // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: a tag's pick or × (card-tag {key, tag, on}) is written to the
  // item file with its line, a Done card's too, and wakes no session.
  if (kind === 'card-tag') {
    const tag = String(body.tag || '');
    return [{ do: 'record', nothing: `${card?.ref || key} ${body.on ? 'already carries' : 'doesn’t carry'} the tag ${tag}, so nothing changed.`, stops: false }];
  }
  // docs/adr/2026-11-26-2300-a-bell-on-a-card-pushes-at-every-stage-of-its-task.md: a bell (card-bell {key, on}) is
  // written to the item file with the owner's line, and wakes no session.
  if (kind === 'card-bell') {
    return [{ do: 'record', nothing: `${card?.ref || key} ${body.on ? 'already has its bell or is done' : 'has no bell or reminder'}, so nothing changed.`, stops: false }];
  }
  // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md: a link's pick or × in the open
  // card's Related to row (card-relate {key, other, on}) is written to the item files with a line in both threads, and
  // wakes no session.
  if (kind === 'card-relate') {
    const other = String(body.other || '');
    return [{ do: 'record', nothing: `${card?.ref || key} ${body.on ? 'is already related to' : 'isn’t related to'} ${other.slice(other.indexOf('/') + 1)}, so nothing changed.`, stops: false }];
  }
  // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: a blocker's pick or × in the open card's
  // Blocked by row, or its condition's (card-block {key, dep or until, on}), is written to the item file with the
  // owner's line; only a condition put on records an event, which wakes the orchestrator once to check it.
  if (kind === 'card-block') {
    const ref = card?.ref || key;
    if (body.until !== undefined) {
      const record = { do: 'record', nothing: body.on ? `${ref} is already blocked until ${String(body.until).trim()}, so nothing changed.` : `${ref} has no condition to clear, so nothing changed.`, stops: false };
      return body.on ? [record, event] : [record];
    }
    const dep = String(body.dep || '').trim();
    const named = outside(dep) ? dep : dep.slice(dep.indexOf('/') + 1);
    return [{ do: 'record', nothing: `${ref} ${body.on ? 'is already blocked by' : 'isn’t blocked by'} ${named}, so nothing changed.`, stops: false }];
  }
  // docs/adr/2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md: an Archive or Restore on the tag banner
  // (tag-archive {key, tag, on}, on archiving) is written to the board's data/tags.json, wakes no session.
  if (kind === 'tag-archive') {
    const tag = String(body.tag || '');
    return [{ do: 'record', nothing: `The tag ${tag} is already ${body.on ? 'archived' : 'restored'}, so nothing changed.`, stops: false }];
  }
  // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md: a request owes the orchestrator's
  // brief, and ends an Implement or Close mark (docs/adr/2026-11-12-0700-reply-implement-marks-a-card-ready-to-implement.md).
  // docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md
  const settle = body.question && SETTLING_REQUESTS.includes(kind) ? [{ do: 'settle' }] : [];
  if (!body.key) return [event, ...settle];
  // docs/adr/2026-11-19-1500-a-staged-card-moves-only-by-the-orchestrators-review.md: a typed /grill, /prototype, /visual
  // or /review on a staged card is refused as its buttons are disabled; only Cancel and the orchestrator's review move it.
  if (card?.lane === 'todo' && card.storedPhase === 'staging') return { refuse: { status: 409, words: `${card.ref || key} is staged, so only your Cancel or my review moves it; nothing changed.` } };
  const ask = {
    ...(body.text ? { text: String(body.text) } : {}),
    ...(Array.isArray(body.files) && body.files.length ? { files: body.files } : {}),
    ...(body.question ? { question: String(body.question), ...(body.note ? { note: String(body.note) } : {}), ...(body.choice != null ? { choice: body.choice } : {}) } : {}),
  };
  return [event, { do: 'clearOwnerWait' }, { do: 'plan', kind: REQUEST_BRIEFS[kind], ask }, ...settle];
}

// The push tag tied to a card's thread: ask-<event id> for ask:<event id>, item-<file>/<id> for a work item.
export const pushTag = (key) => (key.startsWith('ask:') ? `ask-${key.slice(4)}` : `item-${key}`);

// docs/adr/2026-11-03-0003-the-board-records-what-it-knows-and-commands-make-the-rule-calls.md
// What waits on the owner in a built board, one entry per push tag: each card with an owner action (pushTag), each
// Needs you line for a topic off the cards, tagged topic-<id>, and each held review, tagged review-<PR number>. questions are the open questions behind it, oldest
// first. url is relative to the site root. → [{tag, kind, title, body, url, questions: [{id, question}]}]
export function ownerActions(built) {
  // A question's words name cards by their refs, the archived ones its board's texts name included (refsIn).
  const refs = new Map([...Object.entries(built.offBoard || {}).map(([key, ref]) => [key, { ref }]), ...built.items.map((it) => [it.key, { ref: it.ref }])]);
  const open = (topic, file = null) => built.owner.filter((q) => q.topic === topic && q.state === 'open').map(({ id, question }) => ({ id, question: refsIn(question, refs, file) }));
  const cards = built.items.filter((it) => it.action).map((it) => {
    const questions = ASKING.has(it.action.kind) ? open(it.questions.topic, it.file) : [];
    return { tag: pushTag(it.key), kind: it.action.kind, title: `${it.ref}: ${it.action.label}`, body: questions[0]?.question || it.title,
      url: questions.length ? it.action.url : `#selectedCard=${encodeURIComponent(it.key)}`, questions };
  });
  const topics = built.needs.filter((line) => line.topic).map((line) => {
    const questions = open(line.topic);
    return { tag: `topic-${line.topic}`, kind: ACTION_KIND.questions, title: line.text, body: questions[0]?.question || line.title, url: line.url, questions };
  });
  return [...cards, ...topics, ...reviewActions(built.reviews)];
}

// docs/adr/2026-11-26-2300-a-bell-on-a-card-pushes-at-every-stage-of-its-task.md
// A task's reminder that is the owner's bell (remind_when every-stage, cards.mjs bellItem).
export const EVERY_STAGE = 'every-stage';
// The pushes of the belled tasks (remindWhen every-stage, the owner's bell) at a push check, for the built board's items, its
// actions (ownerActions) and seen, each belled task's stage at the last check ({<key>: {lane, action, questions}}: its
// lane, its action's kind or null, and its open questions' ids). A task newly belled is recorded with no push. At most
// one push a task a check, for the change that asks most of the owner: Done, as "landed" with a commit, else "is done",
// on its first check too, marked last, the bell's end; a question that wasn't open, as its words; an action that
// wasn't, or of another kind, as "needs you"; a lane move. An action or question ending is no stage. A done task leaves
// seen. → {pushes: [{key, title, body, url, last?}], seen}, url relative to the site root.
export function bellStep(items, actions, seen) {
  const pushes = [];
  const next = {};
  for (const it of items.filter((i) => i.remindWhen === EVERY_STAGE)) {
    const card = `#selectedCard=${encodeURIComponent(it.key)}`;
    if (it.lane === 'done') {
      pushes.push({ key: it.key, title: `${it.ref} ${it.commit ? 'landed' : 'is done'}`, body: it.title, url: card, last: true });
      continue;
    }
    const action = actions.find((a) => a.tag === pushTag(it.key));
    const stage = { lane: it.lane, action: action?.kind ?? null, questions: (action?.questions || []).map((q) => q.id) };
    next[it.key] = stage;
    const was = seen[it.key];
    if (!was) continue;
    const asked = (action?.questions || []).filter((q) => !was.questions.includes(q.id)).at(-1);
    const push = asked ? { title: `${it.ref} asked a question`, body: asked.question, url: action.url }
      : action && action.kind !== was.action ? { title: `${it.ref} needs you`, body: `${action.title.slice(`${it.ref}: `.length)} · ${it.title}`, url: action.url }
        : it.lane !== was.lane ? { title: `${it.ref} moved to ${LANES[it.lane]}`, body: it.title, url: card } : null;
    if (push) pushes.push({ key: it.key, ...push });
  }
  return { pushes, seen: next };
}

// docs/adr/2026-11-04-0257-an-idle-board-pushes-once-when-it-has-gone-idle.md
// Strictly idle, for a built board and pulled the cards the pull started builds on: no agent running on an open card, so
// nothing building, grilling or prototyping, no grill or prototype request under way, no card waiting in Orchestrator
// review to land and no pulled card waiting to start. A working mark doesn't count
// (docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md).
export function strictlyIdle(built, { pulled = [] } = {}) {
  const open = built.items.filter((i) => !closedLane(i));
  const busy = open.some((i) => i.waitsOn === 'checking' || i.grilling || i.prototyping || i.researching || (i.agents || []).some((a) => !a.done));
  return !busy && !pullOf(built.items, { pulled }).waiting.length;
}

// docs/adr/2026-11-04-2300-each-lane-is-a-queue-for-the-orchestrator.md
// Every wait an open work card has on the orchestrator, in this order, so one never hides another
// (docs/adr/2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md): an open builder ask; an owner answer not acted on;
// a staged card's judgment (staging); unless the owner owes it an answer, a hand-back with judgment calls not verified (calls) or a checked card with none left
// (checking); a builder silent past the stale limit, or stopped (stale); a review past seven days, from when it crossed
// them (stale); a grill or prototype asked for with no planner of that kind running; a refusal by the pull; or a started
// card with no live builder and nothing else placing it (unowned). since is when it began to wait, and picked when the
// session first wrote on the card after that (waitFactsOf), or the watcher marked one of its events working, which paces
// its wakes (waitsStep) and never clears; buildBoard adds held, its pickup in the session's current turn, which the card
// reads as thinking. → [{kind, since, picked, next, daily?}], next saying what it waits for, and daily on a stale
// review, which re-wakes once a day after pickup (waitsStep).
const STALL_NEXT = "item stall it with the reason when it can't go on";
// docs/adr/2026-11-18-2000-builder-start-takes-up-a-launch.md: the board restarts the card's builder in place itself.
const UNOWNED_NEXT = (key) => `Nothing builds it, and the board restarts its builder in place within minutes; if it hasn't, read why in audit ${key}, fix what refused it, or set its Next`;
const UNBLOCKED_RESTART = (key) => `Its block ended and its builder isn't running: restart the build with builder resume ${key} --text "<what to carry on with>", or set its Next; a thread line ends the wait`;
// docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md
const RESTART_NEXT = 'restart it once from its worktree with a thread line; if the restarted run goes stale too, item stall it with the reason';
// docs/adr/2026-11-07-1216-a-grill-can-propose-splitting-its-card-into-a-wave.md: a staged card whose split was answered Split is filed as its split, not set ready.
const STAGING_NEXT = `Judge the staged task against the whole board, not only its own notes: read its notes and thread; for a discussed task first fold what was agreed into a Build notes section with item notes; for one whose block ended, read its answered questions against what landed and answer a stale one again with question settle <id> --note; ${STAGING_CHECKS}; then item set --phase ready --size <small|large> --text "<what you checked>", or --phase grilling or prototyping for another round, or researching for a task with no code to change (research, benchmarks, audits), which never goes ready; where its notes answer a split question Split as proposed, file the split instead`;
// docs/adr/2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md
const CALLS_HOW = (key) => `read each with builder calls ${key} against the task's notes, the owner's words and the other tasks; answer a Question: call they settle, or send back a build you won't verify, with builder resume ${key} --text "<what to change>"; put a call they don't settle, or one that conflicts with the owner's words, to the owner as a question on the task ("ask": "<ask>" in it for a deferred ask); file each "Found:" call as a task (item add), the task it came from closed or not; a rebase run that hands back is yours to try once before the owner; a step only the owner can do once the code lands goes on the task with item set ${key} --owner-step "<the step>" [--check "<check>"]; then builder verified ${key} --note "<what you checked>"; never redo it yourself or with an Agent`;
const PROTOTYPE_ROUNDS = '; name each prototype to draw as its own round, and each owner request the task owes (a Prototype tap, a no-pick answer) as a round of its own';
const UNPLANNED_NEXT = (it) => `${it.ref} is ${it.storedPhase} with no brief, planner or question: item brief ${it.key} --kind ${plannerOfPhase(it.storedPhase)} --file <draft.md>, or move its phase with item set`;
// docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md: a card in a planner's phase that nothing
// carries: no planner asked for or running, and no question open or being written.
const unplanned = (it, questioned) => Boolean(plannerOfPhase(it.storedPhase)) && !it.grilling && !it.prototyping && !it.researching && !questioned;
// A sorted Todo card in new or discussing, or unplanned, that owes nobody anything: nothing the owner acts on (a mark, a
// question, a script), no brief owed or waiting to launch, no planner or visual agent running or queued, and no task or
// date blocking it. It goes only on a card with no other wait: orchestratorWaitsOf drops it beside the card's others, and
// waitFirst beside an intake or a screen
// (docs/adr/2026-11-16-0856-the-waits-sheet-lists-one-row-per-card-for-what-the-orchestrator-owes-now.md).
const limbo = (it, questioned) => it.lane === 'todo' && (OWES_IMPLEMENT.includes(it.storedPhase || 'new') || unplanned(it, questioned)) && !it.unsorted && !it.action
  && !it.briefs.length && !it.plannerQueued && !it.agents.some((a) => a.started && !a.done);
// docs/adr/2026-11-17-2028-a-wait-a-block-held-is-owed-from-the-blocks-end.md: the waits a block holds. Staging, limbo,
// unblocked, calls and checking drop while their card is blocked: a blocked card can't go ready, so its staging judgment
// waits for the block's end (docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md),
// and a blocked build's calls and check wait for it too (docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md).
// Once the block ends it is owed from then (unblocked_at).
// docs/adr/2026-11-21-1530-a-report-card-ends-on-its-report-and-the-owners-done.md
const REPORT_ENDS = (key) => `A task whose work is the review or audit builds nothing: post the report, one question per finding worth fixing (File as a task or Skip), file each pick as its own task, and end on thread ${key} --close, never --implement`;
// The step a reviewer's posted findings owe the orchestrator.
const REVIEW_POSTED = (it) => `${it.ref}'s reviewer posted its findings: fold them into the notes, then reply ${it.key}. ${REPORT_ENDS(it.key)}`;
// Whether the newest agent to end on a card is its reviewer.
const reviewPosted = (it) => it.agents.filter((a) => a.done).sort((a, b) => (a.done < b.done ? -1 : 1)).at(-1)?.kind === REVIEWER;
// docs/adr/2026-12-04-2100-a-task-rows-time-is-when-it-entered-its-lane.md
// When the card came into the lane it shows in, which its time line reads, or null. movedIn is its move into that lane
// where it is the stored one (cards.mjs placeIn). Todo: the later of that and its making. In Progress: its reopening or
// latest build start (progressSince), else the move. Done: its close, else the move.
function laneSinceOf(it) {
  const movedIn = it.storedLane === it.lane ? it.storedLaneAt : null;
  if (it.lane === 'todo') return [it.created, movedIn].filter(Boolean).map(String).sort().pop() || null;
  if (it.lane === 'progress') return it.progressSince || movedIn;
  if (it.lane === 'review') return it.reviewSince || null;
  return it.closedAt || movedIn;
}

const HELD_BY_BLOCK = new Set(['staging', 'limbo', 'unblocked', 'calls', 'checking']);
// docs/adr/2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md
// Since when the orchestrator has owed a card's wait of kind, open since since, or null while the wait is in another's
// hands: the one place the rule lives, which orchestratorWaitsOf stamps on each card wait as owed and every timing of a
// wait as the orchestrator's reads through owedSince. Words waiting on a reply (the owner's, a Slack message's, a PR
// comment's) are owed from their since, whoever holds the card. Any other wait is in another's hands while the card's
// build is paused, and a checking wait while its land is the lander's or the board's (every land step but a fault,
// which is a stale wait). Otherwise it is owed from the latest of its since, the build's last resume from a pause
// (resumedAt), and, for a wait a block holds (HELD_BY_BLOCK, and a stale build, which reads stale only on a card nothing
// blocks), its block's end (blockEndedAt).
const BLOCK_HOLDS = new Set([...HELD_BY_BLOCK, 'stale']);
function owedFrom(it, facts, kind, since) {
  if (OWNER_WORDS.has(kind) || kind === PR_COMMENT) return since;
  if (it.builder?.held || it.builder?.pause?.paused) return null;
  if (kind === 'checking' && it.land) return null;
  return [since, facts.resumedAt, BLOCK_HOLDS.has(kind) && facts.blockEndedAt].filter(Boolean).map(String).sort().pop();
}
// When the orchestrator has owed wait w, or null while it is in another's hands: a card's wait carries it (owedFrom),
// and a wait no other hand holds (a New task's intake, an event's, another board's question, a log record from before
// the stamp) is owed from its since.
export const owedSince = (w) => (w.owed === undefined ? w.since : w.owed);
// Whether a wait needs the orchestrator: any but limbo, the backlog that never wakes it, and one in another's hands
// (owed null), such as a checking wait while a lander lands. It starts a board's orchestrator (hub/sessions.mjs
// checkSessions) and wakes a session's first watcher (bin/wait-events.mjs).
export const needsOrchestrator = (w) => w.kind !== 'limbo' && w.owed !== null;
// The reply wait's Next: on a card In Progress with a builder, the owner's words reach it only through the orchestrator
// (docs/adr/2026-11-24-2140-owner-words-reach-a-builder-only-through-the-orchestrator.md).
function replyNext(it) {
  const next = "Act on the owner's reply: answer it in the thread, or act and let the action's line answer it";
  if (it.lane === 'progress' && it.builder) return `${next}. Its builder never sees the owner's words: relay what belongs in the build with builder resume ${it.key} --quote <its event id>, or answer it`;
  return next;
}
function orchestratorWaitsOf(it, facts, { answeredAt, questioned, workingSince }) {
  const running = (kind) => it.agents.some((a) => a.kind === kind && a.started && !a.done);
  // A requested brief not yet written is owed in every lane a card is open in.
  const owed = it.lane === 'done' ? null : it.briefs.find((b) => b.kind === it.briefing && !b.brief) ?? it.briefs.find((b) => b.kind === REVIEWER && !b.brief) ?? null;
  const briefed = (kind) => it.briefs.some((b) => b.kind === kind);
  const lastBuild = [it.progressSince, ...it.agents.map((a) => a.done)].filter(Boolean).map(String).sort().pop() || null;
  const unasked = facts.unasked && it.storedPhase === PLANNER_PHASE[facts.unasked.kind]
    && !it.agents.some((a) => a.kind === facts.unasked.kind && a.started && (!a.done || String(a.started) > facts.unasked.at)) ? facts.unasked : null;
  const unplaced = facts.unplaced && !facts.pages.some((t) => String(t) > facts.unplaced)
    && !it.agents.some((a) => a.kind === VISUAL && a.started && (!a.done || String(a.started) > facts.unplaced)) ? facts.unplaced : null;
  // docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md: the wait a
  // block's end opens, until the session writes on the card: a blocker that closed without landing, in any lane, asks
  // whether the task still applies; past Todo, a build whose builder is stopped or silent is restarted, and a handed-back
  // card with no builder is acted on. A staged card's end is its staging wait's, a paused build resumes and a verified
  // build lands on their own (docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md).
  const idle = Boolean(it.builder?.stopped || it.builder?.stale);
  const unblocked = facts.unblockedAt && !facts.writes.some((t) => t > facts.unblockedAt) && (facts.unblockCheck
    ? { kind: 'unblocked', since: facts.unblockedAt, next: `${facts.unblockCheck} closed without landing, which this task waited on: check it still applies, then carry on, change its notes or blockers, or close it; a thread line ends the wait` }
    : it.lane !== 'todo' && !it.land && (!it.builder || idle) && { kind: 'unblocked', since: facts.unblockedAt, next: idle ? UNBLOCKED_RESTART(it.key) : 'Its block ended: act on what it waited for, or set its Next; a thread line ends the wait' });
  const waits = [
    facts.ask && { kind: 'ask', since: facts.ask.at, next: `Answer the builder's ask: ${facts.ask.text}: builder answer ${it.key} ${facts.ask.id} --text "<answer>" from the task's notes, thread and the owner's words, or builder defer ${it.key} ${facts.ask.id} --text "<what to carry on with>" when you aren't confident or the owner's opinion is wanted; never ask the owner mid-build` },
    it.staging && { kind: 'staging', since: it.stagedAt, next: STAGING_NEXT },
    answeredAt && !facts.writes.some((t) => t > String(answeredAt)) && { kind: 'answer', since: answeredAt, next: "Act on the owner's answer" },
    ...facts.answers.map((s) => ({ kind: 'answer', since: s.at, picked: s.picked, next: ANSWER_NEXT(s) })),
    facts.triagedAt && { kind: 'investigate', since: facts.triagedAt, next: `Investigate ${it.key}: write its notes (item notes), then reply` },
    // docs/adr/2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md: the
    // owner's word last on the card is owed, whatever else the card waits on, until the orchestrator's next line.
    // It is picked up when the message was handed over, not at a line written before that.
    facts.ownerWord && { kind: 'reply', since: facts.ownerWord.at, picked: facts.ownerWord.picked, next: replyNext(it) },
    // docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md: each Slack message on the card, until
    // its reply or its no-reply mark, whatever else the card waits on.
    ...facts.slack.map((s) => ({ kind: 'slack', since: s.at, picked: s.picked, next: SLACK_NEXT(s, it) })),
    // docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: each PR comment that needs a reply,
    // from when it was written, until it is answered or skipped.
    ...facts.prComments.map((c) => ({ kind: PR_COMMENT, since: c.at, id: c.id, who: c.who, words: c.words, url: c.url, next: PR_COMMENT_NEXT(c, it) })),
    // docs/adr/2026-11-17-0300-a-finished-script-run-waits-on-the-orchestrator.md: held until the orchestrator writes on the card.
    facts.scriptAt && !facts.writes.some((t) => t > facts.scriptAt) && { kind: 'script', since: facts.scriptAt, next: "Read the script's result (the owner ran or declined it): answer it in the thread, or act on it" },
    // docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md: a planner
    // run's output, until the orchestrator answers it, unless its own unasked or unplaced wait says what it lacks.
    facts.run && !unasked && !unplaced && { kind: 'run', since: facts.run.at, next: facts.run.kind === REVIEWER ? REVIEW_POSTED(it)
      : `Reply to ${facts.run.name}'s output: read its lines and notes log in the thread, then answer it in the thread, brief the next agent, or decline it in a thread line` },
    // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md: the board launches no grill,
    // prototype or visual agent until the orchestrator writes its brief, whatever else the card asks of the owner.
    owed && { kind: 'brief', since: owed.at, next: `Write the ${owed.kind} brief: item brief ${it.key} --kind ${owed.kind} --file <draft.md>, with what the discussion settled, what is still open, what the ${{ grill: 'questions', prototype: 'takes', [RESEARCH]: 'report', visual: 'page', [REVIEWER]: 'review' }[owed.kind]} should cover and the files that matter${owed.kind === 'prototype' ? PROTOTYPE_ROUNDS : ''}` },
    // While the owner owes the card an answer, the waits below are theirs to unblock.
    ...(ASKING.has(it.action?.kind) ? [] : [
      // A block's end the orchestrator acts on: the block-ended step (cards.mjs blockEnded) moved nothing itself.
      unblocked,
      // One stale wait, a fault only: a stopped or silent builder, else a review past seven days, on a card nothing
      // blocks. A builder waiting on its own ask is the ask's wait, and one whose block ended is the unblocked wait's.
      it.blocked ? null
      : idle ? (facts.ask || unblocked ? null
        : it.builder.stopped ? { kind: 'stale', since: it.builder.silentSince, next: `${it.builder.stopped}: ${RESTART_NEXT}, or drop the task` }
        : { kind: 'stale', since: it.builder.silentSince, next: `Find out why the builder went silent, then finish its run or ${RESTART_NEXT}` })
      : it.lane === 'review' && it.stale && { kind: 'stale', since: new Date(Date.parse(it.inReviewSince) + STALE_AFTER).toISOString(), daily: true, next: `Find out why the review went stale (CI red, a conflict, changes requested, reviewers silent) and fix what you can: rebase, CI, comments; re-ping silent reviewers once in Slack; write one thread line, naming who when only a reviewer owes it; ask the owner only for a decision (close it, change reviewers); or ${STALL_NEXT}` },
      it.waitsOn === 'checking' && (facts.unverified ? { kind: 'calls', since: facts.handedBackAt, next: `${facts.next || "Verify the builder's judgment calls"}: ${CALLS_HOW(it.key)}` }
        // A verified card's wait says its land step; a lander that faulted, or one with no worktree to land from, is stale.
        : it.land ? { kind: ['fault', 'worktree-gone'].includes(it.land.step) ? 'stale' : 'checking', since: facts.handedBackAt, next: LAND_WORDS[it.land.unpushed ? 'unpushed' : it.land.step].next({ ...it.land, key: it.key }) }
        : { kind: 'checking', since: facts.handedBackAt, next: facts.next || 'Land the checked build' }),
      it.grilling && facts.grillAt && !running('grill') && !briefed('grill') && { kind: 'grill', since: facts.grillAt, next: 'Start the grill asked for' },
      it.prototyping && facts.prototypeAt && !running('prototype') && !briefed('prototype') && { kind: 'prototype', since: facts.prototypeAt, next: 'Draw the prototype asked for' },
      // docs/adr/2026-11-11-1300-a-planner-that-ends-without-its-question-waits-on-the-orchestrator.md: held until the card
      // has a question (the owner's answer it owes, above), a planner of that kind running or started since, or a new phase.
      unasked && { kind: 'unasked', since: unasked.at, next: unasked.kind === RESEARCH
        ? `Its research planner ended without its report: read its log, then place the report with visual add ${it.key}, start the planner again, or move the task's phase`
        : `Its ${unasked.kind} planner ended without its question: read its log, then post the question, start the planner again, or move the task's phase` },
      // docs/adr/2026-11-14-2015-a-clean-visual-end-with-no-page-reads-unplaced.md: held until a page lands or a newer visual agent starts.
      unplaced && { kind: 'visual', since: unplaced, next: 'Its visual agent ended without placing its page: read its log, then place the page with visual add, or ask for the visual again' },
      it.refusal && facts.refusedAt && { kind: 'refused', since: facts.refusedAt, next: `${it.refusal}: fix what refused the build and start it, or say on the task why it waits` },
      it.next === NO_NEXT && lastBuild && { kind: 'unowned', since: lastBuild, next: UNOWNED_NEXT(it.key) },
      // docs/adr/2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md: a sorted
      // Todo card still owing Implement, with no mark, question, brief or planner, owes nobody anything.
      // docs/adr/2026-11-23-1800-a-task-resting-on-an-unchecked-claim-starts-a-reviewer-unasked.md: a posted review is folded in first.
      limbo(it, questioned) && { kind: 'limbo', since: facts.limboFrom, next: unplanned(it, questioned) ? UNPLANNED_NEXT(it) : reviewPosted(it) ? REVIEW_POSTED(it) : `${it.ref} owes nobody anything: ask Implement (reply ${it.key} --implement), ask questions, or close it` },
    ]),
  ];
  const open = waits.filter((wait) => wait?.since && !(it.blocked && HELD_BY_BLOCK.has(wait.kind)));
  return (open.length > 1 ? open.filter((wait) => wait.kind !== 'limbo') : open).map((wait) => {
    const blockEnded = HELD_BY_BLOCK.has(wait.kind) && facts.unblockedAt && String(facts.unblockedAt) > String(wait.since);
    const since = String(blockEnded ? facts.unblockedAt : wait.since);
    // A pickup from before the wait's since is another wait's.
    const pickups = [facts.writes.find((t) => t > since), workingSince].filter((t) => t && String(t) >= since);
    const picked = 'picked' in wait ? wait.picked : pickups.map(String).sort()[0] || null;
    return { kind: wait.kind, since, owed: owedFrom(it, facts, wait.kind, since), picked, next: wait.next, ...(wait.daily ? { daily: true } : {}), ...(wait.kind === PR_COMMENT ? { id: wait.id, who: wait.who, words: wait.words, url: wait.url } : {}) };
  });
}

// An overnight triage the session hasn't replied to, as an orchestrator wait: key is the event id the reply names,
// picked when the watcher marked the event working. Not tied to a card, so it sits after the cards' waits.
// Its Next is the triage's steps (docs/adr/2026-11-05-1000-a-question-for-several-cards-moves-to-the-card-built-first.md,
// docs/adr/2026-11-04-2200-overnight-triage-suggests-your-earlier-answers.md), and the description check when the event
// carries description (docs/adr/2026-11-16-2100-overnight-triage-proposes-a-stale-board-description.md).
const TRIAGE_STEPS = 'merge questions across its tasks that ask the same thing (question move <id>,<id> --to <the task built first> --block <the others, in build order>); '
  + 'where the owner\'s earlier answer on another task settles one, question add it again with suggested and question resolve the old one --note "Replaced by <new id>", never acting on it yourself; '
  + 'read Todo and stale reviews against each other and merged work: link related tasks, merge a clear duplicate into the newer, and ask one question per doubt, all in one question add';
const DESCRIPTION_STEP = 'the board\'s description is due: board.mjs description checked when it still says what the board is for, else item add "chore(board): update /<route>\'s description" with one question, Keep current or Use this (your text, 240 characters at most)';
export const triageWaitOf = (event, picked = null) => ({ key: event.id, ref: event.data.date, title: `Overnight triage ${event.data.date}`, kind: 'triage', since: event.ts, picked,
  next: `Run the overnight triage: ${[event.data.cards?.length && TRIAGE_STEPS, event.data.description && DESCRIPTION_STEP].filter(Boolean).join('; ')}; then reply: board.mjs reply ${event.id}` });

// docs/adr/2026-11-15-1200-an-event-with-no-task-waits-on-the-orchestrator-until-acted-on.md
// The events no task holds that wait on the orchestrator until the command that acts on each runs, as orchestrator
// waits in event order, each keyed by its event id, with link, the board page's hash the owner's push opens. None is
// picked: the watcher marks none of these working, since a mark on an event no task holds reads working until a reply
// (buildBoard workingOn), and these clear by their own commands instead:
//   pr-review, until review post or review record records the PR again (auto-review.mjs pendingReviewAsks, from
//   incoming, data/incoming.json, and reviews, data/reviews.json), and review-failed, the server's failed Post it or
//   Skip on a held review, until the PR is recorded again (failedReviewAnswers);
//   arch-review, until its audit task in items (the built board's) asks a question or closes;
//   slack-question, until slack thread (a message that expects no reply), slack answer, slack task or slack skip
//   appends slack-handled {id, by} for it (slack-store.mjs).
// → [{key, ref, title, kind, since, picked, next, link}]
export function eventWaits(events, { items = [], incoming = null, reviews = {} } = {}) {
  const reviewing = new Set([...pendingReviewAsks({ incoming, records: reviews, events }), ...failedReviewAnswers({ incoming, records: reviews, events })].map((e) => e.id));
  const handled = new Set(events.filter((e) => e.kind === 'slack-handled').map((e) => e.data?.id));
  const byKey = new Map(items.map((i) => [i.key, i]));
  const waitOf = {
    'pr-review': (e) => reviewing.has(e.id) && { ref: `PR #${e.data.pr}`, title: `Review asked on PR #${e.data.pr}${e.data.title ? ` ${e.data.title}` : ''}`, link: `#review=${e.data.pr}`,
      next: `Review PR #${e.data.pr} at its head: review overlap ${e.data.pr} first and follow the steps it prints, then review post ${e.data.pr} --file <review.md> --read-at <time>, or review record ${e.data.pr} --state posted|needs` },
    'review-failed': (e) => reviewing.has(e.id) && { ref: `PR #${e.data.pr}`, title: `${e.data.answer === 'skip' ? 'Skip' : 'Post'} failed on the held review of PR #${e.data.pr}: ${e.data.error}`, link: `#review=${e.data.pr}`,
      next: e.data.answer === 'skip' ? `Record it posted, posting nothing: review record ${e.data.pr} --state posted --text <why>` : `Fix the cause and post the held review: review post ${e.data.pr} --file <review.md> --read-at <time>` },
    'arch-review': (e) => {
      const audit = byKey.get(e.data?.key);
      return audit && audit.lane !== 'done' && !audit.questions && { ref: audit.ref, title: `Architecture review of ${e.data.repo}`, link: `#selectedCard=${encodeURIComponent(audit.key)}`,
        next: `Review ${e.data.repo} on ${e.data.branch} by improve-codebase-architecture's SKILL.md (read it under ~/.claude/skills/)${e.data.scope ? `, staying inside ${e.data.scope.paths.join(', ')} and reading ${e.data.scope.data.join(', ')} for its shapes only` : ''}: the report as ${audit.ref}'s notes, each finding a question on topic item:${audit.key} in one question add, then builder done ${audit.key}; with no findings, close it; as the owner answers, arch file ${audit.key} files each pick` };
    },
    'slack-question': (e) => !handled.has(e.id) && { ref: `Slack · ${e.data?.reviewer}`, title: `${e.data?.from === 'owner' ? 'You' : e.data?.reviewer} wrote in ${e.data?.reviewer}'s Slack review thread`, link: '',
      next: e.data?.answer ? `Read slack thread ${e.id}, then slack answer ${e.id} --text <answer>, slack task ${e.id} <file>, or slack skip ${e.id} for a thanks`
        : `Read slack thread ${e.id}, then act on it (slack task ${e.id} <file> for a request for work); ${UNNAMED}` },
  };
  return events.flatMap((e) => {
    const wait = routeRecord(waitOf, e.kind)?.(e);
    return wait ? [{ key: e.id, ref: wait.ref, title: wait.title, kind: e.kind, since: String(e.ts), picked: null, next: wait.next, link: wait.link }] : [];
  });
}

// docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md
// The questions other boards asked this one (asks.mjs askBoard), each from its board-ask event {text, from {route,
// title, key?, ref?, hub?, host?}}, hub and host naming another of the owner's hubs on a question from before hubs
// stopped talking, with the answer its board-ask-answered event {id, text} holds (asks.mjs answerBoardAsk).
// → [{id, at, text, from, answer: {text, at} | null}], in asked order.
export function boardAsksOf(events) {
  const answers = new Map(events.filter((e) => e.kind === 'board-ask-answered').map((e) => [e.data?.id, { text: String(e.data?.text || ''), at: String(e.ts) }]));
  return events.filter((e) => e.kind === 'board-ask').map((e) => ({ id: e.id, at: String(e.ts), text: String(e.data?.text || ''), from: e.data?.from || {}, answer: answers.get(e.id) || null }));
}
// docs/adr/2026-12-05-0202-hubs-stop-talking-over-the-tailnet.md: a question from another of the owner's hubs, asked
// before hubs stopped talking, still names its board <hub>/<route>, and links it at that hub's tailnet address
// (from.host).
const askingBoard = (from) => (from.hub ? `${from.hub}/${from.route}` : `/${from.route}`);
const askedFrom = (from) => `${askingBoard(from)}${from.ref ? ` · ${from.ref}` : ''}`;
// Each unanswered question as an orchestrator wait, as an overnight triage is one: not tied to a card, key the event id
// answer names, picked when the watcher marked the event working (working, data/working.json's events).
export const boardAskWaits = (events, working = {}) => boardAsksOf(events).filter((a) => !a.answer).map((a) => ({
  key: a.id, ref: askedFrom(a.from), title: a.text, kind: 'ask', since: a.at, picked: routeRecord(working, a.id) || null,
  next: `Answer ${askingBoard(a.from)}'s question: ${a.text}: answer ${a.id} --text "<the answer, with links>" from what this board knows`,
}));
// The New strip's entries for the unanswered questions (ui-cards.js newEntries): who asked, linking the asking card
// when there is one, and waiting, or working once the watcher picked the event up in the session's current turn, as a
// New task's ask reads.
function newBoardAsks(events, working, turn = '') {
  return boardAsksOf(events).filter((a) => !a.answer).map((a) => {
    const since = inTurn(turn, routeRecord(working, a.id)) && routeRecord(working, a.id);
    const link = `${a.from.hub ? `https://${a.from.host}` : ''}/${a.from.route}/${a.from.key ? `#selectedCard=${encodeURIComponent(a.from.key)}` : ''}`;
    return { id: a.id, sent: a.at, text: a.text, from: { words: askedFrom(a.from), link }, ...(since ? { state: 'working', since } : { state: 'waiting' }) };
  });
}

// The cards idle on the orchestrator in a built board, one entry per wait, in the order to work them: the bumped ones
// first, the earliest bump first (docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md), then the
// rest by waitGroup, oldest first within each group, and last the limbo waits, oldest first, so the cards owing nobody
// anything surface as one batch behind the rest. bumpedAt is the card's bump, null on an unbumped one.
// → [{key, ref, title, kind, since, picked, next, bumpedAt}]
// docs/adr/2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md
// The groups, in the order the orchestrator works them: the owner's words waiting on a reply or an answer, a New
// task's intake, then each lane's waits down Todo, In Progress and In Review.
const OWNER_WORDS = new Set(['reply', 'slack', 'answer']);
const waitGroup = (w) => OWNER_WORDS.has(w.kind) ? 0 : w.kind === 'intake' ? 1 : { todo: 2, progress: 3, review: 4 }[w.lane] ?? 2;
const bySince = (a, b) => a.since.localeCompare(b.since);
export function orchestratorWaits(built) {
  const all = built.items.flatMap((i) => (i.waits || [])
    .map((w) => ({ key: i.key, ref: i.ref, title: i.title, ...w, lane: i.lane, bumpedAt: i.bumpedAt || null })));
  const waits = all.filter((w) => w.kind !== 'limbo');
  return [...waits.filter((w) => w.bumpedAt).sort((a, b) => a.bumpedAt.localeCompare(b.bumpedAt)),
    ...waits.filter((w) => !w.bumpedAt).sort((a, b) => waitGroup(a) - waitGroup(b) || bySince(a, b)),
    ...all.filter((w) => w.kind === 'limbo').sort(bySince)].map(({ lane, ...w }) => w);
}
// docs/adr/2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md
// Each owner's-last-word wait (kind reply) in previous, the stored list, that current, this check's waits, no longer
// holds, for data/limbo-waits.jsonl: its card, the owner's message time, the orchestrator line in the card's thread
// (built.threadViews) that ended it, or null when its card closed or left the board, and how long it waited.
// → [{key, ref, messageAt, endedAt, endedBy: {who, kind?, line?, command?, text} | null, minutes}]
export function ownerWordEnds(previous, current, built, now) {
  const holds = new Set(current.filter((w) => w.kind === 'reply').map((w) => `${w.key} ${w.since}`));
  return previous.filter((w) => w.kind === 'reply' && !holds.has(`${w.key} ${w.since}`)).map((w) => {
    const thread = built.threadViews?.[w.key] || [];
    const replies = thread.filter((m) => m.reply?.at).map((m) => ({ ts: m.reply.at, who: 'claude', kind: 'reply', text: m.reply.md ?? m.reply.html ?? JSON.stringify(m.reply.json ?? '') }));
    // The line that ended it came after the message was handed over.
    const handed = thread.find((m) => m.who === 'love' && String(m.ts) === w.since)?.handed || w.since;
    const line = [...thread.filter(answersOwner), ...replies].filter((m) => String(m.ts) > handed)
      .sort((a, b) => String(a.ts).localeCompare(String(b.ts)))[0];
    const endedAt = line ? String(line.ts) : now.toISOString();
    const endedBy = line ? Object.fromEntries(['who', 'kind', 'line', 'command', 'text'].filter((k) => line[k] !== undefined).map((k) => [k, k === 'text' ? String(line.text).slice(0, 200) : line[k]])) : null;
    return { key: w.key, ref: w.ref, messageAt: w.since, endedAt, endedBy, minutes: Math.round((Date.parse(endedAt) - Date.parse(w.since)) / 60000) };
  });
}

// docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md
// How long a wait nobody picked up goes between wakes, and how long a picked-up one that stays open goes, from its pickup.
export const REWAKE_AFTER = 15 * 60000;
export const PICKED_REWAKE_AFTER = 60 * 60000;
// docs/adr/2026-11-18-1400-an-unread-request-re-wakes-the-orchestrator-in-1-minute-and-stop-names-it.md
// The waits that hold an owner's request (a reply on a task, a New task's intake), and how long one nobody has read
// (inbox read stamps it picked) goes between wakes.
export const REQUEST_KINDS = ['reply', 'slack', 'intake'];
export const REQUEST_REWAKE_AFTER = 1 * 60000;
// docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md
// How long a picked-up daily wait (a stale review) goes between wakes: a change on its PR wakes the session sooner, by github-change.
export const DAILY_REWAKE_AFTER = 24 * 60 * 60000;
// docs/adr/2026-11-16-1200-each-orchestrator-wait-carries-its-tone-from-the-server.md
// How long a wait goes before it reads red.
const RED_AFTER = 30 * 60000;
// The colour a wait draws in at now (AGENTS.md's colour priority): grey under REWAKE_AFTER, orange past it, red past
// RED_AFTER, from when the orchestrator owed it (owedSince). A limbo wait is the orchestrator's backlog, so it stays grey
// (docs/adr/2026-11-16-0856-the-waits-sheet-lists-one-row-per-card-for-what-the-orchestrator-owes-now.md), and so does
// a wait in another's hands.
export function waitTone(wait, now) {
  const owed = owedSince(wait);
  if (wait.kind === 'limbo' || owed === null) return 'grey';
  const age = now - Date.parse(owed);
  return age >= RED_AFTER ? 'red' : age >= REWAKE_AFTER ? 'orange' : 'grey';
}
// One check of the cards idle on the orchestrator, for the stored list (data/orchestrator-waits.json) and the current
// waits (orchestratorWaits) at now: each entry carries bumped, its last wake. A wait joins the list when
// its key, kind and since are new, and wakes the session then unless it is already picked up. After that it wakes again
// once REWAKE_AFTER passes since its last wake (or its since, for an entry stored before bumped), and once picked up,
// once PICKED_REWAKE_AFTER (DAILY_REWAKE_AFTER for a daily wait) passes since the later of its pickup and its last wake.
// A wait in another's hands (owedSince null) wakes nothing again, and once owed counts from no earlier than then.
// Each entry carries tone, restamped on every check, so the stored list changes when a wait crosses a threshold.
// All the reminders share one clock: while the last one (lastAgain, an ISO time or null) is under REWAKE_AFTER old, due
// waits stay due and wake nothing, and the next reminder carries every wait due by then. An unread request
// (REQUEST_KINDS, not picked) keeps its own: it wakes REQUEST_REWAKE_AFTER after its last wake whatever the shared clock
// says, and its wake leaves that clock where it was.
// added names each card a joining wait not picked up wakes the session for; opened is each wait that joined, and
// cleared each stored one gone, with when it was picked up and the check's time
// (docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md).
// → {waits, added: [key], opened: [entry], cleared: [{...entry, cleared}], again: [{key, ref, kind, since, owed, next}],
// againAt}, each entry {key, ref, title, kind, since, owed, picked}
export function waitsStep(previous, current, now, lastAgain = null) {
  const at = now.toISOString();
  const same = (a, b) => a.key === b.key && a.kind === b.kind && a.since === b.since;
  const entry = (w) => ({ key: w.key, ref: w.ref, title: w.title, kind: w.kind, since: w.since, owed: owedSince(w), picked: w.picked ?? null });
  const added = [];
  const opened = [];
  const cleared = previous.filter((p) => !current.some((w) => same(p, w))).map((p) => ({ ...entry(p), cleared: at }));
  const again = [];
  let sharedWoke = false;
  const clockOpen = !lastAgain || now - Date.parse(lastAgain) >= REWAKE_AFTER;
  const waits = current.map((w) => {
    const was = previous.find((p) => same(p, w));
    if (!was) {
      opened.push(entry(w));
      if (!w.picked && !added.includes(w.key)) added.push(w.key);
      return { ...w, tone: waitTone(w, now), bumped: at };
    }
    const owed = owedSince(w);
    const last = [...(w.picked ? [w.picked, was.bumped] : [was.bumped || w.since]), owed].filter(Boolean).map(String).sort().pop();
    const unread = !w.picked && REQUEST_KINDS.includes(w.kind);
    const due = owed !== null && now - Date.parse(last) >= (unread ? REQUEST_REWAKE_AFTER : !w.picked ? REWAKE_AFTER : w.daily ? DAILY_REWAKE_AFTER : PICKED_REWAKE_AFTER);
    const wakes = due && (unread || clockOpen);
    if (wakes) again.push({ key: w.key, ref: w.ref, kind: w.kind, since: w.since, owed, next: w.next });
    if (wakes && !unread) sharedWoke = true;
    return { ...w, tone: waitTone(w, now), bumped: wakes ? at : was.bumped || w.since };
  });
  return { waits, added, opened, cleared, again, againAt: sharedWoke ? at : lastAgain };
}
// A span of ms as whole minutes: "40m", "2h", "2h 5m".
const spanWords = (ms) => {
  const minutes = Math.floor(ms / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
};
// The plain line the watcher prints for a re-wake's cards at time at (ms):
// "still waiting on you: <ref> <kind> for <age>: <next>", the cards joined by "; ".
// docs/adr/2026-11-22-2120-a-wrong-wait-gets-a-fix-task-never-a-filter.md
const WRONG_WAIT = 'a wait that is wrong (owed by a done task, already answered, impossible to clear) is a board bug: file a fix task naming it, never skip it';
export function waitsAgainLine(again, at) {
  return `still waiting on you: ${again.map((w) => `${w.ref} ${w.kind} for ${spanWords(at - Date.parse(owedSince(w)))}: ${w.next}`).join('; ')} · ${WRONG_WAIT}`;
}

// docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md
// How long a wait goes unpicked before the audit names it.
const WAIT_AUDIT_AFTER = 15 * 60000;
// The audit of the waits the event log records (waitsStep's opened and cleared, in orchestrator-waits and waits-history
// events), each wait being its key, kind and since, kept when its since is at or after from and before to (ms) and its
// kind is kind, each null for any. A wait still open counts to now, taking its pickup and when it was owed from open,
// the current waits (data/orchestrator-waits.json), since the log records a later pickup or hand-back only when the wait
// clears. Every span runs from when the orchestrator owed the wait (owedSince), never before it; a wait never owed
// (still in another's hands when it cleared) sat unpicked for nobody and adds no span.
// → {kinds: [{kind, count, picked, cleared}], over: [{...wait, unpicked}]}: picked and cleared are {median, longest}
// in ms from when it was owed, over the waits that got there, or null with none; kinds and over put intake first (a task stuck in
// New), then kinds by count and over by unpicked, the longest first; over holds each wait unpicked WAIT_AUDIT_AFTER or more.
export function waitsHistory(log, { from = null, to = null, kind = null, open = [], now }) {
  const id = (w) => `${w.key} ${w.kind} ${w.since}`;
  const current = new Map(open.map((w) => [id(w), w]));
  const waits = new Map();
  for (const e of log) {
    if (e.kind !== 'orchestrator-waits' && e.kind !== 'waits-history') continue;
    for (const w of e.data?.opened || []) {
      const still = current.get(id(w));
      waits.set(id(w), { ...w, picked: w.picked ?? still?.picked ?? null, owed: owedSince(still ?? w), cleared: null });
    }
    for (const w of e.data?.cleared || []) waits.set(id(w), w);
  }
  // From when w was owed to its end, or null for a wait never owed.
  const owedFor = (w, end) => (owedSince(w) === null ? null : Math.max(0, Date.parse(end) - Date.parse(owedSince(w))));
  const rows = [...waits.values()]
    .filter((w) => (from === null || Date.parse(w.since) >= from) && (to === null || Date.parse(w.since) < to) && (kind === null || w.kind === kind))
    .map((w) => ({ ...w, unpicked: owedFor(w, w.picked ?? w.cleared ?? now.toISOString()) ?? 0 }));
  const intakeFirst = (a, b) => (b.kind === 'intake') - (a.kind === 'intake');
  const stats = (spans) => {
    if (!spans.length) return null;
    const s = spans.sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return { median: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2, longest: s.at(-1) };
  };
  const spans = (of, end) => of.filter((w) => w[end]).map((w) => owedFor(w, w[end])).filter((s) => s !== null);
  const kinds = [...new Set(rows.map((w) => w.kind))].map((k) => {
    const of = rows.filter((w) => w.kind === k);
    return { kind: k, count: of.length, picked: stats(spans(of, 'picked')), cleared: stats(spans(of, 'cleared')) };
  }).sort((a, b) => intakeFirst(a, b) || b.count - a.count);
  const over = rows.filter((w) => w.unpicked >= WAIT_AUDIT_AFTER).sort((a, b) => intakeFirst(a, b) || b.unpicked - a.unpicked);
  return { kinds, over };
}
// The lines board.mjs waits history prints for a waitsHistory audit: one per kind, then the waits over the threshold.
export function waitsHistoryLines({ kinds, over }) {
  if (!kinds.length) return ['no waits recorded'];
  const to = (word, s) => (s ? `${word} in ${spanWords(s.median)} median, ${spanWords(s.longest)} longest` : `none ${word}`);
  return [
    ...kinds.map((k) => `${k.kind}: ${k.count} wait${k.count === 1 ? '' : 's'} · ${to('picked up', k.picked)} · ${to('cleared', k.cleared)}`),
    ...(over.length ? [`over ${spanWords(WAIT_AUDIT_AFTER)} unpicked, worst first:`] : []),
    ...over.map((w) => `${w.kind} ${w.ref} ${spanWords(w.unpicked)} unpicked${w.cleared ? '' : ', still open'}, since ${w.since}: ${w.title}`),
  ];
}
// The watcher's line for a long-waits {day, waits: [{key, ref, kind, since, unpicked}]} event: the day's waits
// WAIT_AUDIT_AFTER or more unpicked, named to the orchestrator.
export function longWaitsLine({ day, waits }) {
  return `waits that sat ${spanWords(WAIT_AUDIT_AFTER)} or more unpicked on ${day}: ${waits.map((w) => `${w.kind} ${w.ref} ${spanWords(w.unpicked)}`).join(' · ')} (the owner audits them with waits history; act on any still in your waits lines)`;
}
// docs/adr/2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md,
// docs/adr/2026-12-05-1603-the-minutes-before-the-idle-and-stalled-pushes-are-one-hub-setting.md
// docs/adr/2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md
// One check of the cards stalled on the orchestrator, for state, data/stalled-pushes.json {<key>: owed} (null before
// the first check), and waits, the cards' orchestrator waits (orchestratorWaits): a card is stalled while one of its
// waits other than limbo has been owed (owedSince) minutes, Hub settings' Push after N minutes; a wait in another's
// hands counts for nothing. A card that turns stalled pushes once, from its longest-owed such wait, unless covered (the
// hub's not-listening push covers the board), when it is recorded unpushed; it closes once none of its waits has been
// owed that long. The first check records what is stalled without pushing.
// → {state, push: [wait], close: [key]}
export function stalledStep(state, waits, now, { minutes, covered = false }) {
  const stalled = new Map();
  const owed = waits.filter((w) => w.kind !== 'limbo' && owedSince(w) !== null && now - Date.parse(owedSince(w)) >= minutes * 60000);
  for (const w of owed.sort((a, b) => owedSince(a).localeCompare(owedSince(b)))) {
    if (!stalled.has(w.key)) stalled.set(w.key, w);
  }
  const was = state || {};
  const next = Object.fromEntries([...stalled].map(([key, w]) => [key, was[key] ?? owedSince(w)]));
  const push = state && !covered ? [...stalled.values()].filter((w) => !(w.key in state)) : [];
  return { state: next, push, close: Object.keys(was).filter((key) => !stalled.has(key)) };
}
// One idle check for state, data/idle.json {last, since?, pushed?}: last is when the last idle push went out, or the
// first check's time before any, since when this idle stretch began, pushed whether it pushed. Busy ends the stretch;
// a stretch pushes once, minutes (Hub settings' Push after N minutes) in. → {state, push}
export function idleStep(state, { idle, now, minutes }) {
  const at = now.toISOString();
  const last = state.last || at;
  if (!idle) return { state: { last }, push: false };
  if (!state.since) return { state: { last, since: at }, push: false };
  if (state.pushed || now - Date.parse(state.since) < minutes * 60000) return { state: { ...state, last }, push: false };
  return { state: { last: at, since: state.since, pushed: true }, push: true };
}

// The idle push's body for built items: the work cards that landed in Done since since, dropped ones left out.
export function idleSummary(items, since) {
  const after = (i) => String(i.closedAt || '') > since;
  const landed = items.filter((i) => i.kind === 'work' && i.lane === 'done' && !unlanded(i) && after(i));
  if (!landed.length) return 'Nothing closed since the last idle notification.';
  const refs = landed.slice(0, 3).map((i) => i.ref).join(', ') + (landed.length > 3 ? ` and ${landed.length - 3} more` : '');
  return `${landed.length} ${landed.length === 1 ? 'task' : 'tasks'} landed: ${refs}`;
}

// [One outside-message shape for Slack, Linear and GitHub issue messages](../docs/adr/2026-12-09-0244-one-outside-message-shape.md):
// the sources a message reaches a board from outside it, each by the name the board's words give it and the place a
// reply to one posts.
export const OUTSIDE = {
  // docs/adr/2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md
  slack: { name: 'Slack', place: 'Slack thread' },
  // docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
  linear: { name: 'Linear', place: 'Linear issue' },
  // [GitHub issues join the ticket feed](../docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md)
  github: { name: 'GitHub', place: 'GitHub issue' },
};
// The message event as one from outside the board, {source, link, by?, thread? | issue?}, else null: an ask a Slack
// @kickflip filed (its routed {by, link, slack}), or a message the hub copied onto a task from outside: a later reply
// in a task's Slack thread (hub/slack-intake.mjs followSlackAsks, its slack {by?, link, thread}), or a comment on a
// task's Linear or GitHub issue the hub woke the orchestrator with (tickets/linear-comments.mjs,
// tickets/github-comments.mjs, its linear or github {by?, link, issue}). by is the sender's name, none for the owner's
// own; a Slack message's reply posts into its thread {channel, thread_ts}, another's on its issue.
export function outsideOf(event) {
  const data = event.data || {};
  if (event.kind === 'ask') {
    const { via, by, link, slack } = data.routed || {};
    return via === 'slack' && slack ? { source: 'slack', link, ...(by ? { by } : {}), thread: { channel: slack.channel, thread_ts: slack.thread_ts } } : null;
  }
  const source = event.kind === 'item-message' ? Object.keys(OUTSIDE).find((s) => data[s]) : null;
  if (!source) return null;
  const { by, link, thread, issue } = data[source];
  return { source, link, ...(by ? { by } : {}), ...(source === 'slack' ? { thread } : { issue }) };
}
