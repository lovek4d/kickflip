// docs/adr/2026-11-15-2300-the-nightly-full-suite-runs-every-boards-main-and-files-a-task-on-failure.md
// The nightly full suite, an Overnight work job (overnight.mjs): once a night, in the night from the nightly time
// (schedule.mjs nightAt), the hub runs every board's tests in full on its main (board-repo.mjs mainRefOf), one board at a time, each once
// the host eases. A main that fails is filed on its board as an ask, a Triaging task its orchestrator sorts; a main that
// passes appends suite-passed {sha, night} to its board, for a board rule that acts on a passing night. Boards on one
// repo and ref run it once, filing a failure on the first and telling each of them a pass.
//
// ~/.claude/kickflip/suite-state.json is {night, last, tonight?}. last is the last finished night's, {at, runs:
// [{route, ok, href?, error?, chromeLost?}]}, chromeLost being nodeTests'. tonight is there while night is unfinished,
// {at, runs: {<repo and ref>: {route, starts?, base?, sha?, ok?, text?, error?, href?, chromeLost?}}}, each result saved as its tests end, so a hub that restarts takes up
// the repos and refs with none. What a board is told is looked for in its events first, so none is told or filed twice.
import { appendEvent, listBoards, readState, saveJSON, suiteStateFile } from './boards.mjs';
import { boardRepo, mainRefOf } from './board-repo.mjs';
import { localDay, nightAt } from './schedule.mjs';
import { overnightOn } from './overnight.mjs';
import { readEvents } from '../board/files.mjs';
import { gitAsync } from '../board/git.mjs';
import { untilHostEases } from '../board/host-eases.mjs';
import { chromeLostWords, onCheckout, repoRun, stoppedTests, testTurn } from '../board/test-runs.mjs';
import { withinLimit } from '../board/test-watch.mjs';
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';

// Starts of one run with no result before it counts as failed, so a suite that takes the hub down can't repeat all night.
const MAX_STARTS = 3;

// The night (the localDay it began) whose suite is due at `now`, else null: due in the night from the nightly time,
// until state.night names it with nothing left of it in state.tonight. s: push.mjs readSettings.
export function suiteDue(now, s, state = {}) {
  const start = nightAt(now, s);
  if (!start) return null;
  const night = localDay(start);
  return state.night === night && !state.tonight ? null : night;
}

// The task a failed run files: its first line is its title.
function failureText(base, sha, tests) {
  const total = tests.pass + tests.fail;
  const what = tests.hung ? stoppedTests(tests.hung)
    : total ? `${tests.fail} of ${total} tests failed` : tests.error;
  const failures = tests.failures || [];
  return [
    `Nightly full suite failed on ${base} at ${sha}: ${what}.`,
    ...(failures.length ? ['', ...failures.map((f) => `- ${f}`)] : ['', tests.error || 'The runner named no failing test.']),
    '',
    tests.log ? `Full output: ${tests.log}` : tests.logError || 'The full output was not saved.',
  ].join('\n');
}

const unfinishedText = ({ base, sha, starts }) => `Nightly full suite failed on ${base} at ${sha}: it started ${starts} times tonight with no result.\n\nEach run was cut off by the hub stopping, so the suite may be what stops it.`;

// signal, as the hub stops, ends the tests, and the run throws its reason.
const nightlyRun = (dir, board, { signal }) => withinLimit(dir, { site: board.dir, name: 'Nightly full suite', suite: 'nightly' },
  (watch) => repoRun({ site: board.dir, say: () => {} })(dir, { env: { KICKFLIP_UPGRADE_TEST: '1' }, watch }), (tests) => tests.ok, signal);

const cardHref = (route, eventId) => `/${route}/#selectedCard=${encodeURIComponent(`ask:${eventId}`)}`;

// Tells board what run came to, unless its events already say it was told tonight. A failure is filed on run's own
// board, and run.href links the task.
async function tell(board, run, night) {
  if (run.error || (!run.ok && board.route !== run.route)) return;
  const events = await sureRead('the nightly suite tells it at its next check', () => readEvents(board.dir));
  if (run.ok) {
    if (!events.some((e) => e.kind === 'suite-passed' && e.data?.night === night)) await appendEvent(board, 'suite-passed', { sha: run.sha, night });
    return;
  }
  const filed = events.find((e) => e.kind === 'ask' && e.data?.asked?.by === 'nightly' && e.data.asked.night === night);
  run.href = cardHref(board.route, filed?.id ?? await appendEvent(board, 'ask', { text: run.text, asked: { by: 'nightly', night } }));
}

// The hub's runs of the suite, one at a time, each told to log. stop(), as the hub stops, aborts the one out, which the
// next hub takes up from suite-state.json. → {run(opts): runNightlySuite's, stop()}
export function suiteRunner(log) {
  let running = null;
  const stopped = new AbortController();
  const said = (x) => [`${x.route} ${x.ok ? 'ok' : x.error ? `couldn't run (${x.error})` : 'failed, filed a task'}`, ...(x.chromeLost ?? []).map(chromeLostWords)].join(', ');
  return {
    run: (opts) => running ||= runNightlySuite({ ...opts, signal: stopped.signal })
      .then((r) => { if (r) log(`nightly suite ${r.night}: ${r.runs.map(said).join('; ') || 'no board'}`); })
      .catch((e) => log(stopped.signal.aborted ? 'nightly suite stopped with the hub' : `nightly suite failed: ${e.message}`))
      .finally(() => { running = null; }),
    stop: () => stopped.abort(),
  };
}

// Runs what is left of the night's suite when it is due and Nightly full suite is on. Each repo's run takes a turn in the
// host's one line, behind the lands (board/test-runs.mjs testTurn), and counts its start and saves its result while it
// holds it, so a hub restart, which waits for the turn, can't come between the tests ending and the save.
// runTests(dir, board, {signal}) is the board's repo's whole run (board/test-runs.mjs repoRun with no base: its test
// script handed nothing, else every node test file), under its repo's nightly time limit (board/test-watch.mjs
// withinLimit), with KICKFLIP_UPGRADE_TEST=1 for kickflip's upgrade test (bin/upgrade.test.mjs); eases({signal}) waits
// out a busy host once its turn has come. signal aborts as the hub stops: a wait or a run it cuts off throws its reason, and so does the call,
// telling no board more. A board whose files can't be read or written leaves the night unfinished, and the call throws
// once the others have run.
// → {night, runs}, or null when nothing was due
/** @param {{now?: Date, settings: any, manifest: any, runTests?: any, eases?: any, signal?: AbortSignal}} opts */
export async function runNightlySuite({ now = new Date(), settings, manifest, runTests = nightlyRun, signal = new AbortController().signal, eases = () => untilHostEases({ job: { card: 'the nightly suite', kind: 'check' }, say: () => {}, signal }) }) {
  if (!sureRead('the nightly suite waits for its next check', () => overnightOn('suite'))) return null;
  const state = readState(suiteStateFile(), {});
  const night = suiteDue(now, settings, state);
  if (!night) return null;
  const tonight = state.night === night ? state.tonight : { at: now.toISOString(), runs: {} };
  const save = () => saveJSON(suiteStateFile(), { night, last: state.last, tonight });
  save();
  const unfinished = [];
  const keys = new Set();
  for (const board of listBoards(manifest)) {
    signal.throwIfAborted();
    try {
      let source, ref, key;
      try {
        source = sureRead('the nightly suite runs it at its next check', () => boardRepo(board.route, manifest));
        if (!source.repo) throw new Error('it has no repo folder');
        ref = mainRefOf(source);
        // Boards on one folder each have a branch of their own following the same one, so they share its run.
        key = `${source.copy ?? source.repo}\0${source.folder && source.local ? `refs/heads/${source.branch || 'main'}` : ref}`;
      } catch (e) {
        if (isFailedRead(e)) throw e;
        keys.add(board.route);
        tonight.runs[board.route] = { route: board.route, ok: false, error: e.message };
        continue;
      }
      keys.add(key);
      const run = tonight.runs[key] ||= { route: board.route };
      if (run.ok === undefined) {
        try {
          if (run.starts >= MAX_STARTS) Object.assign(run, { ok: false, text: unfinishedText(run) });
          else {
            const base = source.branch || 'main';
            // [A nightly run's result is saved before it gives its turn back](../docs/adr/2026-12-26-1207-a-nightly-runs-result-is-saved-before-it-gives-its-turn-back.md)
            await onCheckout(source.repo, ref, 'for the nightly suite', async (dir) => {
              const sha = (await gitAsync(dir, 'rev-parse', '--short', 'HEAD')).out;
              await testTurn('the nightly suite', async () => {
                await eases({ signal });
                Object.assign(run, { base, sha, starts: (run.starts || 0) + 1 });
                save();
                const tests = await runTests(dir, board, { signal });
                Object.assign(run, { ok: tests.ok }, tests.chromeLost?.length ? { chromeLost: tests.chromeLost } : {}, tests.ok ? {} : { text: failureText(base, sha, tests) });
                save();
              }, { say: () => {}, site: board.dir, check: true, signal });
            });
          }
        } catch (e) {
          if (signal.aborted || isFailedRead(e)) throw e;
          Object.assign(run, { ok: false, error: e.message });
        }
        save();
      }
      signal.throwIfAborted();
      await tell(board, run, night);
      save();
    } catch (e) {
      signal.throwIfAborted();
      unfinished.push(`${board.route}: ${e.message}`);
    }
  }
  if (unfinished.length) throw new Error(unfinished.join('; '));
  const runs = Object.entries(tonight.runs).filter(([key]) => keys.has(key))
    .map(([, { route, ok, href, error, chromeLost }]) => ({ route, ok, ...(href ? { href } : {}), ...(error ? { error } : {}), ...(chromeLost ? { chromeLost } : {}) }));
  saveJSON(suiteStateFile(), { night, last: { at: tonight.at, runs } });
  return { night, runs };
}
