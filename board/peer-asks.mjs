// A board's one-line questions to another board in its hub, and their answers.
// docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md
// docs/adr/2026-12-05-0202-hubs-stop-talking-over-the-tailnet.md
import path from 'node:path';
import { targetBoard } from './asks.mjs';
import { boardAsksOf } from './domain.mjs';
import { appendEvent, isListening, listBoards } from '../hub/boards.mjs';
import { currentRoute } from '../hub/routes.mjs';
import { appendLine, boardConfig, readEvents, readLog } from './files.mjs';
import { agentMessage, appendMessage, appendStatus, cardName, loadToChange } from './cards.mjs';
import { fail, needSite, text } from './checks.mjs';
import { boardTarget } from './settings.mjs';
import { pollPause } from './stop-scope.mjs';

// A question this board put to another board, one line each in data/board-asks.jsonl {id, to, text, key?, at}: `to` is
// a route in this hub, key the card it was asked from, and id the board-ask event's on the board asked. Its answer comes back as a
// board-answer {id, from, key?, question, text} event in this board's log (answerBoardAsk).
const boardAsksFile = (site) => path.join(site, 'data', 'board-asks.jsonl');
// How a line names the board at `to`.
const named = (to) => `/${to}`;
// Asks the board at route a one-line question: there, a board-ask {text, from {route, title, key?, ref?}} event, which
// wakes its orchestrator, shows in its New strip and waits on it until answered (domain.mjs boardAskWaits); while no
// orchestrator listens there, the event waits in its log. Here, the record, and on card from, if given, the quiet
// "Asked <route>: <question>" line.
/** @param {string} site @param {string} route @param {string} question @param {{from?: string}} [options] */
export async function askBoard(site, route, question, { from } = {}) {
  needSite(site);
  const words = text(question, 'ask');
  if (/\n/.test(words)) fail('ask takes one line; ask each question on its own');
  const target = targetBoard(site, route, 'ask', `ask ${route}`);
  if (from !== undefined) await loadToChange(site, from);
  const asker = { route: path.basename(site), title: (await boardConfig(site)).title, ...(from !== undefined ? { key: from, ref: await cardName(site, from) } : {}) };
  const id = await appendEvent(target, 'board-ask', { text: words, from: asker });
  await appendLine(boardAsksFile(site), { id, to: route, text: words, ...(from !== undefined ? { key: from } : {}), at: new Date().toISOString() });
  if (from !== undefined) await appendStatus(site, from, 'board-asked', { route, question: words });
  return { id, lines: await isListening(target) ? [] : [`queued: ${named(route)}'s orchestrator isn't listening, so it answers once it is`] };
}

// The orchestrator's answer to question id another board asked this one: here, a board-ask-answered {id, text} event,
// record-only, which ends its wait and its New strip entry; on the asking board, the answer as an ordinary message
// on the card it was asked from, written as this board's route with via board, and a board-answer event, which wakes
// that board's orchestrator. The record here goes last, so an answer not delivered still waits.
export async function answerBoardAsk(site, id, answer) {
  needSite(site);
  const words = agentMessage(answer);
  const ask = boardAsksOf(await readEvents(site)).find((a) => a.id === id)
    || fail(`no question "${id}" from another board on this board; the waits lines name each one`);
  if (ask.answer) fail(`question ${id} is already answered`);
  const asker = listBoards().find((b) => b.route === currentRoute(ask.from.route))
    || fail(`/${ask.from.route}, which asked question ${id}, is no longer in the hub's manifest`);
  await deliverAnswer(asker, { id, key: ask.from.key, question: ask.text, text: words, from: { route: path.basename(site), title: (await boardConfig(site)).title } });
  await appendEvent(boardTarget(site), 'board-ask-answered', { id, text: words });
  return { route: ask.from.route, lines: [] };
}
// On the asking board: the answer on the card it was asked from, named for the answering board, and the board-answer
// event.
async function deliverAnswer(asker, { id, key, question, text: words, from }) {
  if (key) await appendMessage(asker.dir, key, { text: words, who: from.route, via: 'board' });
  await appendEvent(asker, 'board-answer', { id, from, ...(key ? { key } : {}), question, text: words });
}

// This hub's boards. → {lines}: "<route>: <title>" for each.
export async function listAllBoards() {
  return { lines: listBoards().map((b) => `${b.route}: ${b.title}`) };
}

// → {lines}: each question asked, then its answer, or whether the other board's orchestrator is listening
// for it. With wait it blocks until none waits, for timeout minutes at most, polling every ms.
export async function listBoardAsks(site, { wait = false, timeout = 9, every = 2000, now = Date.now } = {}) {
  needSite(site);
  const minutes = Number(timeout);
  if (!(minutes > 0)) fail('--timeout takes minutes, a number above 0');
  const deadline = now() + minutes * 60_000;
  for (;;) {
    const asks = await readLog(boardAsksFile(site));
    if (!asks.length) return { lines: ['no asks yet'] };
    const answers = new Map((await readEvents(site)).filter((e) => e.kind === 'board-answer').map((e) => [e.data?.id, e.data?.text]));
    const boards = listBoards();
    const state = async (a) => {
      if (answers.has(a.id)) return `answered: ${answers.get(a.id)}`;
      const board = boards.find((b) => b.route === currentRoute(a.to));
      return board && await isListening(board) ? `waiting on /${a.to}'s orchestrator` : `queued: /${a.to}'s orchestrator isn't listening`;
    };
    const lines = [];
    for (const a of asks) lines.push(`${a.id} ${named(a.to)}: ${a.text}`, `  ${await state(a)}`);
    const waiting = asks.filter((a) => !answers.has(a.id));
    if (!wait || !waiting.length) return { lines };
    if (now() >= deadline) fail(`${waiting.map((a) => a.id).join(', ')} still waiting on ${[...new Set(waiting.map((a) => named(a.to)))].join(', ')} after ${minutes} minutes; run asks --wait again`);
    // poll: board-asks-wait
    await pollPause(every);
  }
}
