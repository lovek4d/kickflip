// The Nexts that have the orchestrator write to a task's builder, or wait on one, each command with its message's
// one-line summary.
import { SUMMARY_FLAG } from './line-length.mjs';

export const resumeWith = (key, what) => `builder resume ${key} --text "<${what}>" ${SUMMARY_FLAG}`;
export const relayTo = (key) => `builder resume ${key} --quote <its event id> ${SUMMARY_FLAG}`;
// The reply wait's Next: on a card In Progress with a builder, the owner's words reach it only through the orchestrator
// (docs/adr/2026-11-24-2140-owner-words-reach-a-builder-only-through-the-orchestrator.md).
export function replyNext(it) {
  const next = "Act on the owner's reply: answer it in the thread, or act and let the action's line answer it";
  if (it.lane === 'progress' && it.builder) return `${next}. Its builder never sees the owner's words: relay what belongs in the build with ${relayTo(it.key)}, or answer it`;
  return next;
}
// docs/adr/2026-11-18-2000-builder-start-takes-up-a-launch.md: the board restarts the card's builder in place itself,
// but not a reopened card's, which it counts as finished (domain.mjs launchesDue).
export const UNOWNED_NEXT = ({ key, reopened }) => (reopened
  ? `Nothing builds it, and the board restarts no builder on a reopened task: ${resumeWith(key, 'what to carry on with')}, or set its Next`
  : `Nothing builds it, and the board restarts its builder in place within minutes; if it hasn't, read why in audit ${key}, fix what refused it, or set its Next`);
export const UNBLOCKED_RESTART = (key) => `Its block ended and its builder isn't running: restart the build with ${resumeWith(key, 'what to carry on with')}, or set its Next; a thread line ends the wait`;
// docs/adr/2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md
const CALLS_HOW = (key) => `read each with builder calls ${key} against the task's notes, the owner's words and the other tasks; answer a Question: call they settle, or send back a build you won't verify, with ${resumeWith(key, 'what to change')}; put a call they don't settle, or one that conflicts with the owner's words, to the owner as a question on the task ("ask": "<ask>" in it for a deferred ask); file each "Found:" call as a task (item add), the task it came from closed or not; a rebase run that hands back is yours to try once before the owner; a step only the owner can do once the code lands goes on the task with item set ${key} --owner-step "<the step>" [--check "<check>"]; then builder verified ${key} --note "<what you checked>"; never redo it yourself or with an Agent`;
// The next step of the wait on a hand-back's calls, next the card's own Next, and its lead: the words that stand for it
// once the orchestrator was told it whole (../bin/standing-words.mjs).
export const callsStep = (key, next) => {
  const lead = next || "Verify the builder's judgment calls";
  return { lead, next: `${lead}: ${CALLS_HOW(key)}` };
};
// ask: the builder's open ask, {id, text}.
export const askNext = (key, { id, text }) => `Answer the builder's ask: ${text}: builder answer ${key} ${id} --text "<answer>" ${SUMMARY_FLAG} from the task's notes, thread and the owner's words, or builder defer ${key} ${id} --text "<what to carry on with>" ${SUMMARY_FLAG} when you aren't confident or the owner's opinion is wanted; never ask the owner mid-build`;
