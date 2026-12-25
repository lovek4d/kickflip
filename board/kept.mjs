// [A heavy command ends with the process that runs it](../docs/adr/2026-12-24-1745-a-heavy-command-ends-with-the-process-that-runs-it.md)
// Starting a heavy command, a `turn` command (turn.mjs) or a test run (test-runs.mjs), under a keeper (keeper.mjs).
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nodeBin } from '../bin/install.mjs';
import { stopAll } from '../shared/process-tree.mjs';

const KEEPER = fileURLToPath(new URL('./keeper.mjs', import.meta.url));

// argv run in cwd with env, tied to this process from its start: the pipe to its keeper is made by the spawn, and the
// keeper stops the command with everything it started once this process is gone, however it ended. What the command left
// running as it ended is stopped too. Each stop asks first and kills after grace ms (shared/process-tree.mjs stopAll),
// and unread is told when it can't read the process table. stdio is the command's stdin, stdout and stderr. hold is the
// open file of the run's entry in the host's line (turn-line.mjs holdFile), given to the keeper as it starts, so the
// entry counts as alive until the keeper has ended too; the command never gets it.
// → {child: the keeper, with those streams, started: the command's pid, which leads a session and group of its own, or
// null when it never ran, ended: {code, signal} once nothing of it is left, or a rejection saying why it couldn't start}
/** @param {string[]} argv
 *  @param {{cwd: string, env: NodeJS.ProcessEnv, stdio: import('node:child_process').StdioOptions & any[], hold: number | null, grace?: number, unread: (why: string) => void}} opts
 *  @returns {{child: import('node:child_process').ChildProcess, started: Promise<number | null>, ended: Promise<{code: number | null, signal: NodeJS.Signals | null}>}} */
export function startKept(argv, { cwd, env, stdio, hold, grace = 5000, unread }) {
  // A test run's own watch (exit-with-run.mjs) would end the keeper before it had stopped the command.
  const { NODE_OPTIONS: _, NODE_TEST_CONTEXT: __, ...own } = process.env;
  const child = spawn(nodeBin(), [KEEPER], { cwd, env: own, detached: true, stdio: [...stdio, 'pipe', ...(hold === null ? [] : [hold])] });
  const pipe = /** @type {import('node:net').Socket} */ (child.stdio[3]);
  pipe.on('error', () => {}); // the keeper is gone, which its exit says
  pipe.write(`${JSON.stringify({ argv, cwd, env, grace })}\n`);
  /** @type {{pid?: number, error?: string, code?: number | null, signal?: NodeJS.Signals | null}} */
  const said = {};
  const started = /** @type {PromiseWithResolvers<number | null>} */ (Promise.withResolvers());
  // readline passes its input's errors on as its own.
  readline.createInterface({ input: pipe }).on('error', () => {}).on('line', (line) => {
    const { unread: why, ...words } = JSON.parse(line);
    if (why) return unread(why);
    Object.assign(said, words);
    if (said.pid) started.resolve(said.pid);
  });
  const ended = Promise.all([
    new Promise((resolve, reject) => { child.once('exit', (code, signal) => resolve({ code, signal })).once('error', reject); }),
    new Promise((resolve) => { pipe.once('close', resolve); }),
  ]).then(async ([keeper]) => {
    if (said.error) throw new Error(said.error);
    if (said.code !== undefined) return { code: said.code, signal: said.signal ?? null };
    // The keeper was killed, so what it kept is stopped here.
    if (said.pid) await stopAll([said.pid], { grace, unread });
    return keeper;
  }).finally(() => started.resolve(null));
  ended.catch(() => {}); // the caller hears it, maybe only after it has waited on started
  return { child, started: started.promise, ended };
}
