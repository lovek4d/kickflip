// A try manager's pull of one board's main from origin.
// [A local board's main pulls from origin on its own](../docs/adr/2026-11-03-1914-a-local-boards-main-pulls-from-origin-on-its-own.md)
import { boardRepo } from './board-repo.mjs';
import { originGitBy, pullSource } from './pull-main.mjs';

// run: the commands it runs (git); stateOf and persist: try.mjs's read and write of the board's try.json.
// → {pulls, pullMain}: pulls holds each pull under way, by its board's folder.
export function mainPulls({ run, stateOf, persist, stamp, event, log }) {
  const pulls = new Map();
  // Brings a board's main up to date (pull-main.mjs pullSource) and records try.json pull {at, error?, running?}, which
  // Main's refresh icon shows; new commits send the board main-pulled {branch, from, to, commits}. One pull runs at a time
  // on a board; a second call shares it. → {commits, error?}, or null for a board working in a folder with no origin
  function pullMain(board, manifest) {
    if (pulls.has(board.dir)) return pulls.get(board.dir);
    const running = (async () => {
      const source = boardRepo(board.route, manifest);
      const branch = source.branch || 'main';
      const { state } = stateOf(board);
      state.pull = { ...state.pull, running: true };
      persist(board);
      let pulled, error;
      try { pulled = await pullSource(source, branch, { run: originGitBy(run) }); error = pulled?.error; }
      catch (e) { error = e.message; }
      // A repo with no origin has nothing to show on the icon but a fault.
      if (pulled === null || (pulled?.origin === false && !error)) delete state.pull;
      else state.pull = { at: stamp(), ...(error ? { error } : {}) };
      persist(board);
      if (pulled === null) return null;
      if (error) log(`pull /${board.route}: ${error}`);
      const { from, to, commits = 0 } = pulled ?? {};
      if (commits) {
        log(`pull /${board.route}: ${branch} ${source.local ? 'fast-forwarded' : 'reset'} ${commits} commit${commits === 1 ? '' : 's'} to ${to.slice(0, 7)}`);
        try { await event(board, 'main-pulled', { branch, from, to, commits }); } catch (e) { log(`pull /${board.route}: could not send main-pulled (${e.message})`); }
      }
      return { commits, ...(error ? { error } : {}) };
    })().finally(() => pulls.delete(board.dir));
    pulls.set(board.dir, running);
    return running;
  }
  return { pulls, pullMain };
}
