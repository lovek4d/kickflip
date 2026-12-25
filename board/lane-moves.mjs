// The orchestrator's `item reopen` and `item review`: each sets the fact that lane-of.mjs and domain.mjs read the new
// lane from, with the orchestrator's reason in the move's thread line. Its third move is builder resume (resume.mjs).
// [Every lane move but into Done and out of Todo is the orchestrator's](../docs/adr/2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md)
import { hasPR } from '../shared/card-prs.mjs';
import { actorNow } from './actor.mjs';
import { movesCard } from './agent-kinds.mjs';
import { cardName, loadToChange, moveCard, parseKey, setItem, shownCard } from './cards.mjs';
import { fail, needSite, text } from './checks.mjs';
import { LANDER, LANES } from './domain.mjs';
import { handedBackAt, landRests, waitsToLand } from './land-records.mjs';
import { openLand } from './land-state.mjs';
import { builderFiles, readRecord } from './runs.mjs';
import { reopenCardTicket } from './task-ticket.mjs';

const orchestratorOnly = (command) => { if (actorNow().role !== 'orchestrator') fail(`only the orchestrator runs ${command}`); };

// `item reopen <key> --text <why>`: the owner's Reopen (cards.mjs recordOwnerTap) made by the orchestrator. A Done card
// moves to In Review with reopened_at, and its ticket reopens. ctx is reopenCardTicket's.
export async function reopenItem(site, key, why, ctx) {
  needSite(site);
  orchestratorOnly('item reopen');
  const reason = text(why, '--text');
  const { item } = await loadToChange(site, key);
  const name = await cardName(site, key);
  const card = await shownCard(site, key);
  // A landed card its owner step, release or Next holds in In Review is stored in Done.
  if (item.lane !== 'done' || card.lane !== 'done') fail(`${name} is ${LANES[card.lane]}, not Done, so there is nothing to reopen`);
  // Such a card reads Done whatever its reopened_at says (domain.mjs workItem's neverLanded).
  if (card.prs.length && card.prs.every((p) => p.status === 'closed')) fail(`every PR of ${name} closed unmerged, so it can't reopen; send it back to a builder with builder resume`);
  await moveCard(site, key, 'review', `reopened, ${reason}`);
  await reopenCardTicket(site, key, ctx);
}

// `item review <key> --text <why>`: an In Progress card with no builder running waits In Review for the owner's Done,
// as a verified build with nothing to land does (finish.mjs waitUnlanded). The record of a build the orchestrator
// stopped closes with it, and its worktree stays, so builder resume can take the card back.
export async function sendToReview(site, key, why) {
  needSite(site);
  orchestratorOnly('item review');
  const reason = text(why, '--text');
  const { source, item } = await loadToChange(site, key);
  const name = await cardName(site, key);
  const card = await shownCard(site, key);
  if (card.lane !== 'progress') fail(`${name} is ${LANES[card.lane]}, not In Progress, so item review has nothing to send`);
  const records = (await Promise.all((await builderFiles(source.dir, parseKey(key).id)).map((f) => readRecord(f)))).filter((r) => r?.started);
  const running = records.find((r) => (r.rerun || !(r.done || r.stopped)) && movesCard(r) && r.kind !== 'install');
  if (running) fail(`${name}'s ${running.label === LANDER ? LANDER : 'Builder'} still runs: stop it with agent stop, or wait for it to finish`);
  if (hasPR(item) || item.pushed) fail(`${name} has a PR or a pushed branch, which decides when it is In Review; send its builder back with builder resume`);
  if (openLand(item)?.check) fail(`${name}'s build hasn't passed the board's check: wait for it, or send it back with builder resume`);
  if (openLand(item)?.state === 'landing' || landRests(item, records) || waitsToLand(item, records)) fail(`${name}'s verified build waits to land: land it, or send it back with builder resume`);
  if (handedBackAt(records)) fail(`${name}'s build handed back: finish it with builder verified, or send it back with builder resume`);
  return setItem(site, key, { nothingLanded: `sent to review, ${reason}`, clearNext: true });
}
