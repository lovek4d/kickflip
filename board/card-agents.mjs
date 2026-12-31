// A card's agents as the board draws them, from its run records.
import { builds, HELPER, REVIEWER } from './agent-kinds.mjs';
import { neverLaunched } from './briefs-due.mjs';
import { providerOf } from '../shared/run-log.mjs';

// A record's session belongs to the agent now starting on it when a launch wrote it since the record last started or
// closed, or onto a record no run has started, as a lander's first launch is.
export const launchedSession = (record) => Boolean(record?.session) && record.session.at > (record.done ?? record.started ?? '');
const dispatched = (record) => record.dispatched === 'hub';
// Whether the board launched record's agent, or is to.
export const boardLaunched = (record) => Boolean(record.session?.pid) || dispatched(record);
// Whether record is a build the board opened whose builder never ran. A rebase or fix run's is not: its task stays In
// Review, its record stopped (start-turn.mjs markStopped).
export const neverRan = (record) => dispatched(record) && builds(record) && record.label === 'Builder' && !launchedSession(record);

// An item's agents, oldest first, from its records by agent name. A past run's record (past-run.mjs, named
// past-<ms>) is no agent of the card; withPast asks for it too, to read what that run settled: the thread, which folds
// its lines, and the owner's planner requests (planner-requests.mjs).
export function agentsOf(records = {}, withPast = false) {
  return Object.entries(records).filter(([name, r]) => r && typeof r === 'object' && (withPast || !name.startsWith('past-'))).map(([name, r]) => ({
    name, kind: providerOf(r.kind) || null, model: r.model || (providerOf(r.kind) !== r.kind ? r.kind : null), label: r.label || null, started: r.started || null, eta: r.done ? null : r.eta || null, done: r.done || null,
    // effort: the thinking level its session started at (headless.mjs launchLevel), none on a record from before runs kept it.
    ...(r.effort ? { effort: r.effort } : {}),
    // page: on a reader whose report is a page, when it was briefed (visual-requests.mjs).
    // pid: the headless process the board launched for it (runs.mjs recordSession), none for a session's own agent.
    log: r.session?.log || null, pid: r.session?.pid ?? null, calls: Array.isArray(r.calls) ? r.calls : [], summary: r.summary || null, verified: r.verified || null, finished: r.finished || null, stopped: r.stopped || null, handed_back: r.handed_back || null, ...(r.pause ? { pause: r.pause } : {}), ...(r.rerun ? { rerun: r.rerun } : {}),
    ...(r.kind === HELPER ? { writes: Boolean(r.writes), requested: r.requested || null } : {}), ...(r.waits ? { waits: r.waits } : {}), ...(r.left ? { left: r.left } : {}),
    ...(r.kind === REVIEWER ? { target: r.target || 'plan' } : {}), ...(r.report ? { report: r.report } : {}), ...(r.no_report ? { no_report: true } : {}), ...(r.brief?.skill ? { skill: r.brief.skill } : {}), ...(r.brief?.brief && !r.brief.skill ? { briefedAt: r.brief.brief.at } : {}), ...(r.brief?.brief?.report === 'page' ?{ page: r.brief.brief.at } : {}), ...(r.beside ? { beside: true } : {}), ...(neverLaunched(r) ? { unlaunched: true } : {}),
  })).sort((a, b) => String(a.started || '').localeCompare(String(b.started || '')) || a.name.localeCompare(b.name));
}
