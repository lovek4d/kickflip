// A task's own ticket: linking or making it, naming it in a commit, reopening it with its card, making a move of it that
// is still owed, and what a split Parent's comes to once its last slice closes.
// [A split's slice gets its own ticket](../docs/adr/2026-12-14-0350-a-splits-slice-gets-its-own-ticket.md)
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveTicket, ticketIn, moveTicket, reopenTicket, trackedTicket } from '../tickets/tickets.mjs';
import { claimLaunch } from '../shared/launch-claim.mjs';
import { behindAnswer } from './ticket-behind.mjs';
import { citeFault, renderCites } from './cites.mjs';
import { BoardError, fail } from './checks.mjs';
import { boardRepoOf } from './settings.mjs';
import { planPath } from './notes-path.mjs';
import { readItem } from './done-archive.mjs';
import { editItem } from './edit-item.mjs';
import { editJSON, itemSources, readJSON } from './files.mjs';
import { builtCards } from './snapshot.mjs';
import { isFailedRead, sureRead } from '../shared/sure-read.mjs';
import { holderOf } from './shared-ticket.mjs';
import { ticketPlace } from './lane-of.mjs';
import { allowed } from './autonomous.mjs';
import { appendStatus, boardSource, boardTasks, loadToChange } from './cards.mjs';

const NO_SOURCE = 'this board has no ticket source, so its tasks get no tickets; pick GitHub issues or Linear in Board settings first';

// Links ticket, or makes one from the card's title and body (its notes file, else body), in the board's source, setting
// item.ticket, and ticket_created when kickflip made it. source is the card's item file's {file, dir}. A board with no
// source has no tickets, so its cards stay tasks (docs/adr/2026-11-09-1500-a-task-is-a-card-with-no-ticket-keyed-t-n.md).
// The one way a ticket is made or linked (board/ticket-paths.test.mjs). A ticket is one open task's on its board, so
// linking one another open task holds is refused. A made ticket is part of the one it stands in for: the ticket it
// replaces, which another open task holds (changeItem's --new-ticket), or a split's Parent's. A task marked no_ticket gets
// none ([One stored mark keeps a task off the tracker](../docs/adr/2026-12-25-1340-one-stored-mark-keeps-a-task-off-the-tracker.md)).
export async function assignTicket(site, itemFile, item, ticket, options, source, body) {
  if (item.no_ticket) fail('this task is marked to get no ticket; item set <key> --allow-ticket takes the mark off');
  const tickets = (await boardSource(site)) || fail(NO_SOURCE);
  try {
    body ??= ticket === undefined && item.plan ? await fs.readFile(await planPath(source.dir, item.plan), 'utf8') : item.notes || '';
    // A made ticket's body leaves the board, so the notes' task keys go as their external forms (cites.mjs renderCites).
    if (ticket === undefined && site) body = renderCites((await boardTasks(site)).tasks, body);
    const part = ticket === undefined ? item.ticket ?? (item.split && item.parent ? (await readItem(site, item.parent)).item.ticket : undefined) : undefined;
    const r = await resolveTicket(tickets, { ticket, title: item.title, body, repo: boardRepoOf(site, itemFile), parent: ticketIn(tickets, part) ? part : undefined, place: ticketPlace(item) ?? undefined }, options);
    const holder = site && await holderOf(site, { file: source.file, id: item.id }, r.ticket);
    if (holder) fail(`${r.ticket} is ${holder}'s ticket, and a ticket is one task's: a split's slice gets its own when it goes ready, or pass --new-ticket`);
    item.ticket = r.ticket;
    if (r.created) item.ticket_created = true; else delete item.ticket_created;
  } catch (e) { if (e instanceof BoardError) throw e; fail(e.message); }
}

// What a land's commit names for the card key: ticket, the card's, which ends its subject, refs, the Refs trailers (its
// ticket, then each related card's, either way round, that has one), each in its long form (boardTasks cited,
// docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md), and cites(message), why the
// message can't land. A task marked no_ticket is named in none.
export async function commitRefs(site, key) {
  const { tasks } = await boardTasks(site);
  const card = tasks.find((t) => t.key === key);
  const related = tasks.filter((t) => t.key !== key && (card?.related.includes(t.key) || t.related.includes(key)));
  const cited = (t) => (t?.no_ticket ? null : t?.cited);
  const refs = [...new Set([card, ...related].map(cited).filter(Boolean))];
  return { ticket: cited(card) ?? null, refs, cites: (message) => citeFault(tasks, [message]) };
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
// A card's ticket move still owed is kept on the item as ticket_retry, the target it asks for ('reopen' for a reopen),
// tried again by the hub's poll (hub/ticket-retry.mjs) until it goes through or needs nothing. A Done's and a Reopen's
// are stored in the write that moves the card, with ticket_unsaid until a failed try has said so in the thread; a
// start's or handover's is kept only once it has failed, and said.
// [Done and Reopen answer before the ticket moves](../docs/adr/2027-01-01-1700-done-and-reopen-answer-before-the-ticket-moves.md)

// The stored ticket_retry targets that reopen a ticket: a reopen's, and 'restart', whose work starts too.
const REOPENS = ['reopen', 'restart'];

// Stores, inside an edit of item, that its ticket in source owes the move to target, when it has one to move.
export function oweTicketMove(item, source, target) {
  if (item.ticket_retry === target || !trackedTicket(source, item)) return;
  item.ticket_retry = target;
  item.ticket_unsaid = true;
}

const forget = (item) => { delete item.ticket_retry; delete item.ticket_unsaid; };

// Drops, inside an edit of item, a reopen still owed, for a close its ticket's tracker made.
export const dropOwedReopen = (item) => { if (REOPENS.includes(item.ticket_retry)) forget(item); };

// What a start's or handover's move came to, target when it failed: a reopen still owed stays, as such a move never
// reopens.
export async function keepTicketRetry(site, key, target) {
  await editItem(site, key, (item) => {
    if (REOPENS.includes(item.ticket_retry)) return;
    forget(item);
    if (target) item.ticket_retry = target;
  });
}

// Clears the card's owed move, unless another was stored since target was tried.
const clearTicketMove = (site, key, target) => editItem(site, key, (item) => { if (item.ticket_retry === target) forget(item); });

/** @param {any} target the stored ticket_retry, or 'reopen' */
async function tryTicketMove(site, key, target, ctx) {
  const { itemFile, item } = await loadToChange(site, key);
  const at = { ...ctx, repo: boardRepoOf(site, itemFile) };
  const tickets = await boardSource(site);
  return REOPENS.includes(target) ? reopenTicket(tickets, item, { ...at, working: target === 'restart' }) : moveTicket(tickets, item, target, at);
}

// A card change's move of item's ticket toward target: a close's is the one its write stored as owed, which a server's
// answer doesn't wait for; a start's or handover's is made now. → the thread line written, or undefined
export async function moveCardTicket(site, key, item, target, source, ctx) {
  if (!target) return;
  if (target === 'done' || target === 'wontdo') return behindAnswer(`the ticket move of ${key}`, () => retryTicketMove(site, key, ctx));
  const moved = await moveTicket(source, item, target, ctx);
  const line = moved ? (await appendStatus(site, key, moved.kind, moved.inputs)).line : undefined;
  await keepTicketRetry(site, key, moved?.kind === 'ticket-failed' ? target : null);
  return line;
}

// A reopen of card key, the owner's or the orchestrator's, reopens its ticket; 'restart' puts it in the team's started
// state, for a reopen whose work starts. A failed reopen leaves the card reopened, with its thread line.
// ctx is reopenTicket's.
// [A Reopen reopens the card's ticket](../docs/adr/2026-12-16-1631-a-reopen-reopens-the-cards-ticket.md)
export async function reopenCardTicket(site, key, ctx, target = 'reopen') {
  const source = await boardSource(site);
  await editItem(site, key, (item) => oweTicketMove(item, source, target));
  await behindAnswer(`the ticket move of ${key}`, () => retryTicketMove(site, key, ctx));
}

// One try of the card's owed move. A card no longer where the move wanted it (a Done ticket's card reopened, a Todo
// ticket's card back in Backlog) has it dropped. A reopen isn't dropped for a card stored in Done, since an undone Done
// can leave it there; a later close stores its own move over it. A failure writes its line only the first time.
// → {tried: the target, line: the thread line written, or undefined}
async function tryOwedMove(site, key, ctx) {
  const { item } = await loadToChange(site, key);
  const target = /** @type {string | undefined} */ (item.ticket_retry);
  if (!target) return {};
  if ((['done', 'wontdo'].includes(target) && item.lane !== 'done') || (target === 'todo' && ticketPlace(item) !== 'todo')) {
    await clearTicketMove(site, key, target);
    return { tried: target };
  }
  const moved = await tryTicketMove(site, key, target, ctx);
  const failed = moved?.kind === 'ticket-failed';
  const unsaid = failed && await editItem(site, key, (now) => {
    if (now.ticket_retry !== target || !now.ticket_unsaid) return false;
    delete now.ticket_unsaid;
    return true;
  });
  const line = moved && (!failed || unsaid) ? (await appendStatus(site, key, moved.kind, moved.inputs)).line : undefined;
  if (!failed) await clearTicketMove(site, key, target);
  return { tried: target, line };
}

// Makes the card's owed ticket move. One try at a time, here and in any other process, by a claim on the task; whoever
// holds it goes on to a move stored while it tried, so the newest wins. → the last thread line written, or undefined
export async function retryTicketMove(site, key, ctx = {}) {
  let line;
  for (;;) {
    const claim = await claimLaunch(path.join(site, 'data', 'ticket-moves'), key);
    if (!claim) return line;
    let tried;
    try {
      const made = await tryOwedMove(site, key, ctx);
      tried = made.tried;
      line = made.line ?? line;
    } finally { claim.release(); }
    const { item } = await loadToChange(site, key);
    if (!item.ticket_retry || item.ticket_retry === tried) return line;
  }
}

// The Parents whose ticket's close is still due, {<key>: true, or 'refused' once the tracker refused it and the thread says
// so}, kept beside the items, since an item file may be what couldn't be read.
const splitCloses = (site) => path.join(site, 'data', 'split-closes.json');
const markSplitClose = (site, key, due) => editJSON(splitCloses(site), (marks) => {
  if (!due) delete marks[key];
  else if (marks[key] !== 'refused') marks[key] = due;
});

// [A split only splits, and each switch does its own half](../docs/adr/2026-12-25-0240-a-split-only-splits-and-each-switch-does-its-own-half.md)
// Once split slice item has closed and its Parent, in Done, has every slice closed, the Parent's ticket closes while the
// Close switch is on, with its line on the Parent's thread; a ticket the owner's Done closed already stays as it is. A
// Parent that is itself a slice is weighed the same way next. What a failed read or the tracker stopped leaves the Parent
// marked for retrySplitCloses. ctx is moveTicket's.
export async function closeSplitTicket(site, item, ctx) {
  if (item.split && item.parent) await closeParentTicket(site, item.parent, ctx);
}

async function closeParentTicket(site, key, ctx) {
  let parent;
  try {
    const due = await sureRead(`whether ${key}'s slices are all closed isn't known, and its ticket was left open`, async () => {
      const built = await builtCards(site);
      // An open one closes its ticket on its own Done, and with the switch off only the owner closes one.
      if (built.get(key)?.lane !== 'done' || !(await allowed(site, 'close'))) return 'open';
      for (const s of await itemSources(site)) {
        for (const it of (await readJSON(s.file, null))?.items || []) {
          if (!it.split || it.parent !== key) continue;
          const own = built.get(`${s.slug}/${it.id}`);
          if (!own?.finished || own.reopened) return 'open slice';
        }
      }
      return { refused: (await readJSON(splitCloses(site), {}))[key] === 'refused' };
    });
    // Its last slice's close asks again.
    if (due === 'open slice') return;
    if (due === 'open') return await markSplitClose(site, key, false);
    const loaded = await loadToChange(site, key);
    parent = loaded.item;
    // The owner's Done already asked for the close, which its own retry makes.
    if (['done', 'wontdo'].includes(String(parent.ticket_retry))) return await markSplitClose(site, key, false);
    const at = { ...ctx, repo: boardRepoOf(site, loaded.itemFile) };
    const source = await boardSource(site);
    const moved = await moveTicket(source, parent, 'done', at);
    const refused = moved?.kind === 'ticket-failed';
    if (moved && !(refused && due.refused)) await appendStatus(site, key, moved.kind, moved.inputs);
    await markSplitClose(site, key, refused ? 'refused' : false);
    // Its own Parent was weighed when the tracker first refused.
    if (due.refused) return;
  } catch (e) {
    if (isFailedRead(e)) await markSplitClose(site, key, true);
    throw e;
  }
  await closeSplitTicket(site, parent, ctx);
}

// Each marked Parent's close, tried again on the hub's check (hub/ticket-retry.mjs).
export async function retrySplitCloses(site, ctx = {}) {
  for (const key of Object.keys(await readJSON(splitCloses(site), {}))) await closeParentTicket(site, key, ctx);
}
