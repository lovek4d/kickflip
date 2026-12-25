// [A heavy command ends with the process that runs it](../docs/adr/2026-12-24-1745-a-heavy-command-ends-with-the-process-that-runs-it.md)
// The process above a heavy command, started by kept.mjs startKept with a pipe to its starter as fd 3. The pipe's first
// line says what to run: {argv, cwd, env, grace}. It runs that detached, so the command leads a session numbered by its
// pid, and answers in lines: {pid} once it runs or {error} when it can't, {unread} when the process table can't be read
// as it is stopped, and {code, signal} once it has ended and nothing it started is left.
// The kernel closes the pipe however the starter ends, a kill or a crash included. The keeper then stops everything the
// command started (shared/process-tree.mjs) and exits. fd 4, when it is given one, is the open file of its starter's hold
// (shared/hold.mjs), which it keeps by being alive, so the host's line waits for it. The command gets neither.
import net from 'node:net';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { stopAll } from '../shared/process-tree.mjs';

const starter = new net.Socket({ fd: 3, readable: true, writable: true });
starter.on('error', () => {}); // the starter is gone, which 'close' says
const tell = (words) => { if (starter.writable) starter.write(`${JSON.stringify(words)}\n`); };
const finish = (words) => { if (starter.writable) starter.end(`${JSON.stringify(words)}\n`, () => process.exit()); else process.exit(); };

// A stop of a whole agent asks the keeper to end too. It ends once its command has.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {});

/** @type {() => any} */
let gone = () => process.exit();
starter.once('close', () => gone());
// readline passes its input's errors on as its own, which would end the keeper before it had stopped the command.
readline.createInterface({ input: starter }).on('error', () => {}).once('line', (line) => {
  const { argv: [cmd, ...args], cwd, env, grace } = JSON.parse(line);
  const command = spawn(cmd, args, { cwd, env, detached: true, stdio: 'inherit' });
  let stopping;
  const stop = () => (stopping ??= stopAll([command.pid], { grace, unread: (why) => tell({ unread: why }) }));
  command.once('error', (e) => finish({ error: e.message }));
  if (!command.pid) return;
  gone = stop;
  command.once('exit', async (code, signal) => { await stop(); finish({ code, signal }); });
  tell({ pid: command.pid });
});
