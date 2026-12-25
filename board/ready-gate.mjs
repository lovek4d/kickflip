// A build starts on a Todo task only once it reads Ready, and on any task only with its go-ahead (go-ahead.mjs), which
// one past Todo without a Start, such as one put In Review with a PR of its own, never had: runs.mjs startBuilder asks
// this of every start but the owner's own tap, whatever its kind, agent or dispatch. A planner, a reader and a read-only
// helper build nothing (agent-kinds.mjs movesCard), a lander lands what is built, and the board's own rebase or CI fix
// run keeps an open PR able to merge, so each of those passes.
import { LANDER_AGENT, movesCard } from './agent-kinds.mjs';
import { cardName, loadToChange, shownCard } from './cards.mjs';
import { fail } from './checks.mjs';
import { refuseNoStart } from './go-ahead.mjs';

/** @param {string} site @param {string} key @param {{agent: string, kind?: string, writes?: boolean}} start */
export async function refuseUnready(site, key, { agent, kind, writes }) {
  if (agent === LANDER_AGENT || !movesCard({ kind, writes })) return;
  const { lane, phase } = await shownCard(site, key);
  if (lane === 'todo' && phase !== 'ready') {
    fail(phase === 'staging'
      ? `${key} reads staging, not ready, so no build starts on it: check it, then run item set ${key} --phase ready --text "<what you checked>", and the board's pull launches its builder`
      : `${key} reads ${phase}, not ready, so no build starts on it: ask for the owner's Start with thread ${key} --text "<why it can be built>" --implement, which stages it once they tap it`);
  }
  const { item } = await loadToChange(site, key);
  if (!item.rebase_run && !item.fix_run) refuseNoStart(await cardName(site, key), item);
}
