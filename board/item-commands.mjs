// The board commands on a task itself: they file, edit, sort, split and note it, read its thread and records, and make
// the orchestrator's moves on it (stop.mjs, lane-moves.mjs, recommend.mjs, implement.mjs).
import { fillRefs, refLink } from '../shared/refs.mjs';
import { UsageError, intoParts, readInput, refsGiven, refsWith, titleWith } from './command-flags.mjs';
import { KEY, REF, on, path, value, words } from './command-record.mjs';
import { card, onCard, store } from './command-store.mjs';
import { ITEM_SET, LOOK, NOTES_FILE_FLAGS, TICKET_MARK_FLAGS, blockLeft, noTicketOf, refuseNotesFile } from './item-set-command.mjs';
import { REPLACES, namedList, relatedCandidates } from './likeness.mjs';
import { LINE_WORDS } from './line-length.mjs';

const stop = () => import('./stop.mjs');
const moves = () => import('./lane-moves.mjs');
// --text with its refs' placeholders written out, since a move line holds plain words.
const plainText = (f) => {
  const refs = refsWith(f, [f.text]);
  return f.text === undefined ? undefined : fillRefs(f.text, refs);
};

// What item add prints of the open tasks most like the one it filed at key: nothing when none is close.
async function likeIt(site, key) {
  const { builtCards, cardNotesOf, liveFiles } = await import('./snapshot.mjs');
  const cards = await builtCards(site);
  const like = relatedCandidates([...cards.values()], cards.get(key), await cardNotesOf(await liveFiles(site)));
  return like.length ? [`Open tasks most like it: ${namedList(like)}. ${REPLACES(key)}`] : [];
}

const IDS = '<id>,<file>/<id>';
const REPLY_ON = value('your reply to the owner, written first on a linked card that waits on one', { value: '<text>' });
const TICKET = value("links a ticket in the board's source", { value: '<id>' });
const PARENT = value('the task it came from, <file>/<id>', { value: '<file>/<id>' });
const RELATE = value('tasks it touches, "<id>,<file>/<id>"', { value: IDS });
/** @type {import('./command-record.mjs').Arg} */
const EVENT = { ...value("the ask's event id"), name: 'event', label: 'eventId', task: true };

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const ITEM_COMMANDS = {
  'item set': ITEM_SET,
  'item add': {
    says: "Files a new task, unstarted: with title, notes (or notes-from) and phase, plus parent, it files at once in that phase. Look first for a task that covers it. ask, by and parent instead file a builder's or planner's request, Triaging until item triage. Prints \"<label> added as <key>\": use that key; then the open tasks most like it, to fold it with one (item replace) or say why it stands alone. Its title and notes must link each task they name.",
    more: [
      'Never hand-edit the item file to add one. Refuses an id the file has. A task has no ticket unless --ticket links one or --new-ticket makes one. Without /<id> a task is keyed T-<n>, the next on the board, and a ticketed task takes its ticket\'s id (GH-<n> for issue #n).',
      'The board makes the task\'s own notes, <id>-notes.md beside its item file, read-only: "# <title>", Original task (the --from-ask words, an imported ticket\'s link, title and body, else From or Split from the --parent task, over the words it came with, or the nightly run --from-event names), Orchestrator triage holding the draft or --notes text, its title line dropped and headings one level down, and an empty Working notes.',
      'On a board a task you file names the task it came from as --parent: the one whose thread or build it came out of. --from-event takes its place for what the board itself reported. Only --from-ask and an imported ticket, which are someone\'s own words, need neither. --relate never stands in for --parent, and a task given as both is kept as the parent only. A link to each named task (T-<n>, GH-<n>, #<ticket>, <file>/<id>; not inside "quotes") may be any link.',
      'A task you file goes to Todo in the phase you give it, which a board requires, so no task an agent adds reads New.',
      "One filed discussing owes the investigation a task of the owner's does, then a reply, a brief or questions: offer its Start after, with thread <key> --implement. A blocked task, a release (--from-event) and a split of a task that owes none owe none.",
      "A request (--ask) is filed at once in <file>'s Todo as a T-<n> task born with the links it carries, which waits for your item triage. Its thread opens with \"From <ref>'s builder\". It links each task the request names, as notes do; --blocked-by and --blocks only order it. It refuses --title, --notes, --phase and the rest triage decides.",
    ].join(' '),
    args: [{ ...value('the item file, <file>; <file>/<id> only to import a task'), name: 'key', label: 'file[/id]' }],
    flags: {
      title: words('its title, Conventional'),
      notes: words('its triage notes, in place of notes-from', { more: 'One of the two is required on a board, except with --from-ask.' }),
      'notes-from': path("a draft of its triage notes, outside the board's data", { value: '<draft.md>', more: "Refuses a draft that is any task's notes file, live, done or archived, naming that task." }),
      phase: value('discussing (staging only for a split while Auto start is on); never ready', {
        value: 'discussing',
        more: 'As item set\'s --phase, discussing in backlog. A task goes ready only from staging.',
      }),
      text: words("with phase discussing, its first thread line, required; with from-ask, the item's first line", { to: 'owner', more: "It comes after Created from, in the same write, and the task reads the owner's turn." }),
      relate: { ...RELATE, more: 'Shown as Related to on both: worth reading together, neither causing the other. Nothing is inherited.' },
      parent: { ...PARENT, more: 'A split, a follow-up, something found while building it. Its Parent lists it in Children, and the threads read Created ticket and Created from, blue. A task from the + or New task has none.' },
      'from-event': value('the suite-passed event a release task is filed from, in place of parent', { value: '<eventId>', more: 'Refuses any other kind of event, and --parent or --from-ask beside it.' }),
      split: on('with parent, a split of that task, only when the owner asks', { more: "It copies the Parent's gates, the owner's prototype answer, so its grill never asks it again. It takes --phase staging, with a Marked as staged line, for your judgment, while Auto start is on, else --phase discussing; the other form is refused." }),
      'blocked-by': value('the tasks it waits on, as item set takes them', { value: IDS }),
      blocks: value('the tasks that wait on it', { value: IDS, more: 'Each gains it as Blocked by.' }),
      ticket: TICKET,
      'new-ticket': on('make a ticket from its title and notes'),
      ...TICKET_MARK_FLAGS,
      'blocked-until': value('block it until a condition or a time, as item set takes it', { value: '"<condition>"|<time>' }),
      look: LOOK,
      size: value('small or large', { value: 'small|large' }),
      model: value('opus or sonnet', { value: 'opus|sonnet' }),
      tag: value('live tags to put on it, as item triage; not with ask', { value: '<name>', list: true }),
      'from-ask': value('the ask event it is filed from, with text and phase', { value: '<eventId>', more: "The task takes the ask's place in Todo. Refuses an ask that is already a task, and a Quick build ask: no grill starts before the ask is on the task." }),
      ask: value('a request the builder or planner of parent made, in plain text; refuses title, notes and phase', { value: '<request>' }),
      request: value('with ask: grill, prototype or reader, the agent whose brief it owes, or visual, which waits on you to show it', { value: 'grill|prototype|visual|reader', more: "As the owner's New task does." }),
      by: value('with ask, required: builder or planner, who asked', { value: 'builder|planner' }),
      'reply-on': REPLY_ON,
      ref: REF,
      ...NOTES_FILE_FLAGS,
      state: { kind: 'retired' },
    },
    said: async (site, _, f, { key }) => `${await card(site, key)} added as ${key}${f.ask !== undefined ? ', Triaging: sort it with item triage' : ''}${f['blocked-until'] ? `, ${await blockLeft(site, key)}` : ''}`,
    run: async (site, [key], f, options) => {
      refuseNotesFile(f, 'seed a new task\'s notes with item add --notes-from <draft.md>');
      await store.refuseUnborn(site, f.text);
      if (f.ask !== undefined) {
        if (!store.ASKERS.includes(f.by)) throw new UsageError('--ask takes --by builder|planner and --parent <its task>; file your own with --title, --notes and --phase');
        const decided = ['title', 'notes', 'notes-from', 'phase', 'state', 'size', 'model', 'ticket', 'new-ticket', 'blocked-until', 'look', 'from-ask', 'from-event', 'text', 'tag', 'split', 'no-ticket', 'allow-ticket'].find((k) => f[k] !== undefined);
        if (decided) throw new UsageError(`triage titles, notes and sorts a ${f.by}'s request, so drop --${decided}`);
        if (!site) throw new UsageError('item add --ask needs --site <route>');
        const refs = refsWith(f, [f.ask]);
        // An ask's words are an event's text, quoted into its task's notes: its placeholders are written as links, whose
        // /issues/ URLs the ask's placing of each issue it names reads (cards.mjs refuseUnplaced).
        return store.askItem(site, key, { text: fillRefs(f.ask, refs, refLink), request: f.request, by: f.by, source: f.parent, relate: f.relate, deps: f['blocked-by'], before: f.blocks, replyOn: f['reply-on'] }, options);
      }
      if (f.by !== undefined) throw new UsageError('--by names who asked, with --ask');
      if (f.request !== undefined) throw new UsageError('--request names the agent an ask is for, with --ask');
      store.refuseUnflaggedTap(f.text, { implement: false, close: false }, true);
      if (f.phase === 'discussing' && f.text === undefined && f['from-ask'] === undefined) throw new UsageError('item add --phase discussing needs --text "<first message>": the task opens with it, after Created from, and reads the owner\'s turn');
      if (f.notes !== undefined && f['notes-from'] !== undefined) throw new UsageError('pass --notes or --notes-from, not both');
      const added = await store.addItem(site, key, { title: f.title, notes: f.notes, notesFrom: f['notes-from'], before: f.blocks, deps: f['blocked-by'], ticket: f.ticket, newTicket: f['new-ticket'], blockedUntil: f['blocked-until'], look: f.look, parent: f.parent, split: f.split, size: f.size, model: f.model, phase: f.phase, state: f.state, relate: f.relate, fromAsk: f['from-ask'], fromEvent: f['from-event'], text: f.text, refs: refsGiven(f), intake: true, filed: Boolean(site), replyOn: f['reply-on'], tag: f.tag, noTicket: noTicketOf(f) }, options);
      if (site) await store.oweInvestigation(site, added.key, { phase: f.phase, deps: f['blocked-by'], blockedUntil: f['blocked-until'], fromEvent: f['from-event'], split: f.split });
      return site ? { ...added, lines: [...added.lines, ...await likeIt(site, added.key)] } : added;
    },
  },
  // [The board lists the older tasks a new one may replace, at filing and each night](../docs/adr/2026-12-25-1640-the-board-lists-the-older-tasks-a-new-one-may-replace.md)
  'item replace': {
    says: "Records that another task (with) does this one's work: links the two, says so on this one's thread with why, and lights its Done for the owner; with auto-close on it closes. Read both first and move what is worth keeping with item notes. Refuses while this one has an open question.",
    more: "The line reads \"Replaced by <ref> \"<title>\": <why>\". A staged or ready task goes back to its conversation, so nothing builds it. One the Close switch may not close (reopened, waiting on an owner step or a release, an agent still on it) is left open for the owner's Done. with may be a Done or archived task whose work covers this one; an archived one gets no link.",
    args: [KEY],
    flags: {
      with: value('the task that does its work, <file>/<id>', { value: '<file>/<id>', required: true }),
      text: words('why it is no longer needed, one line', { required: true, to: 'owner' }),
      'reply-on': REPLY_ON,
      ref: REF,
    },
    needsSite: true,
    writes: onCard,
    acts: onCard,
    said: async (site, [key], f, { closed, refusal }) => `${await card(site, key)}: replaced by ${await card(site, f.with)}, ${closed ? 'closed as Done' : `waiting for the owner's Done${refusal ? ` (${refusal})` : ''}`}`,
    run: async (site, [key], f, options) => {
      const refs = refsWith(f, [f.text]);
      return (await import('./replace.mjs')).replaceItem(site, key, { by: f.with, why: f.text, refs, replyOn: f['reply-on'] }, options);
    },
  },
  'item keep': {
    says: 'Records that the owner chose to keep this task and another (with) apart, so triage list marks the pair kept, with the date, and the overnight triage asks about it no more.',
    args: [KEY],
    flags: { with: value('the other task, <file>/<id>', { value: '<file>/<id>', required: true }) },
    needsSite: true,
    passes: () => true,
    writes: onCard,
    said: async (site, [key], f) => `${await card(site, key)}: kept beside ${await card(site, f.with)}`,
    run: async (site, [key], f) => (await import('./replace.mjs')).keepBoth(site, key, f.with),
  },
  'triage list': {
    says: "Prints every Todo task on a line, oldest first: its key, title, phase, age, tags and parent, and under it the open tasks most like it and what landed since it was filed. What the overnight triage reads once for tasks that are done, covered, out of date or the same work.",
    args: [],
    read: true,
    needsSite: true,
    run: async (site) => ({ lines: await (await import('./triage-list.mjs')).triageList(site) }),
  },
  // docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md
  'item split': {
    says: 'Splits a task in one call, only when the owner asks: files each slice as a split of it, and each active task waiting on it moves to wait on them. Auto start on, the slices are staged; off, each offers Start. Close on, the task closes as Done; off, it stays open and offers Done. Prints "<file>/<id> split into <keys>", then which.',
    more: 'Each slice is filed as item add with --title, --notes-from, --parent and --split would. A task left open goes back to discussing, so nothing builds it, and the last line gives the reply to post there. One the Close switch may not close (waiting on an owner step, an agent still on it) is left open too. Every notes file is read before any slice is filed, and a task with an open part from an earlier split is refused.',
    args: [KEY],
    flags: {
      into: value('each slice as "<title>|<notes.md>", the notes an absolute path', { value: '"<title>|<notes.md>"', required: true, list: true }),
      chain: on('block each slice by the one before'),
      ref: { ...REF, more: "One set serves all the slices' notes." },
    },
    needsSite: true,
    said: async (site, [key], f, { keys, names, closed }) => `${key} split into ${keys.join(', ')}${closed ? ' and closed as Done'
      : `. It stays open and offers Done: name its parts there with thread ${key} --text "<what it became: ${names}>" --close`}`,
    run: (site, [key], f, options) => store.splitItem(site, key, { into: intoParts(f.into || []), chain: f.chain, refs: refsGiven(f) }, options),
  },
  // docs/adr/2026-12-01-1706-a-tasks-notes-lead-with-original-task-triage-and-working-notes.md
  'item notes': {
    says: "Appends a section to the task's notes, \"## <heading>\" and the draft, or folds another task's notes in with from. The only way to write notes; draft the file outside the board's data.",
    more: "It makes the task's <id>-notes.md when it has none. Refuses a draft that is any task's notes file, live, done or archived, naming that task. Resolves answered questions still waiting on Claude, noting \"Recorded in the task's notes\", and prints \"resolved: <id>\" for each. A task the section names (T-<n>, GH-<n>, #<ticket>, <file>/<id>; not inside \"quotes\") that the task has no link with becomes Related to, with a line in both threads; prints \"related: <key>\".",
    args: [KEY],
    flags: {
      heading: words("the section's heading"),
      file: path('the draft', { value: '<draft.md>' }),
      from: value('another task, <file>/<id>, whose notes fold in under "Folded from"', { value: '<file>/<id>', more: 'In place of --file; the heading is "Folded from <ref> "<title>"" without --heading.' }),
      section: value("triage: add to the notes' Orchestrator triage section", { value: 'triage|working', more: 'With no --heading and no --from. working, the default, is Working notes.' }),
      ref: REF,
    },
    acts: onCard,
    said: async (site, [key], f, { file, heading }) => (f.section === 'triage' ? `${await card(site, key)}: added to its notes' Orchestrator triage in ${file}` : `${await card(site, key)}: notes section "${heading}" added to ${file}`),
    run: (site, [key], f) => {
      if (f.section !== undefined && !['triage', 'working'].includes(f.section)) throw new UsageError('--section takes triage or working; Original task is the board\'s');
      if (f.section === 'triage' && f.heading !== undefined) throw new UsageError('--section triage adds to Orchestrator triage, which takes no --heading');
      if (f.section === 'triage' && f.from !== undefined) throw new UsageError('--from folds a task\'s notes into Working notes; drop --section triage');
      if (f.section !== 'triage' && f.heading === undefined && f.from === undefined) throw new UsageError('item notes needs --heading "<the section\'s title>"');
      if ((f.file === undefined) === (f.from === undefined)) throw new UsageError('item notes takes --file <draft.md> or --from <file>/<id>');
      return store.addNotes(site, key, { ...f, refs: refsGiven(f) });
    },
  },
  // docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md
  'item thread': {
    says: "Prints the task's thread in order: the owner's messages, their Start and Reply words and answers (each love, with its event id), and the board's and agents' lines. The owner's record, which the notes never copy.",
    more: 'One line each. The id, in "love (<event id>):", is what a command that names a message takes. New words of the owner\'s it hands you are read, and take the task as inbox read does.',
    args: [KEY],
    read: true,
    needsSite: true,
    run: async (site, [key]) => ({ lines: await store.readThread(site, key) }),
  },
  // docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md
  'item triage': {
    says: 'The first move on a task still New or Triaging, reading no code: one call sets its Conventional title, its phase and links, ending its intake wait; it posts nothing in the thread. A Quick build ask takes no phase and lands staging. fold-into, in place of the rest, merges a duplicate into another task.',
    more: "Go by what you know of the board. The owner's message reads thinking until your first reply. Investigate after: notes, questions, a reply, ready. A Quick build ask is the owner's Start, from New task or on its New card: it takes no --phase but staging, gets a Marked as staged line and keeps the tap, and you judge it as any staged task. Refuses a task already sorted.",
    args: [KEY],
    flags: {
      title: words('its title, Conventional'),
      phase: value('discussing; a task that needs a grill, prototype or reader gets its brief next (item_brief)', { value: 'discussing' }),
      summary: words('a summary line'),
      relate: RELATE,
      parent: PARENT,
      split: on('with parent, a split of that task, only when the owner asks'),
      'blocked-by': value('the tasks it waits on', { value: IDS, more: "The links are as item set's and item add's." }),
      ticket: TICKET,
      ...TICKET_MARK_FLAGS,
      tag: value("the board's live tags that obviously fit it, a Tagged line each; most tasks get none", { value: '<name>', list: true, more: 'The intake wait lists them with cards that carry each. Refuses a name that is no live tag, so it makes none.' }),
      'fold-into': value('the task a duplicate merges into, <file>/<id>', { value: '<file>/<id>', more: 'It merges as item relate-ask does, the ask\'s thread naming the task and its thread reading "Triaged: folded in <ref> "<title>"; <text>".' }),
      text: words('with fold-into, a line after the fold', { to: 'owner' }),
      'reply-on': REPLY_ON,
      ref: REF,
    },
    needsSite: true,
    acts: (site, [key], f) => (f['fold-into'] !== undefined ? [f['fold-into']] : [key]),
    said: async (site, [key], f) => (f['fold-into'] !== undefined ? `${key} folded into ${await card(site, f['fold-into'])}` : `${await card(site, key)}: triaged ${f.phase ?? 'staging'}`),
    run: async (site, [key], f, options) => {
      await store.refuseUnborn(site, f.text);
      const refs = refsWith(f, [f.text, f.summary, f.title]);
      return store.triageItem(site, key, { title: titleWith(f.title, refs), phase: f.phase, summary: f.summary, relate: f.relate, parent: f.parent, split: f.split, deps: f['blocked-by'], ticket: f.ticket, tag: f.tag, text: f.text, foldInto: f['fold-into'], replyOn: f['reply-on'], refs, noTicket: noTicketOf(f) }, options);
    },
  },
  'item relate-ask': {
    says: "Folds an ask about an existing task into it: the New task the ask became goes, its messages show in the task's thread, then the summary line. Refuses an ask whose task is sorted.",
    more: "The messages are marked Moved, and the owner's banner names the task it merged into. Again with another task moves it there.",
    args: [EVENT, KEY],
    flags: { summary: words('the line after the moved messages', { required: true }) },
    acts: (site, [, key]) => [key],
    said: async (site, [id, key]) => `ask ${id} folded into ${await card(site, key)}`,
    run: (site, [id, key], f) => store.relateAsk(site, id, key, f.summary),
  },
  'ask unfold': {
    says: 'Moves a folded ask back out to a task of its own.',
    args: [EVENT],
    said: (site, [id]) => `ask ${id} back on a task of its own`,
    run: (site, [id]) => store.unfoldAsk(site, id),
  },
  // docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md
  'ask move': {
    says: "Sends a New ask to another board (to), or passes one the hub's router filed here on to the next board in its ranking (next, with why). Refuses an ask whose task is no longer New.",
    args: [EVENT],
    flags: {
      to: value("the board's route", { value: '<route>', more: "A New task there has the owner's text, attachments and \"From /<this board>\", which wakes its session; here the task the ask became is dropped, leaving a line in the ask's thread linking to that task. Refuses a route that isn't another board in the hub's manifest." }),
      next: words(`why it doesn't fit this board, ${LINE_WORDS}`, { value: '<why>', more: "The New task there reads \"Passed on by /<this board>: <why>\". Past the last board it goes back to the hub, where Haiku answers it. Refuses an ask the router didn't file." }),
    },
    said: (site, [id], f) => (f.next !== undefined ? `task ${id} passed on` : `task ${id} moved to /${f.to}`),
    run: (site, [id], f) => {
      if (f.next !== undefined && f.to !== undefined) throw new UsageError('ask move takes --to <route> or --next <why>, not both');
      return f.next !== undefined ? store.passAsk(site, id, f.next) : store.moveAsk(site, id, f.to);
    },
  },
  handoff: {
    says: 'Hands work to another board: a New ask moves as ask move does; any other task becomes a Triaging task there linking back, and stays here as a pointer. One a Slack request became goes as that request, New there, and its thread goes with it. Prints "handed to <link>".',
    more: 'A task still New from an ask moves as the ask. Any other opens there with its title and a link to its notes here, "From /<this board> · <ref>" linking back, its thread opening "Handed from". Here it gets a grey "Handed to /<route> · <ref>" line linking that task and stays open.',
    args: [{ ...value("the task, <file>/<id>, or an ask's event id"), name: 'key', label: 'file/id|eventId', task: true }],
    flags: { to: value("the board's route", { required: true, value: '<route>' }), note: words('words quoted under it there') },
    run: (site, [ref], f) => store.handoff(site, ref, { to: f.to, note: f.note }),
  },
  'ticket file': {
    says: "Files a ticket in another board's ticket project (Linear) or repo (GitHub) for the work on a task, assigned to the owner; the task's thread names it. Prints \"filed <ref> <url>\". For a task on another board, use handoff.",
    more: "It goes through that board's ticket source, for work this board can't take on. The other board takes the ticket in as its Pull in issues setting says. The thread's line reads \"Filed <ticket> on <source> for /<route>\" and links it, named in full: owner/repo#n on GitHub, TEAM-n on Linear. Refuses a board with no ticket source, and this board.",
    args: [KEY],
    flags: {
      to: value("the board's route", { required: true, value: '<route>' }),
      title: words("the ticket's title", { required: true }),
      text: words("the ticket's body"),
      file: path("the ticket's body as a markdown file, instead of text", { value: '<body.md>' }),
    },
    run: (site, [key], f, options) => {
      if (f.title === undefined) throw new UsageError('ticket file needs --title <t>');
      if (f.text !== undefined && f.file !== undefined) throw new UsageError('ticket file takes --text or --file, not both');
      return store.fileTicketFor(site, key, { to: f.to, title: f.title, body: f.file === undefined ? f.text : readInput(f.file) }, options);
    },
  },
  'item implement': {
    says: "Stages a Todo task you judge ready, as the owner's Start tap does, only while the owner has Auto start on. With it off this refuses, even when they wrote \"build it\": mark Start as the next step with thread or reply --implement, and their tap starts it. Writes a thread line and an audit record. Refuses a task already staged, ready or past Todo, and one with an open question.",
    more: 'The line names the switch (settings: auto_start). The record is implement-override (audit <key>). Refuses a task still New or Triaging, and one whose Start the owner cancelled, which only their own Start stages again. A blocked task keeps its block.',
    args: [KEY],
    needsSite: true,
    writes: onCard,
    acts: onCard,
    said: async (site, [key]) => `${await card(site, key)}: staged by Auto start`,
    run: async (site, [key]) => (await import('./implement.mjs')).implementItem(site, key),
  },
  // [Every lane move but into Done and out of Todo is the orchestrator's](../docs/adr/2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md)
  'item reopen': {
    says: "Takes a Done task back to In Review, or to Todo when nothing was ever built for it, yours to do with no switch, and reopens its ticket, as the owner's Reopen does; a thread line says why. To restart its work, use builder resume instead. Refuses a task not in Done.",
    more: 'The line reads "Moved to In Review: reopened, <why>". A task with no build, branch, PR, push, land or merge reads "Moved to Todo: reopened, <why>" instead, and is discussing, its Start owed. builder resume takes a Done task that was built straight to In Progress with its builder, whatever its last build came to.',
    args: [KEY],
    flags: { text: words(`why it reopens, which the line gives, ${LINE_WORDS}`, { required: true, to: 'owner' }), ref: REF },
    acts: onCard,
    run: async (site, [key], f, options) => {
      const to = await (await moves()).reopenItem(site, key, plainText(f), options);
      return { lines: [`${await card(site, key)}: reopened, ${to === 'todo' ? 'Todo' : 'In Review'}`] };
    },
  },
  'item review': {
    says: "Sends an In Progress task with no builder running to In Review, yours to do with no switch, where it waits for the owner's Done; a thread line says why, and its worktree stays for builder resume. Refuses while a build runs, is handed back or waits to land, or the task has a PR.",
    more: "The line reads \"Moved to In Review: sent to review, <why>\". It clears the task's Next and closes the record of a build you stopped. Refuses too while a build is about to resume, or the task has a pushed branch.",
    args: [KEY],
    flags: { text: words(`why it goes to review, which the line gives, ${LINE_WORDS}`, { required: true, to: 'owner' }), ref: REF },
    acts: onCard,
    run: async (site, [key], f) => {
      await (await moves()).sendToReview(site, key, plainText(f));
      return { lines: [`${await card(site, key)}: sent to In Review, waiting for the owner's Done`] };
    },
  },
  'item stall': {
    says: "Flags a stale task you can't restart: it reads red stalled, an Action needed, its run stopped and its worktree kept. A wait for a condition is item set's blocked-until instead, which this refuses.",
    more: 'The task stays in its lane and keeps its slot, waiting on nobody else, its Action needed "stalled: <why>" and its thread "stalled by orchestrator: <why>". Its build stops as agent stop stops it, its helpers with it (nothing to stop when it is gone), its record open and stopped; one whose builder never ran goes back to Todo, and isn\'t pulled while stalled. A message on the task clears it. The reasons refused name a wait (waiting for, until, once the host is quiet): --blocked-until waits on nobody and lights no Reply.',
    args: [KEY],
    flags: { reason: words(`why it is stalled, ${LINE_WORDS}`, { required: true, value: '"<why>"' }) },
    needsSite: true,
    acts: onCard,
    run: async (site, [key], f, { ps, grace }) => (await stop()).stallCard(site, key, f.reason, { ps, grace }),
  },
  // docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md
  'item recommend': {
    says: "Recommends the owner a reply to a Slack, GitHub or Linear message that names no kickflip but wants their answer: a private line in the thread, posted only when the owner sends it from its footer, and the task reads Action needed, Reply to <source> message, until the owner sends it, answers there or taps Dismiss. Ends the message's wait.",
    more: "Takes --text or --file. Several read the first with +N. It ends the wait as reply --no-reply or pr skip would; a second one for the same message replaces the first. It clears, with a grey line, when the hub reads the owner's own later message there (the Slack thread, the PR's inline thread or conversation, the Linear issue) or on their Dismiss. A task key in it is refused.",
    args: [KEY, { ...value("the message's event id, or the PR comment's id, as its wait names it"), name: 'message', label: 'message-id' }],
    flags: { text: words('the reply you recommend, markdown'), file: path('the reply, markdown, in place of text'), ref: REF },
    needsSite: true,
    acts: onCard,
    run: async (site, [key, id], f) => {
      if ((f.text === undefined) === (f.file === undefined)) throw new UsageError('item recommend takes --text or --file: the reply you recommend to the owner');
      const md = f.text ?? readInput(f.file);
      return (await import('./recommend.mjs')).recommendReply(site, key, id, fillRefs(md, refsWith(f, [md]), refLink));
    },
  },
  'item bump': {
    says: "Bumps the task's land ahead of every land neither bumped nor on Force run, as the owner's Bump does, without stopping the one running.",
    more: 'Bumped lands go in the order they were asked for. A bump of a queued land says so in its thread ("land moved first by orchestrator").',
    args: [KEY],
    needsSite: true,
    acts: onCard,
    run: async (site, [key]) => (await stop()).bump(site, key),
  },
  // [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
  'item force': {
    says: "Turns the task's Force run on, or off with --off, as the owner's tap does: only when they asked for it in the message --quote names, never on your own judgment.",
    more: "A task on Force run starts, resumes and lands past Pause hub, the usage pause and Maximum tasks in progress, its tests wait for no busy Mac, and goes ahead of the bumped ones wherever tasks wait in line, stopping nothing that runs. It still waits for its blockers, its Start, failing tests and Claude's usage at 100%. It stays on until it is turned off or the task is done. The task's resource gives when it went on as force_run, and item thread prints each turn on and off.",
    args: [KEY],
    flags: { quote: value("the event id of the owner's message that asks for it", { value: '<event id>', required: true }), off: on('turns it off') },
    needsSite: true,
    acts: onCard,
    run: async (site, [key], f) => (await stop()).force(site, key, { quote: f.quote, off: Boolean(f.off) }),
  },
  // [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
  'item summary': {
    says: "Writes the owner's one notification for a task whose bell is on, which goes once the task waits on them or is Done; it is no thread line.",
    more: "What the summary wait asks for. With a message of yours, pass --summary on that thread line or reply instead. A newer one replaces one not sent yet, and one written before more work on the task ran is out of date. Refused on a task with no bell.",
    args: [KEY],
    flags: { text: words('what the owner needs to do, then what happened since the last notification, one to three short sentences', { to: 'owner', required: true }), ref: REF },
    said: async (site, [key]) => `summary kept for ${await card(site, key)}'s bell`,
    run: async (site, [key], f) => (await import('./bell-pass.mjs')).writeSummary(site, key, plainText(f)),
  },
  remind: {
    says: 'A one-shot reminder the owner asked for in words: the board pushes once when the task is Done (done) or needs the owner (needs-you). cancel takes it off.',
    more: "Words such as \"let me know when it lands\" or \"tell me when it needs me\". It is stored on the task as remind_when, with a Reminder line in its thread, replacing one it has; refused on a task already Done. done pushes unless the owner sees the board; needs-you when the task gains Action needed or a question, and ends with no push on a task that closes. On a task whose bell is on it pushes nothing of its own: the bell's push stands for it, and the bell stays on.",
    args: [KEY],
    flags: { when: value('done or needs-you', { value: 'done|needs-you' }), cancel: on('take the reminder off', { more: 'With a line in its thread.' }) },
    needsSite: true,
    acts: onCard,
    said: async (site, [key], f, r) => `${await card(site, key)}: ${r.cancelled ? 'reminder cancelled' : `reminder set for when ${r.when === 'done' ? "it's done" : 'it needs you'}`}`,
    run: (site, [key], f) => store.remindItem(site, key, { when: f.when, cancel: f.cancel }),
  },
  audit: {
    says: "Prints the board's audit log of the last 30 days, each board-wide call the code made on its own with its reason and inputs; with a task, the records on its thread of the calls that named it, each naming who acted.",
    more: 'The log is data/audit-<day>.jsonl; its calls are triage, schedule, session-resume and compact, each as "<at> <call>: <result>. <reason>" and the inputs it read. A task\'s are builder-pick, pull, launch, relaunch, lander, pick-up, push, auto-merge, ready-draft, linear-move and permission-denied, each as "<at> <call> by <who acted>: <result>. <reason>". The hub\'s own: kickflip audit.',
    args: [{ ...KEY, optional: true }],
    flags: { settings: on("print every change of the board's settings instead, however old", { more: "One line each: \"<at> setting by <who>: <setting>: <old> → <new>\". Who turned a setting off is here; the hub's settings are in kickflip audit --settings." }) },
    read: true,
    run: (site, [key], f) => store.auditLog(site, key, { settings: Boolean(f.settings) }),
  },
};
