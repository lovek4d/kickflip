// [A failing main waits on one board's orchestrator](../docs/adr/2026-12-25-1700-a-failing-main-waits-on-one-boards-orchestrator.md)
// The wait the hub's stored main CI fault (../hub/main-ci.mjs) opens on the one board it names, open while the fault
// is. main fix answers it with the task that fixes it: data/main-fix.json {<repo>@<branch>: {failed_since, task}}, which
// holds while the failure is the same one and the task is open, or done under FIX_RUNS ago.
import path from 'node:path';
import { boardAt, readState } from '../hub/boards.mjs';
import { mainCIFile } from '../hub/main-ci.mjs';
import { openKeys } from './cards.mjs';
import { BoardError } from './checks.mjs';
import { editJSON } from './files.mjs';
import { lineWaits } from './turn-line.mjs';

// How long after its fix is done main may still read failing: the run of the fix itself has to finish first.
const FIX_RUNS = 60 * 60000;
const answersFile = (site) => path.join(site, 'data', 'main-fix.json');
const faultsOf = (site) => {
  const route = boardAt(site)?.route;
  return Object.entries(readState(mainCIFile(), {})).filter(([, fault]) => route && fault.board === route);
};

// Since when fault has waited unanswered by answer at now, or null while answered. items: the built board's.
function unansweredSince(fault, answer, items, now) {
  const failedSince = fault.failed_since ?? fault.since;
  if (answer?.failed_since !== failedSince) return failedSince;
  const task = items.find((i) => i.key === answer.task);
  if (!task) return failedSince;
  if (task.lane !== 'done') return null;
  const due = Date.parse(task.sortAt) + FIX_RUNS;
  return now >= due ? new Date(due).toISOString() : null;
}

/** @param {string} site @param {any[]} items @param {number} [now] */
export function mainWaits(site, items, now = Date.now()) {
  const faults = faultsOf(site);
  if (!faults.length) return [];
  const answers = readState(answersFile(site), {});
  return faults.flatMap(([id, fault]) => {
    const since = unansweredSince(fault, answers[id], items, now);
    if (!since) return [];
    const { repo, branch, workflow, failure, url } = fault;
    return [{ key: `main:${id}`, ref: `GitHub · ${branch}`, kind: 'main', since, picked: null,
      title: `${repo.split('/').at(-1)}'s ${branch} failed its ${workflow} run: ${failure ?? 'its log names no failing test'}`,
      next: `Read the failed run's log (${url}), find the cause and file the fix with item add, or send it to a build already in hand; then main fix <file>/<id> names that task, which answers this. A release is refused until main passes` }];
  });
}

// What waits ahead of the board's other work: a failing main, then what the host's line owes.
/** @param {string} site @param {any[]} items */
export const hubWaits = async (site, items) => [...mainWaits(site, items), ...await lineWaits(site, items)];

// main fix: task, open on this board, is the fix of the failing main that waits on it.
/** @param {string} site @param {string} task */
export async function answerMain(site, task) {
  const faults = faultsOf(site);
  if (!faults.length) throw new BoardError('no failing main waits on this board');
  if (!(await openKeys(site)).has(task)) throw new BoardError(`${task} is no open task on this board: name the one that fixes main`);
  await editJSON(answersFile(site), (answers) => {
    for (const [id, fault] of faults) answers[id] = { failed_since: fault.failed_since ?? fault.since, task };
  });
  return { lines: [`${task} answers ${faults.map(([, f]) => `${f.repo}'s failing ${f.branch}`).join(' and ')}`] };
}
