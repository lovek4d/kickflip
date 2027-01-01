// Whose the waits on a build about to start again are, read from the launches due on built items (domain.mjs launchesDue).

// [A due launch is the board's until it fails, and the failure is stored](../docs/adr/2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md)
// The launches that start a card's own build again, which ends the waits whose row (wait-kinds.mjs) says 'restart' has them.
const STARTS = new Set(['resume', 'rerun', 'relaunch', 'restart']);
// → {due: the keys of the cards whose build the board is due to start again, failed: {at, error} of each whose last try
// at it failed, by key}
export function buildStarts(launches) {
  const starts = launches.filter((d) => STARTS.has(d.run));
  return { due: new Set(starts.map((d) => d.key)), failed: new Map(starts.filter((d) => d.failed).map((d) => [d.key, d.failed])) };
}
// A failure as a launch's request keeps it: error's words, and when it first failed, so that a later try failing too
// opens no second wait. was is the request's last one, if any.
export const launchFailure = (error, was) => ({ at: was?.at ?? new Date().toISOString(), error: error.message });
