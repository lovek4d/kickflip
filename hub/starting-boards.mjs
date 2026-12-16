// The sidebar's Starting rows and their health: what the manifest's `starting` records (sessions.mjs) show while a
// board's clone or its session's start is on its way.
import os from 'node:os';
import { routeRecord } from './routes.mjs';
import { readManifest } from './boards.mjs';
import { actionOf, pending, readPrompts, shown } from './prompts.mjs';
import { sessionActivity } from './session-activity.mjs';
import { audit, hubAudit } from '../shared/audit.mjs';

export const STARTING_WAIT = 15 * 60_000;
// A course (new-course.mjs) runs /teach's research before lesson 1 and its join, so it waits longer.
export const COURSE_WAIT = 45 * 60_000;

// Whether a Starting record didn't start: its start recorded an error, or it hasn't joined STARTING_WAIT (a course
// COURSE_WAIT) after it was asked.
const startFailed = (rec, now = Date.now()) => Boolean(rec.error) || now - Date.parse(rec.asked_at || rec.since) >= (rec.kind === 'course' ? COURSE_WAIT : STARTING_WAIT);

// A Starting record's step: cloning, a New board's only one
// (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md); or starting, a course's or
// `kickflip start`'s session, from the clone's end, if any, until it joins.
// → {step, stepAt}, stepAt when the step began
function startStep(rec) {
  if (rec.phase === 'cloning') return { step: 'cloning', stepAt: rec.asked_at };
  return { step: 'starting', stepAt: rec.phase_at || rec.asked_at || rec.since };
}

// A starting session's signals (docs/adr/2026-11-16-2300-a-starting-board-shows-its-sessions-liveness-activity-and-prompt.md),
// read only while the record is starting orchestrator with its session known and not yet joined: running,
// liveSessions' Map (null when ps gave no answer); activity, its transcript's last step (session-activity.mjs); prompt,
// its oldest pending prompt (prompts.mjs). → {running, activity, prompt} | {}
export function startSignals(rec, { running, store = readPrompts(), home = os.homedir() }) {
  if (!rec.session || rec.joined_at || startStep(rec).step !== 'starting') return {};
  return { running, activity: sessionActivity(rec.repo, rec.session, { home }), prompt: pending(store).find((p) => p.session === rec.session) || null };
}

// How long a starting session's transcript may stay quiet, with no prompt waiting on the owner, before its row reads stalled.
export const STALL_AFTER = 3 * 60_000;

// A Starting record's state from its signals (startSignals): failed when startFailed says or its session has ended;
// else, while starting orchestrator, its last activity, the prompt it waits on, or stalled once quiet for STALL_AFTER
// since its last activity or its session's start, whichever is later.
// → {failed, error?, ended?, activity?, prompt?, stalled?, quietSince?}
/** @param {any} rec @param {{running?: Map<string, any> | null, activity?: {at: number, text: string} | null, prompt?: any}} [signals] */
export function startHealth(rec, { running, activity, prompt } = {}, now = Date.now()) {
  if (startFailed(rec, now)) return { failed: true, ...(rec.error ? { error: rec.error } : {}) };
  if (running && rec.session && !running.has(rec.session) && startStep(rec).step === 'starting') {
    return { failed: true, ended: true, error: `Its session ended before it joined the hub${activity ? `; its last step was ${activity.text}` : ''}.` };
  }
  if (prompt) return { failed: false, ...(activity ? { activity: activity.text } : {}), prompt: shown(prompt) };
  if (!activity) return { failed: false };
  const quietSince = Math.max(activity.at, Date.parse(rec.since || rec.phase_at || rec.asked_at));
  return { failed: false, activity: activity.text, ...(now - quietSince >= STALL_AFTER ? { stalled: true, quietSince: new Date(quietSince).toISOString() } : {}) };
}

// The sidebar's Starting rows, one for each record whose route has no site yet. clonePercent(route) is a running
// clone's percent (new-board.mjs), which a cloning row carries. signals(rec) is a record's startSignals. A course's row
// (course: true) goes once its page joins.
/** @param {any} manifest @param {number} [now] @param {(route: string) => number | undefined} [clonePercent] @param {(rec: any) => any} [signals] */
export function startingBoards(manifest, now = Date.now(), clonePercent = () => undefined, signals = () => ({})) {
  return Object.entries(manifest.starting || {}).filter(([route]) => !routeRecord(manifest.sites, route)).map(([route, rec]) => {
    const { failed, error, ...health } = startHealth(rec, signals(rec), now);
    return {
      route, title: rec.title || rec.label || route, repo: rec.repo, ...startStep(rec), ...(rec.kind === 'course' ? { course: true } : {}),
      ...(rec.phase === 'cloning' && clonePercent(route) !== undefined ? { percent: clonePercent(route) } : {}),
      ...(rec.branch ? { branch: rec.branch, tickets: rec.tickets } : {}),
      askedAt: rec.asked_at || rec.since, failed, ...(error ? { error } : {}), ...health,
    };
  });
}

// Each prompt a starting session raises goes in the hub's audit log with its tool and input, so the start's
// BG_SETTINGS can allow it up front next time. input: the PermissionRequest hook's. → the route logged, or null for a
// session that isn't a start's.
export function logStartPrompt(input, { manifest = readManifest(), now = new Date() } = {}) {
  const [route] = Object.entries(manifest.starting || {}).find(([, rec]) => rec.session && rec.session === input.session_id && !rec.joined_at) || [];
  if (!route) return null;
  const asked = input.tool_name === 'AskUserQuestion' ? `asked: ${input.tool_input?.questions?.[0]?.question || 'a question'}` : `asked to ${actionOf(input.tool_name, input.tool_input)}`;
  audit(hubAudit(), { call: 'start-prompt', result: 'asked', reason: `/${route}'s starting session ${asked}.`, inputs: { route, session: input.session_id, tool: input.tool_name, input: input.tool_input } }, { now });
  return route;
}
