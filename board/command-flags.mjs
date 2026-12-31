// A board command's flags as a call gives them (commands.mjs runCommand): how they are read and checked before the
// command runs, the --ref values and the words they fill among them.
import fs from 'node:fs';
import { VISUAL } from './agent-kinds.mjs';
import { BoardError } from './checks.mjs';
import { fillRefs, parseRef, refLink, refsFault, RefError } from '../shared/refs.mjs';

export class UsageError extends Error {}

// docs/adr/2026-11-16-1700-a-filed-task-links-where-it-came-from-and-the-tasks-it-names.md: the link flags the task
// commands took before each was named for its row on the card.
const RENAMED_LINKS = { from: '--parent', 'split-of': '--parent <task> --split', after: '--blocked-by', before: '--blocks', deps: '--blocked-by' };
// docs/adr/2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md: artifact, the visual's old name, still
// reads visual in --request, so notes written with it still run.
// A command's flags as given, by its record's fields (command-record.mjs): each a value, or a list for one that repeats.
/** @param {string} name @param {Record<string, import('./command-record.mjs').Field>} fields @param {Record<string, any>} flags */
export function flagsOf(name, fields, flags) {
  const unknown = Object.keys(flags).filter((k) => !Object.hasOwn(fields, k));
  const renamed = name.startsWith('item ') && unknown.find((k) => RENAMED_LINKS[k]);
  if (renamed) throw new UsageError(`--${renamed} is now ${RENAMED_LINKS[renamed]}, the name of its link on the card`);
  // [A block says what ends it](../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md)
  if (unknown.includes('blocked') && fields['blocked-by']) {
    throw new UsageError(`--blocked is gone: a block says what ends it, so pass --blocked-by <task or PR>, or ${fields['blocked-until'] ? '' : 'after this, item set '}--blocked-until "<condition>" or a time`);
  }
  // docs/adr/2026-12-25-0250-a-filed-task-is-investigated-before-its-start-is-offered.md
  if (name === 'item add' && unknown.includes('implement')) throw new UsageError('item add takes no --implement: file the task, investigate it, then offer its Start with thread <key> --implement');
  if (unknown.length) throw new UsageError(`${name} does not take ${unknown.map((k) => '--' + k).join(', ')}`);
  return Object.fromEntries(Object.entries(flags).map(([k, v]) => {
    if (v === true || fields[k].list) return [k, v];
    if (v.length > 1) throw new UsageError(`--${k} is given twice`);
    return [k, k === 'request' && v[0] === 'artifact' ? VISUAL : v[0]];
  }));
}

/*
 * A flag marked shown has its value shown as written. A bare file path there is a slip that posts
 * the path itself (a reply once read "/private/tmp/…/exp-reply.html"), so it is refused: one
 * token that names an existing file, or that looks like a path to a document.
 */
const DOC_PATH = /^(?:\/|~\/|\.{1,2}\/)\S*\.(?:html?|md|json|txt)$/;

function looksLikePath(value) {
  const v = value.trim();
  if (!v || /\s/.test(v)) return false;
  if (DOC_PATH.test(v)) return true;
  try { return fs.statSync(v).isFile(); } catch { return false; }
}

/** @param {Record<string, import('./command-record.mjs').Field>} fields @param {Record<string, any>} opts */
export function checkInputs(fields, opts) {
  for (const [name, { shown }] of Object.entries(fields)) {
    if (!shown || typeof opts[name] !== 'string' || !looksLikePath(opts[name])) continue;
    const hint = Object.hasOwn(fields, 'file') ?`; for a file use --file ${opts[name].trim()}` : '';
    throw new UsageError(`--${name} takes text, not a file path (${opts[name].trim()})${hint}`);
  }
  if (typeof opts.file === 'string' && opts.file !== '-' && !fs.existsSync(opts.file)) {
    throw new UsageError(`--file ${opts.file}: no such file`);
  }
}

// A --file's contents; - is stdin, which gives them once, so they are kept for the checks and the run to read alike.
let stdin;
export const readInput = (file) => (file === '-' ? (stdin ??= fs.readFileSync(0, 'utf8')) : fs.readFileSync(file, 'utf8'));
export function readJSONInput(file) {
  if (!file) throw new UsageError('--file <path> is required');
  try { return JSON.parse(readInput(file)); } catch (e) { throw new BoardError(`${file}: ${e.message}`); }
}

// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md: an agent names each PR, issue or
// ticket in its words with a --ref '<json>' and a {refN} placeholder where it goes. refsWith reads the --ref values and
// refuses words whose placeholders and refs disagree, or that write a PR or issue bare. → [ref]
export const refsGiven = (f) => (f.ref || []).map((value) => {
  try { return parseRef(value); } catch (e) { throw e instanceof RefError ? new UsageError(e.message) : e; }
});
export function refsWith(f, texts) {
  const refs = refsGiven(f);
  const fault = refsFault(texts, refs);
  if (fault) throw new BoardError(fault);
  return refs;
}
// A --title with each placeholder written in full: a title is a PR's title and a commit's subject
// (docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md). undefined stays undefined.
export const titleWith = (title, refs) => (title === undefined ? undefined : fillRefs(title, refs));
// A question file's words: each question and option label, one line, and each context and option detail, markdown.
export const questionWords = (input) => [input].flat().filter((q) => q && typeof q === 'object')
  .flatMap((q) => [q.question, q.context, ...(Array.isArray(q.options) ? q.options.flatMap((o) => [o?.label, o?.detail]) : [])]);
// The question file input with each placeholder in its words written out: a line's as the long form, markdown's as a
// link. Questions go to the owner's sheet and to Slack as written, so they keep no refs of their own.
export function questionsWithRefs(input, refs) {
  if (!refs.length) return input;
  const fill = (record, key, form) => (typeof record[key] === 'string' ? { [key]: fillRefs(record[key], refs, form) } : {});
  const each = (q) => (!q || typeof q !== 'object' ? q : {
    ...q, ...fill(q, 'question'), ...fill(q, 'context', refLink),
    ...(Array.isArray(q.options) ? { options: q.options.map((o) => (!o || typeof o !== 'object' ? o : { ...o, ...fill(o, 'label'), ...fill(o, 'detail', refLink) })) } : {}),
  });
  return Array.isArray(input) ? input.map(each) : each(input);
}

// item split's --into values, each "<title>|<notes file>": the notes file follows the last bar, since a title may hold
// one. → [{title, notesFrom}]
export function intoParts(values) {
  return values.map((value) => {
    const bar = value.lastIndexOf('|');
    if (bar < 0) throw new UsageError(`--into takes "<title>|<notes file>", not "${value}"`);
    return { title: value.slice(0, bar).trim(), notesFrom: value.slice(bar + 1).trim() };
  });
}
