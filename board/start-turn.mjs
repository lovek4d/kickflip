// [Making a worktree never holds the board](../docs/adr/2026-12-22-1835-making-a-worktree-never-holds-the-board.md)
// What keeps a task's start (runs.mjs startBuilder) right over the seconds its worktree takes to make, while the board
// goes on answering and other starts, taps and passes run.
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { BoardError } from './checks.mjs';
import { blockWordsOf } from './domain.mjs';
import { cardName, loadItem, shownCard } from './cards.mjs';
import { lockedAt, withFileLock } from '../hub/locks.mjs';

// Runs fn, a start on the builder record file, once no other start on it runs, in any process, so a second reads the
// record the first wrote. Its timeout outlasts a wait for the worktree's own turn (worktree.mjs inTurn). The lock is in
// ~/.claude/kickflip/starts, named by the record's path: one place for every process of the user's, whatever its TMPDIR
// (a launched agent's is its run folder, shared/run-dir.mjs), and none of the board's folders, which a start refused
// before it writes anything leaves as they were.
const turnOf = (file) => path.join(os.homedir(), '.claude', 'kickflip', 'starts', createHash('sha256').update(path.resolve(file)).digest('hex'));
export const inStartTurn = (file, fn) => withFileLock(turnOf(file), fn, { timeout: 900_000, heartbeat: true });

// The record a start under way on file is about to write, as the board draws it meanwhile, or null with none: a task
// whose worktree is being made reads starting, not as one nothing builds. A start whose process died is none.
export const startingRecord = (file) => {
  const at = lockedAt(turnOf(file));
  return at && { label: 'Builder', started: new Date(at).toISOString(), dispatched: 'hub' };
};

// The worktree make() makes for a start on the card, → its answer without undo. One whose task was closed, blocked or,
// when the start moved it (marked), moved back to Todo meanwhile is taken back (its undo) and refused: no record
// names the start yet, so what closed or blocked the task found no build to stop. A task that was so before, as a rework's
// is in Done, starts. A block refuses as a hold, which leaves a Todo task ready for the pull (runs.mjs startTappedBuild);
// a close or move refuses as moved, which the start leaves where that put it. A move to In Review is the board's own
// settle of a run that shows there, as a rebase run does, and ends nothing.
export async function unlessEnded(site, key, marked, make) {
  const before = await shownCard(site, key);
  const { item: was } = await loadItem(site, key);
  const { undo, ...tree } = await make();
  const now = await shownCard(site, key);
  const { item } = await loadItem(site, key);
  const closed = now.lane === 'done' && before.lane !== 'done';
  const blocked = !closed && !blockWordsOf(before) && blockWordsOf(now);
  const moved = closed || (marked && item.lane === 'todo' && was.lane !== 'todo');
  const ended = closed ? 'closed' : blocked ? `blocked ${blocked}` : moved ? 'moved back to Todo' : null;
  if (!ended) return tree;
  await undo?.();
  throw Object.assign(new BoardError(`${await cardName(site, key)} was ${ended} while its worktree was being made`), blocked ? { hold: 'blocked' } : { moved });
}
