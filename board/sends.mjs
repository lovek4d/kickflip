// [A failed send retries by itself, and an X takes it back](../docs/adr/2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
// What the board holds of a page's send, by its send id, and taking one back. A send taken back leaves a send-withdrawn
// event {send, key?, events}: the reader of the log leaves out the events it names (files.mjs readEvents), a TAKEN_BACK
// record in the task's thread leaves out its lines (cards.mjs readThreadLog), and a try of it that comes later is refused.
import { isDeepStrictEqual } from 'node:util';
import { dropAskCard, withdrawRefused } from './asks.mjs';
import { appendThreadLine, parseKey, readThreadLog, setHidden, threadFile } from './cards.mjs';
import { BoardError } from './checks.mjs';
import { editItem } from './edit-item.mjs';
import { appendEvents, readEvents } from './files.mjs';
import { TAKEN_BACK } from './hub-lines.mjs';
import { untalk } from './lane-of.mjs';
import { lateTap, setNothing } from './made.mjs';
import { readDelivered } from './marks.mjs';
import { endsOn, recordOf } from './message-state.mjs';
import { editMessages, readMessages } from './messages.mjs';
import { answersActedOn, reopenAnswered, reopenQuestions } from './reopen-answered.mjs';
import { ownerTalk } from './talked.mjs';
import { REQUEST_BRIEFS, requestAsk } from './thread-words.mjs';
import { asksOf, withAsks } from './todo-phase.mjs';
import { undoDone } from './undo-done.mjs';
import { handEvents } from './unseen-acts.mjs';
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';

export const TAKE_BACK = 'take-back';
export const UNSURE = "whether this was already sent isn't known and nothing was recorded";

// Whether send was taken back, among events.
const wasTakenBack = (events, send) => events.some((e) => e.kind === 'send-withdrawn' && e.data?.send === send);
// Why a send can't be recorded, since the owner took it back before it came, or null.
export const takenBack = (site, send) => sureRead(UNSURE, async () => (send && wasTakenBack(await readEvents(site), send) ? 'You took this back, so nothing was sent.' : null));

// Whether the board holds a send under its sendId, of any kind: an event carrying it (each answer of a questions
// sheet's set carries the set's), or a line in key's thread (a bare tap's staged or command line carries it).
// → {id}, the recorded event's id or null for a thread line, or null when it holds nothing under it.
export const recordedSend = (site, send, key) => sureRead(UNSURE, async () => {
  if (!send) return null;
  const event = (await readEvents(site)).find((e) => e.data?.sendId === send);
  if (event) return { id: event.id };
  return key && (await readThreadLog(threadFile(site, key))).some((m) => m.sendId === send) ? { id: null } : null;
});

// The tap that undoes each kind of tap, from its event's data. A kind with none, or whose tap answers null, stays.
const flipped = (tap) => ({ ...tap, on: !tap.on });
const OPPOSITE = {
  'card-bump': (tap) => ({ ...tap, kind: 'card-unbump' }), 'card-unbump': (tap) => ({ ...tap, kind: 'card-bump' }),
  'card-bell': flipped, 'card-force': flipped, 'card-tag': flipped, 'card-reviewer': flipped, 'card-relate': flipped, 'tag-archive': flipped, 'card-block': flipped,
  'card-hold': (tap) => (tap.hold ? { ...tap, hold: false } : null),
  'card-done': (tap) => ({ ...tap, kind: 'card-reopen' }), 'card-reopen': (tap) => ({ ...tap, kind: 'card-done' }),
  // The staged line of a Start with words carries no send id, so its Cancel's line shows too.
  'item-message': (tap) => ({ ...tap, kind: 'card-cancel', sendId: String(tap.text || '').trim() || tap.files?.length ? undefined : tap.sendId }),
};
// What a tap that stays already did: the page reads "already <word>, stays".
const STAYS = { build: 'building', kill: 'killed', 'card-merge': 'merging', 'card-hold': 'unblocked', 'card-cancel': 'discussing', 'card-ready': 'ready', 'script-run': 'running', 'script-decline': 'declined', 'ask-withdrawn': 'deleted', 'item-message': 'started', 'skill-run': 'started' };
const late = (why) => ({ taken: 'late', why });

const SAID = ['item-message', 'owner-answer'];
const anyRead = (events, messages, delivered) => events.some((e) => SAID.includes(e.kind) && recordOf(messages, delivered, e.id, endsOn(e)).read);

// What the owner sent with the requests an owed brief answers, without event e's own: rest are the requests it goes on
// answering. An entry that keeps the newest ask alone gets the newest of theirs back.
function asksWithout(owed, e, rest, events) {
  const own = requestAsk(e.data);
  const asks = asksOf(owed);
  const mine = asks.findIndex((ask) => isDeepStrictEqual(ask, own));
  if (mine < 0) return asks;
  if (owed.asks) return asks.filter((_, i) => i !== mine);
  return rest.map((r) => events.find((o) => o.id === r.event)).filter(Boolean).map((o) => requestAsk(o.data)).filter((ask) => Object.keys(ask).length).slice(-1);
}
// Takes the agent the owner asked for with request event e, one of events, off card key, while no agent or brief has it.
// A brief that answers other requests too stays for them. A task that only this request had talked about is in Backlog
// again, and one whose investigation it ended owes that again. → whether it did
async function dropRequest(site, key, e, events) {
  const { id, kind } = e;
  const wanted = REQUEST_BRIEFS[kind];
  const talkedAt = await ownerTalk(site, events);
  return editItem(site, key, (item) => {
    if (kind === 'visual-request') {
      const mine = item.visual_requests?.find((r) => r.id === id);
      if (!mine || mine.readers) return false;
      item.visual_requests = item.visual_requests.filter((r) => r !== mine);
      return true;
    }
    const owed = item.briefs?.find((b) => b.kind === wanted && !b.brief && b.requests?.some((r) => r.event === id));
    if (!owed) return false;
    const rest = owed.requests.filter((r) => r.event !== id);
    if (rest.length) {
      const { ask, asks, ...kept } = owed;
      item.briefs = item.briefs.map((b) => (b === owed ? { ...kept, ...withAsks(wanted, asksWithout(owed, e, rest, events)), requests: rest } : b));
      return true;
    }
    item.briefs = item.briefs.filter((b) => b !== owed);
    if (item.talked_at === owed.at && !talkedAt(parseKey(key).file, item)) untalk(item);
    if (item.triaged?.investigated_at === owed.at) delete item.triaged.investigated_at;
    return true;
  });
}

// Undoes what recorded tap did, through apply(kind, data), the board's own run of a tap. → null once it is undone, or the
// word for what it already did
async function undoTap(site, tap, apply) {
  const back = OPPOSITE[tap.kind]?.(tap);
  if (!back) return STAYS[tap.kind] ?? 'done';
  // What it set was changed again since the owner's X, and that stands.
  if (lateTap()) return null;
  if (tap.kind === 'card-done' && await undoDone(site, tap.key)) return null;
  const { kind, text, files, intent, version, ...data } = back;
  try { await apply(kind, data); } catch (e) {
    if (!(e instanceof BoardError) || isFailedRead(e) || Number(/** @type {any} */ (e).status) >= 500) throw e;
    // The opposite has nothing to change, as another tap undid this one already; a Start's says its build began.
    if (tap.kind === 'item-message') return STAYS[tap.kind];
  }
  return null;
}

// Leaves send out of the log and key's thread. → false, with nothing written, when the orchestrator read its words meanwhile
async function leaveOut(site, send, key) {
  let mine = [];
  const left = await editMessages(site, async (messages) => {
    mine = (await readEvents(site)).filter((e) => [e.data?.sendId, e.data?.saidWith].includes(send) && e.kind !== 'ask');
    if (anyRead(mine, messages, await readDelivered(site))) return false;
    for (const { id } of mine) delete messages[id];
    await appendEvents(site, [['send-withdrawn', { send, ...(key ? { key } : {}), events: mine.map((e) => e.id) }]]);
    return true;
  });
  if (left) await handEvents(site, mine);
  if (left && key) await appendThreadLine(site, key, { ts: new Date().toISOString(), kind: TAKEN_BACK, of: send });
  return left;
}

// Takes back the owner's send, whose tap the page names as it sent it ({kind, ...data}), on card key when it has one. The
// caller holds the send's id (send-hold.mjs), so no try of it is being recorded meanwhile. Asked again, it answers the same.
// → {taken: 'never'}: the board never had it, and refuses it from now on. {taken: 'removed'}: it had it and undid it.
// {taken: 'late', why}: it stays, why being what already happened (STAYS, or read for words the orchestrator read).
/** @param {string} site @param {{send: string, key?: string, tap?: {kind: string, [field: string]: any}}} asked @param {(kind: string, data: any) => Promise<any>} apply */
export const takeBack = (site, { send, key, tap }, apply) => sureRead("whether this can be taken back isn't known", async () => {
  const events = await readEvents(site);
  if (wasTakenBack(events, send)) return { taken: 'removed' };
  const mine = events.filter((e) => [e.data?.sendId, e.data?.saidWith].includes(send));
  const own = mine.find((e) => e.data.sendId === send);
  if (!mine.length && !(await recordedSend(site, send, key))) {
    await leaveOut(site, send, key);
    setNothing();
    return { taken: 'never' };
  }
  const { messages } = await readMessages(site);
  if (anyRead(mine, messages, await readDelivered(site))) return late('read');
  if (own?.kind === 'ask') {
    if (await withdrawRefused(site, own.id)) return late('building');
    await appendEvents(site, [['ask-withdrawn', { id: own.id }]]);
    await dropAskCard(site, own.id);
    await setHidden(site, own.id, true);
  } else if (own?.kind === 'owner-answer') {
    if (await answersActedOn(site, mine)) return late('acted on');
    await reopenAnswered(site, mine);
  } else if (own && Object.hasOwn(REQUEST_BRIEFS, own.kind)) {
    if (!(await dropRequest(site, own.data.key, own, events))) return late('started');
    if (own.data.question) await reopenQuestions(site, [String(own.data.question)]);
  } else if (!own || own.kind !== 'item-message' || own.data.intent === 'build') {
    // One whose words were kept and whose tap never was has nothing to undo.
    const did = own ? { ...own.data, kind: own.kind } : (await recordedSend(site, send, key)) && tap;
    const why = did && await undoTap(site, { ...did, key, sendId: send }, apply);
    if (why || !did) setNothing();
    if (why) return late(why);
  }
  return (await leaveOut(site, send, key)) ? { taken: 'removed' } : late('read');
});
