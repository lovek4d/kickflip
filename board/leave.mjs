// [A quiet run is asked about at 30 minutes, then hourly once left](../docs/adr/2026-12-31-0355-a-quiet-run-is-asked-about-at-30-minutes-then-hourly-once-left.md)
// `agent leave <file/id> --agent <name>`: the orchestrator read a quiet run's log and it still works. The run's record
// keeps when it was last active and when it was left (silence.mjs tooQuiet), and when it was looked at, reading its log
// being a look (run-looks.mjs). → {lines}
import { beside, ownsBuild } from './agent-kinds.mjs';
import { cardName, shownCard } from './cards.mjs';
import { fail } from './checks.mjs';
import { editRecord } from './edit-item.mjs';
import { builderFile } from './runs.mjs';

/** @param {string} site @param {string} key @param {{agent: string}} f */
export async function leaveAgent(site, key, { agent }) {
  const card = await shownCard(site, key);
  const ref = await cardName(site, key);
  const open = card.agents.filter((a) => a.started && !a.done && !a.unlaunched);
  // A wait names the card's build main, whichever of its records it is on.
  const run = open.find((a) => a.name === agent) ?? (ownsBuild(agent) ? open.find((a) => ownsBuild(a.name)) : undefined);
  if (!run) fail(`${ref} has no agent ${agent} running`);
  // A run beside the work is judged by itself, and any other by the card's builder line.
  const seen = beside(run) ? card.besideRuns.find((r) => r.name === run.name)
    : card.builder && { ...card.builder, gone: card.builder.gone || card.builder.alive === false };
  if (seen?.gone) fail(`${ref}'s ${agent} run isn't running: its process is gone, so see to it as its wait says`);
  if (!seen?.stale) fail(`${ref}'s ${agent} run isn't quiet: there is nothing to leave`);
  const at = new Date().toISOString();
  await editRecord(await builderFile(site, key, undefined, run.name), (record) => {
    if (record.started !== run.started || record.done) fail(`${ref}'s ${agent} run has just ended`);
    record.left = { at, silentSince: seen.silentSince };
    record.looked_at = at;
  });
  return { lines: [`left ${ref}'s ${agent} run: it reads quiet again in an hour while it shows no activity, or 30 minutes after it next does`] };
}
