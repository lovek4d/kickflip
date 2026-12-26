// Reading GitHub Actions runs as `gh run list --json RUN_FIELDS` and `gh run view --log-failed` give them: the hub's
// release watch (../hub/release-watch.mjs) and main CI watch (../hub/main-ci.mjs), and the release script's check of
// the commit it releases (../scripts/release.mjs).

export const RUN_FIELDS = 'databaseId,workflowName,headSha,status,conclusion,url,createdAt';
const PASSED = ['success', 'skipped', 'neutral'];

// gh run list's runs → {state: 'none'} with none, else {state, run} from the newest run of each workflow that wasn't
// cancelled, a workflow with only cancelled runs keeping its newest: running (the first still going) while one is, failed
// (the first that failed) when one did, cancelled (the first with only cancelled runs) when one has no result, else
// passed (the newest).
// [A cancelled run is no result](../docs/adr/2026-12-26-1446-a-cancelled-run-is-no-result.md)
/** @param {any[]} runs @returns {{ state: 'none' | 'running' | 'failed' | 'cancelled' | 'passed', run?: any }} */
export function runsVerdict(runs) {
  const cancelled = (r) => r.conclusion === 'cancelled';
  const newest = new Map();
  for (const r of [...runs].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    const before = newest.get(r.workflowName);
    if (!before || !cancelled(r) || cancelled(before)) newest.set(r.workflowName, r);
  }
  const latest = [...newest.values()];
  if (!latest.length) return { state: 'none' };
  const going = latest.find((r) => r.status !== 'completed');
  if (going) return { state: 'running', run: going };
  const failed = latest.find((r) => !cancelled(r) && !PASSED.includes(r.conclusion));
  if (failed) return { state: 'failed', run: failed };
  const unread = latest.find(cancelled);
  return unread ? { state: 'cancelled', run: unread } : { state: 'passed', run: latest.at(-1) };
}

// A failed run's --log-failed text → "<test> (<file>:<line>)", its first `not ok` line under node --test's TAP report
// with the location that follows it, the file read from the checkout; null when no test failed.
export function firstFailingTest(log) {
  const lines = String(log).split('\n').map((l) => l.replace(/^[^\t]*\t[^\t]*\t\S+ /, ''));
  const at = lines.findIndex((l) => /^\s*not ok \d+ - /.test(l));
  if (at < 0) return null;
  const name = lines[at].replace(/^\s*not ok \d+ - /, '').trim();
  const block = lines.slice(at + 1, at + 12);
  const end = block.findIndex((l) => /^\s*\.\.\.$/.test(l));
  const location = (end < 0 ? block : block.slice(0, end)).map((l) => /^\s*location: '(.+):(\d+):\d+'$/.exec(l)).find(Boolean);
  const file = location?.[1].replace(/^.*?\/work\/[^/]+\/[^/]+\//, '');
  return location ? `${name} (${file}:${location[2]})` : name;
}
