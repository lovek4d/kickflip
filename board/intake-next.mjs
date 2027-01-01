// The words of the orchestrator's wait on a card still unsorted (domain.mjs intakeWaits): how to triage it and what next.
import { READER } from './agent-kinds.mjs';
import { NOT_THE_OWNER, askedBy } from './ask-from.mjs';
import { REPLACES, namedList } from './likeness.mjs';
import { LINE_WORDS } from './line-length.mjs';
import { CAUSE_FIRST } from './reader-waits.mjs';
import { STAGING_CHECKS } from './staging-next.mjs';

const TRIAGE_LINKS = '[--relate <keys>] [--parent <key>] [--blocked-by <keys>] [--ticket <id>]';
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

const FROM = ', from what you know of the board, reading no code';

// A Start's or a schedule's intake, whose short form still says it stages: that the owner started it changes the triage.
function stagedIntake(key, e) {
  const fields = ` --title "<type>(<scope>): <summary>" ${TRIAGE_SUMMARY} ${TRIAGE_LINKS}`;
  const judge = ` Then judge it as any staged task: item notes, then the checks a staged task gets (${STAGING_CHECKS}), then item set ${key} --phase ready --text "<what you checked>" at any size, or --phase discussing --text "<why>", then a grill's or prototype's brief (item_brief). ${CAUSE_FIRST}`;
  const from = e.data?.asked?.by === 'schedule' ? `${askedBy(e.data.asked)} filed it to build on its cadence` : 'the owner tapped Start';
  return { next: `Triage the new task first${FROM}: ${from}, so item triage ${key}${fields} stages it, taking no --phase. ${KICKFLIP_TASK}${judge}`, how: [FROM, fields, ` ${KICKFLIP_TASK}`, judge] };
}
function askIntake(key, e) {
  const triage = `${FROM}: ${TRIAGE(key)}`;
  const then = ` Then investigate: item notes, questions, a reply ${key}.`;
  const claim = filedByAgent(e) ? [` ${UNCHECKED_CLAIM(key)}`] : [];
  const who = e.data?.asked ? `${askedBy(e.data.asked)} asked, ${NOT_THE_OWNER}` : 'first';
  return { next: `Triage the new task ${who}${triage}. ${KICKFLIP_TASK}${then}${claim.join('')}`, how: [triage, ` ${KICKFLIP_TASK}`, then, ...claim] };
}
function addedIntake(key) {
  const triage = `, from what you know of the board: ${TRIAGE(key)}`;
  const then = ' Then investigate: item notes.';
  return { next: `Triage the task an agent added${triage}. ${KICKFLIP_TASK}${then}`, how: [triage, ` ${KICKFLIP_TASK}`, then] };
}

// The intake wait's {next, how} for card key, from the event e that opened it: how, the parts of next that other waits
// share (../bin/standing-words.mjs). related, the tasks likely related to it, and tags, the line on the board's tags, end
// it.
/** @param {string} key @param {any} e @param {{goAhead?: any, related: {key: string, title: string}[], tags: string}} card @returns {{next: string, how?: string[]}} */
export function intakeStep(key, e, { goAhead, related, tags }) {
  if (e.data?.asked?.by === 'triage') return { next: TRIAGE_TASK_NEXT(key, e) };
  const { next, how } = e.kind === 'card-added' ? addedIntake(key) : goAhead ? stagedIntake(key, e) : askIntake(key, e);
  const fold = ` ${REPLACES(key)}`;
  const like = related.length ? ` Likely related (check them, don't hunt): ${namedList(related)}.${fold}` : '';
  return { next: `${ROUTED(e)}${next}${like}${tags}`, how: [...how, ...(like && [fold])] };
}
