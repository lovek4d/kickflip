// [Builders commit first, and new words stop their tests](../docs/adr/2026-12-24-0800-builders-commit-first-and-new-words-stop-their-tests.md)
// [A closing task stops its tests](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
// A long command for a task (test-command.mjs `test`, turn.mjs `turn`), stopped once new words reach its builder or the
// task closes.
import { setTimeout as sleep } from 'node:timers/promises';
import { sureRead } from '../shared/sure-read.mjs';
import { openBuild } from './builder-news.mjs';
import { BoardError } from './checks.mjs';
import { readItem } from './done-archive.mjs';
import { newsSince } from './run-notes.mjs';

export const STOPPED = 'stopped: new words arrived, no result';
export const CLOSED = 'stopped: its task closed, no result';
const LOOK_MS = 1000;
// Watches the card, for a command in the worktree dir, from now until end(): signal aborts once the card closes, or once
// any words came for its builder, read since or not, as a run handed off to its log goes on while the builder's other
// commands read them. A helper's worktree hears no words, since they are its builder's, but ends with the task. A card
// closed before now stops nothing. The words stay for the builder to read. A read that fails says nothing of either, so
// the command runs on. closed() asks once more whether the card has closed.
export function watchTask(site, card, dir) {
  const since = new Date().toISOString();
  const came = new AbortController();
  const over = new AbortController();
  const asked = (read) => sureRead('the command runs on', read).catch(() => false);
  const closed = () => asked(async () => {
    const { item } = await readItem(site, card);
    return item.lane === 'done' && String(item.closed_at) >= since;
  });
  const words = () => asked(async () => {
    const open = await openBuild(site, card);
    return open?.record.worktree?.path === dir && newsSince(site, open.record, since);
  });
  const watch = async () => {
    while (!over.signal.aborted) {
      const why = await closed() ? CLOSED : await words() ? STOPPED : null;
      if (why) { came.abort(new BoardError(why)); return; }
      await sleep(LOOK_MS, undefined, { signal: over.signal }).catch(() => {}); // poll: test-words
    }
  };
  const watching = watch();
  return { signal: came.signal, closed, end: () => { over.abort(); return watching; } };
}
