// [Linear shows a task's messages, questions and prototypes, each as a comment of its own](../docs/adr/2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md)
// What of a task's thread its Linear issue shows (tickets/linear-mirror.mjs): the messages to the owner and theirs, the
// questions, prototypes and pages, and each reader's report. Which line is what comes from its stored fields alone.
import { createHash } from 'node:crypto';
import { fillRefs } from '../shared/refs.mjs';
import { ANSWER, REPORT, VISUAL } from './agent-kinds.mjs';
import { VISUAL_PAGE } from './checks.mjs';
import { readEvents } from './files.mjs';
import { isMessage } from './page-enums.mjs';
import { PROTOTYPE_LINE } from './prototype-rounds.mjs';
import { pageTopic } from './prototypes.mjs';
import { topicQuestionsAll } from './questions.mjs';
import { storedThreads } from './snapshot.mjs';

/**
 * What a line shows as a comment. by: who speaks, null for the owner. A message or a report has its text, and a
 * message may link a page; a page has its title and link, and a prototype's its topic too; questions are the ids of the
 * ones asked, and answers those the owner's message answers. event is the owner's message's own; to, the event a reply
 * answers.
 * @typedef {{by: string | null, text?: string, report?: boolean, title?: string, link?: string, topic?: string, questions?: string[], answers?: string[], event?: string, to?: string}} Said
 */
/** @typedef {{id: string, ts: string, said: Said | null}} Line one thread line, said null when the issue doesn't show it */

const ORCHESTRATOR = 'Orchestrator';
// The ways the owner's own words reach a thread on the board: typed there, sent as answers, or as the ask it began with.
const ON_THE_BOARD = ['site', 'questions', 'ask'];
// The lines of a thread that are records of its agents' runs, not lines anyone wrote.
const RECORDS = ['agent', 'calls'];
const idOf = (...parts) => createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

// Who an agent's or the orchestrator's line is from: a run by its name, anything else the orchestrator.
const speakerOf = ({ kind, who, byRun, actedBy }) => {
  if ([ANSWER, REPORT].includes(kind)) return who;
  if (kind === 'builder-summary') return 'Builder';
  return byRun ? actedBy[0].toUpperCase() + actedBy.slice(1) : ORCHESTRATOR;
};
const localPage = (link) => (link && VISUAL_PAGE.test(link.replace(/[?#].*$/, '')) ? link : undefined);

// What thread message m shows, or null.
/** @returns {Said | null} */
function saidIn(m, questionOf) {
  if (m.questions && m.line === 'questions-added') return { by: ORCHESTRATOR, questions: m.questions };
  const text = fillRefs(m.text ?? '', m.refs).trim();
  if (m.kind === PROTOTYPE_LINE) return { by: speakerOf(m), title: text, link: m.link, topic: pageTopic(m.link) };
  if (m.kind === VISUAL) return { by: speakerOf(m), title: text, link: m.link };
  if (m.kind === REPORT) return { by: speakerOf(m), text: (m.report ?? text).trim(), report: Boolean(m.report) };
  if (!isMessage(m) || !text) return null;
  if (m.who === 'love' && !m.by && ON_THE_BOARD.includes(m.via)) {
    const answers = (m.answers ?? [m]).map((a) => questionOf.get(a.eventId)).filter(Boolean);
    return { by: null, text, event: m.eventId, ...(answers.length ? { answers } : {}) };
  }
  // What came from outside the board, another board's or session's words included, is no message of this task's to its owner.
  const theirs = m.kind === 'ask' || (m.via && m.via !== 'site') || (m.who !== 'claude' && m.kind !== ANSWER && m.kind !== 'builder-summary');
  return theirs ? null : { by: speakerOf(m), text, link: localPage(m.link) };
}

// The lines of the threads of keys, each a task's, by key and oldest first, the questions of every task by id, the
// question each answer event answers, and the first Linear comment of the thread each message from Linear was written in,
// by its event.
// → {threads: Map<key, Line[]>, questions: Map<id, ownerQuestion's>, answered: Map<event id, question id>,
// linearThreads: Map<event id, comment id>}
/** @param {string} site @param {string[]} keys */
export async function mirrorLines(site, keys) {
  const [stored, { asked }, events] = [await storedThreads(site, keys), await topicQuestionsAll(site), await readEvents(site)];
  const questionOf = new Map(events.filter((e) => e.kind === 'owner-answer').map((e) => [e.id, e.data.id]));
  const threads = new Map([...stored].map(([key, thread]) => [key, thread.filter((m) => !RECORDS.includes(m.kind)).flatMap((m) => {
    const replies = (m.answers ?? [m]).flatMap((a) => (a.replies || []).filter((r) => r.md).map((r) => (
      { id: idOf(r.at, a.eventId), ts: r.at, said: { by: ORCHESTRATOR, text: r.md.trim(), to: a.eventId } })));
    return [{ id: m.eventId ?? idOf(m.ts, m.who, m.text, m.questions), ts: String(m.ts), said: saidIn(m, questionOf) }, ...replies];
  }).sort((a, b) => a.ts.localeCompare(b.ts))]));
  return { threads, questions: new Map(asked.map((q) => [q.id, q])), answered: questionOf,
    linearThreads: new Map(events.filter((e) => e.data?.linear?.comment).map((e) => [e.id, e.data.linear.comment])) };
}
