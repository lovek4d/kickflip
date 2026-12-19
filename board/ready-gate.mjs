// A build starts on a Todo task only once it reads Ready, which only the owner's Implement or Reply leads to: runs.mjs
// startBuilder asks this of every start but the owner's own tap, whatever its kind, agent or dispatch. A planner, a
// reviewer and a read-only helper build nothing (agent-kinds.mjs movesCard), a lander lands what is built, and a task
// past Todo has a build to take up again, so each of those passes.
import { LANDER_AGENT, movesCard } from './agent-kinds.mjs';
import { shownCard } from './cards.mjs';
import { fail } from './checks.mjs';

/** @param {string} site @param {string} key @param {{agent: string, kind?: string, writes?: boolean}} start */
export async function refuseUnready(site, key, { agent, kind, writes }) {
  if (agent === LANDER_AGENT || !movesCard({ kind, writes })) return;
  const { lane, phase } = await shownCard(site, key);
  if (lane !== 'todo' || phase === 'ready') return;
  fail(phase === 'staging'
    ? `${key} reads staging, not ready, so no build starts on it: check it, then run item set ${key} --phase ready --text "<what you checked>", and the board's pull launches its builder`
    : `${key} reads ${phase}, not ready, so no build starts on it: ask for the owner's Implement with thread ${key} --text "<why it can be built>" --implement, which stages it once they tap it`);
}
