// A task's own ticket: linking or making it, and closing a split Parent's once its last slice closes.
// [A split's slice gets its own ticket](../docs/adr/2026-12-14-0350-a-splits-slice-gets-its-own-ticket.md)
import fs from 'node:fs/promises';
import { resolveTicket, ticketIn, moveTicket } from '../tickets/tickets.mjs';
import { renderCites } from './cites.mjs';
import { BoardError, fail } from './checks.mjs';
import { boardRepoOf } from './settings.mjs';
import { planPath } from './questions.mjs';
import { itemSources, readJSON } from './files.mjs';
import { builtCards } from './snapshot.mjs';
import { holderOf } from './shared-ticket.mjs';
import { appendStatus, boardSource, boardTasks, loadItem } from './cards.mjs';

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
    const r = await resolveTicket(tickets, { ticket, title: item.title, body, repo: boardRepoOf(site, itemFile), parent: ticketIn(tickets, part) ? part : undefined }, options);
    const holder = site && await holderOf(site, { file: source.file, id: item.id }, r.ticket);
    if (holder) fail(`${r.ticket} is ${holder}'s ticket, and a ticket is one task's: a split's slice gets its own when it goes ready, or pass --new-ticket`);
    item.ticket = r.ticket;
    if (r.created) item.ticket_created = true; else delete item.ticket_created;
  } catch (e) { if (e instanceof BoardError) throw e; fail(e.message); }
}

// Whether card item {file, id}'s ticket is another open task's too, so --new-ticket may give it one of its own.
export const ticketShared = async (site, file, item) => Boolean(item.ticket && await holderOf(site, { file, id: item.id }, item.ticket));

// Once split slice item has closed, its Parent, split and closed, has every slice closed, and holds a ticket, the
// Parent's ticket closes, with its line on the Parent's thread; a Parent that is itself a slice is weighed the same way
// next. ctx is moveTicket's.
export async function closeSplitTicket(site, item, ctx) {
  if (!item.split || !item.parent) return;
  const built = await builtCards(site);
  if (!built.get(item.parent)?.finished) return;
  for (const s of await itemSources(site)) {
    for (const it of (await readJSON(s.file, null))?.items || []) {
      if (it.split && it.parent === item.parent && !built.get(`${s.slug}/${it.id}`)?.finished) return;
    }
  }
  const { item: parent } = await loadItem(site, item.parent);
  const moved = await moveTicket(await boardSource(site), parent, 'done', ctx);
  if (moved) await appendStatus(site, item.parent, moved.kind, moved.inputs);
  await closeSplitTicket(site, parent, ctx);
}
