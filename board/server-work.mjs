// [A stopping board takes no new work and has 15 seconds to finish](../docs/adr/2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md)
// What a board server (server.mjs) has under way, by name, and its stop. From stop() on, a request that changes something
// is refused before anything reads it, and no pass of the server's own starts; what had begun runs on, and finished()
// waits for it. Reads are answered until the end and never hold it.
import { boardPass } from './board-pass.mjs';
import { BoardError } from './checks.mjs';
import { inStopScope } from './stop-scope.mjs';
import { answeringFirst } from './ticket-behind.mjs';
import { changes, refuseRestarting } from '../shared/restarting.mjs';

// The one POST a stopping server still takes: word of a write another process made, which changes nothing itself and
// keeps the reads right.
const TOLD = '/_claude/changed';

/** @typedef {{name?: string, read?: boolean}} Entry name: what a stop past its limit says still ran; read: a stop doesn't wait for it */

// → {track, settled, pass, launcher, request, stop, stopping, finished, names}
export function serverWork() {
  /** @type {Map<Promise<void>, Entry>} */
  const running = new Map();
  const stopped = new AbortController();
  const stopping = () => stopped.signal.aborted;
  const holding = () => [...running].filter(([, entry]) => !entry.read);

  // work: a promise nothing else may await, counted as under way until it settles. → work
  /** @template T @param {T} work @param {Entry} [entry] @returns {T} */
  function track(work, entry = {}) {
    const done = Promise.resolve(work).then(() => {}, () => {}).finally(() => running.delete(done));
    running.set(done, entry);
    return work;
  }

  return {
    track,
    stopping,
    stop: () => stopped.abort(),
    // Resolves once nothing is under way, what that work started included.
    async settled() { while (running.size) await Promise.all(running.keys()); },
    // The same for the work a stop waits for, and then the reads going at that moment.
    async finished() {
      for (let left = holding(); left.length; left = holding()) await Promise.all(left.map(([done]) => done));
      await Promise.all(running.keys());
    },
    // What a stop is waiting for, each name once.
    names: () => [...new Set(holding().flatMap(([, { name }]) => (name ? [name] : [])))],
    // A check of the server's own (board-pass.mjs), which a stopping server doesn't start.
    /** @param {string} name @param {() => any} fn */
    pass: (name, fn) => boardPass(name, () => (stopping() ? undefined : track(fn(), { name }))),
    // [A board server launches agents only while it answers](../docs/adr/2026-12-30-1843-a-board-server-launches-agents-only-while-it-answers.md)
    // launch (agents.mjs launchAgent's arguments and answer), which a stopping server refuses: what a launch opens first,
    // such as its worktree, takes seconds, so the stop is looked for again here. The refusal is a hold, which leaves the
    // launch due (launch-attempt.mjs).
    /** @template A, R @param {(args: A) => Promise<R>} launch @returns {(args: A) => Promise<R>} */
    launcher: (launch) => async (args) => {
      if (stopping()) throw Object.assign(new BoardError('the board server was restarting'), { hold: 'restarting' });
      return launch(args);
    },
    // Answers req with run(entry), whose entry's name run may add to, unless the stop turns it away.
    /** @param {any} req @param {any} res @param {(entry: Entry) => Promise<any>} run */
    request(req, res, run) {
      const path = req.url.split('?')[0];
      const read = !changes(req) || path.endsWith(TOLD);
      if (stopping() && !read) return refuseRestarting(req, res);
      const entry = { name: `${req.method} ${path}`, read };
      return track(inStopScope(stopped.signal, () => answeringFirst(track, () => run(entry))), entry);
    },
  };
}
