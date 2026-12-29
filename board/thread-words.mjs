// [A task's thread is one module that knows no lane](../docs/adr/2026-12-24-2230-a-tasks-thread-is-one-module-that-knows-no-lane.md)
// The words a task's thread is written and drawn in: the events and line kinds it holds, its commands' labels and tones,
// and how a card is named. It reads no board, so thread.mjs and its helpers import it without domain.mjs, which hands it
// on to everything else.
import { RESEARCH, REVIEWER } from './agent-kinds.mjs';
import { REQUESTS, PAST_REQUESTS } from './requests.mjs';
import { ticketIn } from '../tickets/tickets.mjs';

// The owner's requests on a card, one event each (ui-requests.js REQUESTS), and those a thread may hold from before
// (requests.mjs PAST_REQUESTS).
export const REQUEST_EVENTS = [...REQUESTS.map((r) => r.event), ...Object.keys(PAST_REQUESTS)];
// docs/adr/2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md: the owner's /name on a card.
export const SKILL_RUN = 'skill-run';
export const ITEM_EVENTS = ['item-message', 'mark-ready', SKILL_RUN, ...REQUEST_EVENTS, 'reask-request'];
// docs/adr/2026-11-14-2359-the-orchestrator-offers-a-script-and-the-owner-holds-run.md
// The events of a script offer on a card, each {key, id}: the owner's Run (with the script's sha), its result (exit,
// output, timedOut, log, ms), written when the run ends, and the owner's Decline.
export const SCRIPT_EVENTS = Object.freeze({ run: 'script-run', result: 'script-result', decline: 'script-decline' });
// The thread line kind of a card's move from one lane to another (cards.mjs moveCard).
export const MOVE = 'move';
// The thread line kinds of a builder's ask and the orchestrator's answer or deferral of it (builder-asks.mjs).
export const BUILDER_ASK = Object.freeze({ ask: 'builder-ask', answer: 'builder-answer' });
// The label a lander's builder record carries (headless.mjs landerBrief): it lands a verified build.
export const LANDER = 'Lander';

// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
// What each cause of a card pause says once the builder has stopped ("It resumes once …") and when it resumes
// ("Resumed: …"). A bump-out (bumped) was a pause a bump past the cap made before the implementer limit counted cards
// In Progress; a record left with one resumes on the next pass
// (docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md).
export const PAUSE_CLEARS = {
  blocked: ['nothing blocks it', 'nothing blocks it'],
  held: ['you unblock it', 'unblocked'],
  usage: ['the usage pause lifts', 'the usage pause lifted'],
  bumped: ['a slot frees', 'a slot freed'],
  gone: ['the board resumes it', 'its process had ended'],
};

// docs/adr/2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md
// Answers submitted from this time on wait for the orchestrator's reply under them; earlier ones end at its next write on
// the card, as they did.
export const ANSWERS_WAIT_FOR_REPLY_FROM = '2026-12-04T20:00:00.000Z';

// A card reads as its ticket when the ticket is from the board's source (#n or TEAM-n), else by its id, T-<n> for a
// task; its key keeps the stored id (docs/adr/2026-11-02-2100-a-card-is-named-by-its-boards-ticket-source.md).
export const refOf = (itemFile, item, tickets) => (ticketIn(tickets, item.ticket) ? item.ticket
  : String(item.id));
// docs/adr/2026-11-25-1616-a-key-reads-by-its-ref-live-or-archived.md
// A card's ref by its key from cards ({key: {ref}}, the live cards' and the archived ones a text names, cards.mjs
// refsOf), else its stored id, read as refOf reads it: a text that names a card never shows its <file>/<id> key.
export const keyRef = (key, cards) => cards.get(key)?.ref ?? key.slice(key.indexOf('/') + 1);

// docs/adr/2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md
// A button with no text box, or with nothing typed in it, posts a status line in the thread and never a message: a
// muted request entry carrying its command key, whose words are COMMANDS[command] (ui.js MARK_ICONS holds each one's
// icon). The orchestrator reads the key when the card has no clearly defined next step.
// A Grill, Prototype or Visual tap with nothing typed, or a resolved question's re-ask, is such an entry from its event;
// the session builds the planner's prompt from the event (docs/adr/2026-11-04-0131-every-new-task-is-grilled-or-prototyped-at-once.md).
// A bare Start, a Block, Unblock or Done, and a New task sent with Start are such lines from the thread file or ask.
// A request with text, a question's prototype, grill or visual request (its question, pick and note), a New task sent
// with a request and an answer are the owner's messages, with the tap's words as their footer's status
// (docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md).
export const COMMANDS = {
  prototype: 'Prototype requested', grill: 'Grill requested', visual: 'Visual requested', reader: 'Reader requested', [REVIEWER]: 'Review requested', [RESEARCH]: 'Research requested',
  'prototype-started': 'Prototype started', 'grill-started': 'Grill started', 'visual-started': 'Visual started', 'reader-started': 'Reader started', [`${REVIEWER}-started`]: 'Review started', [`${RESEARCH}-started`]: 'Research started',
  reask: 'Re-ask requested', hold: 'Blocked', resume: 'Unblocked', done: 'Marked done', reopened: 'Reopened', cancelled: 'Cancelled Start',
  discussing: 'Marked as discussing', staged: 'Marked as staged', readied: 'Marked as ready',
  related: 'Related to', unrelated: 'Unrelated from', followup: 'Follow-up', 'followup-of': 'Follow-up of', filed: 'Filed',
  created: 'Created ticket', 'created-from': 'Created from', 'blocked-by': 'Blocked by', unblocks: 'Unblocks',
  // docs/adr/2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md: the owner's taps that record no
  // line of their own otherwise: a Bump or Unbump, a held card's Merge, a Build or Kill the hub took, a script's Run or Decline.
  bumped: 'Bumped to top of lane', unbumped: 'Unbumped', forced: 'Force run on', unforced: 'Force run off', merge: 'Merge requested', 'pr-ready': 'Marked ready', served: 'Build started', killed: 'Build killed',
  'script-ran': 'Ran the script', 'script-declined': 'Declined the script',
  // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: a tag put on or taken off, its line naming the tag.
  tagged: 'Tagged', untagged: 'Untagged',
  // An extra reviewer put on or taken off (card-reviewers.mjs), its line naming them.
  'reviewer-added': 'Added reviewer', 'reviewer-removed': 'Removed reviewer',
  // docs/adr/2026-12-02-0800-a-tag-archive-tap-records-its-send-id-in-the-thread-of-the-card-it-came-from.md
  'tag-archived': 'Archived tag', 'tag-restored': 'Restored tag',
  belled: 'Bell on', unbelled: 'Bell off',
  // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: a blocker taken off by hand, the line on the
  // blocker's own card, and a condition set or cleared, its line naming it.
  'blocker-removed': 'Removed blocker', 'blocks-removed': 'No longer blocks', 'blocked-until': 'Blocked until', 'until-cleared': 'Cleared blocked until',
  // docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md: a recommended
  // reply the owner's own message at its source cleared, or their Dismiss; each line names which.
  'recommend-cleared': 'Recommended reply cleared', 'recommend-dismissed': 'Dismissed the recommended reply',
};
// Each tap command's tone (hub-lines.mjs TONES): a request for a planner is blue like a planner's lines.
export const COMMAND_TONES = {
  prototype: 'blue', grill: 'blue', visual: 'blue', reader: 'blue', [REVIEWER]: 'blue', [RESEARCH]: 'blue', 'prototype-started': 'blue', 'grill-started': 'blue', 'visual-started': 'blue', 'reader-started': 'blue', [`${REVIEWER}-started`]: 'blue', [`${RESEARCH}-started`]: 'blue', reask: 'blue', hold: 'grey', resume: 'orange', done: 'green', reopened: 'grey', cancelled: 'grey',
  discussing: 'grey', staged: 'orange', readied: 'green', related: 'grey', unrelated: 'grey', followup: 'grey', 'followup-of': 'grey', filed: 'blue',
  created: 'blue', 'created-from': 'blue', 'blocked-by': 'blue', unblocks: 'blue',
  bumped: 'grey', unbumped: 'grey', forced: 'orange', unforced: 'grey', merge: 'orange', 'pr-ready': 'blue', served: 'orange', killed: 'grey', 'script-ran': 'orange', 'script-declined': 'grey',
  tagged: 'grey', untagged: 'grey', 'reviewer-added': 'grey', 'reviewer-removed': 'grey', 'tag-archived': 'grey', 'tag-restored': 'grey', belled: 'blue', unbelled: 'grey',
  'blocker-removed': 'blue', 'blocks-removed': 'blue', 'blocked-until': 'blue', 'until-cleared': 'blue', 'recommend-cleared': 'grey', 'recommend-dismissed': 'grey',
};
// A tap that asks for a planner, and the brief it owes.
export const REQUEST_BRIEFS = Object.fromEntries(REQUESTS.map((r) => [r.event, r.brief]));
// What the owner sent with a request, from its event's data: the ask its brief holds (todo-phase.mjs owe), {} for a bare tap.
export const requestAsk = ({ text, files, question, note, choice }) => ({
  ...(text ? { text: String(text) } : {}),
  ...(Array.isArray(files) && files.length ? { files } : {}),
  ...(question ? { question: String(question), ...(note ? { note: String(note) } : {}), ...(choice != null ? { choice } : {}) } : {}),
});
export const REQUEST_COMMANDS = { ...REQUEST_BRIEFS, ...PAST_REQUESTS, 'reask-request': 'reask' };
export const ACTION_LABELS = { 'mark-ready': 'Mark ready', ...Object.fromEntries(Object.entries(REQUEST_COMMANDS).map(([kind, key]) => [kind, COMMANDS[key]])) };
export const ANSWERS_SUBMITTED = 'answers submitted';
// docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md
// A Todo card's thread box sends with Reply (intent: 'reply') or Start (intent: 'build'), and its message's footer
// names that button. A bare Start records no event: the board server writes its status line. A one-button box's
// message carries no intent and has no footer.
export const INTENT_LABELS = { build: 'Start' };
