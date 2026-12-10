// [A shared ticket waits for every board's open task](../docs/adr/2026-12-10-2319-a-shared-ticket-waits-for-every-boards-open-task.md)
import { listBoards, samePath } from '../hub/boards.mjs';
import { ticketBadge } from '../tickets/tickets.mjs';
import { boardConfig, itemSources, readJSON } from './files.mjs';
import { boardRepoOf, storedTickets } from './settings.mjs';
import { builtCards } from './snapshot.mjs';

// The open cards on the board at dir that carry a ticket: {file, id, ticket, url}, url its issue's (ticketBadge).
async function openTicketCards(dir) {
  const source = storedTickets((await boardConfig(dir)).tickets);
  const built = await builtCards(dir);
  const out = [];
  for (const s of await itemSources(dir)) {
    const itemFile = await readJSON(s.file, null);
    for (const it of itemFile?.items || []) {
      const card = built.get(`${s.slug}/${it.id}`);
      if (!it.ticket || !card || card.finished) continue;
      out.push({ file: s.file, id: it.id, ticket: it.ticket, url: ticketBadge(source, it.ticket, { repo: boardRepoOf(dir, itemFile) })?.url });
    }
  }
  return out;
}

// Whether another open card carries ticket, the ticket of the card {file, id} on site in repo: a card on site with the
// same ticket, or one on any board the hub's manifest lists whose ticket is the same issue, the same url: one Linear
// workspace's issue, or one repo's. Waves boards read the same item files, so the card is told from the rest by its
// item file and id.
export async function sharedOpen(site, card, ticket, repo) {
  if (!ticket) return false;
  const other = (c) => !(c.id === card.id && samePath(c.file, card.file));
  if ((await openTicketCards(site)).some((c) => other(c) && c.ticket === ticket)) return true;
  const url = ticketBadge(storedTickets((await boardConfig(site)).tickets), ticket, { repo })?.url;
  if (!url) return false;
  for (const board of listBoards().filter((b) => !samePath(b.dir, site))) {
    if ((await openTicketCards(board.dir)).some((c) => other(c) && c.url === url)) return true;
  }
  return false;
}
