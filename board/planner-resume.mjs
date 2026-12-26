// [Every agent resumes where it stopped](../docs/adr/2026-12-26-0019-every-agent-resumes-where-it-stopped.md)
// A planner's run that something stopped, back at work: its record closed with a pause {cause, at, paused, until?}, cause
// held, usage or gone (thread-words.mjs PAUSE_CLEARS), which alone makes it due (briefs-due.mjs resumesDue). It goes on as
// the same run, in its own session, or as a new run that reads a handoff, by the builders' rule (headless.mjs carryOn).
import path from 'node:path';
import { beside, entryNow, kindNow, plans, rowOf } from './agent-kinds.mjs';
import { resumedRun, resumeOf } from './build-resume.mjs';
import { appendStatus } from './cards.mjs';
import { editRecord } from './edit-item.mjs';
import { carryOn, CONTEXT_CAP, launchRun, resumePlannerRun, sessionIdOf } from './headless.mjs';
import { attemptLaunch } from './launch-attempt.mjs';
import { launchOf, startBeside, startPlanner } from './planner-runs.mjs';
import { settleRuns } from './run-figures.mjs';
import { abandonPlanner, builderFile, readRecord } from './runs.mjs';
import { PAUSE_CLEARS } from './thread-words.mjs';

// The new run that carries on for the stopped one, from its brief and at its model and thinking level: on the task's own record over it, or beside the work
// under a name of its own. → startPlanner's or startBeside's with handoff, or null while another agent works there
async function startAnew(site, key, file, record, handoff) {
  const kind = kindNow(record.kind);
  const entry = entryNow(record.brief);
  const kept = { entry, model: record.model };
  const started = beside(record) ? await startBeside(site, key, kind, Boolean(entry.skill), kept) : await startPlanner(site, key, kind, kept);
  if (!started) return null;
  // The task's own record is the new run's by now, and holds no pause.
  await editRecord(file, (now) => { if (now.started === record.started) delete now.pause; });
  return { ...started, effort: record.effort, handoff };
}

// Takes the stopped run of agent name, under its launch claim, so its old process is gone. One that resumes opens again,
// its pause on it until the resume is up, so a take cut off partway is due again. → what launch and up take, or null when
// it is stopped no more
async function takeStopped(site, key, name) {
  const file = await builderFile(site, key, undefined, name);
  const record = await readRecord(file);
  if (!record?.pause || !plans(record)) return null;
  const { cause } = record.pause;
  const session = { id: sessionIdOf(record.session), log: record.session?.log };
  const clear = PAUSE_CLEARS[cause][1];
  const next = carryOn(session, { model: record.model, why: `the board resumes it, as ${clear}.` });
  if (!next.resume) return startAnew(site, key, file, record, next.handoff);
  // How its last part ended is read off the record while that is still closed.
  await settleRuns(site, { file });
  const resume = await resumeOf(site, record, cause);
  const was = await editRecord(file, (now) => {
    if (!now.pause) return null;
    const { done, hold_stopped } = now;
    delete now.done;
    delete now.hold_stopped;
    return { done, hold_stopped };
  });
  if (!was) return null;
  return {
    ...launchOf(key, kindNow(record.kind), record.model, record.brief), agent: name, session, cause,
    undo: () => editRecord(file, (now) => { if (now.pause) Object.assign(now, was); }),
    resumed: async () => {
      const up = await editRecord(file, (now) => {
        if (!now.pause) return false;
        now.pauses = [...(now.pauses ?? []), { cause, paused: now.pause.paused, resumed: new Date().toISOString(), ...(session.log && { log: path.basename(session.log) }) }];
        delete now.pause;
        delete now.dispatched;
        return true;
      });
      if (up) await appendStatus(site, key, 'planner-resumed', { clear }, resumedRun(true, resume));
    },
  };
}

// Puts the stopped run of agent name back to work. One whose launch fails is given up, as any planner's is.
export const resumePlanner = (site, key, name, io, pass) => attemptLaunch(site, {
  key,
  agent: name,
  planner: true,
  claimed: true,
  entry: { call: 'planner-resume', reason: 'What stopped it is over.', inputs: { name } },
  says: ({ resumed }) => (resumed ? 'resumed' : 'fresh agent'),
  open: () => takeStopped(site, key, name),
  launch: (run, claim) => {
    if (run.session) return resumePlannerRun(site, run, { session: run.session, cause: run.cause, claim, launch: io.launch });
    // A run beside the work has a new name, so a claim of its own, and nothing launches on the old one again.
    if (run.agent && run.agent !== name) claim.release();
    return launchRun(site, run, { handoff: run.handoff, claim: run.agent && run.agent !== name ? undefined : claim, launch: io.launch });
  },
  up: async (_launched, run) => {
    if (run.session) await run.resumed();
    else if (run.handoff) await appendStatus(site, key, 'fresh-agent', { kind: rowOf(run).name, cap: CONTEXT_CAP / 1000 });
  },
  ended: (run) => run.undo?.(),
  // A new run that didn't launch is due from its open record (briefs-due.mjs unlaunched).
  due: (_why, run, pid) => run?.session && (pid ? run.resumed() : run.undo()),
  failed: (e, run) => abandonPlanner(site, key, ['planner-failed', { kind: rowOf(run).name, error: e.message }], run.agent),
}, io, pass);
