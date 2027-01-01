// [Taps are a module of their own, and each kind is described once](../docs/adr/2026-12-31-1610-taps-are-a-module-of-their-own-and-each-kind-is-described-once.md)
// What the owner's taps, messages and answers do to the board at site, whoever hands them over: the page's by POST
// /_claude/events (server.mjs), and a Linear comment's command (linear-command.mjs). Each send is recorded once, under
// its send id, and one refused throws a BoardError, its status the answer's, having changed nothing.
import { originOf } from './ask-from.mjs';
import { askTapRefused, startAsk } from './ask-tap.mjs';
import { dropAskCard, fileAsk } from './asks.mjs';
import { appendCommand, readScriptOffer, recordOwnerTap, setHidden, tapMerge } from './cards.mjs';
import { BoardError } from './checks.mjs';
import { SCRIPT_EVENTS, TAP_KINDS, itemRefs } from './domain.mjs';
import { eventId, readEvents, readJSON } from './files.mjs';
import { alreadyMade } from './first-wins.mjs';
import { implementOnRecord } from './implement-on-record.mjs';
import { lateTap, madeBefore } from './made.mjs';
import { tapPRMerge } from './merge-card.mjs';
import { handOver, handsOver } from './outsider.mjs';
import { moveToRank } from './owner-marks.mjs';
import { clearOwnerWait, followUp, handedOver, planAgain, resolveNoteAnswers, resolveSentAnswers, settleAnswers, settleRequested, stageImplement, unrecorded } from './questions.mjs';
import { recordTap } from './record-tap.mjs';
import { describeTap, refusedRequest } from './requests.mjs';
import { clearStall } from './runs.mjs';
import { scriptSha } from './scripts.mjs';
import { sendHolds } from './send-hold.mjs';
import { TAKE_BACK, UNSURE, recordedSend, takeBack, takenBack } from './sends.mjs';
import { tickReviewers } from './settings.mjs';
import { oweSkill, refuseSkill } from './skills.mjs';
import { askedFirst } from './start-asks.mjs';
import { stopPlanners } from './stop.mjs';
import { say, sayLate, tapPlanSaying } from './tap-say.mjs';
import { UNLOGGED_TAPS } from './unlogged-taps.mjs';
import { askVisual } from './visual-answers.mjs';
import { builderRepo } from './worktree.mjs';
import { FOREVER, durationEnd } from '../hub/duration.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import path from 'node:path';

const REPEAT_WINDOW_MS = 30_000;
/** @param {number} status @param {string} words @returns {never} */
const refuse = (status, words) => { throw Object.assign(new BoardError(words), { status }); };

// board, what the taps need of the board server they run in:
//   now()                 its clock
//   copy()                → why a board copied under another HOME runs nothing, or null
//   sharedBoard()         → the built board
//   appendEvents(list)    records [[kind, data, id?]] → their ids
//   once(sendId, work)    runs work once for a send id (page-changes.mjs)
//   track(promise, name)  work a stop waits for; stale(), a write no signal tells of; changed(), one that pages hear of
//   resume(key)           starts again the run a Block stopped
//   land(key)             starts a held Merge's land
//   runScript(key, id, cwd, body)  starts an offered script
/** @param {string} site @param {{now: () => Date, copy: () => any, sharedBoard: () => Promise<any>, appendEvents: (list: any[]) => Promise<string[]>, once: (sendId: string | null, work: () => Promise<any>) => Promise<any>, track: Function, stale: () => void, changed: () => void, resume: (key: string) => Promise<void>, land: (key: string) => void, runScript: (key: string, id: string, cwd: string, body: string) => void}} board */
export function boardTaps(site, { now, copy, sharedBoard, appendEvents, once, track, stale, changed, resume, land, runScript }) {
  const hold = sendHolds();
  // The state each script offer goes to by a Run or Decline being recorded, so two taps at once record one.
  const scriptTaps = new Map();
  const appendEvent = async (kind, data) => (await appendEvents([[kind, data]]))[0];
  const questions = async () => (await readJSON(path.join(site, 'data', 'owner.json'), { items: [] })).items || [];

  // docs/adr/2026-11-17-2330-a-pure-tap-plan-decides-what-an-owner-tap-does.md
  // Runs a tap's effects (tap-plan.mjs tapPlan, start-asks.mjs askedFirst). → the tap's event id, or null.
  async function apply(effects, kind, body, sendId, ref) {
    const key = String(body.key || '');
    let id = null;
    for (const effect of effects) {
      if (effect.do === 'event') id = await appendEvent(kind, body);
      else if (effect.do === 'say') await say(site, body, sendId, appendEvent);
      else if (effect.do === 'clearStall') await clearStall(site, key);
      else if (effect.do === 'clearOwnerWait') await clearOwnerWait(site, key);
      else if (effect.do === 'startAsk') await startAsk(site, key);
      else if (effect.do === 'stopPlanners') await stopPlanners(site, effect.key);
      else if (effect.do === 'cancelStart') { if (!(await recordOwnerTap(site, 'card-cancel', { key }))) refuse(409, effect.late); }
      else if (effect.do === 'stage') await stageImplement(site, key, effect.as === 'asIs' ? { sendId } : body, 'tap', effect);
      else if (effect.do === 'record') {
        const { stopping } = await recordTap(site, key, ref || key, kind, body, effect);
        // A resume waits for that.
        if (stopping) track(stopping.then(() => changed()));
      }
      else if (effect.do === 'resume') { if (!(await copy())) await resume(key); }
      else if (effect.do === 'merge' && effect.held) {
        await tapMerge(site, key);
        land(key);
      }
      else if (effect.do === 'merge') {
        const merge = await tapPRMerge(site, key, { anyway: effect.anyway, sendId });
        if (merge) track(merge(), { name: `the merge of ${key}` });
      }
      else if (effect.do === 'plan') await planAgain(site, key, effect.kind, effect.ask, id);
      else if (effect.do === 'show') await askVisual(site, key, id, effect.ask);
      else if (effect.do === 'skill') await oweSkill(site, key, effect.ask, id);
      else if (effect.do === 'settle') await settleRequested(site, kind, body);
      else if (effect.do === 'moveLand') await moveToRank(site, key);
      else if (effect.do === 'line') await appendCommand(site, key, { who: 'love', command: effect.command, sendId });
      else throw new Error(`tapPlan gave an effect apply doesn't run: ${effect.do}`);
    }
    stale();
    return id;
  }
  // What the tap does to its card, drawn from the built one: a refused tap changes nothing. refusal(card): why else it is
  // refused, or null. → {plan, ref}, or null for a tap its card already had (first-wins.mjs)
  async function planned(kind, body, refusal = (_card) => null) {
    const { items } = await sharedBoard();
    const card = items.find((i) => i.key === String(body.key || ''));
    const why = refusal(card);
    if (why) refuse(409, why);
    if (card && describeTap(kind, body).rule === 'first wins' && alreadyMade(card, kind, body)) return null;
    const plan = tapPlanSaying(card, kind, body, itemRefs(items));
    if (!Array.isArray(plan)) return refuse(plan.refuse.status, plan.refuse.words);
    // A New ask's card, which its Start names by the ask.
    const first = askedFirst(card ?? items.find((i) => i.isNew && body.key === `ask:${i.ask.eventId}`), plan, kind, body);
    return Array.isArray(first) ? { plan: [...first, ...plan], ref: card?.ref } : refuse(first.refuse.status, first.refuse.words);
  }

  // Owner answers [{id, ...}] → their event ids, appended in one write. A prototype question's answer is one like any
  // other, a pick or a note alone (docs/adr/2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md).
  // The page hears once the answers are written and their questions resolved; the Send is then acted on in code
  // (afterSend): gates settled, cards left with nothing open discussing
  // (docs/adr/2026-11-16-0300-send-answers-once-the-answers-are-written.md).
  // An answer to a question that already has one recorded is skipped
  // (docs/adr/2026-11-08-0900-send-records-once-and-follow-ups-fail-on-their-own.md).
  // One Send's follow-ups run after another's, so two Sends never settle a card at once. A failure is a fault line on
  // its card (questions.mjs followUp).
  let afterChain = Promise.resolve();
  function afterSend(work) {
    afterChain = afterChain.then(work).catch((err) => console.error('Send follow-up failed:', err.message));
    track(afterChain, { name: "a Send's follow-ups" });
  }
  async function recordAnswers(sent) {
    const answers = await unrecorded(site, sent);
    const asked = new Map((await questions()).map((q) => [q.id, q]));
    if (!answers.length) return [];
    const ids = await appendEvents(answers.map((a) => ['owner-answer', a]));
    await resolveNoteAnswers(site, answers);
    await resolveSentAnswers(site, answers);
    stale();
    afterSend(async () => {
      // docs/adr/2026-11-06-0130-every-grill-ends-with-a-prototype-question-the-board-acts-on.md, docs/adr/2026-11-07-0700-staging-then-ready.md
      // A failure after the 200 is a fault line on the card it was for, which wakes the orchestrator.
      const keys = [...new Set(answers.map((a) => asked.get(String(a.id))?.topic).filter((t) => t?.startsWith('item:') && !t.startsWith('item:ask:')).map((t) => t.slice(5)))];
      try { await settleAnswers(site, answers); }
      catch (e) { for (const key of keys) await followUp(site, key, 'settling them', () => { throw e; }); }
      stale();
    });
    return ids;
  }
  // docs/adr/2026-11-03-1519-send-records-every-ready-answer-in-one-request.md
  // Refuses a batch of owner answers unless every one names a question in owner.json.
  async function needAsked(answers) {
    if (!Array.isArray(answers) || !answers.length) refuse(400, 'Send at least one answer.');
    const asked = new Set((await questions()).map((q) => q.id));
    const gone = answers.filter((a) => !asked.has(String(a?.id)));
    if (gone.length) refuse(400, `${gone.map((a) => String(a?.id)).join(', ')} ${gone.length === 1 ? 'is' : 'are'} no longer asked here. Reload to see what is, then send again.`);
  }
  async function needHere(answers) {
    const refused = await handedOver(site, answers);
    if (refused) refuse(400, refused);
  }
  // A re-ask names a question the owner sees resolved; any other is refused with why.
  async function needResolved(id) {
    const q = (await sharedBoard()).owner.find((x) => x.id === id);
    if (!q) refuse(400, `${id} is no longer asked here. Reload to see what is.`);
    if (q.state !== 'resolved') refuse(400, `${id} isn’t resolved, so there is nothing to ask again.`);
  }

  // docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md: a Run or Decline only of the
  // card's waiting offer, a Run only of the text the page drew (its sha); a Run starts the script once. First wins: the
  // same tap again is done. → what take answers
  async function tapScript(kind, { key, id, sha }, sendId) {
    const runs = kind === SCRIPT_EVENTS.run;
    const read = await readScriptOffer(site, key, id);
    const state = scriptTaps.get(id) ?? read.state;
    if ((runs ? ['running', 'finished', 'failed'] : ['declined']).includes(state)) return { id: null, already: 'done' };
    const cwd = runs ? builderRepo(site).lands.dir : undefined;
    if (state !== 'waiting') refuse(400, `That script is ${state}, so it takes no ${runs ? 'Run' : 'Decline'}.`);
    if (runs && sha !== read.offer.sha) refuse(409, 'This script changed since the page drew it. Read it again before you run it.');
    if (runs && scriptSha(read.offer.body) !== read.offer.sha) refuse(409, 'This script\'s stored text no longer matches the text that was offered. It is not run.');
    scriptTaps.set(id, runs ? 'running' : 'declined');
    try {
      const event = await appendEvent(kind, { key, id, ...(runs ? { sha: read.offer.sha } : {}), ...(sendId ? { sendId } : {}) });
      await appendCommand(site, key, { who: 'love', command: describeTap(kind).line, sendId });
      if (runs) runScript(key, id, cwd, String(read.offer.body));
      return { id: event };
    } finally { scriptTaps.delete(id); }
  }

  // Takes back one of the owner's sends (sends.mjs takeBack), once the follow-ups of the answers sent before it are done.
  async function undo({ send, key, tap }) {
    await afterChain;
    return takeBack(site, { send: String(send || ''), key: key && String(key), tap }, async (kind, data) => {
      const tap = await planned(kind, data);
      if (tap) await apply(tap.plan, kind, data, data.sendId, tap.ref);
    });
  }

  // A Save's ticks are written here, and recorded as reviewers-removed and reviewers-added, which the session takes
  // no action on (docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md).
  async function saveReviewers(ticks) {
    const { before, after } = await tickReviewers(site, ticks);
    const names = (from, to) => from.filter((r) => !to.some((o) => o.id === r.id)).map((r) => r.name);
    const remove = names(before, after), add = names(after, before);
    return (await appendEvents([...(remove.length ? [['reviewers-removed', { remove }]] : []), ...(add.length ? [['reviewers-added', { add }]] : [])])).at(-1);
  }

  // docs/adr/2026-11-13-2045-an-exact-repeat-within-30-seconds-is-skipped.md: the message with the same text, card and
  // origin (originOf) recorded in the last 30 seconds. A message with a send id is a distinct send of the page's, which
  // its send id already guards, so it is not compared.
  async function repeatOf(kind, body, sendId) {
    const text = String(body.text || '');
    if (sendId || !text.trim()) return null;
    const events = await sureRead(UNSURE, () => readEvents(site));
    return events.reverse().find((e) => e.kind === kind && now().getTime() - Date.parse(e.ts) <= REPEAT_WINDOW_MS
      && String(e.data?.text || '') === text && String(e.data?.key || '') === String(body.key || '') && originOf(e.data) === originOf(body));
  }

  // A held send's work: each refusal in its order, then what its kind does.
  async function run(kind, body, { owner, refusal, sendId, heldId }) {
    if (kind === TAKE_BACK) return undo(body);
    const withdrawn = await takenBack(site, heldId);
    if (withdrawn) refuse(409, withdrawn);
    // Before the send is looked up: a late Start on an ask is its task's, under the task's key.
    const stopped = await askTapRefused(site, kind, body);
    const recorded = await recordedSend(site, heldId, String(body.key || ''));
    if (recorded) return { id: recorded.id };
    const gone = stopped || refusedRequest(kind, body, owner);
    if (gone) refuse(400, gone);
    if (kind === 'skill-run' || body.skill !== undefined) await refuseSkill(site, body.skill);
    const nothing = async (already) => {
      await sayLate(site, body, sendId, appendEvent);
      return { id: null, already };
    };
    if (lateTap()) return nothing('changed');
    if (describeTap(kind).live) { const copied = await copy(); if (copied) refuse(409, copied); }
    const tap = TAP_KINDS.has(kind) ? await planned(kind, body, refusal) : null;
    delete body.version;
    delete body.confirmed;
    if (TAP_KINDS.has(kind) && !tap) return nothing('done');
    if (kind === 'card-hold' && body.hold) {
      const end = durationEnd(now(), body.for);
      if (!end || end === FOREVER) refuse(400, 'A block needs an end: a time in the next 30 days, or what it waits on.');
      delete body.for;
      body.until = /** @type {Date} */ (end).toISOString();
    }
    const key = String(body.key || ''), of = String(body.id || '');
    if (owner && handsOver(kind, body)) await handOver(site, key);
    if (kind === SCRIPT_EVENTS.run || kind === SCRIPT_EVENTS.decline) return tapScript(kind, { key, id: of, sha: body.sha }, sendId);
    if (UNLOGGED_TAPS.has(kind)) {
      const after = await once(sendId, () => sureRead('nothing was recorded', () => UNLOGGED_TAPS.get(kind)(site, key, of, { sendId })));
      if (typeof after === 'function') track(after(), { name: `${kind} of ${body.key}` });
      return { id: null };
    }
    if (kind === 'item-message' || kind === 'ask') {
      const repeat = await repeatOf(kind, body, sendId);
      if (repeat) return { id: repeat.id };
    }
    if (tap) return { id: await apply(tap.plan, kind, body, sendId, tap.ref) };
    if (kind === 'owner-answer') {
      await needHere([body]);
      return { id: (await recordAnswers([body]))[0] ?? null };
    }
    if (kind === 'owner-answers') {
      await needAsked(body.answers);
      await needHere(body.answers);
      return { ids: await recordAnswers(body.answers) };
    }
    if (kind === 'reviewers') return { id: await saveReviewers(body.ticks) };
    if (kind === 'reask-request') await needResolved(String(body.question || ''));
    // docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md: a new task's card is filed
    // before its event is written, so the watcher's line names the card. An ask from the page is stored under its
    // send id, so one id runs from the tap to the card's from_ask, and a Delete names it before the board answers.
    const preset = kind === 'ask' ? (sendId && /^[\w.-]{1,64}$/.test(sendId) ? sendId : eventId(now())) : undefined;
    if (preset) {
      const ts = now().toISOString();
      await fileAsk(site, preset, { id: preset, ts, ...madeBefore(ts), kind, data: body });
    }
    const id = (await appendEvents([[kind, body, preset]]))[0];
    // A deleted ask's New card goes with it.
    if (kind === 'ask-withdrawn') { await dropAskCard(site, of); await setHidden(site, of, true); }
    return { id };
  }

  return {
    hold,
    // Takes the event of kind with its data body, which it may rewrite. owner: whether a signed-in device sent it.
    // refusal(card): why else a tap on a card is refused, or null, asked once it is known to be new. A send the board
    // holds already answers as recorded: the page resends one whose answer it never saw, any kind, a bare Start's staged
    // line and an answer set's events included
    // (docs/adr/2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md).
    // → {id}, the event's id or null for none, and already: 'changed' for a tap older than the last change of what it
    // sets, 'done' for a first wins one the task already had; {ids} for an answer set; or what takeBack answers.
    /** @param {string} kind @param {any} body @param {{owner: boolean, refusal?: (card: any) => string | null}} from @returns {Promise<any>} */
    async take(kind, body, { owner, refusal }) {
      // A Start with no sign-in is dropped.
      if (!owner && kind === 'ask' && body.quick && !(await implementOnRecord(body))) delete body.quick;
      const sendId = body.sendId ? String(body.sendId) : null;
      const heldId = kind === TAKE_BACK ? String(body.send || '') : sendId ?? body.answers?.[0]?.sendId;
      const release = await hold(heldId);
      try { return await run(kind, body, { owner, refusal, sendId, heldId }); } finally { release(); }
    },
  };
}
