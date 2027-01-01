// docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md
// The questions other boards asked this one, as its orchestrator's waits and its New strip read them.
import { sourceView } from './ask-from.mjs';
import { inTurn } from './domain.mjs';
import { routeRecord } from '../hub/routes.mjs';

// The questions other boards asked this one (peer-asks.mjs askBoard), each from its board-ask event {text, from {route,
// title, key?, ref?}}, with the answer its board-ask-answered event {id, text} holds (peer-asks.mjs answerBoardAsk).
// → [{id, at, text, from, answer: {text, at} | null}], in asked order.
export function boardAsksOf(events) {
  const answers = new Map(events.filter((e) => e.kind === 'board-ask-answered').map((e) => [e.data?.id, { text: String(e.data?.text || ''), at: String(e.ts) }]));
  return events.filter((e) => e.kind === 'board-ask').map((e) => ({ id: e.id, at: String(e.ts), text: String(e.data?.text || ''), from: e.data?.from || {}, answer: answers.get(e.id) || null }));
}
// Each unanswered question as an orchestrator wait, as an overnight triage is one: not tied to a card, key the event id
// answer names, picked when the watcher handed the event over (delivered, data/delivered.json).
/** @param {any[]} events @param {any} [delivered] */
export const boardAskWaits = (events, delivered = {}) => boardAsksOf(events).filter((a) => !a.answer).map((a) => ({
  key: a.id, ref: sourceView(a.from).words, title: a.text, kind: 'ask', since: a.at, picked: routeRecord(delivered.events || {}, a.id) || null,
  next: `Answer /${a.from.route}'s question: ${a.text}: answer ${a.id} --text "<the answer, with links>" from what this board knows`,
}));
// The New strip's entries for the unanswered questions (ui-cards.js newEntries): who asked, linking the asking card
// when there is one, and waiting, or working once the watcher handed the event over in the session's current turn, as a
// New task's ask reads.
/** @param {any[]} events @param {any} delivered @param {string} [turn] */
export function newBoardAsks(events, delivered, turn = '') {
  return boardAsksOf(events).filter((a) => !a.answer).map((a) => {
    const at = routeRecord(delivered.events || {}, a.id);
    const since = inTurn(turn, at) && at;
    return { id: a.id, sent: a.at, text: a.text, from: sourceView(a.from), ...(since ? { state: 'working', since } : { state: 'waiting' }) };
  });
}
