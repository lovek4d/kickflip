// [Every wait on a command is listed, and the list only shrinks](../docs/adr/2026-12-26-1040-every-wait-on-a-command-is-listed-and-the-list-only-shrinks.md)
// The only ways to run a command, or sleep, that hold this process still until it ends: a board server or the hub answers
// nobody meanwhile. Code a server may run uses board/git.mjs gitAsync, shared/gh.mjs gh or node's execFile instead.
// shared/waiting-command.test.mjs holds each file that uses these to its count.
export { spawnSync as spawnAndWait, execFileSync as execFileAndWait } from 'node:child_process';

export const sleepAndWait = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
