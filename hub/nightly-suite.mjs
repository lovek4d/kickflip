// docs/adr/2026-11-15-2300-the-nightly-full-suite-runs-every-boards-main-and-files-a-task-on-failure.md
// The nightly full suite, an Overnight work job (overnight.mjs): once a night, in the night from the nightly time
// (schedule.mjs nightAt), the hub runs every board's tests in full on its main (board-repo.mjs mainRefOf), one board at a time, each once
// the host eases. A main that fails is filed on its board as an ask, a Triaging task its orchestrator sorts; a main that
// passes appends suite-passed {sha, night} to its board, for a board rule that acts on a passing night. Boards on one
// repo and ref run it once, filing a failure on the first and telling each of them a pass. The night and the last run, {at, runs: [{route, ok, href?, error?}]},
// are kept in ~/.claude/kickflip/suite-state.json, the night written as the run starts, so a restart never runs it twice.
import { appendEvent, listBoards, readState, saveJSON, suiteStateFile } from './boards.mjs';
import { boardRepo, mainRefOf } from './board-repo.mjs';
import { localDay, nightAt } from './schedule.mjs';
import { overnightOn } from './overnight.mjs';
import { git } from '../board/git.mjs';
import { onCheckout, repoRun, stoppedTests, testTurn, untilHostEases } from '../board/test-runs.mjs';
import { withinLimit } from '../board/test-watch.mjs';

// The night (the localDay it began) whose suite is due at `now`, else null: due in the night from the nightly time,
// unless state.night already names it. s: push.mjs readSettings.
export function suiteDue(now, s, state = {}) {
  const start = nightAt(now, s);
  if (!start) return null;
  const night = localDay(start);
  return state.night === night ? null : night;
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

const nightlyRun = (dir, board) => testTurn('the nightly suite', () => withinLimit(dir, { site: board.dir, name: 'Nightly full suite', suite: 'nightly' },
  (watch) => repoRun({ site: board.dir, say: () => {} })(dir, { env: { KICKFLIP_UPGRADE_TEST: '1' }, watch }), (tests) => tests.ok), { say: () => {}, site: board.dir, check: true });

const cardHref = (route, eventId) => `/${route}/#selectedCard=${encodeURIComponent(`ask:${eventId}`)}`;

// Runs the night's suite when it is due and Nightly full suite is on. runTests(dir, board) is the board's repo's whole
// run (board/test-runs.mjs repoRun with no base: its test script handed nothing, else every node test file), under its
// repo's nightly time limit (board/test-watch.mjs withinLimit), in its turn in the host's one test line, behind the lands (board/test-runs.mjs testTurn), with
// KICKFLIP_UPGRADE_TEST=1 for kickflip's upgrade test (bin/upgrade.test.mjs); eases() waits out a busy host. → {night, runs}, or null when nothing was due
export async function runNightlySuite({ now = new Date(), settings, manifest, runTests = nightlyRun, eases = () => untilHostEases({ say: () => {} }) }) {
  if (!overnightOn('suite')) return null;
  const state = readState(suiteStateFile(), {});
  const night = suiteDue(now, settings, state);
  if (!night) return null;
  saveJSON(suiteStateFile(), { ...state, night });
  const runs = [];
  // Each repo and ref run tonight → its short sha when its main passed, else null.
  const ran = new Map();
  for (const board of listBoards(manifest)) {
    try {
      const source = boardRepo(board.route, manifest);
      if (!source.repo) throw new Error('it has no repo folder');
      const ref = mainRefOf(source);
      // Boards on one folder each have a branch of their own following the same one, so they share its run.
      const key = `${source.copy ?? source.repo}\0${source.folder && source.local ? `refs/heads/${source.branch || 'main'}` : ref}`;
      if (ran.has(key)) {
        if (ran.get(key)) await appendEvent(board, 'suite-passed', { sha: ran.get(key), night });
        continue;
      }
      ran.set(key, null);
      await eases();
      const base = source.branch || 'main';
      const run = await onCheckout(source.repo, ref, 'for the nightly suite', async (dir) => ({ sha: git(dir, 'rev-parse', '--short', 'HEAD').out, tests: await runTests(dir, board) }));
      if (run.tests.ok) {
        ran.set(key, run.sha);
        await appendEvent(board, 'suite-passed', { sha: run.sha, night });
        runs.push({ route: board.route, ok: true });
        continue;
      }
      const eventId = await appendEvent(board, 'ask', { text: failureText(base, run.sha, run.tests), asked: { by: 'nightly' } });
      runs.push({ route: board.route, ok: false, href: cardHref(board.route, eventId) });
    } catch (e) {
      runs.push({ route: board.route, ok: false, error: e.message });
    }
  }
  saveJSON(suiteStateFile(), { night, last: { at: now.toISOString(), runs } });
  return { night, runs };
}
