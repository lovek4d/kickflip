// [A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)
// Whether a read that failed may stand as its fallback. The readers of kickflip's files give a fallback for a file they
// can't read, so a page still draws with one of its files broken. Work that writes from what it read runs inside sureRead,
// where such a read throws instead, however deep the reader is. A lock's work always is (hub/locks.mjs).
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { BoardError } from '../board/checks.mjs';

// What the running code does on a failed read, (file, error) → void; none where the fallback stands.
/** @type {AsyncLocalStorage<((file: string, error: NodeJS.ErrnoException) => void) | undefined>} */
const onFailed = new AsyncLocalStorage();

// Every reader with a fallback calls this before it gives the fallback. No such file is an answer, not a failure, and a
// file that doesn't parse, whose error has no code, was read: its bytes are kept (keep-bad.mjs) and it starts over.
/** @param {string} file @param {any} error */
export const failedRead = (file, error) => { if (error.code && error.code !== 'ENOENT') onFailed.getStore()?.(file, error); };

// Whether error e is a read or a write of a file that failed, which the next try may not: sureRead's own, or the file
// system's, each carrying its code. No such file and a process that couldn't start aren't.
/** @param {any} e */
export const isFailedRead = (e) => typeof e?.code === 'string' && e.code !== 'ENOENT' && !e.syscall?.startsWith('spawn');

// Runs fn, in which a failed read throws "<file> can't be read, so <so>". so: what then isn't known or done.
/** @template T @param {string} so @param {() => T} fn @returns {T} */
export const sureRead = (so, fn) => onFailed.run((file, error) => {
  throw Object.assign(new BoardError(`${path.basename(file)} can't be read, so ${so}: ${error.message}`), { code: error.code });
}, fn);

// Runs fn with each failed read's fallback standing, and adds {file, error} to unread for it, for a caller that both draws
// from what fn read and writes from it.
/** @template T @param {{file: string, error: Error}[]} unread @param {() => T} fn @returns {T} */
export const notingReads = (unread, fn) => onFailed.run((file, error) => { unread.push({ file, error }); }, fn);

// Runs fn and calls heard for each failed read in it, which any sureRead around it still hears.
/** @template T @param {(file: string, error: Error) => void} heard @param {() => T} fn @returns {T} */
export const heedingReads = (heard, fn) => {
  const outer = onFailed.getStore();
  return onFailed.run((file, error) => { heard(file, error); outer?.(file, error); }, fn);
};

// Runs fn as outside any sureRead: what a write sets going is not part of the work that wrote.
/** @template T @param {() => T} fn @returns {T} */
export const plainRead = (fn) => onFailed.run(undefined, fn);
