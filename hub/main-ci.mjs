// [A red test run on main is a hub fault, and a release refuses it](../docs/adr/2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md)
// The main CI watch, run on each of the hub's checks (github.mjs checkGitHub): each board's GitHub repo and branch, once
// however many boards share them, has its push runs read, and the newest finished run of each workflow decides. One
// failed opens a fault (faults.mjs), with the run's link and its first failing test
// (../shared/ci-runs.mjs firstFailingTest); a newer failed run takes its place, a run still going leaves the last result
// standing, and every workflow passing ends it. A cancelled run is no result
// ([A cancelled run is no result](../docs/adr/2026-12-26-1446-a-cancelled-run-is-no-result.md)): a workflow with only
// cancelled runs opens no fault and keeps one that stands.
// main-ci.json {<repo>@<branch>: {repo, branch, workflow, url, failure, since, failed_since, board}} holds each open
// fault. failed_since: since when this failure has been the one it fails with. board: the route of the one board whose
// orchestrator waits on it (../board/main-wait.mjs), the first the hub lists on the repo and branch, kept while it is
// still one of them
// ([A failing main waits on one board's orchestrator](../docs/adr/2026-12-25-1700-a-failing-main-waits-on-one-boards-orchestrator.md)).
import os from 'node:os';
import path from 'node:path';
import { readState, saveJSON } from './boards.mjs';
import { execArgv } from '../shared/owner-check.mjs';
import { RUN_FIELDS, firstFailingTest, runsVerdict } from '../shared/ci-runs.mjs';

export const mainCIFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'main-ci.json');

// boards: boards.mjs listBoards. failed: the check's failure list. exec: execArgv, or a test's stand-in.
/**
 * @param {{route: string, github?: string, branch?: string}[]} boards @param {string[]} failed
 * @param {{exec?: (cmd: string, args: string[]) => Promise<string>, now?: Date, file?: string}} [options]
 */
export async function runMainCI(boards, failed, { exec = execArgv, now = new Date(), file = mainCIFile() } = {}) {
  let stored;
  try { stored = readState(file, {}); } catch (e) { failed.push(e.message); return; }
  const watched = new Map();
  for (const board of boards) {
    if (!board.github) continue;
    const branch = board.branch || 'main';
    const id = `${board.github}@${branch}`;
    if (!watched.has(id)) watched.set(id, { repo: board.github, branch, routes: [] });
    watched.get(id).routes.push(board.route);
  }
  const next = {};
  for (const [id, { repo, branch, routes }] of watched) {
    const was = stored[id];
    const told = routes.includes(was?.board) ? was.board : routes[0];
    let verdict;
    try {
      const runs = JSON.parse(await exec('gh', ['run', 'list', '--repo', repo, '--branch', branch, '--event', 'push', '--limit', '20', '--json', RUN_FIELDS]) || '[]');
      verdict = runsVerdict(runs.filter((r) => r.status === 'completed'));
      if (verdict.state === 'failed' && was?.url !== verdict.run.url) {
        verdict.failure = firstFailingTest(await exec('gh', ['run', 'view', String(verdict.run.databaseId), '--repo', repo, '--log-failed']));
      }
    } catch (e) {
      failed.push(`${repo}: could not read ${branch}'s runs: ${e.message}`);
      if (was) next[id] = { ...was, board: told };
      continue;
    }
    if (verdict.state === 'cancelled' && was) next[id] = { ...was, board: told };
    if (verdict.state !== 'failed') continue;
    const { run } = verdict;
    if (was?.url === run.url) { next[id] = { ...was, board: told }; continue; }
    const same = was && was.failure === verdict.failure;
    next[id] = { repo, branch, workflow: run.workflowName, url: run.url, failure: verdict.failure, since: was?.since ?? now.toISOString(),
      failed_since: same ? was.failed_since : now.toISOString(), board: told };
  }
  if (JSON.stringify(next) !== JSON.stringify(stored)) saveJSON(file, next);
}
