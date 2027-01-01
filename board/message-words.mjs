// [A message folds its detail in sections, and the rest has a cap](../docs/adr/2027-01-01-0812-a-message-folds-its-detail-in-sections-and-the-rest-has-a-cap.md)
// What a message may hold, and its words for where its sections (public/ui-enums.js messageParts) can't fold.
import { fillRefs } from '../shared/refs.mjs';
import { fail, text } from './checks.mjs';
import { MESSAGE_LIMIT } from './hub-lines.mjs';
import { messageParts } from './page-enums.mjs';

// The most characters an agent's message has outside its sections.
export const OPEN_LIMIT = 600;

// A message's words, the board's own included, refused past MESSAGE_LIMIT, which a command checks before it changes
// anything.
export function messageText(body) {
  const words = text(body, '--text');
  if (words.length > MESSAGE_LIMIT) {
    fail(`--text runs to ${words.length} characters, past a message's ${MESSAGE_LIMIT}: rewrite it shorter, or put the detail in an HTML page (board.mjs visual add, or --link to a page) and link it`);
  }
  return words;
}

// What of a message is outside its sections.
export const openWords = (words) => messageParts(words).parts.filter((p) => !p.title).map((p) => p.text).join('\n\n');

const FAULTS = {
  unclosed: 'a section in the message is never closed: end it with a line of +++ alone, before another starts',
  untitled: 'a line of +++ alone in the message opens no section: start one with "+++ <title>"',
};
// The words of a message an agent writes, checked where its command takes them: as messageText, every section titled and
// closed, and at most OPEN_LIMIT characters outside them, a link counting as its words and a {refN}, one of the command's
// --ref values, as the ref it is drawn as.
export function agentMessage(body, refs = []) {
  const words = messageText(body);
  const { fault } = messageParts(words);
  if (fault) fail(FAULTS[fault]);
  const open = openWords(fillRefs(words, refs)).replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1').length;
  if (open > OPEN_LIMIT) fail(`the message has ${open} characters outside its sections, past the ${OPEN_LIMIT} it may have: fold the detail in a section ("+++ <title>", the detail, then +++, each on a line of its own), or draw a page (visual add)`);
  return words;
}

// A message's words as markdown for where nothing folds: each section's title as a bold line, then its body.
export function plainSections(words) {
  const { parts } = messageParts(words);
  if (!parts.some((p) => p.title)) return words;
  return parts.flatMap((p) => [p.title && `**${p.title.replaceAll('**', '')}**`, p.text]).filter(Boolean).join('\n\n');
}
