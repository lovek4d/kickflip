// [A reply's time is stored, not its file's date](../docs/adr/2026-12-29-1417-a-replys-time-is-stored-not-its-files-date.md)
// The migration that stores the time of each reply written before the board stored them: its file's date, or, for the
// replies an import wrote again, the nearest time the board's own records hold.
import fs from 'node:fs/promises';
import path from 'node:path';
import { routeRecord } from '../hub/routes.mjs';
import { buildBoard } from './domain.mjs';
import { namesIn, readEvents, readJSON, readLog, replaceJSON, waitsLog } from './files.mjs';
import { groupBy } from '../shared/group.mjs';
import { dayFiles } from '../shared/retention.mjs';
import { readDelivered } from './marks.mjs';
import { eventCards, readMessages } from './messages.mjs';
import { keepReplyTimes, readReplyIndex, readReplyTimes } from './reply-files.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';

const iso = (ms) => new Date(ms).toISOString();
const justAfter = (at) => iso(Date.parse(at) + 1);

// An import writes every reply file in one go: at least MANY of them, each within GAP_MS of the one before, most of them
// LATE_MS or more after the message they answer. A session's own replies come one command at a time, soon after theirs.
const MANY = 5;
const GAP_MS = 2000;
const LATE_MS = 60 * 60 * 1000;
function importedOf(replies) {
  const runs = [];
  for (const r of replies.toSorted((a, b) => a.ms - b.ms)) {
    if (runs.length && r.ms - runs.at(-1).at(-1).ms <= GAP_MS) runs.at(-1).push(r); else runs.push([r]);
  }
  return runs.filter((run) => run.length >= MANY && run.filter((r) => r.sent && r.ms - Date.parse(r.sent) >= LATE_MS).length > run.length / 2).flat();
}

// When the message with id was sent: its event's time, else, for one whose day the log no longer keeps, the time its id
// starts with, in base 36 (files.mjs eventId, and the page's send ids, which have no e). Null when neither says.
const FIRST_BOARD = Date.parse('2026-01-01');
function sentAt(event, id, ms) {
  if (event) return String(event.ts);
  const made = Number.parseInt(/^e?([0-9a-z]{8})/.exec(id)?.[1] ?? '', 36);
  return made >= FIRST_BOARD && made <= ms ? iso(made) : null;
}

// The waits a reply to an event of each kind ends (domain.mjs).
const ENDED = { 'item-message': ['reply'], 'owner-answer': ['answer'], ask: ['ask', 'intake'] };
// → when the wait of a message ended: ({id, sent}, event, its card's key, read) → the first time after read that a wait
// named for the message, or one on its task that was open as it came, was cleared, or undefined.
async function waitEnds(site) {
  const logs = [waitsLog(site), ...dayFiles(waitsLog(site), await namesIn(path.join(site, 'data'))).map((f) => f.file)];
  const cleared = new Map();
  for (const w of (await Promise.all(logs.map(readLog))).flat().flatMap((e) => e.data?.cleared || [])) {
    if (w.cleared) cleared.set(w.key, [...(cleared.get(w.key) || []), w]);
  }
  return ({ id, sent }, event, key, read) => [
    ...(cleared.get(id) || []),
    ...(cleared.get(key) || []).filter((w) => routeRecord(ENDED, event?.kind)?.includes(w.kind) && String(w.since) <= sent),
  ].map((w) => String(w.cleared)).filter((at) => at > read).sort()[0];
}

// → Map<reply file's name, {at, from}> for the imported replies: from is what gave the time, answered (its message's record,
// messages.mjs), wait, seen (when the message was handed to the orchestrator) or message. A later reply to one message
// comes just after the one before. None is later than its file.
async function timesFor(site, events, imported) {
  const [{ messages }, delivered, { cardOf }, endOf] = [await readMessages(site), await readDelivered(site), await eventCards(site), await waitEnds(site)];
  const found = new Map();
  const sourceOf = (r) => {
    const event = events.get(r.id);
    const { answered } = routeRecord(messages, r.id) || {};
    if (answered?.by) return { at: String(answered.at), from: 'answered' };
    const handed = routeRecord(delivered.events, r.id);
    const seen = handed && handed > r.sent ? handed : null;
    const ended = endOf(r, event, event && cardOf(event), seen ?? r.sent);
    if (ended) return { at: ended, from: 'wait' };
    return { at: justAfter(seen ?? r.sent), from: seen ? 'seen' : 'message' };
  };
  for (const all of groupBy(imported.filter((r) => r.sent), (r) => r.id).values()) {
    let before = null;
    for (const r of all.toSorted((a, b) => a.n - b.n)) {
      const time = before ? { at: justAfter(before.at), from: before.from } : sourceOf(r);
      before = time;
      if (time.at < iso(r.ms)) found.set(r.name, time);
    }
  }
  return found;
}

// A run, a failed build or an answer that a reply at its import's time had ended waits again once the reply reads earlier
// than it. The card's newest reply in found then goes just after what it ended.
async function keepWaitsEnded(site, imported, found) {
  const snapshot = async () => readSnapshot(site, await outsideData(site));
  const waitsOf = (board) => new Map(board.items.map((it) => [it.key, it.waits || []]));
  const was = waitsOf(buildBoard(await snapshot()));
  const now = await snapshot();
  const files = groupBy(imported, (r) => r.id);
  const events = now.events.map((e) => {
    // Matched by its order, as withReply lists an event's replies by their number.
    const names = (files.get(e.id) || []).toSorted((a, b) => a.n - b.n).map((r) => r.name);
    const replies = e.replies.map((reply, i) => ({ ...reply, at: found.get(names[i])?.at ?? reply.at }));
    return { ...e, replies, reply: replies.at(-1) ?? null };
  });
  const is = waitsOf(buildBoard({ ...now, events }));
  const { cardOf } = await eventCards(site);
  const byId = new Map(events.map((e) => [e.id, e]));
  for (const [key, waits] of is) {
    const again = waits.filter((w) => !was.get(key)?.some((x) => x.kind === w.kind && x.since === w.since)).map((w) => String(w.since)).sort().pop();
    if (!again) continue;
    const newest = imported.filter((r) => found.has(r.name) && byId.has(r.id) && cardOf(byId.get(r.id)) === key)
      .sort((a, b) => found.get(a.name).at.localeCompare(found.get(b.name).at)).pop();
    if (newest && again < iso(newest.ms)) found.set(newest.name, { at: justAfter(again), from: 'ended' });
  }
}

// data/reply-times-replaced.json {replaced: {<reply file's name>: {was: its file's date, from}}}, so a time that was put
// back can be undone: nothing reads it.
const replacedFile = (site) => path.join(site, 'data', 'reply-times-replaced.json');

// → a line for the times stored, and one for the times put back, by what gave them
export async function storeReplyTimes(site) {
  const dir = path.join(site, 'data', 'replies');
  const events = new Map((await readEvents(site)).map((e) => [e.id, e]));
  const stored = await readReplyTimes(site);
  const files = [...await readReplyIndex(dir)].flatMap(([id, all]) => all.map(({ name, n }) => ({ id, name, n }))).filter((f) => !Object.hasOwn(stored, f.name));
  if (!files.length) return [];
  const replies = await Promise.all(files.map(async (f) => {
    const ms = (await fs.stat(path.join(dir, f.name))).mtime.getTime();
    return { ...f, ms, sent: sentAt(events.get(f.id), f.id, ms) };
  }));
  const imported = importedOf(replies);
  const found = await timesFor(site, events, imported);
  if (found.size) {
    await keepWaitsEnded(site, imported, found);
    const { replaced } = await readJSON(replacedFile(site), {});
    const now = Object.fromEntries(replies.filter((r) => found.has(r.name)).map((r) => [r.name, { was: iso(r.ms), from: found.get(r.name).from }]));
    await replaceJSON(replacedFile(site), { replaced: { ...replaced, ...now } }, { told: false });
  }
  await keepReplyTimes(site, Object.fromEntries(replies.map((r) => [r.name, found.get(r.name)?.at ?? iso(r.ms)])));
  const counts = [...groupBy(found.values(), (t) => t.from)].map(([from, all]) => `${all.length} ${from}`).join(', ');
  return [`reply-times.json: stored the time of ${replies.length} repl${replies.length === 1 ? 'y' : 'ies'}`, ...(found.size ? [`reply-times.json: put ${found.size} an import wrote again back at their own times (${counts})`] : [])];
}
