// [Builders commit first, and new words stop their tests](../docs/adr/2026-12-24-0800-builders-commit-first-and-new-words-stop-their-tests.md)
// A builder's long command (test-command.mjs `test`, turn.mjs `turn`), stopped once new words reach its task.
import { setTimeout as sleep } from 'node:timers/promises';
import { sureRead } from '../shared/sure-read.mjs';
import { openBuild } from './builder-news.mjs';
import { BoardError } from './checks.mjs';
import { newsSince } from './run-notes.mjs';

export const STOPPED = 'stopped: new words arrived, no result';
const LOOK_MS = 1000;
// Watches for words for the card's builder, whose worktree is dir, from now until end(): signal aborts once any came,
// read since or not, as a run handed off to its log goes on while the builder's other commands read them. A helper's
// worktree hears none, since the words are its builder's. The words stay for the builder to read. A read that fails says
// nothing of them, so the command runs on.
export function watchWords(site, card, dir) {
  const since = new Date().toISOString();
  const came = new AbortController();
  const over = new AbortController();
  const look = () => sureRead('the command runs on', async () => {
    const open = await openBuild(site, card);
    return open?.record.worktree?.path === dir && newsSince(site, open.record, since);
  }).catch(() => false);
  const watch = async () => {
    while (!over.signal.aborted) {
      if (await look()) { came.abort(new BoardError(STOPPED)); return; }
      await sleep(LOOK_MS, undefined, { signal: over.signal }).catch(() => {}); // poll: test-words
    }
  };
  const watching = watch();
  return { signal: came.signal, end: () => { over.abort(); return watching; } };
}
