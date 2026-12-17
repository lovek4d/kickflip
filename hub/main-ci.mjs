// [A red test run on main is a hub fault, and a release refuses it](../docs/adr/2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md)
// The main CI watch, run on each of the hub's checks (github.mjs checkGitHub): each board's GitHub repo and branch, once
// however many boards share them, has its push runs read, and the newest finished run of each workflow decides. One
// failed opens a fault on every board on that repo and branch, with the run's link and its first failing test
// (../shared/ci-runs.mjs firstFailingTest), and pushes once; a newer failed run takes its place without a push, a run
// still going leaves the last result standing, and every workflow passing ends it.
// main-ci.json {<repo>@<branch>: {repo, branch, routes, workflow, url, failure, since}} holds each open fault.
import os from 'node:os';
import path from 'node:path';
import { readJSON, saveJSON } from './boards.mjs';
import { deliver } from './push.mjs';
import { execArgv } from '../shared/owner-check.mjs';
import { RUN_FIELDS, firstFailingTest, runsVerdict } from '../shared/ci-runs.mjs';

export const mainCIFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'main-ci.json');

// Each board route with an open fault → that fault, for its sidebar row (home.mjs siteStatus).
export function mainRedRoutes(file = mainCIFile()) {
  return new Map(Object.values(readJSON(file, {})).flatMap((fault) => fault.routes.map((route) => [route, fault])));
}

// boards: boards.mjs listBoards. failed: the check's failure list. exec: execArgv, or a test's stand-in; push: push.mjs deliver.
/**
 * @param {{route: string, github?: string, branch?: string}[]} boards @param {string[]} failed
 * @param {{exec?: (cmd: string, args: string[]) => Promise<string>, push?: (payload: any, options: any) => Promise<any>, now?: Date, file?: string}} [options]
 */
export async function runMainCI(boards, failed, { exec = execArgv, push = deliver, now = new Date(), file = mainCIFile() } = {}) {
  const stored = readJSON(file, {});
  const watched = new Map();
  for (const board of boards) {
    if (!board.github) continue;
    const branch = board.branch || 'main';
    const id = `${board.github}@${branch}`;
    watched.set(id, { repo: board.github, branch, routes: [...(watched.get(id)?.routes ?? []), board.route] });
  }
  const next = {};
  for (const [id, { repo, branch, routes }] of watched) {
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
      if (was) next[id] = { ...was, routes };
      continue;
    }
    if (verdict.state !== 'failed') continue;
    const { run } = verdict;
    next[id] = was?.url === run.url ? { ...was, routes }
      : { repo, branch, routes, workflow: run.workflowName, url: run.url, failure: verdict.failure, since: was?.since ?? now.toISOString() };
    if (was) continue;
    const fault = next[id];
    try {
      await push({
        title: `${repo}'s ${branch} failed its ${fault.workflow} run`,
        body: `${fault.failure ? `First failing test: ${fault.failure}.` : 'Its log names no failing test.'} ${fault.url}`,
        url: `/${routes[0]}/`, tag: `main-ci-${id}`,
      }, { kind: 'fault', immediate: true, at: now });
    } catch (e) { failed.push(`${repo}: could not push that ${branch} failed (${e.message})`); }
  }
  if (JSON.stringify(next) !== JSON.stringify(stored)) saveJSON(file, next);
}
