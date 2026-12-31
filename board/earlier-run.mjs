// [A due launch is the board's until it fails, and the failure is stored](../docs/adr/2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md)
// A build's earlier run whose process outlived its hand-back, as one does while something it left in the background
// runs. It holds the build's launch claim, so the build can't resume until it is gone.
import fs from 'node:fs';
import path from 'node:path';
import { cardName } from './cards.mjs';
import { editRecord } from './edit-item.mjs';
import { launchedAgents } from './headless.mjs';
import { handBacks, runningLand } from './land-marker.mjs';
import { startsBy } from './runs.mjs';
import { lastMatch, logsDir } from '../shared/run-log.mjs';
import { startedBy, stopAll } from '../shared/process-tree.mjs';

// How long after its hand-back and its log's last line a run has to exit by itself.
const EXITS_WITHIN = 60_000;

// The pid of the closed build record's run while its process lives, null when it has none, or undefined when ps gave no
// answer, so it may live.
/** @param {import('./stored.d.ts').RunRecord | null} record @param {any} [runner] */
export async function earlierRun(record, runner = {}) {
  if (!record?.done || !record.session?.pid) return null;
  const { pid, at = null } = record.session;
  const launched = await launchedAgents([{ pid, at }], { starts: startsBy(runner) });
  return launched ? launched[0]?.pid ?? null : undefined;
}

// When the closed record's run finished, in ms: the later of its hand-back and its log's last write, when that log ends
// on its result. null while it still writes, or for a kind whose log has no result event (Codex).
/** @param {import('./stored.d.ts').RunRecord} record */
function finishedAt({ done, session }) {
  const log = path.join(logsDir(), session?.log ?? '');
  if (lastMatch(log, '{', (e) => ({ type: e?.type }))?.type !== 'result') return null;
  return Math.max(Date.parse(String(done)),fs.statSync(log).mtimeMs);
}

// Before the build marked rerun at file resumes, or a new one takes the closed one's place (resume.mjs): its earlier
// run, if its process lives, is stopped with everything it started, at once when it handed back, which finishes it, else
// once it has been finished for EXITS_WITHIN. One still writing without a hand-back, or one that a land or hand-back of
// the card's runs under, is left, and the mark names it (waits_on), which the wait on a resume that lasts says
// (board-steps.mjs).
// → whether it may still run, so nothing starts in its place
/** @param {string} site @param {string} key @param {{file: string, record: import('./stored.d.ts').RunRecord}} build @param {any} io */
export async function endEarlierRun(site, key, { file, record }, io) {
  const pid = await earlierRun(record);
  if (pid === null) return false;
  if (pid === undefined) return true;
  const log = (result, reason, more = {}) => io.log({ call: 'end-run', key, result, reason, inputs: { pid, ...more } });
  const finished = finishedAt(record);
  if (record.handed_back || (finished !== null && Date.now() - finished >= EXITS_WITHIN)) {
    const card = await cardName(site, key);
    const finishes = new Set([runningLand(card)?.pid, ...(await handBacks(card)).map((h) => h.pid)]);
    try {
      if (!(await startedBy([pid])).some((p) => finishes.has(p.pid))) {
        const stopped = await stopAll([pid]);
        log('ended', 'Its last run had finished, and something it left running kept it from exiting, so its resume would have waited on it.', { stopped });
        return false;
      }
    } catch (e) {
      log('failed', `Its last run is finished and still running, and couldn't be stopped: ${e.message}`);
    }
  }
  if (record.rerun && record.rerun.waits_on !== pid) {
    log('left', 'Its last run still runs, so its resume waits for it to end.');
    await editRecord(file, (current) => { if (current.rerun) current.rerun.waits_on = pid; });
    io.stale();
  }
  return true;
}
