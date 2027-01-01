// What a pause leaves of an agent's start: the refusal of one it holds, and a run it stopped.
import { BoardError } from './checks.mjs';
import { limitStop, pauseReasonFor } from '../shared/usage-gate.mjs';

// The refusal of a start of kind that gate holds. hold says so, which a Todo card's pull waits out (runs.mjs
// leaveReady).
export const holdError = (gate, kind) => Object.assign(new BoardError(pauseReasonFor(gate, kind)), { hold: 'paused' });

// Whether the lander or rebase run of entry (landers.json, rebases.json), whose process has gone, was stopped by a usage
// limit Keep going leaves (shared/usage-gate.mjs limitStop): nothing failed, so it spends no relaunch.
export const stoppedByLimit = (entry) => Boolean(entry.limited || limitStop(entry.log));
