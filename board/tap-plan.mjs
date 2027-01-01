// [A pure tap plan decides what an owner tap does](../docs/adr/2026-11-17-2330-a-pure-tap-plan-decides-what-an-owner-tap-does.md)
// What each of the owner's taps on a card does to it, read from the built card alone. What a tap confirms first is
// start-asks.mjs's.
import { plannerWord } from './agent-kinds.mjs';
import { outside } from './deps.mjs';
import { describeTap } from './requests.mjs';
import { ROW_TAPS, conditionTap } from './row-taps.mjs';
import { REQUEST_BRIEFS, SKILL_RUN, keyRef, requestAsk } from './thread-words.mjs';

// What a card is at: its planner's word while it is with one (heldBy), else its stored phase.
export const atOf = (it) => (it.heldBy ? plannerWord(it.heldBy) : it.storedPhase || 'new');
// Where a card is that has had its Start, in words: its phase in Todo, else its lane.
export const HAD_IMPLEMENT = { staging: 'staged', ready: 'ready', progress: 'in progress', review: 'in review', done: 'done' };
// The taps tapPlan plans.
export const TAP_KINDS = new Set(['card-hold', 'card-done', 'card-reopen', 'card-cancel', 'card-merge', 'item-message', SKILL_RUN, 'card-bump', 'card-unbump', 'card-block', ...Object.keys(ROW_TAPS), ...Object.keys(REQUEST_BRIEFS)]);

// docs/adr/2026-11-17-2330-a-pure-tap-plan-decides-what-an-owner-tap-does.md
// What the owner's tap of kind, with its event's data body, does to card (the built card its key names, or undefined
// for none): {refuse: {status, words}}, which changes nothing, or the effects to run in order (taps.mjs apply):
//   {do: 'event'}                    the tap's event is recorded here; without one, none is
//   {do: 'clearStall'}, {do: 'clearOwnerWait'}
//   {do: 'startAsk'}                 the New ask's Start is stored, for its triage to stage
//   {do: 'stage', as, keepsQuestions}   staged as is (a bare Start) or as a Start, its questions skipped unless it keeps them,
//                                    as one confirmed over the agents that asked them does
//   {do: 'record', nothing, stops}   the tap written to the item file (cards.mjs recordOwnerTap), or refused with nothing;
//                                    stops: the agents the write closed are stopped
//   {do: 'resume'}                   the run a Block stopped starts again
//   {do: 'merge', held}              a held Merge starts its land; any other writes its line, then merges the PR
//   {do: 'plan', kind, ask}          the card owes kind's brief, answering ask
//   {do: 'show', ask}                the card's Visual request waits on the orchestrator (visual-answers.mjs askVisual)
//   {do: 'skill', ask}               the card owes the run of ask's skill (skills.mjs oweSkill)
//   {do: 'settle'}                   the request's question resolves, noted with it (questions.mjs settleRequested)
//   {do: 'moveLand'}                 the card's queued lands move to its rank now
//   {do: 'line', command}            the owner's line for a tap that writes none of its own (COMMANDS[command]), with its sendId
// cards: a Map of each card's key to {ref}, for the other task a tap names (keyRef).
export function tapPlan(card, kind, body, cards = new Map()) {
  const key = String(body.key || '');
  const ref = card?.ref || key;
  const bare = !String(body.text || '').trim() && !(Array.isArray(body.files) && body.files.length);
  // docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md: a tap drawn from a
  // version of the card it has moved from changes nothing. A Start drawn before the card moved stands while the card
  // has still had none, as when a prototype pick moved it on a moment before the tap
  // (docs/adr/2026-12-05-0100-a-prototype-pick-is-the-design-and-the-final-visual-goes.md); one it has had already
  // never gets here (first-wins.mjs).
  const tap = describeTap(kind, body);
  const implement = kind === 'item-message' && body.intent === 'build';
  // A Cancel of a Start the card still has stands too, as when a question staged a ready one again.
  const cancels = kind === 'card-cancel' && card?.lane === 'todo' && HAD_IMPLEMENT[card.storedPhase];
  if (card && !cancels && (tap.versioned || (implement && card.lane === 'done')) && body.version !== undefined && String(body.version) !== card.version) {
    const had = HAD_IMPLEMENT[card.lane === 'todo' ? card.storedPhase : card.lane];
    return { refuse: { status: 409, words: `${ref} is ${had ? `already ${had}` : `${atOf(card)} now`}, so nothing changed.` } };
  }
  const event = { do: 'event' };
  const line = { do: 'line', command: tap.line };
  if (kind === 'item-message') {
    if (card?.kind !== 'work') return implement && key.startsWith('ask:') ? [{ do: 'startAsk' }, event] : [event];
    // docs/adr/2026-11-06-1252-stale-is-automatic-stalled-is-the-orchestrators-flag.md: a message on a card the
    // orchestrator stalled clears the stall, and reaches the orchestrator as any message does.
    // docs/adr/2026-11-24-2140-owner-words-reach-a-builder-only-through-the-orchestrator.md: the message waits on the
    // orchestrator, which relays what belongs in a running build (builder resume --quote); the builder hears nothing.
    // docs/adr/2026-12-10-1737-an-owner-message-clears-every-owner-next.md: a message clears the Start or close mark.
    const before = [card.stalled && { do: 'clearStall' }, card.ownerWait && { do: 'clearOwnerWait' }].filter(Boolean);
    const stage = (as) => ({ do: 'stage', as, ...(body.confirmed && { keepsQuestions: true }) });
    // A bare Start stages the card with no event.
    if (bare && (card.ready || card.lane === 'todo')) return [...before, stage('asIs')];
    // docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md,
    // docs/adr/2026-11-07-0700-staging-then-ready.md: the message's thread line is written before the lines its tap
    // causes ("Marked as staging").
    // docs/adr/2026-12-24-1410-a-message-never-moves-a-staged-or-ready-task.md: only a Start stages.
    return [...before, event, ...(card.lane === 'todo' && implement ? [stage('implement')] : [])];
  }
  // A Block, Unblock, Done, Reopen or Cancel is written to the card's item file before its event, and one with nothing to
  // write is refused with why, recording nothing (docs/adr/2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md).
  // A Block stops the card's agents, a landing build's included; a Done lets a landing finish; a held build runs on to
  // its stopping point (docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md).
  const inDone = `${ref} is already in Done, so its item file stays as it is.`;
  if (kind === 'card-hold') {
    return body.hold ? [{ do: 'record', nothing: inDone, stops: true }, event]
      : [{ do: 'record', nothing: inDone, stops: false }, { do: 'resume' }, event];
  }
  if (kind === 'card-done') return [{ do: 'record', nothing: inDone, stops: !card?.landing }, { do: 'clearOwnerWait' }, event];
  // docs/adr/2026-11-12-1300-threads-say-reply-with-hold-resume-and-reopen-beside-it.md
  if (kind === 'card-reopen') return [{ do: 'record', nothing: `${ref} isn’t in Done, so there is nothing to reopen.`, stops: false }, event];
  if (kind === 'card-cancel') return [{ do: 'record', nothing: `${ref} isn’t staged or ready, so there is no Start to cancel.`, stops: false }, event];
  // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md, docs/adr/2026-11-04-2045-the-merge-tap-and-auto-merge-run-in-code.md:
  // a Merge records no event, so no session wakes.
  if (kind === 'card-merge') return card?.mergeReady ? [{ do: 'merge', held: true }, line] : [{ do: 'merge', held: false, ...(body.anyway && { anyway: true }) }];
  // docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md: a bump moves the card's queued lands.
  if (kind === 'card-bump' || kind === 'card-unbump') return [event, { do: 'moveLand' }, line];
  if (ROW_TAPS[kind]) return [{ do: 'record', nothing: ROW_TAPS[kind](ref, body, (other) => keyRef(other, cards)), stops: false }];
  // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: a blocker's pick or × in the open card's
  // Blocked by row, or its condition's (card-block {key, dep or until, on}), is written to the item file with the
  // owner's line and no event.
  if (kind === 'card-block') {
    if (body.until !== undefined) return [{ do: 'record', nothing: conditionTap(ref, body, card?.condition), stops: false }];
    const dep = String(body.dep || '').trim();
    const named = card?.blockers?.find((b) => b.key === dep)?.ref ?? (outside(dep) ? dep : keyRef(dep, cards));
    return [{ do: 'record', nothing: `${ref} ${body.on ? 'is already blocked by' : 'isn’t blocked by'} ${named}, so nothing changed.`, stops: false }];
  }
  // docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md: a request owes the orchestrator's
  // brief, or for a visual its answer (visual-requests.mjs), and ends a Start or Close mark (docs/adr/2026-11-12-0700-reply-implement-marks-a-card-ready-to-implement.md).
  // docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md: a request names its task, so one naming none, as from an
  // old question with no task, is refused rather than dropped.
  if (!body.key) return { refuse: { status: 400, words: 'That question isn’t on a task, so the request has nowhere to go; nothing changed.' } };
  // docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md: nothing launches on a Done card, so a request
  // there is refused rather than left as a line nothing follows.
  if (card && card.lane === 'done') return { refuse: { status: 409, words: `${ref} is Done, so nothing can run on it. Reopen it to ask for one; nothing changed.` } };
  if (kind === SKILL_RUN) return [event, { do: 'skill', ask: { skill: body.skill, text: body.text, files: body.files } }];
  const ask = requestAsk(body);
  if (kind !== 'visual-request') return [event, { do: 'clearOwnerWait' }, { do: 'plan', kind: REQUEST_BRIEFS[kind], ask }];
  // docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md
  return [event, { do: 'clearOwnerWait' }, { do: 'show', ask }, ...(body.question ? [{ do: 'settle' }] : [])];
}
