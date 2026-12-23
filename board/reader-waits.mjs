// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// What a card says of its reader (domain.mjs): the row of one running beside its work, and what the orchestrator owes
// before a read (its brief) and after it (the report's findings), and the reader it may send for a task it just sorted.
import { agentName } from './agent-names.mjs';
import { READER, beside, kindNow } from './agent-kinds.mjs';

// The reader running beside the card's work as its row reads it, {since}, or null while none runs.
export function readerOf(agents) {
  const running = agents.filter((a) => kindNow(a.kind) === READER && beside(a) && a.started && !a.done).at(-1);
  return running ? { since: running.started } : null;
}

export const READER_JOB = '; say the job, a question to answer or faults to find in the plan or the diff, and name any skills to run with --skills';

// docs/adr/2026-12-23-0132-a-reader-is-optional-for-a-new-task-and-a-build-reply-opens-with-its-solution.md
export const investigateNext = (key) => `Investigate ${key}: write its notes (item notes), then reply; a build or fix reply opens with how you'd solve it. If reading would help you take it in (how to solve it, why it happens, whether it's already covered, its size, a split, what it touches), you may first send a reader (item_brief ${key} --kind ${READER}, --model sonnet suggested); none when what you know is enough.`;

// docs/adr/2026-11-21-1530-a-report-card-ends-on-its-report-and-the-owners-done.md
const REPORT_ENDS = (key) => `A task whose work is the read builds nothing: ask one question per finding worth fixing (File as a task or Skip), file each pick as its own task, and end on thread ${key} --close, never --implement`;
// The step a reader's ended run {name, report} owes the orchestrator, report its file (thread-posts.mjs postReport).
export const readNext = (it, { name, report }) => (report
  ? `Read the ${name}'s report, data/run-notes/${report}: fold what matters into the notes, answer in the thread in a few lines, fix or file each clear finding, and ask the owner about the rest. ${REPORT_ENDS(it.key)}`
  : `The ${name} ended without its report: read its log, then brief it again or decline it in a thread line`);

// The step the report of the newest agent to end on a card owes, or null when that agent posted none.
export function lastReadNext(it) {
  const newest = it.agents.filter((a) => a.done).sort((a, b) => (a.done < b.done ? -1 : 1)).at(-1);
  return newest?.report ? readNext(it, { name: agentName(newest), report: newest.report }) : null;
}
