// [A shared ticket waits for every board's open task](../docs/adr/2026-12-10-2319-a-shared-ticket-waits-for-every-boards-open-task.md)
import { listBoards, samePath } from '../hub/boards.mjs';
import { ticketBadge } from '../tickets/tickets.mjs';
import { boardConfig, itemSources, readJSON } from './files.mjs';
import { boardRepoOf, storedTickets } from './settings.mjs';
import { builtCards } from './snapshot.mjs';
import { sureRead } from '../shared/sure-read.mjs';

// The open cards on the board at dir that carry a ticket: {file, id, key, ticket, url}, url its issue's (ticketBadge).
// Refused while a file of that board can't be read: its open cards would read as none, and the ticket as nobody else's.
const openTicketCards = (dir) => sureRead("which active tasks share the ticket isn't known", async () => {
  const source = storedTickets((await boardConfig(dir)).tickets);
  const built = await builtCards(dir);
  const out = [];
  for (const s of await itemSources(dir)) {
    const itemFile = await readJSON(s.file, null);
    for (const it of itemFile?.items || []) {
      const card = built.get(`${s.slug}/${it.id}`);
      if (!it.ticket || !card || card.finished) continue;
      out.push({ file: s.file, id: it.id, key: `${s.slug}/${it.id}`, ticket: it.ticket, url: ticketBadge(source, it.ticket, { repo: boardRepoOf(dir, itemFile) })?.url });
    }
  }
  return out;
});

// The key of another open card on site than card {file, id} that carries ticket, else undefined.
export async function holderOf(site, card, ticket) {
  return (await openTicketCards(site)).find((c) => !(c.id === card.id && samePath(c.file, card.file)) && c.ticket === ticket)?.key;
}

// Whether another open card carries ticket, the ticket of the card {file, id} on site in repo: a card on site with the
// same ticket, or one on any board the hub's manifest lists whose ticket is the same issue, the same url: one Linear
// workspace's issue, or one repo's. Waves boards read the same item files, so the card is told from the rest by its
// item file and id.
export async function sharedOpen(site, card, ticket, repo) {
  if (!ticket) return false;
  const other = (c) => !(c.id === card.id && samePath(c.file, card.file));
  if (await holderOf(site, card, ticket)) return true;
  const url = ticketBadge(storedTickets((await boardConfig(site)).tickets), ticket, { repo })?.url;
  if (!url) return false;
  for (const board of listBoards().filter((b) => !samePath(b.dir, site))) {
    if ((await openTicketCards(board.dir)).some((c) => other(c) && c.url === url)) return true;
  }
  return false;
}
