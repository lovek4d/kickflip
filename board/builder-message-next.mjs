// The Nexts that have the orchestrator write to a task's builder, each command with its message's one-line summary.
import { SUMMARY_FLAG } from './line-length.mjs';

export const resumeWith = (key, what) => `builder resume ${key} --text "<${what}>" ${SUMMARY_FLAG}`;
export const relayTo = (key) => `builder resume ${key} --quote <its event id> ${SUMMARY_FLAG}`;
export const UNBLOCKED_RESTART = (key) => `Its block ended and its builder isn't running: restart the build with ${resumeWith(key, 'what to carry on with')}, or set its Next; a thread line ends the wait`;
// ask: the builder's open ask, {id, text}.
export const askNext = (key, { id, text }) => `Answer the builder's ask: ${text}: builder answer ${key} ${id} --text "<answer>" ${SUMMARY_FLAG} from the task's notes, thread and the owner's words, or builder defer ${key} ${id} --text "<what to carry on with>" ${SUMMARY_FLAG} when you aren't confident or the owner's opinion is wanted; never ask the owner mid-build`;
