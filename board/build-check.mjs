// [A builder hands off at once, and the board checks the build](../docs/adr/2026-12-22-1130-a-builder-hands-off-at-once-and-the-board-checks-the-build.md)
// The check of a build its builder handed off (hand-back-calls.mjs handOff), which the board's land pass starts as it
// starts a land, by `land run` (ready-land.mjs landReady).
import { checkFailed } from './build-resume.mjs';
import { appendStatus, loadToChange } from './cards.mjs';
import { BoardError } from './checks.mjs';
import { testHandBack } from './finish.mjs';
import { git } from './git.mjs';
import { handedBack } from './hand-back-calls.mjs';
import { buildCheck, landTo } from './land-moves.mjs';
import { recordedWorktree } from './runs.mjs';

// Tests the card's build as handed off, land its stored one. One that passes waits on the orchestrator's check, with the
// Next its hand-off set. One that fails resumes its builder with the refusal, or, when the board can't resume it, waits
// on the orchestrator as failed. Its end is written only while the card still waits on this hand-off at the commit it
// tested: a build resumed since, or one with a newer commit, is left as it is, and the pass checks what still waits.
// → {said, lines}
/** @param {string} site @param {string} key @param {import('./stored.d.ts').Land} land */
export async function checkBuild(site, key, { check: handOff }) {
  const check = buildCheck(site, key, handOff);
  const tree = await recordedWorktree(site, key);
  const tip = () => git(tree.path, 'rev-parse', 'HEAD').out;
  const dropped = { said: 'its check was dropped: the build changed since its hand-off', lines: [] };
  // A run that takes up a stopped one's hand-off finds the branch as that one left it, rebased or not.
  await check.testing(tip());
  try {
    await testHandBack(site, key, check);
  } catch (e) {
    if (!(e instanceof BoardError)) throw e;
    if (!await check.stands(tip())) return dropped;
    if (await checkFailed(site, key, e.message, e.hit)) throw new BoardError(`${e.message}\nThe board resumes its builder with that.`);
    const reason = e.message.split('\n')[0];
    await landTo(site, key, 'failed', { reason, check: handOff });
    await appendStatus(site, key, 'check-failed', { why: e.message });
    throw e;
  }
  if (!await check.pass(tip())) return dropped;
  return { said: 'its check passed', lines: [handedBack((await loadToChange(site, key)).item.next)] };
}
