// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// What a card says of its readers (domain.mjs): the rows of those running beside its work, and what the orchestrator owes
// before a read (its brief) and after it (the report's findings), and the reader it may send for a task it just sorted.
import { READER, beside, kindNow } from './agent-kinds.mjs';
import { orchestratorLine } from './orchestrator-words.mjs';

// The readers running beside the card's work as its rows read them, oldest first: [{since, skill?}], skill the owner's
// that one runs.
export const readersOf = (agents) => agents.filter((a) => kindNow(a.kind) === READER && beside(a) && a.started && !a.done)
  .map((a) => ({ since: a.started, ...(a.skill ? { skill: a.skill } : {}) }));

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
/** @param {{key: string, fromAsk?: string|null}} card */
export const investigateNext = ({ key, fromAsk }) => `Investigate ${key}: write its notes (item notes), then ${fromAsk ? 'reply' : `answer in its thread (thread ${key} --text, with --implement when only Start is left)`}; a build or fix reply opens with how you'd solve it. ${CAUSE_FIRST} If reading would help you take it in (how to solve it, why it happens, whether it's already covered, its size, a split, what it touches), you may first send a reader (item_brief ${key} --kind ${READER}, --model sonnet suggested); none when what you know is enough.`;

// docs/adr/2026-11-21-1530-a-report-card-ends-on-its-report-and-the-owners-done.md
const REPORT_ENDS = (key) => `A task whose work is the read builds nothing: ask one question per finding worth fixing (File as a task or Skip), file each pick as its own task, and end on thread ${key} --close, never --implement`;
// docs/adr/2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md
// The owner asked for a skill's report and reads it themselves.
const skillNext = ({ name, report }) => (report
  ? `Read ${name}'s report, data/run-notes/${report}, which the owner ran and reads in the thread: fix or file each clear finding, fold what matters into the notes and ask the owner about the rest, or say in one line that nothing in it needs doing; don't repeat what it says`
  : `${name} ended without its report: take what it asked the owner from the task's questions, else read its log, then say in the thread what became of it`);
// The step a reader's ended run {name, skill?, report, drew} owes the orchestrator, report its file (thread-posts.mjs
// postReport), drew that it placed the page its brief asked for, and skill the owner's skill it ran.
const readNext = (it, { name, skill, report, drew }) => (skill ? skillNext({ name, report }) : drew
  ? `Look at the page the ${name} placed in the thread: fix what is wrong in it, then say in the thread in a line or two what it shows`
  : report
  ? `Read the ${name}'s report, data/run-notes/${report}: fold what matters into the notes, answer in the thread in a few lines, fix or file each clear finding, and ask the owner about the rest. ${REPORT_ENDS(it.key)}`
  : `The ${name} ended without its report: read its log, then brief it again or decline it in a thread line`);
const stepAfter = (it, run) => (run.kind === READER ? readNext(it, run)
  : `Reply to ${run.name}'s output: read its lines and notes log in the thread, then answer it in the thread, brief the next agent, or decline it in a thread line`);
// The wait of the card's ended planner runs, oldest first, or null for none. One answer ends the wait of every run that
// ended before it (thread.mjs runWaits), so it names each one's step.
export const runWait = (it, runs) => (runs.length ? { kind: 'run', since: runs.at(-1).at, next: runs.map((run) => stepAfter(it, run)).join('. Then: ') } : null);
