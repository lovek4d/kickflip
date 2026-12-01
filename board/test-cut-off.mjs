// docs/adr/2026-11-24-2240-a-test-file-cut-off-by-the-runs-limit-reruns-on-its-own.md
// The exit code of a test file's process ended by its run's cutoff, near it or started after it (exit-with-run.mjs),
// which nodeTests reads in the runner's TAP to tell a cut-off file from a failing one. 75 is EX_TEMPFAIL: try again.
export const CUT_OFF_EXIT = 75;

// docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md
// What exit-with-run.mjs does with a test file's process, from began, when it started; ends, the run's end for its files
// (KICKFLIP_TEST_RUN_ENDS); limit, the per-file limit; and runLimit, the run's own, all in ms. → {notStarted: the error}
// when it started at or after ends; else {delay, exit, message}: it ends delay ms on, at the per-file limit (exit 1) or
// at ends when that comes first (CUT_OFF_EXIT), and message({elapsed, holding, waiting}) is its error, from the ms it
// ran, what holds it open and the commands its children run.
export function decide({ began, ends, limit, runLimit }) {
  const cutoffWords = `the run's ${runLimit % 60000 ? `${runLimit / 1000}-second` : `${runLimit / 60000}-minute`} cutoff`;
  if (began >= ends) return { notStarted: `Error: test file not started: ${cutoffWords} is near\n` };
  const atCutoff = ends - began < limit;
  const when = (elapsed) => (atCutoff
    ? `near ${cutoffWords} after ${roughly(elapsed)}`
    : `after ${limit % 60000 ? `${limit / 1000} seconds` : `${limit / 60000} minutes`}`);
  return {
    delay: atCutoff ? ends - began : limit,
    exit: atCutoff ? CUT_OFF_EXIT : 1,
    message: ({ elapsed, holding, waiting }) => `Error: test file still running ${when(elapsed)}, held open by ${holding}${waiting.length ? `, waiting on ${waiting.join('; ')}` : ''}\n`,
  };
}
const roughly = (ms) => (ms < 120000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60000)} minutes`);
