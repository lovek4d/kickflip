// [Making a worktree never holds the board](../docs/adr/2026-12-22-1835-making-a-worktree-never-holds-the-board.md)
// [A stop ends a build at any point of its start](../docs/adr/2026-12-23-1614-a-stop-ends-a-build-at-any-point-of-its-start.md)
// A run's start, from its asking (runs.mjs startBuilder) until its agent's process is on its record: one start at a time
// over the seconds its worktree takes to make, while the board goes on answering, and what ends it meanwhile.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { builds, buildsCard, LANDER_AGENT } from './agent-kinds.mjs';
import { launchedSession, neverRan } from './card-agents.mjs';
import { appendHold, appendStatus, cardName, leftTodo, loadToChange, parseKey, placeIn, shownCard } from './cards.mjs';
import { moveTodo } from './todo-phase.mjs';
import { BoardError } from './checks.mjs';
import { blockWordsOf, BUILD_REFUSED } from './domain.mjs';
import { readItem } from './done-archive.mjs';
import { editItem, editRecord } from './edit-item.mjs';
import { releaseLaunched } from './headless.mjs';
import { endLand, landTo } from './land-moves.mjs';
import { onlyChecked } from './land-records.mjs';
import { openLand } from './land-state.mjs';
import { clearNext } from './questions.mjs';
import { builderFile, builderFiles, clearRefusal, readRecord } from './runs.mjs';
import { BY_OWNER, landStopped } from './stop-words.mjs';
import { lockedSince, withFileLock } from '../hub/locks.mjs';

// Runs fn, a start on the builder record file, once no other start on it runs, in any process, so a second reads the
// record the first wrote. Its timeout outlasts a wait for the worktree's own turn (worktree.mjs inTurn). The lock is in
// ~/.claude/kickflip/starts, named by the record's path: one place for every process of the user's, whatever its TMPDIR
// (a launched agent's is its run folder, shared/run-dir.mjs), and none of the board's folders, which a start refused
// before it writes anything leaves as they were.
const turnOf = (file) => path.join(os.homedir(), '.claude', 'kickflip', 'starts', createHash('sha256').update(path.resolve(file)).digest('hex'));
export const inStartTurn = (file, fn) => withFileLock(turnOf(file), fn, { timeout: 900_000, heartbeat: true });

// The record a start under way on file is about to write, as the board draws it meanwhile, or null with none: a task
// whose worktree is being made reads starting, not as one nothing builds. A start whose process died is none.
export const startingRecord = (file) => {
  const at = lockedSince(turnOf(file));
  return at && { label: 'Builder', started: new Date(at).toISOString(), dispatched: 'hub' };
};

// The worktree make() makes for a start on the card, → its answer. One whose task was closed, blocked or,
// when the start moved it (marked), moved back to Todo meanwhile is taken back (its undo) and refused: no record
// names the start yet, so what closed or blocked the task found no build to stop. A task that was so before, as a rework's
// is in Done, starts. A block refuses as a hold, which the server's start waits out (runs.mjs startBuild);
// a close or move refuses as moved, which the start leaves where that put it. A move to In Review is the board's own
// settle of a run that shows there, as a rebase run does, and ends nothing.
export async function unlessEnded(site, key, marked, make) {
  const before = await shownCard(site, key);
  const { item: was } = await loadToChange(site, key);
  const tree = await make();
  const now = await shownCard(site, key);
  const { item } = await loadToChange(site, key);
  const closed = now.lane === 'done' && before.lane !== 'done';
  const blocked = !closed && !blockWordsOf(before) && blockWordsOf(now);
  const moved = closed || (marked && item.lane === 'todo' && was.lane !== 'todo');
  const ended = closed ? 'closed' : blocked ? `blocked ${blocked}` : moved ? 'moved back to Todo' : null;
  if (!ended) return tree;
  await tree.undo?.();
  throw Object.assign(new BoardError(`${await cardName(site, key)} was ${ended} while its worktree was being made`), blocked ? { hold: 'blocked' } : { moved });
}

// The pull leaves a ready Todo task only while a refusal is its newest line (domain.mjs), so a start that is undone
// writes that line first and moves the task back after it.
// [A refused start says why before its task goes back](../docs/adr/2026-12-23-1800-a-refused-start-says-why-before-its-task-goes-back.md)
// → says(e), which writes e's refusal once and marks e said. A hold refuses no task (leaveReady), a stopped start
// says so itself (abandonLaunch), and a stopping server refuses nothing.
export const sayRefusal = (site, key, stopping) => async (e) => {
  if (!(e instanceof BoardError) || /** @type {any} */ (e).hold || /** @type {any} */ (e).stopped || stopping()) return;
  await appendStatus(site, key, BUILD_REFUSED, { why: e.message, brief: e.brief });
  /** @type {any} */ (e).said = true;
};

// A start a hold keeps says so on its card, with any earlier refusal cleared. A Todo card reads ready, so the pull takes
// it once the hold lifts; one past Todo is the restart's (domain.mjs launchesDue). hold is what keeps it, 'blocked' or a
// pause's kind. → {key, waits: why}
export async function leaveReady(site, key, why, hold) {
  await editItem(site, key, (item) => { if (item.phase !== 'ready' && !leftTodo(item)) moveTodo(item, 'ready'); });
  await clearRefusal(site, key);
  await appendHold(site, key, 'held', { words: `Start ${hold === 'blocked' ? 'blocked' : 'paused'}: ${why}` });
  return { key, waits: why };
}

// The newest stop asked of a start on file, {at, by}, beside its turn's lock. It ends the starts asked for by then, so
// one left from an earlier stop ends nothing.
const stopOf = (file) => `${turnOf(file)}.stop`;
const stoppedWhy = (by) => `${by === BY_OWNER ? 'you' : 'the orchestrator'} stopped it before its builder ran`;

// Refuses a build's start, asked for at asked, that was stopped since. The start calls it in the edit that writes its
// record, and endStart reads the record in one after writing the stop, so one of the two always sees the other.
export function refuseStopped(file, asked) {
  let stop;
  try { stop = JSON.parse(fs.readFileSync(stopOf(file), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (stop.at >= asked) throw Object.assign(new BoardError(stoppedWhy(stop.by)), { stopped: true, by: stop.by });
}

const isOpen = (record) => Boolean(record?.started) && !record.done;

// [A builder that comes up ends a failed land](../docs/adr/2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md)
// Ends the check of a build a stop takes: the card has no land, and its build's record reads stopped and open, as a
// running builder's does, handed back no more, so the card waits on the stop and not on the check or its calls.
export async function stopCheck(site, key, by) {
  await endLand(site, key);
  await editRecord(await builderFile(site, key), (record) => {
    delete record.done;
    delete record.handed_back;
    delete record.rerun;
    record.stopped = { run: 'build', at: new Date().toISOString(), ...(by && { by }) };
  });
  await clearNext(site, key);
}

// Takes the rerun mark off each closed build of the card's, so the board server resumes none (build-resume.mjs
// takeRerun), and marks it stopped. Its news stays for the next resume, and a land it was fixing has failed, or the land
// pass would land or check it again, unless the build was only being checked (stopCheck). The take and this edit the
// record under its lock, so whichever comes second sees the other: a build already taken reads open, and is stopped as a
// running one. → whether one waited
async function endResume(site, key, by) {
  const { source } = await loadToChange(site, key);
  const at = new Date().toISOString();
  // The words that wait for the card's land or last run to end (resume.mjs) are a resume to come too.
  let ended = await editItem(site, key, (item) => Boolean(item.resume_waits) && delete item.resume_waits);
  for (const file of await builderFiles(source.dir, parseKey(key).id)) {
    if (!(await readRecord(file))?.rerun) continue;
    await editRecord(file, (record) => {
      if (!record.rerun || !record.done) return;
      delete record.rerun;
      record.stopped = { run: 'build', at, ...(by && { by }) };
      ended = true;
    });
  }
  const land = ended ? openLand((await loadToChange(site, key)).item) : null;
  if (!land) return ended;
  const records = (await Promise.all((await builderFiles(source.dir, parseKey(key).id)).map(readRecord))).filter(Boolean);
  if (onlyChecked(land, records)) await stopCheck(site, key, by);
  else if (land.state === 'fixing') await landTo(site, key, 'failed', { ...landStopped(by, 'its run was stopped'), ...(land.check && { check: land.check }) });
  return ended;
}

// Ends what the card's build has coming with no agent yet, for agent stop and item stall, which may run in another
// process. A resume that waits loses its mark (endResume). A start still making its worktree takes it back and refuses
// (refuseStopped); one whose record is open is abandoned, and its launch finds the record closed (launchEnded). Either
// start leaves the task in Todo with a refusal line, which the pull and the restarts leave alone until a new Start or
// builder pick. by: BY_OWNER when the owner stopped it. → 'resume', 'start', or null when there was neither
/** @param {string} site @param {string} key @param {string} [by] */
export async function endStart(site, key, by) {
  const file = await builderFile(site, key);
  fs.mkdirSync(path.dirname(stopOf(file)), { recursive: true });
  fs.writeFileSync(stopOf(file), JSON.stringify({ at: Date.now(), by }));
  if (await endResume(site, key, by)) return 'resume';
  const open = await editRecord(file, (record) => (isOpen(record) ? { ...record } : null));
  if (!open) return lockedSince(turnOf(file)) === null ? null : 'start';
  if (!neverRan(open)) return null;
  await abandonLaunch(site, key, stoppedWhy(by), by);
  return 'start';
}

// Whether a launch of the card's agent has nothing to launch for any more: its run's record closed, or was stopped,
// since the launch was decided. A lander's record opens only as the lander checks in, so until then its task says it:
// closed, or its land failed, as a stop leaves it.
export async function launchEnded(site, key, agent) {
  const record = await readRecord(await builderFile(site, key, undefined, agent));
  if (agent === LANDER_AGENT && !isOpen(record)) {
    const { item } = await readItem(site, key);
    return item.lane === 'done' || item.land?.state === 'failed';
  }
  return Boolean(record?.started) && Boolean(record.done || record.stopped);
}

// What a build's builder start is refused with when nothing launched it.
export const NO_LAUNCH = (key) => `${key} has no launch to take up: a build's builder start is the first step of the agent the board launched. The pull launches a ready task's builder, and the board restarts an In Progress task with nothing building in place; a session launching its own builder runs builder start ${key} --dispatch first`;

// When the launch a check-in on record takes up was made: its session's launch or resume, or its dispatch, else the
// start an open record holds. null when the record's run is over and nothing was launched on it since.
function launchedAt(record) {
  if (!record || (record.done && !launchedSession(record))) return null;
  return [record.session?.at, record.dispatched && record.started].filter(Boolean).sort().pop() ?? record.started;
}

// [A launch made before its task closed starts nothing](../docs/adr/2026-12-25-1830-a-launch-made-before-its-task-closed-starts-nothing.md)
// Refuses an agent's check-in on record when its task closed after it was launched, reopened since or not, and closes the
// run. The task is read where it lies and its thread gets no line.
export async function refuseClosedLaunch(site, key, file, record) {
  const launched = launchedAt(record);
  if (!launched) return;
  const { item } = await readItem(site, key);
  if (!(launched < String(item.closed_at ?? ''))) return;
  if (!record.done) await editRecord(file, (open) => { open.done ??= new Date().toISOString(); });
  throw new BoardError(`${await cardName(site, key)} closed after you were launched, so there is nothing to do: stop here and write nothing`);
}

// docs/adr/2026-11-04-2130-the-hub-launches-every-agent-from-the-card.md
// A build the board server started whose agent couldn't launch, or was stopped first, goes back to Todo: its open main
// record closes, the card goes back to Todo with no move line, and the thread says why, as a refusal the Todo card shows.
// by: BY_OWNER when the owner stopped it.
/** @param {string} site @param {string} key @param {string} why @param {string} [by] */
export async function abandonLaunch(site, key, why, by) {
  const file = await builderFile(site, key);
  const record = await readRecord(file);
  const now = new Date().toISOString();
  if (record && !record.done) await editRecord(file, (open) => { open.done ??= now; });
  releaseLaunched(site, key);
  await appendStatus(site, key, BUILD_REFUSED, { why }, { stopped_by: by });
  await editItem(site, key, (item) => { if (item.lane === 'progress') placeIn(item, 'todo', now); });
}

// The card's open run records.
export async function openRecords(site, key) {
  const { source } = await readItem(site, key);
  return (await Promise.all((await builderFiles(source.dir, parseKey(key).id)).map(readRecord))).filter(isOpen);
}

// docs/adr/2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md
// The stop of the card's run (build, land), on each open build record as stopped {run, at, by?}, by on the owner's: the card
// reads the stop's words, and the server relaunches neither its builder nor its lander. A pause on it goes, and the rerun
// mark of a resume under way, so nothing resumes it. helpers takes the card's helpers too, which a build's own stop
// leaves running.
/** @param {string} site @param {string} key @param {string} run @param {{helpers?: boolean, by?: string}} [options] */
export async function markStopped(site, key, run, { helpers = false, by } = {}) {
  const { source } = await loadToChange(site, key);
  const at = new Date().toISOString();
  const running = (record) => isOpen(record) && (helpers ? builds(record) : buildsCard(record));
  for (const file of await builderFiles(source.dir, parseKey(key).id)) {
    if (running(await readRecord(file))) await editRecord(file, (record) => {
      if (!running(record)) return;
      record.stopped = { run, at, ...(by && { by }) };
      delete record.pause;
      delete record.rerun;
    });
  }
  releaseLaunched(site, key);
  releaseLaunched(site, key, LANDER_AGENT);
}
