// The words of the orchestrator's wait on a card still unsorted (domain.mjs intakeWaits): how to triage it and what next.
import { READER } from './agent-kinds.mjs';
import { NOT_THE_OWNER, askedBy } from './ask-from.mjs';
import { LINE_WORDS } from './line-length.mjs';
import { CAUSE_FIRST } from './reader-waits.mjs';
import { STAGING_CHECKS } from './staging-next.mjs';

const TRIAGE_LINKS = '[--relate <keys>] [--parent <key> [--split]] [--blocked-by <keys>] [--ticket <id>]';
const TRIAGE_SUMMARY = '--summary "<your understanding of the task>"';
const TRIAGE = (key) => `item triage ${key} --title "<type>(<scope>): <summary>" --phase discussing ${TRIAGE_SUMMARY} ${TRIAGE_LINKS}, or --fold-into <task> for a duplicate`;
// [One stored mark keeps a task off the tracker](../docs/adr/2026-12-25-1340-one-stored-mark-keeps-a-task-off-the-tracker.md)
const KICKFLIP_TASK = "On a board whose repo isn't kickflip's own, a task about kickflip itself (its scripts, settings, rules or how agents work there), titled with the scope kickflip, takes --no-ticket.";
// docs/adr/2026-11-23-1800-a-task-resting-on-an-unchecked-claim-starts-a-reviewer-unasked.md: the default next step for a
// task a builder or planner filed.
const UNCHECKED_CLAIM = (key) => `If it rests on a claim nobody has checked (a number from a log line, a premise taken as fact), the next step is a reader brief (item_brief ${key} --kind ${READER}), before any plan or reply that rests on it.`;
const filedByAgent = (e) => ['builder', 'planner'].includes(e.data?.asked?.by);
// docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md
const ROUTED = (e) => (e.data?.routed?.id ? `The hub's Router filed it here: when it isn't this board's, don't triage it; pass it on with ask move ${e.id} --next "<why, ${LINE_WORDS}>". ` : '');
// docs/adr/2026-12-16-1333-every-question-sits-on-a-task.md: the overnight triage's own task is sorted as it is titled.
const TRIAGE_TASK_NEXT = (key, e) => `The overnight triage of ${e.data.asked.date} filed this as its task: item triage ${key} --title "${e.data.text}" --phase discussing ${TRIAGE_SUMMARY}, then run the overnight triage, its questions on ${key}.`;

// Per intake event kind, the wait's Next for card key; hints are the likely related tasks and the board's tags.
export const INTAKE_NEXT = {
  ask: (key, hints, e, goAhead) => e.data?.asked?.by === 'triage' ? TRIAGE_TASK_NEXT(key, e) : ROUTED(e) + (goAhead
    ? `Triage the new task first, from what you know of the board, reading no code: ${e.data?.asked?.by === 'schedule' ? `${askedBy(e.data.asked)} filed it to build on its cadence` : 'the owner tapped Start'}, so item triage ${key} --title "<type>(<scope>): <summary>" ${TRIAGE_SUMMARY} ${TRIAGE_LINKS} stages it, taking no --phase. ${KICKFLIP_TASK} Then judge it as any staged task: item notes, then the checks a staged task gets (${STAGING_CHECKS}), then item set ${key} --phase ready --text "<what you checked>" at any size, or --phase discussing with a thread line saying why, then a grill's or prototype's brief (item_brief). ${CAUSE_FIRST}${hints}`
    : `Triage the new task ${e.data?.asked ? `${askedBy(e.data.asked)} asked, ${NOT_THE_OWNER},` : 'first,'} from what you know of the board, reading no code: ${TRIAGE(key)}. ${KICKFLIP_TASK} Then investigate: item notes, questions, a reply ${key}.${filedByAgent(e) ? ` ${UNCHECKED_CLAIM(key)}` : ''}${hints}`),
  'card-added': (key, hints) => `Triage the task an agent added, from what you know of the board: ${TRIAGE(key)}. ${KICKFLIP_TASK} Then investigate: item notes.${hints}`,
};
