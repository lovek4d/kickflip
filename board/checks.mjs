// The checks every board command makes on what it is given, and BoardError, the refusal they throw: a command's
// words refused name what it takes. Each concept module of the board's data (cards, questions, asks, settings, runs)
// checks its input with these (docs/adr/2026-11-17-1137-cards-questions-asks-and-settings-leave-store-mjs.md).
import { cardTitleFault, cardTitleWords, titleType } from './commit-message.mjs';

// brief, when a refusal has one, is its reason in a status line's room, for the line a refusal the board meets writes
// (hub-lines.mjs build-refused); the message is whole. whole, when it has one, is the whole error of the git or gh call it
// names the reason of, which its line folds (hub-lines.mjs failed).
export class BoardError extends Error {
  /** @type {string | undefined} */
  whole;

  /** @type {import('./stored.d.ts').LandHit | undefined} */
  hit;

  constructor(message, brief) {
    super(message);
    this.brief = brief;
  }
}
export const fail = (msg, brief) => { throw new BoardError(msg, brief); };
// A land refused for a branch with nothing on it beyond its base. On a verified build it is no refusal: no commit is
// made to have one, and the card waits for the owner's Done (finish.mjs waitUnlanded).
export const nothingToLand = (msg) => { throw Object.assign(new BoardError(msg), { nothingToLand: true }); };
// A land refused over what its builder can fix, kind saying which: 'conflicts', the rebase onto its base conflicts, or
// 'tests', its tests fail. A tapped Merge hands it to a lander (finish.mjs landHeld). hit, among the fields, is what it
// hit, which the line of the build it resumes names.
/** @param {'conflicts' | 'tests'} kind @param {string} msg @param {{hit: import('./stored.d.ts').LandHit, [field: string]: unknown}} fields @returns {never} */
export const landRefusal = (kind, msg, fields) => { throw Object.assign(new BoardError(msg), { refusal: kind, ...fields }); };

export const needSite = (site) => site || fail('this command needs --site <route>');
export const text = (v, name) => (typeof v === 'string' && v.trim() ? v.trim() : fail(`${name} must be non-empty text`));
// A reply's answer to an owner's note, under the note quoted: refused when it only repeats the note (compared with
// whitespace collapsed and curly quotes folded to straight), since the answer goes under the quote.
const plain = (s) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, ' ').trim();
// number: the question's own, which starts the quote, or 0 for none.
export const underNote = (question, note, answer, number) => {
  if (plain(text(answer, "the note's answer")) === plain(note)) fail(`${question}'s answer only repeats the owner's note; the answer goes under the quote`);
  return `${`${number ? `**Q${number}** ` : ''}${note}`.split('\n').map((l) => `> ${l}`).join('\n')}\n\n${text(answer, "the note's answer")}`;
};
export const optional = (v, check) => (v === undefined ? undefined : check(v));
// docs/adr/2026-11-12-0800-a-cards-title-is-its-pr-title.md: a --title a card takes is a Conventional subject or an ask.
// → what the card stores of it, {title, type}
export const cardTitle = (v) => {
  const title = text(v, '--title');
  const fault = cardTitleFault(title);
  return fault ? fail(`--title "${title}" ${fault}; a task's title is ${cardTitleWords}`) : { title, type: titleType(title) };
};
export const PROTOTYPE_PAGE = /^prototype-[\w-]+\.html(?:[?#]\S*)?$/;
export const VISUAL_PAGE = /^visuals\/[\w-]+\/[\w-]+\.html$/;
export const pageUrl = (v, name) => (typeof v === 'string' && (PROTOTYPE_PAGE.test(v) || VISUAL_PAGE.test(v) || /^https?:\/\/\S+$/.test(v)) ? v : fail(`${name} must be an http(s) URL or a site page such as prototype-<topic>.html?q=<id>`));
// [A prototype's versions work as a visual's do](../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
// The page a new version's --replaces names, by its link with or without a query, which its thread line stores as
// replaces: one of links, the pages on card key it can take the place of, of the kind what names.
/** @param {string} replaces @param {string[]} links @param {string} what @param {string} key @returns {string} */
export const replacedPage = (replaces, links, what, key) => {
  const link = replaces.split(/[?#]/)[0];
  return links.includes(link) ? link : fail(`--replaces names ${replaces}, which is no ${what} on ${key}; its ${what}s: ${links.join(', ') || 'none'}`);
};
export const bool = (v, name) => (typeof v === 'boolean' ? v : fail(`${name} must be true or false`));
export const domId = (v, name) => (typeof v === 'string' && /^[\w.-]+$/.test(v) ? v : fail(`${name} must use only letters, digits, "_", "." and "-"`));
export const onlyKeys = (o, keys, name) => {
  if (!o || typeof o !== 'object' || Array.isArray(o)) fail(`${name} must be a JSON object`);
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) fail(`${name} has unknown field ${extra.map((k) => `"${k}"`).join(', ')}; allowed: ${keys.join(', ')}`);
};
