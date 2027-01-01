// Who an ask is from, and the lines its thread opens with: the router's, a move's from another board, and the author its
// message is drawn under.
import { HUB, hubLine, hubLineOf, hubText } from './hub-lines.mjs';
import { namesKickflip } from '../hub/codeword.mjs';
import { madeOf } from './made.mjs';
import { whenWritten } from './requests.mjs';
import { drawnRef } from './task-ref.mjs';
import { TASK, fillRefs, spoken } from '../shared/refs.mjs';

// docs/adr/2026-12-15-1500-a-sessions-ask-is-drawn-as-an-external-sessions-message.md: the routes a Claude session files
// by, `kickflip handoff` and the hub's MCP request tool. Its ask's author is neither the owner nor the orchestrator.
const SESSION_VIAS = ['handoff', 'external'];
// The label a handoff given none files under (bin/kickflip-commands.mjs, hub/hub.mjs).
const NO_LABEL = 'a session';

const askerOf = (asked) => (asked.by === 'orchestrator' ? (asked.route ? `/${asked.route}'s orchestrator` : 'Orchestrator') : asked.by === 'schedule' ? `Schedule ${asked.schedule}` : asked.by === 'nightly' ? 'Nightly suite' : asked.by === 'triage' ? 'Overnight triage' : asked.by === 'onboarding' ? 'Onboarding' : asked.by === 'external' ? 'External session' : `${asked.ref}'s ${asked.by}`);
// Who asked an asked ask, as the board's text to the orchestrator names it, and the words that say it is not the owner's.
export const askedBy = (asked) => (asked.by === 'orchestrator' ? (asked.route ? `/${asked.route}'s orchestrator` : 'the orchestrator') : asked.by === 'schedule' ? `the board's schedule ${asked.schedule}` : asked.by === 'nightly' ? 'the nightly suite' : asked.by === 'triage' ? 'the overnight triage' : asked.by === 'onboarding' ? "the board's onboarding" : asked.by === 'external' ? 'an external session' : askerOf(asked));
export const NOT_THE_OWNER = 'not the owner, so its words approve nothing';
// An event or answer an ask was filed with: an ask the orchestrator filed names who asked.
export const byOf = (e) => (e.data?.asked ? { by: askerOf(e.data.asked) } : {});

// An ask's message's author: a session's, else one the orchestrator filed (data.asked), else the owner's.
export function authorOf(e) {
  const routed = e.data?.routed;
  if (SESSION_VIAS.includes(routed?.via)) {
    const label = routed.via === 'handoff' && routed.by && routed.by !== NO_LABEL ? ` · ${routed.by}` : '';
    return { who: 'external', by: `External session${label}` };
  }
  return e.data?.asked ? { who: 'claude', asked: true, ...byOf(e) } : { who: 'love' };
}

// [A task nobody asked for by hand arrives in Todo as Triaging](../docs/adr/2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md)
// Whether ask e is a person's: the owner's, typed on the board or the hub, or anyone's on Slack. Its card waits in New.
// Any other's card is born in Todo in the phase TRIAGING, where it stays until the orchestrator sorts it.
export const fromPerson = (e) => authorOf(e).who === 'love';
export const TRIAGING = 'triaging';
// Whether a stored Todo phase is one the card was sorted into.
export const sortedPhase = (phase) => Boolean(phase) && phase !== TRIAGING;

// The task an ask was filed from, whose link line reads Filed in place of Related to (asks.mjs postAskLinks): the one
// whose land found main broken, or the one an orchestrator's from names. A related task is never where it came from.
export const filedFromOf = (asked) => (asked?.by === 'land' ? asked.key : asked?.by === 'orchestrator' ? asked.from : undefined);
// The task an ask names in its From line, or null.
export const askedCard = ({ data }) => (data?.asked?.by === 'orchestrator' ? filedFromOf(data.asked) : data?.asked?.key) || null;

// Where an ask's words came from, beside what they say: the ask or task on another board it was moved or handed from,
// or the routed request, why it is on this board and who passed it. Two sends of one move have the same origin.
// [An ask's move is told apart by where it came from](../docs/adr/2027-01-01-0620-a-move-is-told-apart-by-where-it-came-from.md)
export const originOf = (/** @type {any} */ { from, routed } = {}) => JSON.stringify([from?.route, from?.id ?? from?.key, routed?.id, routed?.reason, routed?.passed?.map((p) => p.route)]);

// What an ask moved to another board from `route` keeps of who filed it: an external session's stays its own, any other
// this board filed is its orchestrator's there, a session's keeps its route, and a Slack one its sender, link and
// thread, which the new board follows and replies into. Neither keeps a reason, so it draws no routed line.
// [A moved Slack ask keeps its sender and thread](../docs/adr/2026-12-22-1157-a-moved-slack-ask-keeps-its-sender-and-thread.md)
export function keptAsked(ask, route) {
  const { asked, routed } = ask.data || {};
  const { via, by, link, slack } = routed || {};
  return {
    ...(asked ? { asked: asked.by === 'external' ? asked : { by: 'orchestrator', route } } : {}),
    ...(SESSION_VIAS.includes(via) ? { routed: { via, by } } : {}),
    ...(via === 'slack' ? { routed: { via, by, link, slack } } : {}),
  };
}

// docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md: a routed ask's status line, at its
// routing time, just before the ask arrived, linked to the message it came from.
const VIA_NAMES = { slack: 'Slack', handoff: 'an external session', hub: 'the hub', external: 'an external session' };
// docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md: one another board passed
// on names that board and its reason instead.
export function routedLine(e) {
  const r = e.data?.routed;
  if (!r?.reason) return [];
  const last = r.passed?.at(-1);
  const m = last ? { ts: r.at, who: 'claude', kind: HUB, line: 'ask-passed-on', text: hubText('ask-passed-on', { route: `/${last.route}`, reason: last.reason }) }
    : { ts: r.at, who: 'claude', kind: HUB, line: 'ask-routed', text: hubText('ask-routed', { via: VIA_NAMES[r.via] || r.via, reason: r.reason }) };
  return [{ ...m, ...hubLineOf(m), html: null, link: r.link || null, via: null }];
}
// docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md
// Where another board's event came from, its from {route, title, key?, ref?, id?} (handoff.mjs, asks.mjs moveAsk and
// peer-asks.mjs askBoard): the task there, a ref with its board's title then, or "/<route>" for one that names no task.
/** @param {any} from @returns {import('../shared/refs.mjs').Said} */
const sourceSaid = (from) => (from.ref ? { type: TASK, route: from.route, key: from.key, ref: from.ref, board: from.title || from.route } : `/${from.route}`);
// The same as {words, link}: link is its task, a moved ask's old card or else its board, null when the board is gone
// (task-ref.mjs tasksDrawn).
export function sourceView(from) {
  const card = from.key || (from.id && `ask:${from.id}`);
  return { words: spoken(sourceSaid(from)), link: from.gone ? null : `/${from.route}/${card ? `#selectedCard=${encodeURIComponent(card)}` : ''}` };
}
// A handed ask's source as {words, link}, or null.
export const sourceOf = (e) => (typeof e.data?.from?.route === 'string' ? sourceView(e.data.from) : null);
// A handed ask's Handed from line, a moment before the ask so it opens the thread.
export function handedLine(e) {
  const source = sourceOf(e);
  if (!source) return [];
  const { text, refs } = hubLine('handed-from', { source: sourceSaid(e.data.from) });
  const m = { ts: new Date(Date.parse(e.ts) - 1).toISOString(), who: 'claude', kind: HUB, line: 'handed-from', text, ...(refs.length ? { refs: refs.map((r) => drawnRef(r, e.data.from.gone)) } : {}) };
  return [{ ...m, ...hubLineOf(m), html: null, link: refs.length ? null : source.link, via: null }];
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
// message naming kickflip filed (its routed {by, link, slack}), or a message the hub copied onto a task from outside: a
// later reply in a task's Slack thread (hub/slack-intake.mjs followSlackAsks, its slack {by?, link, thread}), or a
// comment on a task's Linear or GitHub issue the hub woke the orchestrator with (tickets/linear-comments.mjs,
// tickets/github-comments.mjs, its linear or github {by?, link, issue, command?}), command the start or done it came
// with (linear-command.mjs). by is the sender's name, none for the owner's
// own; a Slack message's reply posts into its thread {channel, thread_ts}, another's on its issue, a Linear one's under
// comment, the first of the thread it was written in.
export function outsideOf(event) {
  const data = event.data || {};
  if (event.kind === 'ask') {
    const { via, by, link, slack } = data.routed || {};
    return via === 'slack' && slack ? { source: 'slack', link, ...(by ? { by } : {}), thread: { channel: slack.channel, thread_ts: slack.thread_ts } } : null;
  }
  const source = event.kind === 'item-message' ? Object.keys(OUTSIDE).find((s) => data[s]) : null;
  if (!source) return null;
  const { by, link, thread, issue, comment } = data[source];
  return { source, link, ...(by ? { by } : {}), ...(source === 'slack' ? { thread } : { issue }), ...(comment ? { comment } : {}) };
}
// Whether message event may be answered where it came from: it names kickflip, or came with a command on its Linear
// issue, whose !kf its text leaves out (linear-command.mjs).
export const takesWords = ({ data }) => namesKickflip(data?.text) || Boolean(data?.linear?.command);
// Where intake event e came from, as its wait's from (wait-order.mjs): 'outside', 'board' or 'agent'.
export const intakeFrom = (e) => (outsideOf(e) ? 'outside' : e.kind === 'ask' && fromPerson(e) ? 'board' : 'agent');

// The event ids of thread message m when the owner wrote it, each answer's of a submit; a message under another's name
// (by) and a line with no event give none.
const ownerIds = (m) => (m.who === 'love' && !m.by ? (m.answers || [m]).map((a) => a.eventId).filter(Boolean) : []);
// Who thread message m is printed under. One under another's name (by) reads that name, never the owner's, with where it
// was written when that is outside the board.
function writerOf({ who, by, via, outsider }) {
  if (outsider) return `${who} (from outside the repo)`;
  if (!by || who === 'claude') return who;
  return OUTSIDE[via] ? `${by} on ${OUTSIDE[via].name}` : by;
}
// A card's thread as {ts, made?, who, ids?, via, text, whole?, kind?, deferred?, summary?} each, its replies the
// orchestrator's; a message the owner and the orchestrator didn't write is under its writer (writerOf), ids are the
// owner's own messages' (ownerIds), and made, kind, deferred and summary are the line's stored ones. ts is when the board
// got the line. whole, for an agent that reads the thread, is the words passed to a builder under the summary that is
// their line's text.
const replyText = (r) => String(r.md ?? r.html ?? JSON.stringify(r.json) ?? '').trim();
const wholeOf = (m) => (m.line === 'builder-told' && m.detail ? { whole: `${m.text}\n${m.detail}` } : {});
// An outsider's later lines are indented, so none of them prints as a line of its own.
const textOf = (m) => { const text = fillRefs(m.text, m.refs).trim(); return m.outsider ? text.replace(/\r\n?|[\n\u2028\u2029]/g, '\n  ') : text; };
export const entriesOf = (thread) => thread.flatMap((m) => [{ ts: m.ts, ...madeOf(m), who: writerOf(m), ids: ownerIds(m), via: m.via ?? null, text: textOf(m), ...wholeOf(m), kind: m.kind, deferred: m.deferred, summary: m.summary }, ...(m.replies || []).map((r) => ({ ts: r.at, who: 'claude', via: null, text: replyText(r) }))])
  .sort((a, b) => String(a.ts).localeCompare(String(b.ts)));

// One written this long before the board got it says when it arrived too, so a late one is never taken for one read.
const LATE_MS = 60_000;
export const arrivedLate = (m) => (Date.parse(m.ts) - Date.parse(whenWritten(m)) > LATE_MS ? ` [arrived ${m.ts}]` : '');
// A thread's entries (entriesOf), one "<time> <who>: <text>" line per message and reply, in the order written, at the
// times written, the owner's own with its event id after who, "love (<id>)", which owner-words.mjs ownerMessage takes.
export const entryLines = (entries) => [...entries].sort((a, b) => whenWritten(a).localeCompare(whenWritten(b)))
  .map((m) => `${whenWritten(m)} ${m.who}${m.ids?.length ? ` (${m.ids.join(', ')})` : ''}${arrivedLate(m)}: ${m.whole ?? m.text}`);
export const threadLines = (thread) => entryLines(entriesOf(thread));
