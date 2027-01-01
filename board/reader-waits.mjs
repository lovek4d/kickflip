// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// What the orchestrator owes before a read (its brief) and after it (the report's findings), and the reader it may send
// for a task it just sorted.
import { READER, VISUAL } from './agent-kinds.mjs';
import { agentName } from './agent-names.mjs';
import { orchestratorLine } from './orchestrator-words.mjs';

export const READER_JOB = '; say the job, a question to answer or faults to find in the plan or the diff, and name any skills to run with --skills';

// Said wherever Start comes up, in these words, the orchestrators' skill's line on it included.
// docs/adr/2026-12-25-0250-a-filed-task-is-investigated-before-its-start-is-offered.md
export const CAUSE_FIRST = "Where something goes wrong and why isn't confirmed, send a reader first: a reader finds out why, and Start is for writing code.";

// Since when item, with its thread's lines, has owed its investigation, or null. The line of an ask item triage folded
// into it is no reply. A task triaged into staging owes its staging wait instead
// (docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md).
// docs/adr/2026-11-15-1030-a-triaged-task-owes-an-investigate-wait-until-its-notes-are-written.md
/** @param {{triaged?: {at: string, phase: string, investigated_at?: string}, phase?: string}} item @param {any[]} thread */
export function investigationOwed({ triaged, phase }, thread) {
  const answered = () => thread.some((m) => String(m.ts) > triaged.at && orchestratorLine(m) && !m.kind && !m.command && !m.line && !m.triaged);
  return triaged && !triaged.investigated_at && triaged.phase === phase && phase !== 'staging' && !answered() ? triaged.at : null;
}

// docs/adr/2026-12-23-0132-a-reader-is-optional-for-a-new-task-and-a-build-reply-opens-with-its-solution.md
// fromAsk: the ask the task came from, which reply takes; any other task is answered with thread.
// how: the part every investigation shares, left out once the orchestrator was told it (../bin/standing-words.mjs).
/** @param {{key: string, fromAsk?: string|null}} card */
export function investigateStep({ key, fromAsk }) {
  const how = `; a build or fix reply opens with how you'd solve it. ${CAUSE_FIRST} If reading would help you take it in (how to solve it, why it happens, whether it's already covered, its size, what it touches), you may first send a reader (item_brief ${key} --kind ${READER}, --model sonnet suggested); none when what you know is enough.`;
  return { next: `Investigate ${key}: write its notes (item notes), then ${fromAsk ? 'reply' : `answer in its thread (thread ${key} --text, with --implement when only Start is left)`}${how}`, how: [how] };
}

// docs/adr/2026-11-21-1530-a-report-card-ends-on-its-report-and-the-owners-done.md
const REPORT_HOW = (key) => `: fold what matters into the notes, answer in the thread in a few lines, fix or file each clear finding, and ask the owner about the rest. A task whose work is the read builds nothing: ask one question per finding worth fixing (File as a task or Skip), file each pick unless an unstarted task about the same thing takes it, and end on thread ${key} --close, never --implement`;
// docs/adr/2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md
const pagesWord = (pages) => (pages.length > 1 ? 'pages' : 'page');
// The owner asked for what a skill hands back and reads it themselves.
// docs/adr/2026-12-31-1512-a-skill-that-makes-a-page-hands-it-back-as-a-visual.md
const skillNext = ({ name, report, pages }) => {
  const handed = [...(report ? [`report, data/run-notes/${report}`] : []), ...(pages.length ? [`${pagesWord(pages)}, ${pages.join(', ')}`] : [])];
  return handed.length
    ? `Read ${name}'s ${handed.join(', and its ')}, which the owner ran and reads in the thread: fix or file each clear finding, fold what matters into the notes and ask the owner about the rest, or say in one line that nothing in it needs doing; don't repeat what it says`
    : `${name} ended without its report: take what it asked the owner from the task's questions, else read its log, then say in the thread what became of it`;
};
// The step a reader's ended run, as endedRuns gives it, owes the orchestrator. A page it placed is its report where its
// brief asked for one, or it posted none.
const readNext = (it, { name, skill, report, page, pages }) => (skill ? skillNext({ name, report, pages }) : pages.length && (page || !report)
  ? `Look at the ${pagesWord(pages)} the ${name} placed in the thread, ${pages.join(', ')}: fix what is wrong in it, then say in the thread in a line or two what it shows`
  : report
  ? `Read the ${name}'s report, data/run-notes/${report}${REPORT_HOW(it.key)}`
  : `The ${name} ended without its report: read its log, then brief it again or decline it in a thread line`);
// What runWait says of each planner run in ended, the ones that wait on the orchestrator, oldest first. lines: their
// card's thread. report: the run's report file (thread-posts.mjs postReport); page: its brief asked for a page; pages:
// the files under the site of those it placed that none of its later ones replaced; skill: the owner's skill it ran.
export const endedRuns = (ended, lines) => ended.map((a) => {
  const placed = lines.filter((m) => m.kind === VISUAL && m.actor?.run?.agent === a.name && String(m.ts) >= a.started);
  const pages = placed.filter((m) => !placed.some((later) => later.replaces === m.link)).map((m) => `public/${m.link}`);
  return { at: String(a.done), kind: a.kind, name: agentName(a), skill: a.skill, report: a.report, page: a.page, pages };
}).sort((a, b) => a.at.localeCompare(b.at));
const stepAfter = (it, run) => (run.kind === READER ? readNext(it, run)
  : `Reply to ${run.name}'s output: read its lines and notes log in the thread, then answer it in the thread, brief the next agent, or decline it in a thread line`);
// The wait of the card's ended planner runs, oldest first, or null for none. One answer ends the wait of every run that
// ended before it (thread.mjs runWaits), so it names each one's step. how: what a report's steps share
// (../bin/standing-words.mjs), on a wait that has it.
export function runWait(it, runs) {
  if (!runs.length) return null;
  const next = runs.map((run) => stepAfter(it, run)).join('. Then: ');
  const how = REPORT_HOW(it.key);
  return { kind: 'run', since: runs.at(-1).at, next, ...(next.includes(how) && { how: [how] }) };
}
