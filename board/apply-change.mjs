// What an update of a task (cards.mjs changeItem) does to its item file entry, as one step: every check that rests on the
// task as it is, then every field it sets
// ([Adding and updating a task saves once](../docs/adr/2026-12-22-1440-adding-and-updating-a-task-saves-once.md)).
import { LANES, owesNext } from './domain.mjs';
import { sortedPhase } from './ask-from.mjs';
import { builds } from './agent-kinds.mjs';
import { ticketTarget } from '../tickets/tickets.mjs';
import { dropOwedReopen, oweTicketMove } from './task-ticket.mjs';
import { isRef } from '../shared/refs.mjs';
import { hasPR, markedMerged, parsePRRef, prRefOf } from '../shared/card-prs.mjs';
import { readJSON } from './files.mjs';
import { isOver } from './is-over.mjs';
import { CONVERSATION } from './lane-of.mjs';
import { addPRs, dropPR } from './card-pr.mjs';
import { endDropped } from './dropped-requests.mjs';
import { landAsWritten } from './land-state.mjs';
import { startTitleFault } from './commit-message.mjs';
import { fillReviewers } from './review.mjs';
import { defaultReviewers, readBoardRules } from './settings.mjs';
import { rulesFor } from '../hub/rules.mjs';
import { fail, cardTitle, text } from './checks.mjs';
import { changeDeps } from './blockers.mjs';
import { changeBlock, conditionWords, dropBlock, setHold, waitsOnDeps } from './blocks.mjs';
import { causeOf, closedByOwner, storeClose } from './close-cause.mjs';
import { cancelStart } from './go-ahead.mjs';
import { moveTodo } from './todo-phase.mjs';
import { changedFrom } from './undo-done.mjs';
import { cardQuestions, hasOpenQuestion, setNext, closeQuestions, undrawnOn, clip } from './questions.mjs';
import { builderFiles } from './runs.mjs';
import { FROM_ASK_PHASE, NOT_STAGED, depCards, depKey, movedPhase, parseKey, placeIn, setBuildChoice } from './cards.mjs';

const STAGED = ['staging', 'ready'];
// A Next asking the owner to mark the card ready ("Mark ready", "mark it ready").
const ASKS_READY = /^mark (?:it |this |the (?:task|card) )?ready\b/i;

// docs/adr/2026-11-04-0306-builders-launch-headless-check-their-notes-and-land-on-their-own.md
// docs/adr/2026-11-19-1500-readying-no-longer-needs-answers-copied-into-the-notes.md
// Ready means a builder can start from the card alone: it has a size and a notes file. The owner's answers stay in the
// card's thread, which the builder reads, so the notes need not name them.
const NOTES_COMMAND = (key) => `item notes ${key} --heading "<heading>" --file <draft.md>`;
function checkSizeAndNotes(key, item) {
  const starts = 'a builder starts from it, so pass';
  if (!item.size) fail(`${key} has no size; ${starts} --size small or large with --phase ready`);
  if (!item.plan) fail(`${key} has no notes file; a builder starts from it, so add its notes with ${NOTES_COMMAND(key)} before --phase ready`);
}

// Refuses a change whose task moved on since the command read it as read: a phase set, or a build's start, on a card
// the owner's tap or another command put in another phase, and what would take one closed meanwhile out of Done.
// docs/adr/2026-12-10-1310-a-ready-mark-checks-the-card-is-still-staged-under-the-item-files-lock.md
function refuseMovedOn(key, item, read, { phase, start, nothingLanded, mergeReady, next, done, stepOff }) {
  const reopens = start || nothingLanded || mergeReady !== undefined || (next !== undefined && !done);
  if (item.lane === 'done' && read.lane !== 'done' && reopens) fail(`${key} was closed while this ran, so it stays Done`);
  // Whether taking the step off closes the card was decided on its lane.
  if (stepOff && (item.lane === 'done') !== (read.lane === 'done')) fail(`${key} was ${item.lane === 'done' ? 'closed' : 'reopened'} while this ran, so its owner step stays; run it again`);
  const [was, now] = [read.phase, item.phase];
  if (now === was) return;
  if (phase === 'ready' && !STAGED.includes(now)) fail(`${key} reads ${now || 'new'} now, not staging: the owner's Cancel or another change came in while it was being marked ready, so it stays as it is`);
  const talking = [was, now].every((p) => CONVERSATION.includes(p));
  if ((phase !== undefined && phase !== 'ready' && !talking) || (start && STAGED.includes(was))) {
    fail(`${key} reads ${now || 'new'} now, not ${was || 'new'}: the owner's tap or another change came in while this ran, so it stays as it is`);
  }
}

/**
 * Checks changes, changeItem's own, against item, card key's entry, and makes them on it; a refusal throws. It takes no
 * lock and waits on nothing but the board's own files, so it can run inside the edit of the item file. changeItem runs
 * it on a copy first, so what it refuses is refused before a ticket is made, and then on the entry as the file holds it.
 * facts are what changeItem read before: read, the entry then, and shown, the card as drawn from it; dir, its item
 * file's folder; repo; parent, blockers ({list, ended}), splitParent (the Parent's item, for a split) and the keys of related,
 * relating and unrelating, each checked; tickets, the board's source; and, for the edit, made, the ticket linked or made
 * ({ticket, created}), and shared, whether another open task carries its ticket.
 * @param {string} site
 * @param {string} key
 * @param {any} item
 * @param {any} changes
 * @param {any} facts
 * @returns {Promise<any>} what the lines and moves after the save need
 */
export async function applyChange(site, key, item, changes, { read, shown, dir, repo, parent, blockers, cards, splitParent, related, relating, unrelating, tickets, made, shared }) {
  const { risk, newTicket, done, close, split, merged, landed, start, pulled, nothingLanded, next, clearNext, pr, unpr, pushed, base, mergeReady,ask, blockedUntil, look, splitOfParent, built, title, size, model, said, fromAsk, ownerStep, spec, triaged, release, hold, noTicket } = changes;
  const { takesQuestions = false, endsStep = false } = done ? causeOf(close) : {};
  const { file } = parseKey(key);
  // The task as the owner's Done finds it, which taking that Done back restores (undo-done.mjs).
  const before = done && close === 'tap' && !isOver(item) ? structuredClone(item) : null;
  // The lane and whether it finished, as drawn, or as stored once that changed.
  const lane = item.lane === read.lane ? shown.lane : item.lane;
  const wasFinished = item.lane === read.lane ? shown.finished : lane === 'done';
  const stepOff = ownerStep === '';
  const { phase } = changes;
  refuseMovedOn(key, item, read, { phase, start, nothingLanded, mergeReady, next, done, stepOff });
  if (phase !== undefined && lane !== 'todo') fail(`--phase sets a Todo task's phase; ${key} is ${LANES[lane]}, where the board sets it`);
  // docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: every task goes ready from staging, a Quick build
  // ask's too, which item triage stages.
  if (phase === 'ready' && !STAGED.includes(item.phase)) fail(`${key} reads ${item.phase || 'new'}, not staging; ${NOT_STAGED}`);
  if (ask && item.from_ask && item.from_ask !== ask) fail(`${key} came from ask "${item.from_ask}", so ask "${ask}" can't be its from-ask; to fold it in: item relate-ask ${ask} ${key} --summary "<line>"`);
  // docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md
  if (ask && phase === undefined && !sortedPhase(item.phase) && !blockedUntil && !blockers?.list.length) fail(FROM_ASK_PHASE);
  if (next !== undefined && !done && item.lane === 'done' && closedByOwner(item)) fail(`${key} was closed by the owner's Done, so a Next can't keep it open again; only a reopen takes it back, and a Next set after that keeps it open`);
  if (split && wasFinished) fail(`${key} is already Done, so the tasks waiting on it were unblocked then; move them with item set <key> --blocked-by`);
  if (split) item.split_into = split.entries;
  if (ownerStep && wasFinished) fail(`${key} is already Done, so its ticket closed; an owner step goes on the command that finishes the task: land --owner-step, or item set --owner-step or builder done before the merge`);
  if (stepOff && !item.owner_step) fail(`${key} has no owner step to take off`);
  if (ownerStep) item.owner_step = text(ownerStep, '--owner-step');
  if (nothingLanded && item.lane === 'done') fail(`${key} is already Done, so it waits for no Done`);
  if (endsStep || stepOff) delete item.owner_step;
  if (spec !== undefined && !item.owner_step) fail(`--check goes with an owner step, which ${key} doesn't have: pass --owner-step "<the step>" with it on builder done or land`);
  // Setting the same check again clears its broken mark and keeps when it was attached.
  if (spec) item.owner_check = { check: spec, since: item.owner_check?.check === spec ? item.owner_check.since : new Date().toISOString() };
  if (spec === '' || !item.owner_step) delete item.owner_check;
  const records = await Promise.all((await builderFiles(dir, item.id)).map((f) => readJSON(f, null)));
  const unbuilt = () => !records.some((r) => r && builds(r)) && !item.branch && !hasPR(item) && !item.pushed && !item.merge_ready;
  const owedBefore = owesNext(item, records);
  if (title !== undefined) Object.assign(item, cardTitle(title));
  setBuildChoice(item, { size, model });
  if (risk !== undefined) item.risk = risk;
  const depsBefore = depCards(file, item.deps);
  const changed = blockers ? changeDeps(item, file, read.deps, blockers) : { added: [], removed: [] };
  if (hold !== undefined) setHold(item, hold);
  // lifted: the words or time this call cleared, if any.
  const lifted = blockedUntil === '' ? conditionWords(item) ?? undefined : undefined;
  if (cards) changeBlock(item, { until: blockedUntil, look, waits: waitsOnDeps(item, (d) => depKey(file, d), cards), waited: shown.blockedBy.length > 0 });
  if (parent) item.parent = parent; else if (parent === null) delete item.parent;
  if (splitOfParent) {
    item.split = true;
    takeFromParent(item, splitParent);
  }
  markNoTicket(item, noTicket);
  if (related) setRelated(item, related);
  if (relating) setRelated(item, [...new Set([...(item.related || []).map((r) => depKey(file, r)), ...relating])]);
  if (unrelating) setRelated(item, (item.related || []).filter((r) => !unrelating.includes(depKey(file, r))));
  if (start && item.held) {
    fail(item.block_time ? `${key} is blocked until ${item.block_time}, when the board unblocks it; start it early only with item set ${key} --unblocked`
      : `${key} is blocked by the owner; start it only once they unblock it, with item set ${key} --unblocked`);
  }
  const handover = pr !== undefined || pushed !== undefined || mergeReady !== undefined;
  // A closed card is never still blocked by the owner. Past Todo the owner's block holds what any block holds.
  if (done) dropBlock(item);
  if (start) {
    const drawn = depCards(file, read.deps);
    const waitsOn = [...shown.blockedBy.map((d) => d.key), ...depCards(file, item.deps).filter((k) => !drawn.includes(k))];
    if (waitsOn.length) fail(`${key} is blocked by ${waitsOn.join(', ')}; start it once ${waitsOn.length === 1 ? 'that is' : 'those are'} done`);
    const until = item.blocked_until ?? item.block_time;
    if (until) fail(`${key} is blocked until ${until}; start it once that holds and the block is cleared with --blocked-until ""`);
  }
  const undrawn = (start || phase === 'ready') && site ? await undrawnOn(site, key) : null;
  if (undrawn) fail(`${key} waits on a prototype the owner asked for on ${undrawn.id}${undrawn.note ? ` ("${clip(undrawn.note)}")` : ''}, which isn't drawn yet: write its brief with item brief ${key} --kind prototype, whose agent ends it with what it hands back, or end it yourself with question resolve; the owner's Start skips it`);
  const resolve = done ? await closeQuestions(site, key, 'close', takesQuestions) : async () => [];
  if (merged) item.prs = markedMerged(item, merged, repo);
  // docs/adr/2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md: a close clears the Next the card had
  // while it was open, as the owner's own Done does one left on it since.
  if (clearNext || (done && (item.lane !== 'done' || close === 'tap'))) { delete item.next; delete item.next_at; delete item.next_on_questions; }
  if (next !== undefined) setNext(item, next, await hasOpenQuestion(site, key));
  // A build starting acts on whatever a Next set during the card's questions waited on.
  if (start && next === undefined && item.next_on_questions) { delete item.next; delete item.next_at; delete item.next_on_questions; }
  // The In Review lane sorts by this first arrival, which no later PR, push, merge-ready, tap or land rewrites.
  if ((handover || nothingLanded) && !item.review_since) item.review_since = new Date().toISOString();
  // A PR or pushed branch handed over ends the land of whatever was verified before it (land-records.mjs).
  if (pr !== undefined || pushed !== undefined) item.handed_over_at = new Date().toISOString();
  landAsWritten(item, { done, landed, nothingLanded, mergeReady, pr, pushed });
  // docs/adr/2026-12-05-1500-a-verified-build-with-nothing-to-land-waits-for-your-done.md: since when the card has waited
  // for the owner's Done on work that landed nothing; a close (placeIn), the next build's start or a handover ends it.
  if (nothingLanded) { item.nothing_landed_at = new Date().toISOString(); delete item.merge_ready; }
  if (start || handover) delete item.nothing_landed_at;
  // [Each pull request state that needs someone has code or a wait](../docs/adr/2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md):
  // a task's first PR waits on the orchestrator where the orchestrator's own rules on the board may ask something then (pr-waits.mjs).
  if (pr !== undefined && site && !hasPR(item) && !item.first_pr_at && rulesFor(await readBoardRules(site), 'orchestrator').length) item.first_pr_at = new Date().toISOString();
  // In the edit that stores the PR, so nothing reads the PR before its reviewers.
  const defaults = handover && site && !item.reviewers_filled_at ? await defaultReviewers(site) : null;
  if (defaults) fillReviewers(item, defaults);
  if (pr !== undefined) addPRs(item, pr, repo);
  const dropped = unpr === undefined ? null : dropPR(key, item, unpr, repo);
  // A card In Review on nothing now goes back to Todo.
  const unreviewed = dropped && item.lane === 'review' && !hasPR(item) && !item.pushed && !item.merge_ready;
  // docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md
  if (pushed !== undefined) {
    if (hasPR(item)) fail(`${key} has a PR; its PR says when it merges`);
    item.pushed = { branch: pushed, at: new Date().toISOString() };
    item.branch = pushed;
  }
  // docs/adr/2026-11-21-2333-a-task-can-keep-its-own-pr-base.md: the branch the card's PR targets, which builderRepo
  // reads for its worktree, its brief, its finish and its rebase runs.
  if (base === '') delete item.base; else if (base !== undefined) item.base = base;
  // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md: a verified branch that waits for the owner's Merge.
  if (mergeReady !== undefined) {
    item.merge_ready = { ...mergeReady, at: new Date().toISOString() };
    item.branch = mergeReady.branch;
  }
  if (done) { delete item.merge_ready; delete item.waits_on_owner; }
  // docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md: a land that is a
  // release ({version, pkg}, finish.mjs) keeps it for the hub's watch (hub/release-watch.mjs); any other close, the
  // owner's Done or the orchestrator's, ends it.
  if (done && release) item.release = { version: release.version, tag: `v${release.version}`, ...(release.pkg ? { pkg: release.pkg } : {}), since: new Date().toISOString(), state: release.untagged ? 'untagged' : 'publishing' };
  else if (done) delete item.release;
  // docs/adr/2026-11-15-0715-a-merge-mode-done-card-shows-its-commit-as-a-badge.md: the commit a land fast-forwarded the base to.
  if (typeof landed === 'string') item.landed_sha = landed;
  if (ask) item.from_ask = ask;
  // docs/adr/2026-11-03-0516-a-new-card-is-ready-grilling-or-prototyping.md: ready leaves the owner nothing to decide.
  if (phase === 'ready' && site) {
    const open = (await cardQuestions(site, key)).asked.filter((q) => q.state === 'open').map((q) => q.id);
    if (open.length) fail(`${key} has ${open.length === 1 ? 'an open question' : 'open questions'} ${open.join(', ')}; it is ready once the owner has answered ${open.length === 1 ? 'it' : 'them'}`);
    checkSizeAndNotes(key, item);
    // A title builder start would refuse is caught here, not at the pull.
    const untitled = startTitleFault(key, item);
    if (untitled) fail(untitled);
  }
  // docs/adr/2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md: a staging card goes ready on
  // the orchestrator's judgment against the whole board, which --text records in its notes.
  const judged = phase === 'ready' && item.phase === 'staging' && fromAsk === undefined;
  if (judged && said === undefined) fail(`${key} goes ready from staging on your judgment: pass --text "<what you checked it against on the board>", which goes into its notes`);
  if (phase === 'ready' && !judged && said !== undefined && fromAsk === undefined && !done) fail(`${key} reads ${item.phase || 'no phase'}, not staging, so there is no judgment for --text to record`);
  const readied = phase === 'ready' && item.phase !== 'ready';
  let left = false;
  /** @type {any[]} */
  const offBriefs = [];
  // [Only a cancel ends a task's Start](../docs/adr/2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md)
  const cancels = phase === 'discussing' && STAGED.includes(item.phase);
  if (cancels && said === undefined) fail(`${key} has its Start, which this cancels: pass --text "<why>", which its thread says`);
  if (said !== undefined && fromAsk === undefined && !done && !cancels && phase !== 'ready') fail('--text goes with --from-ask, --phase ready on a staging task, or --phase discussing on a staged or ready one');
  if (cancels) cancelStart(item);
  if (phase !== undefined) {
    left = moveTodo(item, phase, { dropAsked: !triaged, dropped: offBriefs });
    if (triaged) item.triaged = { at: new Date().toISOString(), phase: item.phase };
  }
  // The thread line this phase change leaves, if any: a Start is never cancelled in silence. Its staged line and the wait
  // share one moment, as stage writes them (domain.mjs markWaitStarts).
  const phaseLine = phase === 'staging' ? { command: 'staged', ts: item.staged_at } : cancels ? { command: 'cancelled' } : null;
  // docs/adr/2026-11-05-0410-a-card-status-word-comes-from-a-signal-the-board-checks.md: a Next never asks for the phase the card is in.
  if (item.phase === 'ready' && ASKS_READY.test(item.next ?? '')) fail(`${key} would read ready with Next "${item.next}", which asks for the phase it is already in; pass --next with what happens next, or --clear-next`);
  if (built) item.install = built;
  if (built === null) delete item.install;
  // docs/adr/2026-11-03-0237-an-in-progress-card-always-has-a-builder-line-or-a-next.md: a build's start goes with its record.
  // docs/adr/2026-11-19-1200-clearing-a-next-hands-the-card-to-the-restart.md: clearing a Next is the way to the restart.
  // A close, which moves the card to Done below, clears its Next and owes none.
  if (!owedBefore && !start && !done && !clearNext && !unreviewed && owesNext(item, records)) fail(`that leaves ${key} In Progress with nothing building and no Next; pass --next "<what happens next>"`);
  // The moves this change makes (docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md): a close
  // and a block write their own lines, the rest a move line, whose PRs its words hold as {refN}.
  let moveLine = null;
  const moveRefs = [];
  let pulledMoved = false;
  const laneAtBefore = item.lane_at;
  const moveTo = (to, why) => { if (item.lane !== to && placeIn(item, to, undefined, movedPhase(item, to, landed), close) !== undefined && why) moveLine = `Moved to ${LANES[to]}: ${why}`; };
  const placed = (ref) => (isRef(ref) ? `{ref${moveRefs.push(ref)}}` : ref);
  if (done) {
    // A task already in Done keeps the cause it closed for, unless this close ends what held it In Review. A Force run
    // put on since it landed ends with it, which its closed_at, the land's, doesn't say (forced.mjs forceStands).
    if (item.lane === 'done' && endsStep) { storeClose(item, close); delete item.force_run; }
    moveTo('done', null);
  }
  // item review's why (lane-moves.mjs), or true: finish.mjs waitUnlanded's own status line says it.
  else if (nothingLanded) moveTo('review', nothingLanded === true ? null : nothingLanded);
  else if (handover && item.lane !== 'done') {
    moveTo('review', pr !== undefined ? `PR ${[].concat(pr).map((v) => placed(prRefOf(parsePRRef(v), repo))).join(', ')} opened` : pushed !== undefined ? `${pushed} pushed for its merge` : 'verified, it waits for your Merge');
  } else if (start && !wasFinished) {
    // docs/adr/2026-11-15-1500-a-pull-and-its-build-start-are-one-status-line.md: the pull's start writes the pull's line
    // after this move, in place of a move line.
    moveTo('progress', pulled ? null : 'a build started');
    pulledMoved = Boolean(pulled) && item.lane_at !== laneAtBefore;
  } else if (unreviewed) moveTo('todo', `PR ${placed(prRefOf(dropped, repo))} taken off`);
  // A Next the closing call passes is set at the close, so it is left on the card.
  if (done && next !== undefined) item.next_at = item.closed_at;
  if (made) {
    if (newTicket && item.ticket !== read.ticket) fail(`${key} already has ticket ${item.ticket}`);
    item.ticket = made.ticket;
    if (made.created) item.ticket_created = true; else delete item.ticket_created;
  }
  // The ticket stays open while the card waits on its owner step or its release, while another open card on any board
  // shares it. The ticket is already closed when the card closed on its issue closing upstream.
  const keepsTicket = done && (split || item.owner_step || item.release || close === 'issue' || shared);
  // docs/adr/2026-11-28-0400-a-pulled-tasks-wont-do-closes-its-issue-and-an-issue-closed-upstream-closes-its-task.md: a
  // pulled task closed with no build behind it closes its issue as not planned, unless its split's tasks built it.
  const wontdo = Boolean(item.ticket_pulled) && !item.split_into && !merged && !landed && !item.landed_sha && unbuilt();
  const target = keepsTicket ? null : ticketTarget({ start, done, handover, wontdo });
  // docs/adr/2026-12-02-1430-a-land-closes-its-task-before-it-cleans-up.md: a close's write names the ticket move it
  // still owes, so a process that dies before that move returns leaves it to the hub's poll.
  if (done && target) oweTicketMove(item, tickets, target);
  if (close === 'issue') dropOwedReopen(item);
  if (before) item.closed.was = changedFrom(before, item);
  // What the save leaves to end: the requests of the briefs a move took off, and the questions a close resolves.
  const settle = async () => {
    await endDropped(site, key, offBriefs, 'phase-set');
    return resolve();
  };
  return { item, records, wasFinished, depsBefore, changed, lifted, resolve: settle, handover, judged, cancels, readied, left, moveLine, moveRefs, phaseLine, pulledMoved, target };
}

// The card's Related to: list, or none.
export function setRelated(item, list) {
  if (list.length) item.related = list; else delete item.related;
}
// docs/adr/2026-11-11-1700-a-cards-gates-are-facts-it-keeps.md: a split child keeps the answers its Parent's grill got.
// It takes its Parent's onboarding and no_ticket too.
export function takeFromParent(item, parent) {
  if (parent.gates) item.gates = { ...parent.gates };
  if (parent.onboarding) item.onboarding = parent.onboarding;
  if (parent.no_ticket) item.no_ticket = true;
}

// --no-ticket (true) and --allow-ticket (false), leaving the mark as it is with neither.
// [One stored mark keeps a task off the tracker](../docs/adr/2026-12-25-1340-one-stored-mark-keeps-a-task-off-the-tracker.md)
export function markNoTicket(item, noTicket) {
  if (noTicket) item.no_ticket = true;
  else if (noTicket === false) delete item.no_ticket;
}
