// A task's own build as its board shows it (domain.mjs buildBoard), read from the build's stored run
// (hub/try.mjs, data/try.json): the Build button's state, and the wait a failed build opens on the orchestrator.
// [One Build button carries a task's build](../docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md)
import { builds, ownsBuild } from './agent-kinds.mjs';

const startsWith = (whole, part) => String(whole).toLowerCase().startsWith(String(part).toLowerCase());

// What a board builds, web or app: tries is its try.json, which names it once a run has shown which; else app where an
// item has an install link. files: the snapshot's item files.
export const buildKind = (tries, files) => (['web', 'app'].includes(tries.kind) ? tries.kind
  : files.some(({ itemFile }) => itemFile.items.some((it) => it.install?.url)) ? 'app' : 'web');

// The item's build. kind is what its board builds, web or app; installing, whether an agent is building its install now.
// An app's build is up while the item holds its install link, whatever became of its run. waits is what a build that
// hasn't its turn on the host yet waits behind. failedAt is when a failed
// build ended. unread: try.json can't be read, so an item that could have a build says only that, and another has none.
export function taskBuild(it, run, { kind, installing, unread }) {
  if (unread) return it.worktree || it.install ? { unread: true } : undefined;
  const web = kind === 'web';
  const head = run.head || it.pr?.headRefOid;
  const sha = web ? run.sha : it.install?.sha;
  const state = installing ? 'running' : run.state || (!web && it.install ? 'ready' : null);
  return { kind, state, ...(run.waits ? { waits: run.waits } : {}), since: run.since || null, failedAt: state === 'failed' ? run.at : null,
    stale: Boolean(sha && head && !startsWith(head, sha)),
    url: web ? null : it.install?.url || null, port: web && state === 'ready' ? run.https || null : null,
    sha: sha || null, changes: run.ahead > 0, script: run.script === true, untested: untested(it) };
}

// [A stale build rebuilds in one tap, and an untested one says so](../docs/adr/2026-12-24-0805-a-stale-build-rebuilds-in-one-tap.md)
// Whether the item's branch may hold commits no test has passed: its builder's record is open, or its land is one that
// hasn't passed its check (land-state.mjs) or is being fixed.
const untested = ({ agents = [], land }) => Boolean(land?.check || land?.state === 'fixing')
  || agents.some((a) => ownsBuild(a.name) && builds(a) && a.kind !== 'install' && a.started && !a.done);

// When the orchestrator last wrote on a task: its own thread lines, by the actor each stores, and its replies.
export const orchestratorWroteAt = (thread, replies) =>
  [...thread.filter((m) => m.who === 'claude' && m.actor?.role === 'orchestrator').map((m) => String(m.ts)), ...replies].sort().pop() || null;

// The wait a failed build opens, or null: from when it failed until the orchestrator writes on the task or a newer
// build starts. It is owed from the failure whoever holds the task, so it wakes the orchestrator at once. workingSince
// is when the orchestrator took the task up.
export function buildFailedWait(it, wroteAt, workingSince) {
  const at = it.try?.failedAt;
  if (!at || (wroteAt && wroteAt > at)) return null;
  return { kind: 'build-failed', since: at, owed: at, picked: workingSince && String(workingSince) >= at ? workingSince : null,
    next: 'Its build failed: read the Build failed line in its thread, then fix what broke it or say what it needs; a thread line or a newer build ends the wait' };
}
