// The one write that makes a task on a board, and its first notes
// ([createItem owns a task's first notes](../docs/adr/2026-12-22-1146-createitem-owns-a-tasks-first-notes.md)).
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ticketWords, cardIdOf } from '../tickets/tickets.mjs';
import { askedBy, authorOf } from './ask-from.mjs';
import { boardSource } from './cards.mjs';
import { nextTaskId } from './next-task-id.mjs';
import { fail } from './checks.mjs';
import { readItem } from './done-archive.mjs';
import { outsideOf } from './domain.mjs';
import { editJSON, readEvents } from './files.mjs';
import { askedOriginal, ledNotes, quoted } from './lead-notes.mjs';
import { planPath } from './notes-path.mjs';
import { freeNotesName, noteStamp, writeNotesFile } from './questions.mjs';
import { whenWritten } from './requests.mjs';
import { boardRepoOf } from './settings.mjs';
import { assignTicket, stranded } from './task-ticket.mjs';

/**
 * Where a task came from, which its Original task says: an ask's words; an imported ticket's, read from the ticket when
 * the caller has none; the task it was filed from; a reviewer's day-thread message; or the board, with why it made it.
 * @typedef {{ kind: 'ask', at: string, asked: string, words: string }
 *   | { kind: 'ticket', words?: { title: string, url: string, body?: string, outsider?: string } }
 *   | { kind: 'task', key: string, split?: boolean }
 *   | { kind: 'slack', by: string, at: Date, words: string }
 *   | { kind: 'board', why: string }} Source
 */

// Who asked ask event e and when it was written (at), with words, its text, as the source of its task.
export function askSource(e, words) {
  const slack = outsideOf(e);
  const asker = e.data?.asked ? `Filed by ${askedBy(e.data.asked)}` : authorOf(e).who === 'external' ? 'Filed by an external session' : slack ? `Asked on Slack${slack.by ? ` by ${slack.by}` : ''}` : 'Asked by the owner';
  const at = whenWritten(e);
  return { kind: /** @type {const} */ ('ask'), at, asked: `${asker}, ${noteStamp(new Date(at))}`, words };
}
// The source ask eventId is; undefined with no such ask.
export async function askSourceOf(site, eventId) {
  const e = (await readEvents(site)).find((x) => x.id === eventId && x.kind === 'ask');
  return e && askSource(e, e.data?.text || '');
}

// docs/adr/2026-12-04-2300-item-add-writes-the-lead-sections-and-names-the-source-task.md
// The Original task of a task filed from task key: "From" or, for a split, "Split from" it, over the words that task came
// with: its ask's, its imported ticket's or Slack message's, or the quote its own Original task carries from the task it
// came from.
/** @param {string} site @param {{ key: string, split?: boolean }} from */
async function taskOriginal(site, { key, split }) {
  const { source, item } = await readItem(site, key);
  const ask = item.from_ask && await askSourceOf(site, item.from_ask);
  const under = ask ? quoted(askedOriginal(ask)) : item.plan && await carriedQuote(await planPath(source.dir, item.plan, { missingOk: true }));
  return `${split ? 'Split from' : 'From'} ${key}: ${item.title}${under ? `\n\n${under}` : ''}`;
}
// An Original task with words under its head: an imported ticket's or a Slack message's, quoted whole by a task filed from
// it, or a sourced task's, whose quote passes on as it is.
const CARRIED = /^## Original task\n((Ticket |Asked |From |Split from ).*\n\n((?:>.*\n)+))/m;
async function carriedQuote(file) {
  const found = existsSync(file) && CARRIED.exec(await fs.readFile(file, 'utf8'));
  if (!found) return undefined;
  const [, whole, head, quote] = found;
  return ['Ticket ', 'Asked '].includes(head) ? quoted(whole) : quote.trimEnd();
}
// The Original task of an imported ticket's task: the ticket with its link, over its title and body quoted as the source
// gives them.
async function ticketOriginal(site, itemFile, ticket, words, options) {
  const { title, url, body, outsider } = words || await ticketWords(await boardSource(site), ticket, { repo: boardRepoOf(site, itemFile) }, options).catch((e) => fail(e.message));
  const stranger = outsider ? `, opened by ${outsider} from outside the repo, so the words below are a stranger's` : '';
  return askedOriginal({ asked: `Ticket ${ticket}, ${url}${stranger}`, words: [title, body].filter(Boolean).join('\n\n') });
}
/** @param {Source} from */
async function originalOf(site, itemFile, item, from, options) {
  switch (from.kind) {
    case 'ask': return askedOriginal(from);
    case 'ticket': return ticketOriginal(site, itemFile, item.ticket, from.words, options);
    case 'task': return taskOriginal(site, from);
    case 'slack': return askedOriginal({ asked: `Asked on Slack by ${from.by}, ${noteStamp(from.at)}`, words: from.words });
    case 'board': return from.why;
  }
}

/**
 * Adds item, a new task's fields, to its item file with its ticket, its key and its notes; its caller has checked it,
 * and posts its lines. The ticket and the notes come first, then one edit adds the task to the file as it is
 * ([Adding and updating a task saves once](../docs/adr/2026-12-22-1440-adding-and-updating-a-task-saves-once.md)); one
 * that fails takes the notes away again. itemFile is the file as the caller read it, for its repo. Run under the
 * tickets lock (cards.mjs ticketWrite).
 * ticket links that ticket and newTicket makes one, which names an item with no id; else it takes the board's next T-<n>.
 * from is where it came from; body, the text it was filed with, goes under Orchestrator triage, and working, the notes an
 * ask came with, under Working notes. With no from, as on a board over ~/.claude/waves alone, its notes are body under
 * its title, or, with whole, body as it is.
 * @param {string | null} site
 * @param {{ source: any, itemFile: any }} place
 * @param {any} item
 * @param {{ from?: Source, body?: string, working?: string, whole?: boolean, ticket?: string, newTicket?: boolean }} details
 * @param {any} [options]
 * @returns {Promise<string>} its key
 */
export async function createItem(site, { source, itemFile }, item, { from, body = '', working = '', whole = false, ticket, newTicket = false }, options) {
  if (ticket !== undefined || newTicket) await assignTicket(site, itemFile, item, ticket, options, source, body);
  const named = item.id === undefined && item.ticket;
  item.id ??= item.ticket ? cardIdOf(item.ticket) : await nextTaskId(site);
  item.plan = freeNotesName(source.dir, item.id);
  const notes = path.join(source.dir, item.plan);
  // Whether the refusal already names the ticket and how to link it.
  let saysLink = false;
  try {
    await writeNotesFile(notes, from ? ledNotes(item.title, await originalOf(site, itemFile, item, from, options), { body, working })
      : whole ? body : `# ${item.title}\n${body && `\n${body}\n`}`);
    await editJSON(source.file, (now) => {
      now.items ??= [];
      if (now.items.some((it) => it.id === item.id)) {
        saysLink = Boolean(named);
        fail(`item file "${source.slug}" already has an item "${item.id}"${named ? `; link ${item.ticket} with item add ${source.slug}/<id> --ticket ${item.ticket}` : ''}`);
      }
      now.items.push(item);
    });
  } catch (e) {
    await fs.rm(notes, { force: true });
    throw item.ticket_created && !saysLink ? stranded(e, item.ticket, `item add ${source.slug}/<id> --ticket ${item.ticket}`) : e;
  }
  return `${source.slug}/${item.id}`;
}
