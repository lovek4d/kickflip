// [A Linear ticket and its task follow each other between Backlog and Todo](../docs/adr/2026-12-22-0510-a-linear-ticket-and-its-task-follow-each-other-between-backlog-and-todo.md)
// On each beat of the hub's Linear comment poll (linear-comments.mjs), a task in Todo and its Linear ticket settle on one
// place: backlog, or todo, which is every Todo phase after Backlog (board/lane-of.mjs ticketPlace). A ticket in any other
// Linear state moves nothing here and is never moved.
import { moveTicket, ticketInputs } from './tickets.mjs';
import { appendStatus } from '../board/cards.mjs';
import { editJSON, itemSources } from '../board/files.mjs';
import { talk, ticketPlace, untalk } from '../board/lane-of.mjs';
import { storedTickets } from '../board/settings.mjs';
import { keepTicketRetry } from '../board/task-ticket.mjs';

// What brings item and its ticket, read in Linear at `there`, together: talk or untalk, the task's move to Discussing or
// Backlog; push, the ticket's move to Todo; note, nothing but the places to remember; or null. ticket_placed is the two
// places as the last beat left them, so a ticket now in Backlog that was in Todo was moved by a person, whose placement
// stands, and one that was in Backlog all along waits on the task's own move.
export function followStep(item, there) {
  const here = ticketPlace(item);
  if (!here) return null;
  const last = item.ticket_placed?.ticket === item.ticket ? item.ticket_placed : null;
  if (there === 'todo' && here === 'backlog') return 'talk';
  if (there === 'backlog' && here === 'todo') {
    if (last?.there === 'todo') return item.phase === 'discussing' ? 'untalk' : 'note';
    if (last?.here !== 'todo') return 'push';
  }
  return last?.here === here && last?.there === there ? null : 'note';
}

// followed: [{board, tasks: [{key, ticket, item}]}], each Linear board's open tasks on a ticket (issue-pull.mjs
// openIssueTasks). One read asks for the state of every ticket a task in Todo holds. failed takes what couldn't be read
// or written.
export async function followTickets(linear, followed, failed) {
  const tasks = followed.flatMap(({ board, tasks }) => tasks.filter((task) => ticketPlace(task.item)).map((task) => ({ ...task, board })));
  if (!tasks.length) return;
  let states;
  try { states = await linear.issuePlaces([...new Set(tasks.map((task) => task.ticket))]); }
  catch (e) { failed.push(`could not read the states of the boards' Linear tickets (${e.message})`); return; }
  for (const task of tasks) {
    const state = states.get(task.ticket);
    if (!state?.place) continue;
    try { await follow(task, state); }
    catch (e) { failed.push(`${task.board.route}: could not follow ${task.ticket} on ${task.key} (${e.message})`); }
  }
}

async function follow({ board, key, ticket, item }, { place, name }) {
  const step = followStep(item, place);
  if (!step) return;
  const source = storedTickets(board.tickets);
  if (step !== 'push') {
    const moved = await placeTask(board.dir, key, ticket, place);
    if (moved) await appendStatus(board.dir, key, 'ticket-placed', { ...ticketInputs(source, ticket), state: name, backlog: moved === 'untalk' });
    return;
  }
  const line = await moveTicket(source, item, 'todo');
  await editTask(board.dir, key, (now) => { now.ticket_placed = { ticket, here: 'todo', there: line?.kind === 'ticket-moved' ? 'todo' : 'backlog' }; });
  if (line) await appendStatus(board.dir, key, line.kind, line.inputs);
  if (line?.kind === 'ticket-failed') await keepTicketRetry(board.dir, key, 'todo');
}

// Settles task key on its ticket's place in Linear and remembers both, weighed again on the task as stored now, since the
// owner may have written on it since the beat read it. → talk or untalk when the task moved, else null
export const placeTask = (site, key, ticket, place) => editTask(site, key, (now) => {
  const step = now.ticket === ticket ? followStep(now, place) : null;
  if (!step || step === 'push') return null;
  if (step === 'talk') talk(now);
  if (step === 'untalk') untalk(now);
  now.ticket_placed = { ticket, here: ticketPlace(now), there: place };
  return step === 'note' ? null : step;
});

async function editTask(site, key, edit) {
  const [slug, id] = key.split('/');
  const { file } = (await itemSources(site)).find((s) => s.slug === slug);
  return editJSON(file, ({ items }) => {
    const item = items.find((it) => it.id === id);
    return item ? edit(item) : null;
  });
}
