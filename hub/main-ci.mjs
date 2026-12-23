// [A red test run on main is a hub fault, and a release refuses it](../docs/adr/2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md)
// The main CI watch, run on each of the hub's checks (github.mjs checkGitHub): each board's GitHub repo and branch, once
// however many boards share them, has its push runs read, and the newest finished run of each workflow decides. One
// failed opens a fault (faults.mjs), with the run's link and its first failing test
// (../shared/ci-runs.mjs firstFailingTest); a newer failed run takes its place, a run still going leaves the last result
// standing, and every workflow passing ends it.
// main-ci.json {<repo>@<branch>: {repo, branch, workflow, url, failure, since}} holds each open fault.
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
    watched.set(`${board.github}@${branch}`, { repo: board.github, branch });
  }
  const next = {};
  for (const [id, { repo, branch }] of watched) {
    const was = stored[id];
    let verdict;
    try {
      const runs = JSON.parse(await exec('gh', ['run', 'list', '--repo', repo, '--branch', branch, '--event', 'push', '--limit', '20', '--json', RUN_FIELDS]) || '[]');
      verdict = runsVerdict(runs.filter((r) => r.status === 'completed'));
      if (verdict.state === 'failed' && was?.url !== verdict.run.url) {
        verdict.failure = firstFailingTest(await exec('gh', ['run', 'view', String(verdict.run.databaseId), '--repo', repo, '--log-failed']));
      }
    } catch (e) {
      failed.push(`${repo}: could not read ${branch}'s runs: ${e.message}`);
      if (was) next[id] = was;
      continue;
    }
    if (verdict.state !== 'failed') continue;
    const { run } = verdict;
    next[id] = was?.url === run.url ? was
      : { repo, branch, workflow: run.workflowName, url: run.url, failure: verdict.failure, since: was?.since ?? now.toISOString() };
  }
  if (JSON.stringify(next) !== JSON.stringify(stored)) saveJSON(file, next);
}
