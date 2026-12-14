// docs/adr/2026-12-14-0130-a-failing-slack-send-is-given-up.md
// ~/.claude/kickflip/slack-failures.json {<send id>: {tries, gave_up?}}: how often each owed send (slack-out.mjs) has
// failed, and the ones given up, which are owed no longer. A send that posts is forgotten.
import os from 'node:os';
import path from 'node:path';
import { editJSON, readJSON } from '../board/files.mjs';

export const SLACK_TRIES = 5;
// Slack's words for a failure no later try can change: no such message, or the reaction is there.
const HOPELESS = /message_not_found|already_reacted/i;

const failuresFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'slack-failures.json');

// Counts one failure of send id. → whether this one gives it up
export async function countFailure(id, error) {
  return editJSON(failuresFile(), (all) => {
    const tries = (all[id]?.tries || 0) + 1;
    const gaveUp = tries >= SLACK_TRIES || HOPELESS.test(error);
    all[id] = { tries, ...(gaveUp ? { gave_up: true } : {}) };
    return gaveUp;
  });
}
export const giveUp = (id) => editJSON(failuresFile(), (all) => { all[id] = { ...all[id], gave_up: true }; });
export async function forgetFailures(id) {
  if ((await readJSON(failuresFile(), {}))[id]) await editJSON(failuresFile(), (all) => { delete all[id]; });
}
// → the ids of the sends given up
export const givenUp = async () => new Set(Object.entries(await readJSON(failuresFile(), {})).filter(([, f]) => f.gave_up).map(([id]) => id));
