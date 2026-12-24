// builder resume on a Done task, or a reopened one nothing has built since: the rework gets a new build, straight In
// Progress ([A reopened task whose work restarts goes straight to In Progress](../docs/adr/2026-12-20-2030-a-reopened-task-whose-work-restarts-goes-straight-to-in-progress.md)).
import { existsSync } from 'node:fs';
import { editItem } from './edit-item.mjs';
import { blockWordsOf, LANES, MOVE } from './domain.mjs';
import { fail } from './checks.mjs';
import { appendStatus, appendThreadLine, loadItem, parseKey, placeIn, shownCard } from './cards.mjs';
import { countRework, hasLanded } from './lane-of.mjs';
import { trackLaunch } from './run-files.mjs';
import { recordedWorktree, startBuilder } from './runs.mjs';
import { launchEnded } from './start-turn.mjs';
import { reopenCardTicket } from './task-ticket.mjs';
import { boardWorktree, builderRepo, removeClosedWorktree } from './worktree.mjs';

// The fields restartReopened's move changes, which a start that refuses puts back.
const MOVED = ['lane', 'lane_at', 'phase', 'todo_phase', 'reopened_at', 'last_reopened_at', 'closed_at', 'owner_closed', 'reworks', 'rework_run', 'pushed', 'merge_ready', 'nothing_landed_at'];

// The task's build starts over in this process, for the board server to launch (its headless-builders.json entry with no
// pid), with words, {text, summary}, their text in its brief (rework_run). A landed build's worktree goes first, and the new one is on a new branch
// from the base; a build that never landed keeps its own. A start that refuses changes nothing but that removed worktree.
// ctx is reopenTicket's.
export async function restartReopened(site, key, name, words, ctx) {
  const { item } = await loadItem(site, key);
  const card = await shownCard(site, key);
  if (card.prs.length && card.prs.every((p) => p.status === 'closed')) fail(`every PR of ${name} closed unmerged, so it can't reopen; file the work as a new task`);
  const blocked = blockWordsOf(card);
  if (blocked) fail(`${name} is blocked ${blocked}; resume its build once nothing blocks it`);
  const { id } = parseKey(key);
  const landed = hasLanded(item);
  const tree = landed ? await recordedWorktree(site, key) ?? item.worktree : null;
  if (tree && existsSync(tree.path)) {
    const kept = await removeClosedWorktree(tree, { ...builderRepo(site, { repo: tree.repo, id }), landed: true });
    if (kept) fail(`${name}'s worktree ${tree.path} holds ${kept}; land or remove it first`);
  }
  // Ahead of the build's start, so the card reads it built since its reopening.
  const at = new Date().toISOString();
  const wasDone = item.lane === 'done';
  // The card moves before the start, so a stop of the start finds it In Progress and sends it to Todo, where it stays.
  let was;
  await editItem(site, key, (it) => {
    was = { ...it };
    // A reopen counts the rework as it moves the card out of Done (markRework); a card with no count gets one here.
    if (wasDone || !it.reworks) countRework(it);
    // The start reads this and the count: the new branch's name and the brief.
    it.rework_run = { at, text: words.text };
    placeIn(it, 'progress', at);
    // The earlier build's push, wait for the owner and Merge end with it.
    delete it.pushed;
    delete it.merge_ready;
    delete it.nothing_landed_at;
  });
  let started;
  try {
    const make = (opts) => boardWorktree(site, id, opts);
    started = await startBuilder(site, key, /** @type {any} */ ({ kind: 'build', dispatch: 'hub', ...(landed ? { worktree: make } : { ownWorktree: make }) }));
  } catch (e) {
    // A card stopped or closed meanwhile stays where that put it.
    if (!e.stopped && !e.moved) await editItem(site, key, (it) => { for (const field of MOVED) if (was[field] === undefined) delete it[field]; else it[field] = was[field]; });
    throw e;
  }
  // A start stopped or closed once its record was written has nothing to launch, and its card has said so.
  if (!await launchEnded(site, key, 'main')) {
    await appendThreadLine(site, key, { ts: at, who: 'claude', kind: MOVE, text: `Moved to ${LANES.progress}: reopened, its builder starts${landed ? ' on a new branch' : ''}` });
    await appendStatus(site, key, 'builder-told', words);
    await trackLaunch(site, key, { kind: started.kind, ...(started.model ? { model: started.model } : {}), pid: null, relaunched: false });
  }
  await reopenCardTicket(site, key, ctx, 'restart');
}
