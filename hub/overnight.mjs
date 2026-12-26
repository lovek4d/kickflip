// Overnight work (docs/adr/2026-11-15-0700-quiet-hours-list-the-overnight-work-each-job-on-by-default.md,
// [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)):
// the jobs the hub runs at night, each a row in the Overnight work modal with its time, its last run and a toggle.
// Every job is on unless settings.json's `overnight` stores {<id>: false}. Overnight work and the daily wake start
// together at the nightly time (schedule.mjs nightAt, wakesDue). A job's code reads overnightOn before it runs; a board
// server's overnight triage reads the `triage` job.
import { read as readSettingsFile, update as updateSettings } from '../shared/hub-settings.mjs';
import path from 'node:path';
import { listBoards, readJSON, suiteStateFile, wakeStateFile } from './boards.mjs';
import { logParts } from '../shared/retention.mjs';
import { localDay, nightAt, settingsOf } from './schedule.mjs';

// Each job: id; title; icon, a ui-hub.js tile; does({at}), its line, given the nightly time as words; last(boards), its last run, {at: ISO time, failed: what failed or '', href?: the card or log a failure
// links}, or null when it never ran; and note(now, file), where it has one, what it says of a run not finished.
const JOBS = [
  {
    id: 'triage', title: 'Triage overnight', icon: 'moon',
    does: (w) => `Once a night from ${w.at}, when two or more tasks wait on your answers, Claude merges their overlapping questions and duplicate tasks, and tidies Todo.`,
    last: (boards) => {
      const at = boards.map(lastTriage).filter(Boolean).sort().at(-1);
      return at ? { at, failed: '' } : null;
    },
  },
  {
    id: 'wake', title: 'Daily wake', icon: 'calendar',
    does: (w) => `Wakes every board once at ${w.at}.`,
    last() {
      const last = readJSON(wakeStateFile(), {}).last;
      return last ? { at: last.at, failed: last.failed?.length ? `failed on ${last.failed.join(', ')}` : '' } : null;
    },
  },
  {
    // nightly-suite.mjs runNightlySuite; a failure links the first task it filed.
    id: 'suite', title: 'Nightly full suite', icon: 'tests',
    does: (w) => `Runs every board's tests on its main at ${w.at}, one board at a time, and files a task on a board whose main fails.`,
    last() {
      const last = readJSON(suiteStateFile(), {}).last;
      if (!last) return null;
      const routes = (pick) => last.runs.filter(pick).map((r) => r.route).join(', ');
      const failed = [routes((r) => !r.ok && !r.error) && `failed on ${routes((r) => !r.ok && !r.error)}`, routes((r) => r.error) && `couldn't run on ${routes((r) => r.error)}`].filter(Boolean).join('; ');
      const href = last.runs.find((r) => r.href)?.href;
      return { at: last.at, failed, ...(href ? { href } : {}) };
    },
    // An unfinished night is taken up only while it lasts.
    note(now, file) {
      const { night, tonight } = readJSON(suiteStateFile(), {});
      if (!tonight) return '';
      const start = nightAt(now, settingsOf(file));
      return start && localDay(start) === night ? "tonight's is still waiting or running" : "last night's didn't finish";
    },
  },
];

// When the board's newest overnight-triage event went out, as its ISO time, else null.
function lastTriage(board) {
  const line = logParts(path.join(board.dir, 'data', 'events.jsonl')).flatMap((p) => p.lines).findLast((l) => l.includes('"kind":"overnight-triage"'));
  return line ? JSON.parse(line).ts : null;
}

export const overnightOn = (id, file = readSettingsFile()) => file.overnight?.[id] !== false;

// Throws {status: 400} for a job that isn't in JOBS. On is the default, so turning a job on removes its key.
export async function setOvernight(id, on) {
  if (!JOBS.some((j) => j.id === id)) throw Object.assign(new Error(`No overnight job called ${id}.`), { status: 400 });
  await updateSettings(({ overnight = {}, ...rest }) => {
    const { [id]: _, ...others } = overnight;
    const next = on ? others : { ...others, [id]: false };
    return Object.keys(next).length ? { ...rest, overnight: next } : rest;
  }, undefined, {}, [`overnight ${id}`]);
}

// The jobs as views.mjs settingsView's overnight: each with whether it's on, its last run and any note on one unfinished.
export function overnightJobs(boards = listBoards(), now = new Date()) {
  const file = readSettingsFile();
  return JOBS.map(({ last, note, ...job }) => {
    const unfinished = note?.(now, file);
    return { ...job, on: overnightOn(job.id, file), last: last(boards), ...(unfinished ? { note: unfinished } : {}) };
  });
}

// docs/adr/2026-11-16-0100-one-hub-triage-overnight-switch-replaces-the-board-toggle.md
// Moves the boards' old `auto_triage` to the hub's Triage overnight switch, once: on if any board had it on, else off
// (a job is otherwise on by default), and the key leaves every board.json. → {on}, or null when no board has the key.
/** @param {{ dir: string }[]} [boards] */
export async function migrateTriage(boards = listBoards()) {
  const files = boards.map((b) => path.join(b.dir, 'board.json')).filter((f) => 'auto_triage' in readJSON(f, {}));
  if (!files.length) return null;
  const on = files.some((f) => readJSON(f, {}).auto_triage === true);
  await setOvernight('triage', on);
  // boards.mjs loads this file, and files.mjs loads boards.mjs.
  const { editJSON } = await import('../board/files.mjs');
  for (const f of files) await editJSON(f, (cfg) => { delete cfg.auto_triage; }, { told: false, strict: true });
  return { on };
}
