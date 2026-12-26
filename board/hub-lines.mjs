// docs/adr/2026-11-09-1200-the-board-writes-status-lines-and-only-the-orchestrator-writes-messages.md
// Every line the board (Kickflip) writes to a card's thread is a status line: a mark and a few words, never a message.
// This table holds each kind of them, its mark (board/public/ui.js MARK_ICONS) and its words from its inputs; cards.mjs
// appendStatus writes them, and appendMessage the orchestrator's own words. A fault line is red and counts as
// unread; every other one is quiet.
//
// [A status line shows its full text](../docs/adr/2026-12-22-1828-a-status-line-shows-its-full-text.md)
// A line the board writes says its inputs whole, at any length, line breaks kept, but a fault's error, whose first line
// it says over the whole (failed). An agent is asked to keep its words for a line to line-length.mjs's length, and a
// message is held to MESSAGE_LIMIT. Each kind's longest names the most its bounded inputs can hold (a planner kind, a
// card's ref); any other input, such as an error or a path, is unbounded.
// hub-lines.test.mjs runs every kind at those lengths.
import os from 'node:os';
import path from 'node:path';
import { firstLine } from '../shared/failure.mjs';
import { fillRefs, isRef } from '../shared/refs.mjs';
import { deniedCall } from './denied-call.mjs';

export const MESSAGE_LIMIT = 2000;

// prefix, free and suffix as one line, free's paths read from ~ in place of the home folder.
const say = (prefix, free, suffix = '') => prefix + String(free ?? '').split(os.homedir()).join('~').trim() + suffix;
// A kind whose words are lead and then one input whole, which is also its detail.
const led = (lead, input) => ({ lead, detail: (inputs) => inputs[input], text: (inputs) => say(lead, inputs[input]) });
// A builder resume's words after lead: their summary over the whole of them.
const told = (lead) => ({ tone: 'orange', mark: BUILD, ...led(lead, 'text'), more: ({ summary }) => Boolean(summary), text: ({ text, summary }) => say(lead, summary ?? text) });
// [A failure's line says why, with the whole error folded under it](../docs/adr/2026-12-24-1000-a-failures-line-says-why-with-the-whole-error-folded.md)
// A fault's words from its error, inputs[input]: head, fixed words or a function of the inputs, then the error's first
// line, its reason. The whole error, inputs.whole or else inputs[input], is its detail, folded when it says more than that line.
const unpunctuated = (words) => String(words ?? '').trim().replace(/(?<!\.)\.$/, '');
const reasonIn = (error) => unpunctuated(firstLine(error));
const failed = (head, input = 'error') => ({
  ...(typeof head === 'string' ? { lead: head } : {}),
  reason: (inputs) => reasonIn(inputs[input]),
  detail: (inputs) => inputs.whole ?? inputs[input],
  more: (inputs) => !reasonIn(inputs[input]).includes(unpunctuated(inputs.whole ?? inputs[input])),
  text: (inputs) => say(typeof head === 'string' ? head : head(inputs), reasonIn(inputs[input])),
});

// Why a build resumed, from its rerun mark (build-resume.mjs markRerun): from, who or what sent it back; hit, what its
// land or check hit, by the refusal's own fields (checks.mjs landRefusal), files by name alone as its notes hold their
// paths; text, the mark's words, for a refusal that keeps none.
const resumedWhy = ({ from, hit, text }) => (from === 'orchestrator' ? 'sent back by the orchestrator'
  : hit?.files ? `its ${from} conflicts with ${hit.base} in ${hit.files.map((f) => path.basename(f)).join(', ')}`
    : hit?.tests ? `its ${from} failed on ${hit.tests.length} test${hit.tests.length === 1 ? '' : 's'}: ${hit.tests.join('; ')}`
      : hit?.error ? `its ${from} failed: ${hit.error}` : text);

const HELD = 'Held', RESUMED = 'Resumed', BLOCKED = 'Blocked', FAULT = 'Fault', MOVE = 'move', QUESTIONS = 'questions';
const REMINDER = 'Reminder';
const REMIND_WORDS ={ done: "it's done", 'needs-you': 'it needs you' };
const BUILD = 'Implementation requested', PROTOTYPE = 'Prototype requested', DONE = 'Marked done';
// The longest of a few inputs several kinds take: a planner kind, a time, a PR and a ticket, each a ref whose long form
// is as long as another repo's makes it.
const KIND = 'prototype', AT = 'Wed, 11/30, 12:00 PM', VERSION = '10.100.1000-rc.100';
// A time as the lines word it, "Wed, 11/30, 12:00 PM" ('hold-ended', the owner's "Blocked until").
export const timeWords = (at) => new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// docs/adr/2026-12-10-0303-blocked-until-takes-a-time-and-ends-by-itself.md: a stored blocked_until that is a time, the
// UTC ISO cards.mjs untilOf writes, which ends its block by itself; null for a condition.
export const timedUntil = (value) => (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) ? value : null);
const PR = { type: 'pr', project: 'owner/a-long-repo-name', id: 100000 };
const TICKET = { type: 'issue', project: 'owner/a-long-repo-name', id: 1000000 };
// The place a ticket line says its ticket is, by the ticket source (tickets/tickets.mjs).
const SOURCES = { github: 'GitHub', linear: 'Linear' };
// Where an outgoing post goes (outside-posts.mjs recordPost): a PR, a ticket on its source, else its Slack thread.
const placeOf = ({ source, ticket, pr }) => (pr ? `PR ${pr}` : ticket ? `${ticket} on ${SOURCES[source]}` : 'its Slack thread');
// The longest post a post line names: the mirror's copy, onto a ticket.
const POST = { what: "the thread's new lines", pr: null, ticket: TICKET, source: 'linear' };

// A line's tone, by the colour rule (AGENTS.md): red a fault, orange build work, blue for the owner to read or a planner,
// green done, purple merged, grey idle, held or a relation. A fault kind has no tone of its own: its fault flag is red,
// and red outranks every other. The thread draws the line's icon, words and link in it (ui-threads.js tone).
// docs/adr/2026-11-15-0100-every-thread-status-line-takes-its-colour-from-one-tone-map.md
export const TONES = ['red', 'orange', 'blue', 'green', 'purple', 'grey'];

// What a push of the base branch says of the commits under the landed one that origin lacked; nothing with none.
export const withUnpushed = (count) => (count ? ` with ${count} unpushed commit${count === 1 ? '' : 's'}` : '');

// once: a kind its writer repeats only when what it says changes, so its line keeps its inputs (keptInputs, saysSame).
// detail: what a line stores beside its words (keptDetail). more: whether that says more than the words, so the thread
// folds it under them; without more, the words hold it. lead: the fixed words before the detail, where those are all
// the line says (led, failed). reason: the part of a folded error its words give (failed).
// wait: on every fault, the kind of the wait on the orchestrator (wait-kinds.mjs) that carries it, whose state the line
// reads while that wait is open (domain.mjs markWaitStarts), or null for a fault that opens none.
/** @type {Record<string, {mark: string, text: (inputs: any) => string, tone?: string, fault?: boolean, wait?: string | null, once?: boolean, longest?: any, detail?: (inputs: any) => any, more?: boolean | ((inputs: any) => boolean), lead?: string, reason?: (inputs: any) => string}>} */
export const HUB_LINES = {
  // Holds and waits.
  'host-busy': { once: true, tone: 'grey', mark: HELD, text: () => 'Paused: host is busy, work will resume when the host recovers' },
  // docs/adr/2026-12-07-2300-a-hold-or-skip-writes-a-line-when-it-starts-and-when-it-ends.md: a hold or skip's start
  // (words say what holds it) and its end, each once per change (cards.mjs appendHold).
  held: { once: true, tone: 'grey', mark: HELD, text: ({ words }) => say('', words) },
  'held-ended': { tone: 'orange', mark: RESUMED, text: () => 'Resumed' },
  // Draws the lines already in threads.
  'planner-held': { once: true, tone: 'grey', mark: HELD, text: ({ kind }) => `The ${kind} is paused and starts when the pause ends`, longest: { kind: KIND } },
  paused: { tone: 'grey', mark: HELD, text: ({ words }) => (words === 'usage limit' ? 'Paused at usage limit' : say('Paused: ', words)) },
  'run-stopped': { tone: 'grey', mark: HELD, text: ({ words }) => words, longest: { words: 'build stopped by orchestrator, with its tests and push; a push already sent stays sent' } },
  'land-moved-first': { tone: 'orange', mark: MOVE, text: ({ words }) => words, longest: { words: 'land moved first by orchestrator' } },
  'builder-stopped': { tone: 'grey', mark: HELD, text: () => 'Stopped its builder' },
  'land-waiting': { tone: 'orange', mark: HELD, text: ({ card }) => say('Waiting for ', card, ' to land') },
  // retry: the card's newest test run was its land's and failed (landRetry), so this wait is the land's retry.
  'test-waiting': { tone: 'orange', mark: HELD, text: ({ place, retry }) => say(retry ? 'Retrying: waiting to test, ' : 'Waiting to test: ', place), longest: { retry: true, place: "12th in line, after the nightly suite's tests" } },
  // [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md):
  // a task's run past the limit, open with the owner's Stop until it ends, and what became of it (test-watch.mjs).
  'tests-past-limit': { tone: 'orange', mark: HELD, text: ({ minutes }) => `Tests past their ${minutes} minute limit, still running: orchestrator asked`, longest: { minutes: 1000 } },
  'tests-normal': { tone: 'orange', mark: RESUMED, text: ({ why }) => say('Slow tests are normal, so the limit goes up: ', why) },
  'tests-leave': { tone: 'orange', mark: RESUMED, text: ({ why }) => say('Slow tests left to run, limit kept: ', why) },
  'tests-stopped': { tone: 'orange', mark: HELD, text: ({ why }) => say('Stopped its tests past their limit: ', why) },
  // Resumes and unblocks.
  resumed: { tone: 'orange', mark: RESUMED, text: ({ clear }) => `Resumed: ${clear}`, longest: { clear: 'the usage pause lifted' } },
  // A planner's (planner-resume.mjs).
  'planner-resumed': { tone: 'blue', mark: RESUMED, text: ({ clear }) => `Resumed: ${clear}`, longest: { clear: 'the usage pause lifted' } },
  'fresh-agent': { tone: 'blue', mark: RESUMED, text: ({ kind, cap }) => `Fresh ${kind}: its session was over ${cap}k`, longest: { kind: KIND, cap: 1000 } },
  // docs/adr/2026-11-16-1800-a-phase-change-within-todo-writes-no-thread-line.md: 'prototype-round', 'discussing-start'
  // and 'new-question' draw the lines already in threads.
  'ready-expired': { tone: 'grey', mark: MOVE, text: () => 'Ready expired after a day unpulled: re-checking against what landed since' },
  // docs/adr/2026-11-26-2200-a-let-me-know-when-reminder-pushes-once.md: a task's reminder set, cancelled, pushed or
  // ended with its task closed.
  'reminder-set': { tone: 'blue', mark: REMINDER, text: ({ when }) => `Reminder set: one push when ${REMIND_WORDS[when]}`, longest: { when: 'needs-you' } },
  'reminder-cancelled': { tone: 'grey', mark: REMINDER, text: () => 'Reminder cancelled' },
  // [A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md):
  // a bell ends with its task done, its last push sent, or with none on the owner's own Done.
  'reminder-sent': { tone: 'blue', mark: REMINDER, text: ({ when }) => (when === 'bell' ? "Bell's last push sent: it's done" : `Reminder sent: ${REMIND_WORDS[when]}`), longest: { when: 'bell' } },
  'reminder-dropped': { tone: 'grey', mark: REMINDER, text: () => 'Reminder dropped: it closed without needing you' },
  'reminder-ended': { tone: 'grey', mark: REMINDER, text: () => 'Bell ended with your Done' },
  'hold-ended': { tone: 'blue', mark: RESUMED, text: ({ at }) => `Unblocked: its block until ${at} ended`, longest: { at: AT } },
  // docs/adr/2026-12-17-2200-a-block-holds-only-the-launch.md: draws the lines already in threads.
  'recheck-released': { tone: 'grey', mark: RESUMED, text: ({ card }) => say('Stays ready: ', card, " touched none of this task's files") },
  unblocked: { tone: 'blue', mark: RESUMED, text: ({ lifted }) => say('Unblocked: ', lifted) },
  'unblocked-done': { tone: 'blue', mark: RESUMED, text: ({ card }) => say('Unblocked: ', card, ' is done') },
  'unblocked-closed': { tone: 'blue', mark: RESUMED, text: ({ card }) => say('Unblocked: ', card, ' closed without landing') },
  // docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md: a PR the card waited on, its ref.
  'unblocked-merged': { tone: 'blue', mark: RESUMED, text: ({ card }) => say('Unblocked: ', card, ' merged'), longest: { card: PR } },
  'unblocked-pr-closed': { tone: 'blue', mark: RESUMED, text: ({ card }) => say('Unblocked: ', card, ' closed without merging'), longest: { card: PR } },
  // Blocks.
  'blocked-pausing': { tone: 'blue', mark: BLOCKED, text: ({ blocked }) => say('Blocked ', blocked, ': its builder pauses at its next stopping point and it stays In Progress') },
  'blocked-stays': { tone: 'blue', mark: BLOCKED, text: ({ blocked }) => say('Blocked ', blocked, ': it stays In Progress') },
  'split-moved': { tone: 'grey', mark: BLOCKED, text: ({ card, to }) => say('Split: ', `${card} became ${to}`, ', so it waits on those now') },
  // docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md
  'land-held-on-base': { tone: 'orange', mark: BLOCKED, text: ({ card, files }) => say('Not landed: main fails it too, so it waits on main’s fix ', `${card} (${files})`) },
  // [A launch pass saves each launch as it makes it](../docs/adr/2026-12-22-1438-a-launch-pass-saves-each-launch-as-it-makes-it.md):
  // a land, or with push a pull request's push, that ended because its task no longer wanted it, for why (land-moves.mjs
  // landLost, pushLost).
  'land-cancelled': { tone: 'orange', mark: HELD, text: ({ why, push }) => (push ? `Not pushed: the task was ${why} while its build was tested` : `Not landed: the task was ${why} while its build landed`), longest: { why: 'sent back', push: true } },
  // [A land files main's fix once per failure](../docs/adr/2026-12-10-2350-a-land-files-mains-fix-once-per-failure.md): on
  // the task covering main's failing test files, as another land goes on past them: info, never a fault, since that
  // task is already main's fix.
  'main-still-fails': { once: true, tone: 'blue', mark: 'Filed', text: ({ files }) => say('Another land went on: main still fails ', files) },
  'merge-blocked': { tone: 'blue', mark: BLOCKED, text: ({ blocked }) => say('Not merged: blocked ', blocked) },
  // Launches, requests and moves.
  pulled: { tone: 'orange', mark: BUILD, text: () => 'Moved to In Progress: slot available' },
  // Draws the lines already in threads.
  'implement-words': { tone: 'orange', mark: BUILD, text: ({ words }) => say('Start on your words: “', words, '”') },
  // [An agent names the owner's message by its event id](../docs/adr/2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md):
  // the message a session's run of the build script, or a merge past manual steps, went on.
  'run-words': { tone: 'orange', mark: BUILD, text: ({ words }) => say('Running on your words: “', words, '”') },
  'steps-words': { tone: 'green', mark: DONE, text: ({ words }) => say('Manual steps done on your words: “', words, '”') },
  // docs/adr/2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md: a staging on the switch.
  'implement-switch': { tone: 'orange', mark: BUILD, text: () => 'Start by Auto start: the orchestrator judged this task ready' },
  // runs.mjs startTappedBuild and launchRebases.
  'builder-requested': { tone: 'orange', mark: BUILD, text: () => 'Builder requested' },
  'rebase-requested': { tone: 'orange', mark: BUILD, text: ({ pr, base }) => `Rebase requested: PR ${pr} conflicts with ${base}`, longest: { pr: PR } },
  'helper-asked': { tone: 'orange', mark: BUILD, text: ({ agent, writes }) => say('Asked for helper ', agent, writes ? ', which writes code' : ''), longest: { writes: true } },
  'arch-review': { tone: 'orange', mark: BUILD, text: ({ card }) => say('Started an architecture review of ', card, '; its report becomes the notes') },
  'prototype-after': { tone: 'blue', mark: PROTOTYPE, text: () => 'Prototype round asked: it moves to prototyping once every question is answered' },
  'prototype-round': { tone: 'blue', mark: PROTOTYPE, text: () => 'You asked for a prototype round, so the board moved the task to prototyping' },
  'discussing-start': { tone: 'blue', mark: 'Marked as discussing', text: ({ from }) => (from ? say('Filed from ', from, ': it starts discussing') : 'Filed with no phase: it starts discussing') },
  'ticket-made': { tone: 'blue', mark: 'Created ticket', text: ({ ticket, source }) => say('Created ticket ', ticket, ` on ${SOURCES[source]}`), longest: { ticket: TICKET, source: 'linear' } },
  // docs/adr/2026-11-19-1430-a-ticket-moves-when-it-is-yours-and-says-so-in-its-thread.md: what a card's move did to its
  // ticket (tickets/tickets.mjs moveTicket), state being the Linear state it moved to. A ticket is its ref (tickets.mjs ticketInputs), or #n as stored on a
  // GitHub board with no repo, source the place it is: each of these lines links the ticket to its issue (cards.mjs
  // appendStatus).
  'ticket-assigned': { tone: 'blue', mark: MOVE, text: ({ ticket, source }) => `Assigned ${ticket} to you on ${SOURCES[source]}`, longest: { ticket: TICKET, source: 'linear' } },
  'ticket-moved': { tone: 'blue', mark: MOVE, text: ({ ticket, source, state, assigned }) => say(assigned ? `Assigned ${ticket} to you and moved it to ` : `Moved ${ticket} to `, state, ` on ${SOURCES[source]}`), longest: { ticket: TICKET, source: 'linear', assigned: true } },
  'ticket-left': { tone: 'blue', mark: MOVE, text: ({ ticket, source }) => `Left ${ticket} as it is on ${SOURCES[source]}: assigned to someone else`, longest: { ticket: TICKET, source: 'linear' } },
  // [A Linear ticket and its task follow each other between Backlog and Todo](../docs/adr/2026-12-22-0510-a-linear-ticket-and-its-task-follow-each-other-between-backlog-and-todo.md):
  // the task's move to where its ticket was put in Linear (tickets/ticket-phase.mjs), state being the Linear state's name.
  'ticket-placed': { tone: 'blue', mark: MOVE, text: ({ ticket, source, state, backlog }) => say(`Moved to ${backlog ? 'Backlog' : 'Discussing'}: ${ticket} is in `, state, ` on ${SOURCES[source]}`), longest: { ticket: TICKET, source: 'linear' } },
  // docs/adr/2026-12-08-0500-a-board-files-a-ticket-in-another-boards-project-or-repo.md: on the filing task's thread,
  // the ticket it filed in another board's project or repo (asks.mjs fileTicketFor), as its ref.
  'ticket-filed': { tone: 'blue', mark: MOVE, text: ({ ticket, source, route }) => say('Filed ', ticket, ` on ${SOURCES[source]} for /${route}`), longest: { ticket: TICKET, source: 'linear', route: 'a-long-board-route-name' } },
  'ticket-commented': { tone: 'blue', mark: MOVE, text: ({ ticket, source }) => `Commented on ${ticket} on ${SOURCES[source]}`, longest: { ticket: TICKET, source: 'linear' } },
  // docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md: the first line of a task the hub's
  // poll filed from an open issue (tickets/issue-pull.mjs).
  'issue-pulled': { tone: 'blue', mark: MOVE, text: ({ ticket, from = 'GitHub' }) => `Pulled in from ${from} issue ${ticket}`, longest: { ticket: TICKET, from: 'Linear' } },
  'ticket-closed': { tone: 'green', mark: DONE, text: ({ ticket, source, state, notPlanned }) => (state ? say(`Closed ${ticket}: moved to `, state, ` on ${SOURCES[source]}`) : `Closed ${ticket}${notPlanned ? ' as not planned' : ''} on ${SOURCES[source]}`), longest: { ticket: TICKET, source: 'linear', notPlanned: true } },
  // [A Reopen reopens the card's ticket](../docs/adr/2026-12-16-1631-a-reopen-reopens-the-cards-ticket.md)
  'ticket-reopened': { tone: 'blue', mark: MOVE, text: ({ ticket, source, state }) => (state ? say(`Reopened ${ticket}: moved to `, state, ` on ${SOURCES[source]}`) : `Reopened ${ticket} on ${SOURCES[source]}`), longest: { ticket: TICKET, source: 'linear' } },
  // docs/adr/2026-11-28-0400-a-pulled-tasks-wont-do-closes-its-issue-and-an-issue-closed-upstream-closes-its-task.md: the
  // hub's poll found a task's issue closed or gone upstream (tickets/issue-pull.mjs closeGone).
  'issue-closed': { tone: 'grey', mark: DONE, text: ({ ticket }) => `Issue ${ticket} closed upstream, so this task closed`, longest: { ticket: TICKET } },
  'issue-closed-started': { tone: 'blue', mark: MOVE, text: ({ ticket }) => `Issue ${ticket} closed upstream; this task was already started`, longest: { ticket: TICKET } },
  // docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md: one per batch published on a
  // card, holding its question ids; orange while any of them is open (domain.mjs threadOf), grey once none is.
  'questions-added': { tone: 'grey', mark: QUESTIONS, text: ({ count }) => `${count} question${count === 1 ? '' : 's'} added`, longest: { count: 1000 } },
  'new-question': { tone: 'blue', mark: QUESTIONS, text: () => 'A new question on it, so it is grilling until you answer' },
  // The orchestrator's resolve or settle of a card's question, where no other line shows it (questions.mjs resolveQuestion); the line's actor says who.
  'question-resolved': { tone: 'grey', mark: QUESTIONS, text: ({ question }) => say('Resolved: ', question) },
  'screen-timeout': { tone: 'blue', mark: QUESTIONS, text: () => 'Questions passed to you unscreened: the orchestrator didn’t screen them in 15 minutes' },
  'ask-moved': { tone: 'grey', mark: MOVE, text: ({ board }) => say('Moved to ', board) },
  // docs/adr/2026-11-14-2340-handoff-moves-a-ticket-to-another-board-and-leaves-a-pointer.md: on a handed ticket's
  // thread, grey, linking the task it became on the other board (handoff.mjs); and drawn from a handed ask's own
  // event (domain.mjs threadOf), never written, above the ask on the receiving board; blue, as created.
  'handed-to': { tone: 'grey', mark: MOVE, text: ({ task }) => say('Handed to ', task) },
  'handed-from': { tone: 'blue', mark: 'ask-link', text: ({ source }) => say('Handed from ', source) },
  // docs/adr/2026-11-16-1100-a-task-the-orchestrator-files-comes-in-as-an-ask-through-new.md: drawn from an ask the
  // orchestrator filed (domain.mjs askedLine), never written, above the ask; blue, as created.
  'asked-from': { tone: 'blue', mark: 'ask-link', text: ({ phrase }) => say('', phrase) },
  // docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md: on the asking card, grey and
  // quiet, the question the card's agent put to another board (asks.mjs askBoard); the answer follows as that board's
  // message. One to another hub that waits in this hub's outbox reads why
  // (docs/adr/2026-11-18-2250-asks-between-hubs-wait-in-an-outbox-while-the-other-hub-is-offline-or-older.md).
  'board-asked': { tone: 'grey', mark: 'ask-link', text: ({ route, question, queued }) => say(`Asked ${route}${queued ? `, queued: ${queued}` : ''}: `, question), longest: { route: 'macbook-pro2/a-long-board-route-name', queued: 'macbook-pro2 runs an older kickflip' } },
  // docs/adr/2026-11-12-2345-a-haiku-router-files-each-incoming-request-on-a-board.md: drawn from a routed ask's own
  // event (domain.mjs threadOf), never written, above the ask; blue, as the owner reads it and may move the ask.
  'ask-routed': { tone: 'blue', mark: 'ask-link', text: ({ via, reason }) => say(`Routed here from ${via}: `, reason), longest: { via: 'an external session' } },
  // docs/adr/2026-11-21-2300-each-board-takes-a-routed-ask-or-passes-it-down-haikus-ranking.md: in its place on an ask
  // another board passed on (asks.mjs passAsk), the last board that passed it and why.
  'ask-passed-on': { tone: 'blue', mark: 'ask-link', text: ({ route, reason }) => say(`Passed on by ${route}: `, reason), longest: { route: '/a-long-board-route-name' } },
  // docs/adr/2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md: on the ask's thread, the card it
  // became merged into another (asks.mjs relateAsk), which hides the ask's own row and feeds the top banner.
  'card-merged': { tone: 'grey', mark: MOVE, text: ({ card }) => say('Merged into ', card) },
  'pr-found': { tone: 'blue', mark: MOVE, text: ({ pr, branch }) => say(`Found PR ${pr} on branch `, branch), longest: { pr: PR } },
  // docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: a waiting PR comment's end, linking the
  // reply, or the comment for a skip. who is a GitHub login or a reviewer's name.
  // [Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md):
  // a post that failed before went (outside-posts.mjs recordPost).
  'post-cleared': { tone: 'green', mark: DONE, text: (post) => `Posted ${post.what} to ${placeOf(post)} after it failed`, longest: POST },
  // A queued post of `slack post` the hub has posted into the Slack thread the owner linked (slack-post.mjs slackPosted).
  'slack-posted': { tone: 'blue', mark: 'ask-link', text: () => 'Posted to its Slack thread' },
  'pr-comment-answered': { tone: 'green', mark: DONE, text: ({ who }) => `Answered the PR comment from ${who}` },
  // [A board post to the outside is a template](../docs/adr/2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md):
  // a fixed comment's end, linking the "🛹 <verb> in <commit>" line posted on it; and the fixed line asking an approver
  // to look again, linking it.
  'pr-comment-fixed': { tone: 'green', mark: DONE, text: ({ who, verb, sha }) => `Fixed the PR comment from ${who}: ${verb} in ${sha}`, longest: { verb: 'removed', sha: 'abcdef1' } },
  // sha is the head asked at, short: pr rereview asks once per head (pr-comments.mjs askRereview).
  'rereview-asked': { tone: 'blue', mark: MOVE, text: ({ who, pr, sha }) => `Asked ${who} to look again at PR ${pr} at ${sha}`, longest: { pr: PR, sha: 'abcdef1' } },
  'pr-comment-skipped': { tone: 'grey', mark: MOVE, text: ({ who, why }) => say(`Skipped the PR comment from ${who}: `, why) },
  'ci-passed': { tone: 'green', mark: DONE, text: ({ pr }) => `CI passed, so PR ${pr} is marked ready for review`, longest: { pr: PR } },
  'worktree-remade': { tone: 'grey', mark: MOVE, text: () => 'Remade its leftover worktree: it held no commits or changes' },
  // docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
  'worktree-kept': { tone: 'grey', mark: MOVE, text: ({ why }) => say('Kept its worktree, removed in 14 days: ', why) },
  // docs/adr/2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md: builder pick on a refused card clears the refusal.
  'refusal-cleared': { tone: 'grey', mark: MOVE, text: () => 'Cleared the refused start: the next pull may take it' },
  // docs/adr/2026-12-05-1500-a-verified-build-with-nothing-to-land-waits-for-your-done.md
  'nothing-landed': { tone: 'blue', mark: MOVE, text: () => 'Nothing landed: its branch has nothing to land, so it waits for your Done' },
  // The PRs a merge merged, each a ref (cards.mjs prsInputs); "Merged" with none.
  merged: { tone: 'purple', mark: DONE, text: ({ prs, many }) => (prs.length ? say(`Merged PR${many ? 's' : ''} `, prs) : 'Merged'), longest: { prs: [PR, PR], many: true } },
  // docs/adr/2026-12-10-1210-a-refused-merge-tap-offers-merge-anyway-for-the-owners-judgment.md: what the owner's Merge
  // anyway merged past (merge-card.mjs mergeCard).
  'merged-anyway': { tone: 'purple', mark: DONE, ...led('Merged anyway on your tap, past: ', 'why') },
  'already-merged': { tone: 'green', mark: DONE, text: ({ prs, many }) => say(`PR${many ? 's' : ''} `, prs, ` ${many ? 'were' : 'was'} already merged`), longest: { prs: [PR, PR], many: true } },
  'ask-moved-closed': { tone: 'green', mark: DONE, text: ({ board }) => say('Closed: its ask moved to ', board) },
  'handed-closed': { tone: 'green', mark: DONE, text: ({ route, ref }) => say('Closed: handed to ', `/${route} · ${ref}`) },
  // [The Close switch lets the orchestrator mark a task Done](../docs/adr/2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md)
  'switch-closed': { tone: 'green', mark: DONE, text: () => 'Marked Done with the Close switch on' },
  'check-passed': { tone: 'green', mark: DONE, text: ({ found }) => say('Check passed: ', found) },
  // [Finished work waits for the owner only when nobody else can check it](../docs/adr/2026-12-21-2127-finished-work-waits-for-the-owner-only-when-nobody-else-can-check-it.md):
  // the step a task going ready will wait on, which item set holds to this line's room, and the step taken off.
  'owner-step-waits': { tone: 'blue', mark: MOVE, text: ({ step }) => say('After it lands it waits for you: ', step) },
  'owner-step-dropped': { tone: 'grey', mark: MOVE, text: () => 'Its step for you was taken off' },
  // docs/adr/2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md, linking the run.
  'release-published': { tone: 'green', mark: DONE, text: ({ version, target }) => `Published ${version}${target ? ` to ${target}` : ''}`, longest: { version: VERSION, target: 'npm' } },
  'release-publishing': { tone: 'orange', mark: MOVE, text: ({ version, words }) => say(`Release ${version} publishing: `, words), longest: { version: VERSION } },
  // Nothing writes findings-settled or arch-review now: both give the lines of past architecture reviews their mark.
  'findings-settled': { tone: 'green', mark: DONE, text: ({ filed }) => say('Every finding is settled: ', filed ? `filed ${filed}` : 'none filed') },
  'branch-merged': { tone: 'green', mark: DONE, text: ({ branch, into, host }) => say('', `${branch} is merged into ${into} on ${host}`, ', so this task is Done') },
  'branch-gone': { tone: 'green', mark: DONE, text: ({ branch, host }) => say('', `${branch} is gone from ${host}`, ', so this task is Done') },
  'prs-closed': { tone: 'grey', mark: DONE, text: ({ prs }) => say('Closed: ', prs, ' closed unmerged'), longest: { prs: [PR, PR] } },
  // A land's push to origin: base fast-forwarded when this land moved it, how many commits under the landed one it took
  // along (unpushed), and the release that shipped after it.
  pushed: { tone: 'green', mark: DONE, text: ({ base, fastForwarded, unpushed, release }) => say(fastForwarded ? 'Fast-forwarded and pushed ' : 'Pushed ', base, ` to origin${withUnpushed(unpushed)}${release ? `, shipped release ${release}` : ''}`), longest: { fastForwarded: true, unpushed: 999, release: VERSION } },
  // [A board on your own folder works in its own worktree of it](../docs/adr/2026-12-22-0630-a-board-on-your-own-folder-works-in-its-own-worktree-of-it.md):
  // a land that left the owner's folder as it was (hub/base-worktree.mjs moveFolder): files are the edited ones in the
  // way, split that its base has commits of its own, why git's reason. onto is the branch the work landed on, and hub
  // whether the hub runs from that folder.
  'folder-behind': { tone: 'orange', mark: BLOCKED, more: true,
    detail: ({ base, folder, onto, files, split, why, hub }) => [
      `${folder} is behind ${base}.${hub ? ` The hub runs from this folder, so it runs older code than ${base} until the folder catches up.` : ''}`,
      files.length ? `Your uncommitted edits are in the way in ${files.join(', ')}. Stash them and the folder catches up on the next pull.`
        : split ? `Its ${base} has commits of its own. Bring them together with git -C ${folder} merge ${onto}`
          : `Git couldn't move it: ${why}. The next pull tries again.`,
    ].join('\n'),
    text: ({ base, files, split, why, hub }) => say(hub ? `Landed, but the hub runs older code than ${base}: ` : `Landed, but your folder is behind ${base}: `,
      files.length ? `your edits are in the way in ${files.join(', ')}` : split ? `its ${base} has commits of its own` : why),
    longest: { base: 'a-long-base-branch', files: [], split: false, hub: true } },
  'landed-on-merge': { tone: 'green', mark: DONE, text: ({ base }) => say('Landed on ', base, ' on your Merge') },
  // A land a lander takes over: the card still reads merging (domain.mjs workItem).
  'lander-handoff': { tone: 'orange', mark: BUILD, text: ({ why }) => `Not merged yet: ${why}`, longest: { why: 'rebase conflicts' } },
  // Draws the lines already in threads.
  'builder-resumed': { tone: 'orange', mark: BUILD, text: () => 'Builder resumed' },
  // docs/adr/2026-11-18-2000-builder-start-takes-up-a-launch.md: a card In Progress with nothing building it (runs.mjs restartStuckBuilds).
  'builder-restarted': { tone: 'orange', mark: BUILD, text: () => 'Restarted its builder in place: nothing was building it' },
  // A hand-back on a card already in Done (hand-back-calls.mjs handBackLate).
  'late-hand-back': { tone: 'grey', mark: MOVE, text: () => 'Builder handed back after the task closed, so nobody is asked to check its build or its judgment calls' },
  // docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md: the fix run on a red PR (runs.mjs launchFixes).
  'fix-run-started': { tone: 'orange', mark: BUILD, text: ({ pr, failing }) => say(`PR ${pr} has red CI, so its builder starts a fix: `, failing), longest: { pr: PR } },
  'fix-run-failed': { mark: FAULT, fault: true, wait: null, ...failed(({ pr }) => `PR ${pr} has red CI, but its fix run couldn't start: `), longest: { pr: PR } },
  // [The hub requests review on GitHub from a PR's reviewers](../docs/adr/2026-12-18-1707-the-hub-requests-review-on-github-from-a-prs-reviewers.md):
  // a request GitHub refused (hub/review-requests.mjs).
  'review-request-refused': { mark: FAULT, fault: true, wait: null, ...failed(({ who, pr }) => `Couldn't ask ${who} to review PR ${pr}: `), longest: { pr: PR } },
  // docs/adr/2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md: the orchestrator's
  // builder resume, to a running builder (told), its summary over the whole message, or a handed-back one the board
  // resumed (rerun).
  'builder-told': told('Passed to the builder: '),
  // [Builder resume takes any task In Review or Done back](../docs/adr/2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md)
  'resume-after-land': told('Goes to a builder once its land ends: '),
  'resume-after-run': told('Goes to a builder once its last run ends: '),
  'builder-rerun': { tone: 'orange', mark: BUILD, ...led('Resumed: ', 'text'), text: (inputs) => say('Resumed: ', resumedWhy(inputs)) },
  // docs/adr/2026-11-15-0040-a-cold-resume-past-150k-starts-a-fresh-agent-with-a-handoff.md: cap, in thousands of tokens.
  'fresh-builder': { tone: 'orange', mark: BUILD, text: ({ cap }) => `Fresh builder: its session was over ${cap}k`, longest: { cap: 1000 } },
  // Faults.
  'ticket-failed': { mark: FAULT, fault: true, wait: null, ...failed(({ ticket, source, to, comment, reopen }) => `${comment ? `Couldn't comment on ${ticket}` : to ? `Couldn't move ${ticket} to ${to}` : `Couldn't ${reopen ? 'reopen' : 'close'} ${ticket}`} on ${SOURCES[source]}: `, 'why'), longest: { ticket: TICKET, source: 'linear', to: 'In Progress' } },
  // brief, when the refusal has one, is its reason in short (commit-message.mjs startTitleBrief), over why folded.
  'build-refused': { mark: FAULT, fault: true, wait: 'refused', ...led("Couldn't start: ", 'why'), more: ({ brief }) => Boolean(brief), text: ({ why, brief }) => say("Couldn't start: ", brief ?? why) },
  // docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md: auto mode refused one of an agent's calls
  // (tool and input, its PermissionDenied hook's), for the classifier's reason. A headless agent's run takes these words
  // as its red status line, with the same detail (denials.mjs recordDenial).
  'tool-denied': { mark: FAULT, fault: true, wait: null, more: true, detail: ({ tool, input, reason }) => `${deniedCall(tool, input)}\n\n${reason}`, text: () => 'Auto mode denied action' },
  'planner-unasked': { mark: FAULT, fault: true, wait: 'unasked', more: false, detail: ({ kind }) => kind, text: ({ kind }) => `Its ${kind === 'reader' ? 'reader ended without posting its report' : `${kind} planner ended without posting ${kind === 'research' ? 'its report' : 'a question'}`}, so it waits on the orchestrator`, longest: { kind: 'prototype' } },
  // A past visual agent's, on threads from before.
  'visual-unplaced': { mark: FAULT, fault: true, wait: null, text: () => 'Its visual agent ended without placing its page, so it waits on the orchestrator' },
  // docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md
  'skill-unanswered': { mark: FAULT, fault: true, wait: 'run', text: ({ skill }) => `/${skill} ended without posting its report, so it waits on the orchestrator`, longest: { skill: 'x'.repeat(40) } },
  // docs/adr/2026-12-07-1500-a-run-that-dies-mid-work-reads-ended-early-and-its-row-waits-on-the-orchestrator.md
  // A planner run that started and then died (runs.mjs closeGonePlanners), after the time it ran (ranFor); its row reads failed.
  'planner-ended': { mark: FAULT, fault: true, wait: 'run', ...failed(({ kind, after }) => `${kind[0].toUpperCase()}${kind.slice(1)} ended after ${after}: `), longest: { kind: 'visual agent', after: '99 h 59 m' } },
  'planner-failed': { mark: FAULT, fault: true, wait: 'run', ...failed(({ kind }) => `Couldn't start the ${kind}: `), longest: { kind: 'visual agent' } },
  'helper-failed': { mark: FAULT, fault: true, wait: null, ...failed(({ name }) => `Couldn't start helper ${name}: `), longest: { name: 'a-helper-name-of-24-char' } },
  // run names what exited: the builder, the lander, the check or the rebase run (runs.mjs reviveHeadless and launchRebases, land-pass.mjs).
  'exited-twice': { mark: FAULT, fault: true, wait: 'stale', text: ({ run = 'builder' }) => `Its ${run} exited twice unfinished; it waits on the orchestrator`, longest: { run: 'rebase run' } },
  'resume-failed': { mark: FAULT, fault: true, wait: 'resuming', ...failed("Couldn't resume the builder headless: ") },
  'relaunch-failed': { mark: FAULT, fault: true, wait: 'resuming', ...failed("Couldn't relaunch the builder headless: ") },
  'lander-failed': { mark: FAULT, fault: true, wait: 'stale', ...failed("Couldn't launch the lander; land it by hand: ") },
  'rebase-failed': { mark: FAULT, fault: true, wait: null, ...failed(({ pr }) => `PR ${pr} conflicts, but the rebase run couldn't start: `), longest: { pr: PR } },
  'rebase-launch-failed': { mark: FAULT, fault: true, wait: 'stale', ...failed("Couldn't launch the rebase run; it reads stopped: ") },
  // docs/adr/2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md: a merge or a finish's PR that GitHub's limit refused.
  'gh-limited': { mark: FAULT, fault: true, wait: null, detail: ({ words }) => words, text: ({ what, words }) => say(`${what}: `, words), longest: { what: 'Not merged' } },
  'merge-refused': { mark: FAULT, fault: true, wait: null, ...failed('Not merged: ', 'why') },
  'land-failed': { mark: FAULT, fault: true, wait: 'stale', ...failed('Not merged: ', 'why') },
  // A handed-off build's check failed and the board can't resume its builder (build-check.mjs checkBuild).
  'check-failed': { mark: FAULT, fault: true, wait: 'stale', ...failed('Check failed: ', 'why') },
  'push-failed': { mark: FAULT, fault: true, wait: 'stale', ...failed(({ base }) => `Landed, but ${base} didn't reach origin: `), longest: { base: 'a-long-base-branch' } },
  // [Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md):
  // a post's first failure, where it went and why (outside-posts.mjs recordPost).
  'post-failed': { mark: FAULT, fault: true, wait: null, ...failed((post) => `Couldn't post ${post.what} to ${placeOf(post)}: `), longest: POST },
  // A post given up, so it never goes (outside-posts.mjs recordDropped).
  'post-dropped': { mark: FAULT, fault: true, wait: null, ...failed((post) => `Gave up posting ${post.what} to ${placeOf(post)}: `), longest: POST },
  // Draws the lines already in threads.
  'slack-post-failed': { mark: FAULT, fault: true, wait: null, ...failed(({ what }) => `Couldn't post ${what} to its Slack thread, retrying each poll: `), longest: { what: 'its end line' } },
  'slack-follow-failed': { mark: FAULT, fault: true, wait: null, ...failed("Can't read its Slack thread, replies may be missing: ") },
  'answers-failed': { mark: FAULT, fault: true, wait: 'answer', ...failed(({ what }) => `Answers recorded, but ${what} failed: `), longest: { what: 'moving the card on' } },
  'notes-missing': { mark: FAULT, fault: true, wait: null, text: () => 'Its notes file was missing, so the board started a new one' },
  'notes-shared': { mark: FAULT, fault: true, wait: null, text: ({ card }) => say('It shared its notes file with ', card, ', so the board gave it its own copy') },
  'release-failed': { mark: FAULT, fault: true, wait: null, detail: ({ failure }) => failure, text: ({ version, failure }) => (failure ? say(`Release ${version} failed: `, failure) : `Release ${version} failed: its run failed`), longest: { version: VERSION } },
  'check-broken': { mark: FAULT, fault: true, wait: null, ...failed("The owner step's check can't run, so it stopped: ") },
  // why where the hub knows it (hub/build-log.mjs buildFailure), over the end of the build's log.
  'run-failed': { mark: FAULT, fault: true, wait: 'build-failed', ...failed(({ code, why }) => `Build failed (exit ${code})${why ? ': ' : ''}`, 'why'), longest: { code: 255 } },
  // A task's killed build whose port something still answers (hub/try.mjs checkQuiet).
  'port-left': { mark: FAULT, fault: true, wait: null, text: ({ port }) => `Port ${port} still answers after its build was stopped`, longest: { port: 65535 } },
};
// How long a run lasted: "40 s", "3 m" or "1 h 5 m".
export function ranFor(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return `${Math.floor(ms / 1000)} s`;
  return minutes < 60 ? `${minutes} m` : `${Math.floor(minutes / 60)} h ${minutes % 60} m`;
}
// docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md
// A line naming a PR, issue or ticket takes it as a ref object (shared/refs.mjs), alone or in a list, and holds it as
// {refN} in its words with the ref stored beside them, as an agent's line does; the page and every reader write it out.
// kind's words from inputs → {text, refs}: each ref is read into the words as one private-use character, which
// becomes its {refN} after.
const SLOT = 0xe000;
const SLOTS = /([-])/g;
const sameRef = (a, b) => a.type === b.type && a.project === b.project && a.id === b.id && a.route === b.route && a.key === b.key;
export function lineOf(kind, inputs = {}) {
  const refs = [];
  const slot = (ref) => {
    const at = refs.findIndex((r) => sameRef(r, ref));
    return String.fromCharCode(SLOT + (at < 0 ? refs.push(ref) - 1 : at));
  };
  // An input may be words that place refs of their own (shared/refs.mjs Said).
  const value = (v) => (isRef(v) ? slot(v) : v?.refs ? fillRefs(v.text, v.refs, slot) : Array.isArray(v) && v.some(isRef) ? v.map((e) => (isRef(e) ? slot(e) : e)).join(', ') : v);
  const words = kind.text(new Proxy(inputs, { get: (t, k) => value(Reflect.get(t, k)) }));
  return { text: words.replace(SLOTS, (c) =>`{ref${c.charCodeAt(0) - SLOT + 1}}`), refs };
}
// A kind's line from its inputs, {text with {refN} placeholders, refs}, refused when the kind is unknown or the words are
// empty.
export function hubLine(line, inputs = {}) {
  const kind = HUB_LINES[line];
  if (!kind) throw new Error(`no status line kind "${line}"`);
  const { text, refs } = lineOf(kind, inputs);
  if (!text) throw new Error(`the "${line}" status line is empty`);
  return { text, refs };
}
// A kind's words from its inputs as they read, each ref written out in its long form.
export const hubText = (line, inputs = {}) => {
  const { text, refs } = hubLine(line, inputs);
  return fillRefs(text, refs);
};
// What a once kind's line stores beside its words, and whether stored line m, or none, is line with these inputs. A line
// stored before its kind kept its inputs is never the same.
export const keptInputs = (line, inputs) => (HUB_LINES[line].once ? { inputs } : {});
export const saysSame = (m, line, inputs) => m?.line === line && JSON.stringify(m.inputs) === JSON.stringify(inputs);
const folds = (kind, inputs) => Boolean(typeof kind?.more === 'function' ? kind.more(inputs) : kind?.more);
// The detail of a kind's line, whole, '' for none.
export const detailOf = (line, inputs = {}) => String(HUB_LINES[line]?.detail?.(inputs) ?? '').trim();
// What a line stores of its detail: the detail, fold, whether it says more than the words, and the reason those words
// give of a folded error; nothing with none.
export const keptDetail = (line, inputs = {}) => {
  const detail = detailOf(line, inputs);
  const kind = HUB_LINES[line];
  const fold = folds(kind, inputs);
  const reason = fold && kind.reason?.(inputs);
  return detail ? { detail, fold, ...(reason ? { reason } : {}) } : {};
};
// Why a stored fault line's failure happened, as its words give it, or undefined for no line.
export const reasonOf = (m) => m?.reason ?? m?.detail;
// A run's denial line (kind 'status') as the thread gives it: red, with the detail it folds.
export const faultOf = (m) => (m.fault ? { fault: true, tone: 'red', ...(m.detail ? { detail: m.detail } : {}) } : {});
// A stored line's mark and fault from its kind; a kind no longer in the table draws no mark.
export const hubLineOf = (m) => ({ mark: HUB_LINES[m.line]?.mark || '', fault: Boolean(HUB_LINES[m.line]?.fault), tone: HUB_LINES[m.line]?.fault ? 'red' : HUB_LINES[m.line]?.tone });
// The thread line kind of every line cards.mjs appendStatus writes.
export const HUB = 'hub';
// A wait line (a land waiting for a card to land or to test, or tests running past their limit) is orange while its wait
// is on. Its process records the wait's end as a WAIT_OVER line, {of: the wait line's ts}, which draws nothing; a wait
// line carries the pid of the process that waits, so one that died without recording an end reads as over too.
export const WAIT_LINES = ['land-waiting', 'test-waiting', 'tests-past-limit'];
export const WAIT_OVER = 'wait-over';
// docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md: a call the code made on its own that
// names the task (cards.mjs appendRecord).
export const AUDIT = 'audit';
// The kinds of line a thread keeps as data, which no thread draws and no one reads as a voice.
export const RECORDS = [WAIT_OVER, AUDIT];
// docs/adr/2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md
// Whether a land's test wait on thread, a card's stored lines, is a retry: the newest test result there
// (run-lines.mjs testReport's {test: 'end', failed}) is a land's, and it failed.
export function landRetry(thread) {
  const end = thread.filter((m) => m.kind === 'status' && m.test === 'end').sort((a, b) => String(a.ts).localeCompare(String(b.ts))).pop();
  return end?.phase === 'landing' && end.failed > 0;
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// thread is a card's lines as cards.mjs readThreadLog reads them, a wait line whose land recorded its end marked over.
// → the ts of the wait lines whose wait is over, by that mark or by the land's process gone.
export const waitsOver = (thread) => new Set(thread.filter((m) => m.kind === HUB && WAIT_LINES.includes(m.line) && (m.over || !pidAlive(m.pid))).map((m) => m.ts));
// A launch line written before lines carried a log field ends "; its log is <path>." with the path under the logs folder:
// the thread reads it without the clause.
const LEGACY_LOG = /; its log is \S*\/\.claude\/kickflip\/logs\/[^/\s]+\.log\.$/;
const withoutLogClause = (m) => {
  const legacy = typeof m.text === 'string' ? LEGACY_LOG.exec(m.text) : null;
  return legacy ? { ...m, text: `${m.text.slice(0, legacy.index)}.` } : m;
};
// A stored line as the thread draws it: its words whole, and its detail only where that folds under them. A line stored
// before fold was may hold its words cut to 100 characters, so it reads its kind's lead and its detail; one whose kind
// has no fixed lead keeps its stored words over its detail.
export function asDrawn(m) {
  if (m.kind !== HUB || !m.detail || m.fold) return withoutLogClause(m);
  const { detail, ...line } = m;
  if (m.fold === false) return line;
  const { lead, more } = HUB_LINES[m.line] ?? {};
  return lead ? { ...line, text: say(lead, detail) } : more === false ? line : m;
}
// A stored line's words as drawn, on one line, for a card's live line and the orchestrator's waits.
export const oneLineOf = (m) => asDrawn(m).text.replace(/\s+/g, ' ');
