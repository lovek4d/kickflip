// `item set <key> --done --text "<why>"`: the orchestrator marks a task Done on its own, while the owner's Close switch
// is on ([The Close switch lets the orchestrator mark a task Done](../docs/adr/2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md)).
import { actorNow } from './actor.mjs';
import { cardName, refuseUnreadEdit } from './cards.mjs';
import { fail } from './checks.mjs';
import { closeCard } from './close.mjs';
import { UsageError, refsGiven } from './command-flags.mjs';

// flags: item set's, --done among them.
export async function closeOnSwitch(site, key, flags, options) {
  if (!site) throw new UsageError('item set --done needs --site <route>');
  if (Object.keys(flags).some((flag) => !['done', 'text', 'ref'].includes(flag))) throw new UsageError('--done takes only --text and --ref');
  const { text } = flags;
  const refs = refsGiven(flags);
  if (actorNow().role !== 'orchestrator') fail('only the orchestrator marks a task Done with --done');
  await refuseUnreadEdit(site, key);
  if (text === undefined) fail(`--done needs --text "<what was done, or why it closes without landing>", which becomes ${await cardName(site, key)}'s closing line`);
  return closeCard(site, key, 'switch', { text, refs }, options);
}
