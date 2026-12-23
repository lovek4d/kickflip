// A task's own ticket: linking or making it, reopening it with its card, retrying a move of it that failed, and what a
// split Parent's comes to once its last slice closes.
// [A split's slice gets its own ticket](../docs/adr/2026-12-14-0350-a-splits-slice-gets-its-own-ticket.md)
import fs from 'node:fs/promises';
import path from 'node:path';
import { doneCloses, resolveTicket, ticketIn, moveTicket, reopenTicket } from '../tickets/tickets.mjs';
import { renderCites } from './cites.mjs';
import { BoardError, fail } from './checks.mjs';
import { boardRepoOf } from './settings.mjs';
import { planPath } from './questions.mjs';
import { editItem } from './edit-item.mjs';
import { editJSON, itemSources, readJSON } from './files.mjs';
import { builtCards } from './snapshot.mjs';
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';
import { holderOf } from './shared-ticket.mjs';
import { ticketPlace } from './lane-of.mjs';
import { allowed } from './autonomous.mjs';
import { LANES, MOVE } from './domain.mjs';
import { appendStatus, appendThreadLine, boardSource, boardTasks, loadItem, placeIn, threadFile } from './cards.mjs';

const NO_SOURCE = 'this board has no ticket source, so its tasks get no tickets; pick GitHub issues or Linear in Board settings first';

// Links ticket, or makes one from the card's title and body (its notes file, else body), in the board's source, setting
// item.ticket, and ticket_created when kickflip made it. source is the card's item file's {file, dir}. A board with no
// source has no tickets, so its cards stay tasks (docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md).
// The one way a ticket is made or linked (board/ticket-paths.test.mjs). A ticket is one open task's on its board, so
// linking one another open task holds is refused. A made ticket is part of the one it stands in for: the ticket it
// replaces, which another open task holds (changeItem's --new-ticket), or a split's Parent's.
export async function assignTicket(site, itemFile, item, ticket, options, source, body) {
  const tickets = (await boardSource(site)) || fail(NO_SOURCE);
  try {
    body ??= ticket === undefined && item.plan ? await fs.readFile(await planPath(source.dir, item.plan), 'utf8') : item.notes || '';
    // A made ticket's body leaves the board, so the notes' task keys go as their external forms (cites.mjs renderCites).
    if (ticket === undefined && site) body = renderCites((await boardTasks(site)).tasks, body);
    const part = ticket === undefined ? item.ticket ?? (item.split && item.parent ? (await loadItem(site, item.parent)).item.ticket : undefined) : undefined;
    const r = await resolveTicket(tickets, { ticket, title: item.title, body, repo: boardRepoOf(site, itemFile), parent: ticketIn(tickets, part) ? part : undefined, place: ticketPlace(item) ?? undefined }, options);
    const holder = site && await holderOf(site, { file: source.file, id: item.id }, r.ticket);
    if (holder) fail(`${r.ticket} is ${holder}'s ticket, and a ticket is one task's: a split's slice gets its own when it goes ready, or pass --new-ticket`);
    item.ticket = r.ticket;
    if (r.created) item.ticket_created = true; else delete item.ticket_created;
  } catch (e) { if (e instanceof BoardError) throw e; fail(e.message); }
}

// Error e of a save that failed once ticket was made for it, its message also naming the ticket, which stays, and link,
// the command that links it.
export function stranded(e, ticket, link) {
  e.message = `${e.message}. Its ticket ${ticket} was already made and stays: link it with ${link}`;
  return e;
}

// Whether card item {file, id}'s ticket is another open task's too, so --new-ticket may give it one of its own.
export const ticketShared = async (site, file, item) => Boolean(item.ticket && await holderOf(site, { file, id: item.id }, item.ticket));

// docs/adr/2026-11-21-2349-a-failed-ticket-move-is-retried-on-the-hubs-poll-and-an-untagged-release-offers-its-tag.md
// A card's ticket move that failed (tickets/tickets.mjs moveTicket's or reopenTicket's ticket-failed) is kept on the item
// as ticket_retry, the target it asked for ('reopen' for a reopen), for the hub's poll to try again
// (hub/ticket-retry.mjs); a later move of the card's ticket that went through, or needed nothing, clears it.
export async function keepTicketRetry(site, key, target) {
  await editItem(site, key, (item) => { if (target) item.ticket_retry = target; else delete item.ticket_retry; });
}

// The stored ticket_retry targets that reopen a ticket: a reopen's, and 'restart', whose work starts too.
const REOPENS = ['reopen', 'restart'];

/** @param {any} target the stored ticket_retry, or 'reopen' */
async function tryTicketMove(site, key, target, ctx) {
  const { itemFile, item } = await loadItem(site, key);
  const at = { ...ctx, repo: boardRepoOf(site, itemFile) };
  const tickets = await boardSource(site);
  return REOPENS.includes(target) ? reopenTicket(tickets, item, { ...at, working: target === 'restart' }) : moveTicket(tickets, item, target, at);
}

// A reopen of card key, the owner's or the orchestrator's, reopens its ticket; 'restart' puts it in the team's started
// state, for a reopen whose work starts. A failed reopen leaves the card reopened, with its thread line.
// ctx is reopenTicket's.
// [A Reopen reopens the card's ticket](../docs/adr/2026-12-16-1631-a-reopen-reopens-the-cards-ticket.md)
export async function reopenCardTicket(site, key, ctx, target = 'reopen') {
  const moved = await tryTicketMove(site, key, target, ctx);
  if (moved) await appendStatus(site, key, moved.kind, moved.inputs);
  await keepTicketRetry(site, key, moved?.kind === 'ticket-failed' ? target : null);
}

// One retry of the card's failed ticket move, with no new line while it fails again: a card no longer where the move
// wanted it (a Done ticket's card reopened, a reopened ticket's card Done, a Todo ticket's card back in Backlog) has it
// dropped. → true when the move went through.
export async function retryTicketMove(site, key, ctx = {}) {
  const { item } = await loadItem(site, key);
  const target = /** @type {string | undefined} */ (item.ticket_retry);
  if (!target) return false;
  const done = item.lane === 'done';
  if ((['done', 'wontdo'].includes(target) && !done) || (REOPENS.includes(target) && done) || (target === 'todo' && ticketPlace(item) !== 'todo')) { await keepTicketRetry(site, key, null); return false; }
  const moved = await tryTicketMove(site, key, target, ctx);
  if (moved?.kind === 'ticket-failed') return false;
  await keepTicketRetry(site, key, null);
  if (moved) await appendStatus(site, key, moved.kind, moved.inputs);
  return true;
}

// The Parents whose ticket's close is still due, {<key>: true, or 'refused' once the tracker refused it and the thread says
// so}, kept beside the items, since an item file may be what couldn't be read.
const splitCloses = (site) => path.join(site, 'data', 'split-closes.json');
const markSplitClose = (site, key, due) => editJSON(splitCloses(site), (marks) => {
  if (!due) delete marks[key];
  else if (marks[key] !== 'refused') marks[key] = due;
});

// [A split's ticket waits for Done unless the Close switch is on](../docs/adr/2026-12-23-0156-a-splits-ticket-waits-for-done-unless-the-close-switch-is-on.md)
// Once split slice item has closed and its Parent, split and closed, has every slice closed: with the Close switch on
// the Parent's ticket closes, with its line on the Parent's thread; with it off a Parent whose ticket Done would close
// comes back to In Review for the owner's Done. A Parent that is itself a slice and stays closed is weighed the same way
// next. What a failed read or the tracker stopped leaves the Parent marked for retrySplitCloses. ctx is moveTicket's.
export async function closeSplitTicket(site, item, ctx) {
  if (item.split && item.parent) await closeParentTicket(site, item.parent, ctx);
}

async function closeParentTicket(site, key, ctx) {
  let parent;
  try {
    const due = await sureRead(`whether ${key}'s slices are all closed isn't known, and its ticket was left open`, async () => {
      const built = await builtCards(site);
      const card = built.get(key);
      // One back in In Review, for its step, its Next or its reopening, closes its ticket on its own Done.
      if (card?.lane !== 'done') return 'open';
      for (const s of await itemSources(site)) {
        for (const it of (await readJSON(s.file, null))?.items || []) {
          if (!it.split || it.parent !== key) continue;
          const own = built.get(`${s.slug}/${it.id}`);
          if (!own?.finished || own.reopened) return 'open slice';
        }
      }
      return { closes: await allowed(site, 'close'), card, refused: (await readJSON(splitCloses(site), {}))[key] === 'refused' };
    });
    // Its last slice's close asks again.
    if (due === 'open slice') return;
    if (due === 'open') return await markSplitClose(site, key, false);
    const loaded = await loadItem(site, key);
    parent = loaded.item;
    // The owner's Done already asked for the close, which its own retry makes.
    if (['done', 'wontdo'].includes(String(parent.ticket_retry))) return await markSplitClose(site, key, false);
    const at = { ...ctx, repo: boardRepoOf(site, loaded.itemFile) };
    const source = await boardSource(site);
    if (due.closes) {
      const moved = await moveTicket(source, parent, 'done', at);
      const refused = moved?.kind === 'ticket-failed';
      if (moved && !(refused && due.refused)) await appendStatus(site, key, moved.kind, moved.inputs);
      await markSplitClose(site, key, refused ? 'refused' : false);
    } else {
      const closes = await doneCloses(source, parent, at);
      if (closes === null) return await markSplitClose(site, key, true);
      const back = closes && !neverLanded(due.card) && await bringBack(site, key);
      await markSplitClose(site, key, false);
      if (back) return;
    }
    // Its own Parent was weighed when the tracker first refused.
    if (due.refused) return;
  } catch (e) {
    if (isFailedRead(e)) await markSplitClose(site, key, true);
    throw e;
  }
  await closeSplitTicket(site, parent, ctx);
}

// A card whose every PR closed unmerged shows in Done whatever lane it is stored in (domain.mjs workItem), so it can't
// come back.
const neverLanded = (card) => card.prs.length > 0 && card.prs.every((p) => p.status === 'closed');

// A Done Parent comes back to In Review for the owner's Done, its ticket left as it is. parts_done has that Done close
// the ticket as completed, though the Parent built nothing itself (apply-change.mjs). → whether it moved
async function bringBack(site, key) {
  const now = new Date().toISOString();
  const moved = await editItem(site, key, (item) => {
    if (item.lane !== 'done') return false;
    placeIn(item, 'review', now);
    item.parts_done = now;
    return true;
  });
  if (moved) await appendThreadLine(threadFile(site, key), { ts: now, who: 'claude', kind: MOVE, text: `Moved to ${LANES.review}: every task it split into is done, and your Done closes its ticket` });
  return moved;
}

// Each marked Parent's close, tried again on the hub's check (hub/ticket-retry.mjs).
export async function retrySplitCloses(site, ctx = {}) {
  for (const key of Object.keys(await readJSON(splitCloses(site), {}))) await closeParentTicket(site, key, ctx);
}
