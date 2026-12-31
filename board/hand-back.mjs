// [Whatever an agent hands back ends the request it answers](../docs/adr/2026-12-26-1030-whatever-an-agent-hands-back-ends-the-request-it-answers.md)
// What an agent hands back, and the owner's requests it ends. A run's brief stores its requests (todo-phase.mjs
// requestsOf). Each thread line goes through handBack (cards.mjs appendThreadLine), and one that hands something back
// ends its run's request: the question the owner tapped on resolves, naming what came and linking it.
import { actorNow } from './actor.mjs';
import { ANSWER, REPORT, VISUAL } from './agent-kinds.mjs';
import { readThreadLog, threadFile } from './cards.mjs';
import { readItem } from './done-archive.mjs';
import { HUB } from './hub-lines.mjs';
import { REQUEST_KIND } from './planner-requests.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';
import { cardQuestions, clearWaitedNext, resolveAsked } from './questions.mjs';
import { builderFile, builderFiles, readRecord } from './runs.mjs';
import { requestsOf } from './todo-phase.mjs';
import { showing } from './visual-answers.mjs';

/** @typedef {import('./stored.d.ts').BriefRequest} BriefRequest */
/** @typedef {import('./stored.d.ts').ItemBrief} ItemBrief */

// The thread lines that hand something back, whatever the agent's kind: questions, a prototype shown, a page, a report,
// and a past reader's written answer.
const HAND_BACKS = ['questions-added', PROTOTYPE_LINE, VISUAL, REPORT, ANSWER];
export const handsBack = (line) => HAND_BACKS.includes(line.kind === HUB ? line.line : line.kind);

// Whether request r is the one question q (a questions.mjs view) waits on. One from before events were stored names the
// question alone.
const waitsOn = (q, r) => q.state === 'requested' && r.question === q.id && (!r.event || r.event === q.request.id);

// Writes line on card key's thread with write (visual-answers.mjs showing), then ends the request its run answers.
/** @param {string} site @param {string} key @param {any} line @param {(answers: {visual_requests?: string[]}) => Promise<unknown>} write */
export async function handBack(site, key, line, write) {
  await showing(site, key, line, write);
  const { run } = actorNow();
  if (!handsBack(line) || run?.key !== key) return;
  const record = await readRecord(await builderFile(site, key, undefined, run.agent));
  await endRequests(site, key, record?.brief, [line]);
}

// What the run of record, agent on card key, handed back: its lines, oldest first.
/** @param {string} site @param {string} key @param {{started: string}} record @param {string} [agent] */
export const handedBack = async (site, key, { started }, agent = 'main') => (await readThreadLog(threadFile(site, key)))
  .filter((m) => handsBack(m) && String(m.ts) >= started && m.actor?.run?.key === key && m.actor.run.agent === agent);

// What line brought, in words. asked is the card's questions, by which a prototype's round is named.
export function broughtBy(line, asked) {
  if (line.kind === PROTOTYPE_LINE) return `the prototype "${line.text}"`;
  if (line.kind === VISUAL) return `the page "${line.text}"`;
  if (line.kind === REPORT) return 'a report';
  if (line.kind === ANSWER) return 'a written answer';
  const round = asked.find((q) => q.round_of && line.questions.includes(q.id));
  if (round) return `prototype round ${round.round}`;
  return `${line.questions.length} question${line.questions.length === 1 ? '' : 's'}`;
}

// Ends the requests of a run's brief with lines, what it handed back. Of several still open, a question names the one it
// is the next round of (round_of); any other line doesn't say which it answers, so the rest end once the run is done.
/** @param {string} site @param {string} key @param {ItemBrief | undefined} brief @param {any[]} lines @param {{done?: boolean}} [run] */
export async function endRequests(site, key, brief, lines, { done = false } = {}) {
  const requests = requestsOf(brief);
  if (!requests.length) return;
  const { asked } = await cardQuestions(site, key);
  const added = lines.flatMap((line) => line.questions ?? []);
  const named = asked.filter((q) => added.includes(q.id)).map((q) => q.round_of);
  const ended = (now) => {
    const open = now.filter((q) => q.topic === `item:${key}` && requests.some((r) => waitsOn(q, r))).map((q) => q.id);
    if (done || open.length < 2) return open;
    return open.filter((id) => named.includes(id));
  };
  const ids = await resolveAsked(site, ended, `Answered with ${lines.map((line) => broughtBy(line, asked)).join(' and ')}`, { resolved_link: lines.at(-1).link });
  if (ids.length) await clearWaitedNext(site, `item:${key}`);
}

// The owner's requests of kind on card key's questions that no brief on the card and no open run holds, which its next
// brief of that kind takes.
/** @param {string} site @param {string} key @param {string} kind @returns {Promise<BriefRequest[]>} */
export async function untakenRequests(site, key, kind) {
  const { source, item } = await readItem(site, key);
  const records = await Promise.all((await builderFiles(source.dir, item.id)).map((file) => readRecord(file)));
  const held = [...records.filter((r) => r?.started && (!r.done || r.pause)).map((r) => r.brief), ...(item.briefs ?? [])].flatMap((brief) => requestsOf(brief));
  return (await cardQuestions(site, key)).asked
    .filter((q) => q.state === 'requested' && q.request.kind === REQUEST_KIND[kind] && !held.some((r) => waitsOn(q, r)))
    .map((q) => ({ event: q.request.id, question: q.id }));
}
