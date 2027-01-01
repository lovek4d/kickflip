// [Done and Reopen answer before the ticket moves](../docs/adr/2027-01-01-1700-done-and-reopen-answer-before-the-ticket-moves.md)
// Which work a ticket's move holds up: none inside a board server's request (server-work.mjs), whose answer goes out
// while the move runs on; all of it elsewhere, since a command's own process mustn't end before the try.
import { AsyncLocalStorage } from 'node:async_hooks';

const behind = new AsyncLocalStorage();

// Runs fn, every move made in it left running behind its answer and counted by track (server-work.mjs).
export const answeringFirst = (track, fn) => behind.run(track, fn);

// move(), waited for, or inside answeringFirst left running, and then → undefined. name is what a stop says still ran.
/** @template T @param {string} name @param {() => Promise<T>} move @returns {Promise<T | undefined>} */
export async function behindAnswer(name, move) {
  const track = behind.getStore();
  if (!track) return move();
  track(move().catch((err) => console.error(`${name} failed:`, err.message)), { name });
}
