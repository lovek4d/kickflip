// `item set`, the board command that edits a task. Each flag that changes something says so in its own said, the words it
// adds to the line the command prints; one that only shapes another, such as --text, has none.
import { UsageError, refsWith, titleWith } from './command-flags.mjs';
import { KEY, REF, on, value, words } from './command-record.mjs';
import { card, onCard, store } from './command-store.mjs';
import { LINE_WORDS } from './line-length.mjs';
import { blockPrinted } from './blocks.mjs';

// docs/adr/2026-11-09-1100-the-board-owns-a-cards-notes-file.md: the board names a card's notes file, so neither item
// set nor item add takes one.
export function refuseNotesFile(f, instead) {
  const flag = ['notes-file', 'plan'].find((name) => f[name] !== undefined);
  if (flag) throw new UsageError(`--${flag} is gone: the board names a task's notes file, <id>-notes.md, and writes it itself; ${instead}`);
}
/** @type {Record<string, import('./command-record.mjs').Field>} */
export const NOTES_FILE_FLAGS = { 'notes-file': { kind: 'retired' }, plan: { kind: 'retired' } };

const listed = (names) => names.split(',').map((name) => name.trim()).join(', ');
// The own block a call left on the task, as a command prints it: a time worded as the board words it, so a wrong reading
// shows, and when its words are checked next. It names what blocked-until and look set, whose own said is null for that.
export const blockLeft = async (site, key) => blockPrinted(await store.shownCard(site, key));
export const LOOK = value('when to check the words of blocked-until: a length such as 3h, 2d or 1w, or a time', {
  value: '<3h|2d|time>', said: () => null, more: "Without it, 4 hours on, or once the tasks it waits on are done. Alone, it sets the next look at the words a task has. It refuses anything it can't read as a time.",
});
const IDS = '<id>,<file>/<id>';

/** @type {Record<string, import('./command-record.mjs').Field>} */
export const TICKET_MARK_FLAGS = {
  'no-ticket': on('keep it off the tracker: it gets no ticket, and one it has is left alone', {
    said: () => 'no ticket',
    more: "On a board whose repo isn't kickflip's own, for a task about kickflip itself; on any task besides, only on the owner's word. With phase ready it marks and readies in one, so none is made.",
  }),
  'allow-ticket': on('take that mark off, so its next ready makes a ticket', { said: () => 'ticket allowed' }),
};
// → true for --no-ticket, false for --allow-ticket, undefined for neither.
export function noTicketOf(f) {
  if (f['no-ticket'] && f['allow-ticket']) throw new UsageError('pass --no-ticket or --allow-ticket, not both');
  return f['no-ticket'] ? true : f['allow-ticket'] ? false : undefined;
}

/** @type {Record<string, import('./command-record.mjs').Field>} */
const FLAGS = {
  phase: value("a Todo task's phase: ready, discussing (which reads backlog until the owner writes on it); never staging", {
    value: 'ready|discussing',
    said: (f) => f.phase,
    more: 'It is what the task does next. Refused on an ask edited after you read it, as reply is, and as --title, --ticket and --new-ticket are; and on a task in another lane, whose phase the board sets (an answered one leaves In Review for Todo); a New task is refused until item triage sorts it. discussing is a conversation in its thread. Staging is the board\'s, set by the owner\'s Start; their message moves no staged or ready task, while their Grill, Prototype or Visual, or a question you add, takes it out, its Start owed again. Until their Start\'s staging wait was printed to you, your phase or question that would take it out is refused once, naming the Start. ready is also refused on a Quick build ask\'s task, which item triage stages; it resolves the task\'s answered questions. No phase says which agent a task is with: for a grill, prototype or reader write its brief (item_brief), a staging or ready task going to discussing first. A ready task whose block ended waits on your re-check: ready again with --text "<what you re-checked>", which goes into its notes, releases it to the pull.',
  }),
  title: words('renames the task', { said: () => 'renamed' }),
  done: on('mark it Done while the Close switch is on: takes text, and nothing else but ref', {
    said: () => 'done',
    more: "The text is its closing line, then come a line naming the Close switch and a record on the task (audit <key>). Only the orchestrator, while the Close switch is on (Board settings' Overrides, else Hub settings' Autonomous). Refused on a task already Done, one the owner reopened, one with an open question, one waiting on the owner's step or a release, and while an agent runs on it.",
  }),
  text: words(`with done, its closing line; with phase ready on a re-check, what you re-checked, ${LINE_WORDS}; with from-ask, the item's first line`, { to: 'owner' }),
  ref: REF,
  next: words('its Next, a few words starting with a verb; "" clears it. On a landed task, what is left: it waits In Review on it', {
    said: (f) => (f.next.trim() ? 'next line set' : 'next line cleared'),
    more: "One naming another unfinished task requires it in --blocked-by. A close clears it. On a landed or closed task it waits until the owner's Done or --clear-next, the tasks it blocked free; refused once the owner's own Done closed the task, until their Reopen.",
  }),
  'clear-next': on('clear its Next', { said: () => 'next line cleared' }),
  'clear-status': on('clear an old stored status'),
  status: { kind: 'retired' },
  state: { kind: 'retired', said: (f) => `state ${f.state}` },
  pr: value("a PR to add, a number in the board's repo or owner/repo#<n>; never replaces one", {
    value: '<n>|<owner/repo#n>', list: true, said: (f) => `PR #${f.pr}`,
    more: "Each PR gets its own badge and polling; the least-ready decides the task's lane. It closes ordinary builders and moves the task to In Review; install builders keep running.",
  }),
  unpr: value('a PR to take off, one the hub found on its branch for the wrong task', {
    value: '<n>|<owner/repo#n>', said: (f) => `PR #${String(f.unpr).replace(/^#/, '')} taken off`,
    more: 'A task left In Review on nothing goes back to Todo. Give a task sharing its ticket one of its own with --new-ticket first, or the hub finds the PR on its branch again.',
  }),
  pushed: value('on a plain-git board: the branch already pushed, so it waits In Review', {
    value: '<branch>', said: (f) => `pushed ${f.pushed}`,
    more: "It waits on the owner's merge, on a board whose repo is a plain git remote (no GitHub). Push it first (git push origin <branch>). The hub's repo fetch moves it to Done once the branch is merged into the board's branch or gone from the remote.",
  }),
  base: value('the branch its PR targets instead of the board\'s; "" clears it', {
    value: '<branch>', said: (f) => (f.base ? `base ${f.base}` : "base cleared, the board's"),
    more: "On a board whose finish pushes (a PR or a remote): its builder branches from origin's copy, the finish opens its PR against it, and a rebase run rebases onto it. A build already started keeps the branch it made from the old base.",
  }),
  'from-ask': value('the ask event it came from, with text', {
    value: '<eventId>', said: (f) => `from task ${f['from-ask']}`,
    more: "For an ask from before asks arrived as tasks: its New row gives way to this item, whose thread opens with the ask and its thread, then --text; it leaves a task it was folded into. Refuses a task from another ask (use item relate-ask), an ask that is already a task, naming it (sort that task instead), one with no phase when --phase is missing, and a Quick build ask, whose New task item triage stages.",
  }),
  unblocked: on("take off the owner's own block, on their words", {
    said: () => 'unblocked',
    more: "The board server records the owner's Block and Unblock taps itself: a timed Block reads as the owner's, and one with words is the task's blocked-until, which blocked-until clears.",
  }),
  'blocked-by': value('replaces its Blocked by: "<id>,<file>/<id>", <route>:<file>/<id>, #<n> or owner/repo#<n>; "" clears it', {
    value: IDS, said: (f) => (f['blocked-by'] ? `blocked by ${f['blocked-by']}` : 'blocked by cleared'),
    more: "<route>:<file>/<id> is another board's task, which its close unblocks; #<n> a PR in the board's repo, which its merge or close unblocks, as owner/repo#<n>'s does.",
  }),
  'blocked-until': value('block it until a condition an agent can check, or a time, when it ends by itself; "" clears it', {
    value: '"<condition>"|<time>', said: (f) => (f['blocked-until'] ? null : 'blocked until cleared'),
    more: "Every block says what ends it: this, or blocked-by. On a task In Progress it asks the running build to pause at its next stopping point; one In Review stays, unlanded. With words, you are asked to check them once the tasks it waits on are done and its look comes; pass words only when something is to be checked, since a block without them just ends. A time is a length such as 3h or 2d, or such as 2026-11-04T09:00 (a space serves as the T, and a date alone is 09:00; the host's local time without an offset; a past or impossible time is refused), stored as UTC and printed; within a minute of it the board server ends the block, with a thread line and card-unblocked {key, until} once nothing else blocks it. Clearing either threads and emits card-unblocked {key} once nothing else blocks it.",
  }),
  look: LOOK,
  parent: value('its Parent, <file>/<id>; "" clears it', { value: '<file>/<id>', said: (f) => (f.parent ? `parent ${f.parent}` : 'parent cleared'), more: 'Refuses itself or a task below it.' }),
  related: value('replaces its Related to, "<id>,<file>/<id>"; "" clears it', { value: IDS, said: (f) => (f.related ? `related to ${f.related.split(',').join(', ')}` : 'related cleared'), more: 'Both tasks show the link, and lose it.' }),
  relate: value('adds tasks to its Related to', { value: IDS, said: (f) => `related to ${f.relate.split(',').join(', ')} added`, more: 'It keeps the rest, and does not go with --related.' }),
  unrelate: value('takes tasks off its Related to', { value: IDS, said: (f) => `unrelated from ${f.unrelate.split(',').join(', ')}`, more: 'On both tasks; it does not go with --related.' }),
  tag: value('tags to put on it, "<tag>,<tag>"', { value: '<tag>,<tag>', said: (f) => `tagged ${listed(f.tag)}`, more: 'Each is a line in its thread. A tag is board-only free text, 48 characters at most, the same tag whatever its case.' }),
  untag: value('tags to take off it', { value: '<tag>,<tag>', said: (f) => `untagged ${listed(f.untag)}` }),
  reviewer: value("on the owner's word, people of the hub's reviewer list to add to its PRs, \"<name>,<name>\"", {
    value: '<name>,<name>', said: (f) => `reviewer ${listed(f.reviewer)} added`,
    more: "It messages people, so only on their word. They come beside the board's own reviewers, by name, Slack member ID or GitHub login, each a line in its thread, and get this task's PRs alone, their links and digest.",
  }),
  unreviewer: value('added reviewers to take off it', { value: '<name>,<name>', said: (f) => `reviewer ${listed(f.unreviewer)} removed` }),
  install: value("a device build's install URL for its Install button", {
    value: '<url>', said: () => 'install published',
    more: 'Stamped built_at now: itms-services://?action=download-manifest&url=https://…/manifest.plist for iOS, an https:// .apk URL for Android. Hidden once the task is Done.',
  }),
  'install-sha': value('the head the install was built from', { value: '<sha>', more: 'The badge reads "Install (stale)" once the branch moves past it.' }),
  'install-label': words("the install button's label"),
  'clear-install': on('drop its install', { said: () => 'install cleared' }),
  size: value('small or large; "" clears it', { value: 'small|large', said: (f) => `size ${f.size}`, more: "builder pick reads it while the hub's Claude model is Auto: a small task gets Claude Sonnet, any other Opus." }),
  model: value('opus or sonnet; "" clears it', { value: 'opus|sonnet', said: (f) => `model ${f.model}`, more: 'It wins over --size.' }),
  ticket: value("links a ticket in the board's source", { value: '<id>', said: (f) => `ticket ${f.ticket}`, more: "The key stays. A ticket is one active task's, so one another active task holds is refused." }),
  'new-ticket': on('make a ticket from its title and notes', { said: () => 'ticket made', more: 'On a task sharing its ticket it gives it one of its own, part of the shared one.' }),
  ...TICKET_MARK_FLAGS,
  'owner-step': value(`a step only the owner can do once it lands, ${LINE_WORDS}; "" takes it off`, {
    value: '"<step>"', said: (f) => `owner step ${f['owner-step'].trim()}`,
    more: 'The task then waits on it in In Review; a task going ready says so in its thread. "" takes its check off too, and closes a landed task that waited on it.',
  }),
  check: value('the code check "<name> <args>" on its owner step; "" removes it', {
    value: '"<name> <args>"', said: (f) => (f.check.trim() ? `check ${f.check.trim().split(/\s+/).join(' ')}` : 'check removed'),
    more: 'As builder done --check takes it, clearing a broken mark. Refused on a task with no owner step.',
  }),
  'reply-on': value('your reply to the owner, written first on a linked card that waits on one', { value: '<text>' }),
  'let-go': on('stop working on it: it is your topic no more, once no message there is unanswered', { said: () => 'let go' }),
  ...NOTES_FILE_FLAGS,
};
export const itemChanges = (f) => Object.entries(FLAGS).filter(([flag, { said }]) => said && f[flag] !== undefined).map(([, { said }]) => said(f)).filter(Boolean).join(', ');

// docs/adr/2026-12-30-2250-a-set-that-only-links-takes-no-task-up.md
const LINK_FLAGS = ['related', 'relate', 'unrelate'];
const actsOn = (site, args, f) => (Object.keys(f).every((flag) => LINK_FLAGS.includes(flag)) ? [] : onCard(site, args));

/** @type {import('./command-record.mjs').Command} */
export const ITEM_SET = {
  says: "Edits a task: its phase, title, links, blocks, tags, PRs, size and model. With the Close switch on, done marks it Done; off, Done is the owner's tap, and reply with close waits for it. A task has no status: the board moves its lane. phase ready refuses a task not staging or ready, one with an open question, and one without size or notes.",
  helpHas: 'every flag and refusal',
  more: [
    'It stores its lane, which a build\'s start, a handover and a block move, and the board server moves the rest, each with a thread line; --status and --state, the phase\'s old name, are refused.',
    'A build\'s start moves the task to In Progress with "Moved to In Progress: a build started", resolving its answered questions, noting "Acted on: build started". It refuses while the owner has blocked the item or a task it waits on isn\'t done, and while a prototype the owner asked for on one of its questions isn\'t drawn yet, which leaves the task with Next "Prototype"; phase ready refuses that too. No answer to a prototype blocks it.',
    "A builder's hand-back of work it couldn't land (builder done with judgment calls) keeps the task In Progress, in Orchestrator review, until the owning session lands it; it unblocks nothing.",
    'The owner\'s Done, a land or a merge moves the task to Done and its ticket to Done, and resolves each of its questions (topic item:<file>/<id>) that has an answer, noting "Closed with the task". A land refuses while one has no answer yet; the owner\'s Done resolves it too.',
    'A close prints "unblocked: <file>/<id>" and appends card-unblocked {key} once per unblocking, including tasks the owner blocked: start each task nothing blocks next. It also prints "related ready: <file>/<id>" for each open ready or staged task it relates to, blocks or is blocked by: a ready task never expires, so update its notes with item notes where what landed changes them.',
  ].join(' '),
  args: [KEY],
  flags: FLAGS,
  // The Quick pair also sorts a New card: item notes, then item set --phase ready --from-ask <id>.
  writes: (site, [key], f) => (f.phase === 'ready' && f['from-ask'] !== undefined ? [] : [key]),
  acts: actsOn,
  said: async (site, [key], f) => `${await card(site, key)}: ${[f['blocked-until'] || f.look !== undefined ? await blockLeft(site, key) : '', itemChanges(f)].filter(Boolean).join(', ')}`,
  run: async (site, [key], f, options) => {
    refuseNotesFile(f, `add to its notes with item notes ${key} --heading "<heading>" --file <draft.md>`);
    await store.refuseUnborn(site, f.text);
    const refs = refsWith(f, [f.text, f.title]);
    if (site && [f.phase, f.title, f.ticket, f['new-ticket']].some((v) => v !== undefined)) await store.refuseUnreadEdit(site, key);
    if (site && f.phase === 'discussing') await store.refuseUnreadStart(site, key);
    if (f.done) return (await import('./switch-close.mjs')).closeOnSwitch(site, key, f, options);
    const { CHIP_FLAGS, setChips } = await import('./item-set-chips.mjs');
    const changed = await setChips(site, key, f);
    if (changed && Object.keys(f).every((flag) => [...CHIP_FLAGS, 'reply-on'].includes(flag))) return changed;
    // --let-go ends the topic (topic.mjs) and edits nothing.
    if (f['let-go']) {
      if (!site) throw new UsageError('item set --let-go needs --site <route>');
      await store.cardTitleOf(site, key);
      if (Object.keys(f).every((flag) => ['let-go', ...CHIP_FLAGS].includes(flag))) return null;
    }
    return store.setItem(site, key, { status: f.status, clearStatus: f['clear-status'], next: f.next, clearNext: f['clear-next'], pr: f.pr, unpr: f.unpr, pushed: f.pushed, base: f.base, fromAsk: f['from-ask'], phase: f.phase, state: f.state, unblock: f.unblocked, deps: f['blocked-by'], blockedUntil: f['blocked-until'], look: f.look, parent: f.parent, related: f.related, relate: f.relate, unrelate: f.unrelate,
      install: f.install, installSha: f['install-sha'], installLabel: f['install-label'], clearInstall: f['clear-install'], title: titleWith(f.title, refs), size: f.size, model: f.model, ticket: f.ticket, newTicket: f['new-ticket'], text: f.text, refs, ownerStep: f['owner-step'], check: f.check, replyOn: f['reply-on'], noTicket: noTicketOf(f) }, options);
  },
};
