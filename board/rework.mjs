// builder resume on a Done task, or a reopened one nothing has built since: the rework gets a new build, straight In
// Progress ([A reopened task whose work restarts goes straight to In Progress](../docs/adr/2026-12-20-2030-a-reopened-task-whose-work-restarts-goes-straight-to-in-progress.md)).
import { existsSync } from 'node:fs';
import { editJSON } from './files.mjs';
import { blockWordsOf, LANES, MOVE } from './domain.mjs';
import { fail } from './checks.mjs';
import { appendStatus, appendThreadLine, loadItem, parseKey, placeIn, shownCard, threadFile } from './cards.mjs';
import { countRework, hasLanded } from './lane-of.mjs';
import { recordedWorktree, startBuilder, trackLaunch } from './runs.mjs';
import { reopenCardTicket } from './task-ticket.mjs';
import { boardWorktree, builderRepo, removeClosedWorktree } from './worktree.mjs';

const editItem = async (site, key, edit) => {
  const { source } = await loadItem(site, key);
  const { id } = parseKey(key);
  await editJSON(source.file, (itemFile) => edit(itemFile.items.find((it) => it.id === id)));
};

// The task's build starts over in this process, for the board server to launch (its headless-builders.json entry with no
// pid), with words in its brief (rework_run). A landed build's worktree goes first, and the new one is on a new branch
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
  // The start reads these: the new branch's name and the brief.
  const { reworks, rework_run: run } = item;
  await editItem(site, key, (it) => {
    // A reopen counts the rework as it moves the card out of Done (markRework); a card with no count gets one here.
    if (wasDone || !it.reworks) countRework(it);
    it.rework_run = { at, text: words };
  });
  let started;
  try {
    const make = (opts) => boardWorktree(site, id, opts);
    started = await startBuilder(site, key, /** @type {any} */ ({ kind: 'build', dispatch: 'hub', ...(landed ? { worktree: make } : { ownWorktree: make }) }));
  } catch (e) {
    await editItem(site, key, (it) => Object.assign(it, { reworks, rework_run: run }));
    throw e;
  }
  await editItem(site, key, (it) => {
    placeIn(it, 'progress', at);
    // The earlier build's push, wait for the owner and Merge end with it.
    delete it.pushed;
    delete it.merge_ready;
    delete it.nothing_landed_at;
  });
  await appendThreadLine(threadFile(site, key), { ts: at, who: 'claude', kind: MOVE, text: `Moved to ${LANES.progress}: reopened, its builder starts${landed ? ' on a new branch' : ''}` });
  await appendStatus(site, key, 'builder-told', { text: words });
  await trackLaunch(site, key, { kind: started.kind, ...(started.model ? { model: started.model } : {}), pid: null, relaunched: false });
  await reopenCardTicket(site, key, ctx, 'restart');
}
