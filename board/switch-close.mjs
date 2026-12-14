// `item set <key> --done --text "<why>"`: the orchestrator marks a task Done on its own, while the owner's Close switch
// is on ([The Close switch lets the orchestrator mark a task Done](../docs/adr/2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md)).
import { actorNow } from './actor.mjs';
import { allowed } from './autonomous.mjs';
import { appendRecord, appendStatus, cardName, loadItem, refuseUnreadEdit, setItem } from './cards.mjs';
import { openRuns } from './runs.mjs';
import { BoardError } from './checks.mjs';
import { UsageError, refsGiven } from './command-flags.mjs';

const fail = (message) => { throw new BoardError(message); };

// flags: item set's, --done among them.
export async function closeOnSwitch(site, key, flags, options) {
  if (!site) throw new UsageError('item set --done needs --site <route>');
  if (Object.keys(flags).some((flag) => !['done', 'text', 'ref'].includes(flag))) throw new UsageError('--done takes only --text and --ref');
  const { text } = flags;
  const refs = refsGiven(flags);
  if (actorNow().role !== 'orchestrator') fail('only the orchestrator marks a task Done with --done');
  await refuseUnreadEdit(site, key);
  const { item } = await loadItem(site, key);
  const name = await cardName(site, key);
  if (!(await allowed(site, 'close'))) fail(`The Close switch is off on this board, so Done is the owner's: reply ${key} --text "<answer>" --close (or thread ${key} --close) waits for it`);
  if (text === undefined) fail(`--done needs --text "<what was done, or why it closes without landing>", which becomes ${name}'s closing line`);
  if (item.lane === 'done') fail(`${name} is already Done`);
  if (item.reopened_at) fail(`the owner reopened ${name}; it closes on the owner's Done`);
  if (item.owner_step) fail(`${name} waits on the owner's step "${item.owner_step}"; it closes on the owner's Done`);
  if (item.release) fail(`${name} waits on its release ${item.release.tag}, so it closes once that publishes`);
  if ((await openRuns(site, key)).length) fail(`${name} can't close while an agent still runs on it: stop it with builder stop, or wait for it to finish`);
  const result = await setItem(site, key, { done: true, text, refs }, options);
  await appendStatus(site, key, 'switch-closed');
  await appendRecord(site, key, { call: 'close-on-switch', result: 'closed', reason: text, inputs: { switch: 'close' } }, { once: false });
  return result;
}
