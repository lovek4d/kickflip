// docs/adr/2026-12-01-1240-test-limits-count-from-the-last-finished-test.md
// The error exit-with-run.mjs writes as it ends a test file's process that went limit ms, its per-file limit, with no
// test finishing: from its start when finished is false, else from its last finished test. running names the tests it
// is in, holding what holds it open and waiting the commands its children run.
export function stalledMessage({ limit, finished, running, holding, waiting }) {
  const words = limit % 60000 ? `${limit / 1000} seconds` : `${limit / 60000} minutes`;
  return `Error: test file still running ${finished ? `${words} after its last finished test` : `after ${words}`}`
    + `${running.length ? `, in ${running.map((name) => `"${name}"`).join(', ')}` : ''}`
    + `, held open by ${holding}${waiting.length ? `, waiting on ${waiting.join('; ')}` : ''}\n`;
}
