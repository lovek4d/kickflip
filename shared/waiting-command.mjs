// [Every wait on a command is listed, and the list only shrinks](../docs/adr/2026-12-26-1040-every-wait-on-a-command-is-listed-and-the-list-only-shrinks.md)
// The only ways to run a command that hold this process still until it ends: a board server or the hub answers nobody
// meanwhile. Code a server may run uses board/git.mjs gitAsync, shared/gh.mjs gh or node's execFile instead.
// shared/waiting-command.test.mjs holds each file that uses these to its count.
// [A server that would wait on a command throws](../docs/adr/2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md)
import { execFileSync, spawnSync } from 'node:child_process';

let server = null;
// From here on a wait in this process throws. Only a server's own entry script calls it, with the server's name: a test's
// server shares its process with the test, which waits as it likes.
/** @param {string} name */
export const refuseWaits = (name) => { server = name; };

/** @template {(...args: any[]) => any} Run @param {Run} run @returns {Run} */
const unlessServer = (run) => /** @type {Run} */ ((command, ...rest) => {
  if (server) throw new Error(`${server} would answer nobody while it waited on ${command}: run it without waiting (board/git.mjs gitAsync, shared/gh.mjs gh, or node's execFile)`);
  return run(command, ...rest);
});
export const spawnAndWait = unlessServer(spawnSync);
export const execFileAndWait = unlessServer(execFileSync);
