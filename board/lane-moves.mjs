// The orchestrator's `item reopen` and `item review`: each sets the fact that lane-of.mjs and domain.mjs read the new
// lane from, with the orchestrator's reason in the move's thread line. Its third move is builder resume (resume.mjs).
// [Every lane move but into Done and out of Todo is the orchestrator's](../docs/adr/2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md)
import { hasPR } from '../shared/card-prs.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { editItem } from './edit-item.mjs';
import { cancelStart } from './go-ahead.mjs';
import { talk } from './lane-of.mjs';
import { actorNow } from './actor.mjs';
import { movesCard } from './agent-kinds.mjs';
import { boardSource, cardName, loadToChange, moveCard, parseKey, setItem, shownCard } from './cards.mjs';
import { fail, needSite, text } from './checks.mjs';
import { LANDER, LANES, neverBuilt } from './domain.mjs';
import { handedBackAt, landRests, waitsToLand } from './land-records.mjs';
import { openLand } from './land-state.mjs';
import { builderFiles, readRecord } from './runs.mjs';
import { oweTicketMove, reopenCardTicket } from './task-ticket.mjs';

const orchestratorOnly = (command) => { if (actorNow().role !== 'orchestrator') fail(`only the orchestrator runs ${command}`); };

const recordsOf = (source, key) => sureRead("whether anything was built for it isn't known",
  async () => Promise.all((await builderFiles(source.dir, parseKey(key).id)).map((f) => readRecord(f))));

// A task nothing was ever built for, moved to Todo: discussing, its Start owed again. moveCard writes reopened_at as a
// task leaves Done, which keeps it from the Close switch; also edits it in that write. → the move's line
async function backToTodo(site, key, why, also) {
  await editItem(site, key, (item) => {
    item.reopened_unbuilt = true;
    cancelStart(item);
    talk(item);
  });
  return moveCard(site, key, 'todo', why, 'discussing', undefined, also);
}

// A Done task's reopening, the owner's Reopen and `item reopen` alike: to In Review, or to Todo when nothing was ever
// built for it. The move's write stores the ticket's reopen as owed, for reopenCardTicket. → {moved: the move's line,
// to: the lane}
// [A reopened task never built goes back to Todo](../docs/adr/2026-12-31-2140-a-reopened-task-never-built-goes-back-to-todo.md)
export async function reopenTask(site, key, why) {
  const { source, item } = await loadToChange(site, key);
  const to = neverBuilt(item, await recordsOf(source, key)) ? 'todo' : 'review';
  const tickets = await boardSource(site);
  const owe = (it) => oweTicketMove(it, tickets, 'reopen');
  return { to, moved: await (to === 'todo' ? backToTodo(site, key, why, owe) : moveCard(site, key, 'review', why, undefined, undefined, owe)) };
}

// Moves a task a reopen left In Review with nothing ever built to Todo, where its Start can be given. → whether it did
export async function returnUnbuilt(site, key) {
  const { source, item } = await loadToChange(site, key);
  if (item.lane !== 'review' || !item.reopened_at || !neverBuilt(item, await recordsOf(source, key))) return false;
  return Boolean(await backToTodo(site, key, 'reopened, and nothing was ever built for it'));
}

// returnUnbuilt over the built board's items, which the board server runs. → how many it moved
export async function returnUnbuiltTasks(site, items) {
  let moved = 0;
  for (const i of items) if (i.reopened && i.storedLane === 'review' && await returnUnbuilt(site, i.key)) moved++;
  return moved;
}

// `item reopen <key> --text <why>`: the owner's Reopen (cards.mjs recordOwnerTap) made by the orchestrator. A Done card
// moves as reopenTask says, and its ticket reopens. ctx is reopenCardTicket's. → the lane it went to
export async function reopenItem(site, key, why, ctx) {
  needSite(site);
  orchestratorOnly('item reopen');
  const reason = text(why, '--text');
  const { item } = await loadToChange(site, key);
  const name = await cardName(site, key);
  const card = await shownCard(site, key);
  // A landed card its owner step, release or Next holds in In Review is stored in Done.
  if (item.lane !== 'done' || card.lane !== 'done') fail(`${name} is ${LANES[card.lane]}, not Done, so there is nothing to reopen`);
  const { to } = await reopenTask(site, key, `reopened, ${reason}`);
  await reopenCardTicket(site, key, ctx);
  return to;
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
