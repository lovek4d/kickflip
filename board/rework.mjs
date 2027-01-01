// [Builder resume takes any task In Review or Done back](../docs/adr/2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md)
// builder resume on a task whose last build is over, or that has none to go on with: a new build, straight In Progress.
import { carryWork, unlandedWork } from './carry-work.mjs';
import { editItem } from './edit-item.mjs';
import { LANES, MOVE } from './domain.mjs';
import { fail } from './checks.mjs';
import { appendStatus, appendThreadLine, boardSource, loadToChange, parseKey, placeIn } from './cards.mjs';
import { dropLand } from './land-state.mjs';
import { trackLaunch } from './run-files.mjs';
import { builderFile, readRecord, recordedWorktree, startBuilder } from './runs.mjs';
import { launchEnded } from './start-turn.mjs';
import { oweTicketMove, reopenCardTicket } from './task-ticket.mjs';
import { boardWorktree, branchWorktree, builderRepo, isThere, removeClosedWorktree } from './worktree.mjs';
import { storedPRs } from '../shared/card-prs.mjs';

// The fields restartBuild's move changes, which a start that refuses puts back.
const MOVED = ['ticket_retry', 'ticket_unsaid', 'lane', 'lane_at', 'phase', 'todo_phase', 'reopened_at', 'last_reopened_at', 'closed_at', 'closed', 'waits_on_owner', 'reworks', 'rework_run', 'pushed', 'merge_ready', 'nothing_landed_at', 'land', 'past_lands', 'prs', 'closed_prs', 'pr_split', 'stack'];

// Why a task goes back after its build was over, as its move line says it.
const ASKED = 'its check failed or more was asked';

// The task's build starts over in this process, for the board server to launch (its headless-builders.json entry with no
// pid), with words, {text, summary}, their text in its brief (rework_run). after says what its last build came to:
// - landed, or closed for one whose every PR closed unmerged: a new branch from the base. Its worktree goes first, unless
//   it holds work that never landed, which the new build takes up there (carry-work.mjs). The closed PRs leave the
//   task's own (closed_prs), so its lane no longer reads from them.
// - null, for one that never landed: the worktree it has, else one on branch, else one from the base.
// A start that refuses puts everything back but a worktree already removed, which held nothing. card is the built card,
// ctx reopenTicket's. → {carried: whether the build goes on in the last one's worktree}
/** @param {string} site @param {string} key @param {any} card @param {{text: string, summary?: string}} words
 * @param {{after: 'landed' | 'closed' | null, branch?: string | null, ctx?: any}} from */
export async function restartBuild(site, key, card, words, { after, branch, ctx }) {
  const { item } = await loadToChange(site, key);
  const { id } = parseKey(key);
  const record = await readRecord(await builderFile(site, key));
  // Its reopening counted the rework already, unless a build has started since.
  const counted = item.lane !== 'done' && item.reopened_at && item.reworks && !(String(record?.started ?? '') > item.reopened_at);
  const at = new Date().toISOString();
  // The card moves before the start, so a stop of the start finds it In Progress and sends it to Todo, where it stays.
  let was;
  const tickets = await boardSource(site);
  await editItem(site, key, (it) => {
    was = structuredClone(it);
    if (after || it.lane === 'done') oweTicketMove(it, tickets, 'restart');
    // The start reads the count and the words: the new branch's name and the brief.
    if (after && !counted) it.reworks = (it.reworks ?? 1) + 1;
    it.rework_run = { at, text: words.text, after };
    placeIn(it, 'progress', at);
    // A card whose PR merged reads Done until it is reopened, and one drawn from an earlier reopening has built since.
    if (after) {
      it.reopened_at = at;
      delete it.pr_split;
      delete it.stack;
    }
    if (after === 'closed') {
      it.closed_prs = [...it.closed_prs ?? [], ...it.prs];
      delete it.prs;
    }
    // The earlier build's push, land, and wait for the owner and Merge end with it.
    delete it.pushed;
    delete it.merge_ready;
    delete it.nothing_landed_at;
    dropLand(it);
  });
  let carried = false;
  const fresh = async (opts) => {
    const tree = await recordedWorktree(site, key) ?? item.worktree;
    if (tree && await isThere(tree)) {
      const { work, sent } = await unlandedWork(site, id, tree, [...storedPRs(was), ...card.prs]);
      if (work) {
        const { how, ...made } = await carryWork(site, id, tree, sent);
        await editItem(site, key, (it) => { it.rework_run.work = how; });
        carried = true;
        return made;
      }
      const kept = await removeClosedWorktree(tree, { ...builderRepo(site, { repo: tree.repo, dir: tree.path, id }), landed: sent ? [{ head: sent }] : [] });
      if (kept) fail(`${tree.path} could not be removed: ${kept}`);
    }
    return boardWorktree(site, id, opts);
  };
  const own = async (opts) => (branch && await branchWorktree(site, id, { branch })) || boardWorktree(site, id, opts);
  let started;
  try {
    started = await startBuilder(site, key, /** @type {any} */ ({ kind: 'build', dispatch: 'hub', ...(after ? { worktree: fresh } : { ownWorktree: own }) }));
  } catch (e) {
    // A card stopped or closed meanwhile stays where that put it.
    if (!e.stopped && !e.moved) await editItem(site, key, (it) => { for (const field of MOVED) if (was[field] === undefined) delete it[field]; else it[field] = was[field]; });
    throw e;
  }
  // A start stopped or closed once its record was written has nothing to launch, and its card has said so.
  if (!await launchEnded(site, key, 'main')) {
    const where = !after ? '' : carried ? ' on the work that never landed' : ' on a new branch';
    await appendThreadLine(site, key, { ts: at, who: 'claude', kind: MOVE, text: `Moved to ${LANES.progress}: ${ASKED}, so a new builder starts${where}` });
    await appendStatus(site, key, 'builder-told', words);
    await trackLaunch(site, key, { kind: started.kind, ...(started.model ? { model: started.model } : {}), pid: null, relaunched: false });
  }
  if (after || item.lane === 'done') await reopenCardTicket(site, key, ctx, 'restart');
  return { carried };
}
