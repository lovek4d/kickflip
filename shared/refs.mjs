// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md
// A ref: one PR, issue or ticket an agent's words name, {type, project, id}. A GitHub PR or issue's project is its
// owner/repo and a Linear ticket's its team key. Agents hand each ref with --ref '<json>' beside their words and write
// {ref1}, {ref2} … where each goes, in --ref order; nothing is parsed from the words, so a bare #N, repo#N or
// owner/repo#N in them is refused.

export const REF_TYPES = ['pr', 'issue', 'linear'];
const GITHUB_PROJECT = /^[\w.-]+\/[\w.-]+$/;
const LINEAR_TEAM = /^[A-Z][A-Z0-9]*$/;
const EXAMPLE = '{"type":"pr","project":"owner/repo","id":12}';

// [Another board's task is always drawn from a stored ref](../docs/adr/2026-12-24-2040-another-boards-task-is-always-drawn-from-a-stored-ref.md)
// A task on a board of this hub, a ref only the board itself writes: {type: 'task', route, key, ref, board}, its board's
// route, its key, what it goes by there and its board's title, both as they were when it was written.
export const TASK = 'task';

export class RefError extends Error {}
const refuse = (why) => { throw new RefError(why); };

// A ref from its JSON (or the object itself), checked: type one of REF_TYPES, project owner/repo for a PR or issue and a
// Linear team key for a ticket, id a whole number from 1. → {type, project, id}
export function parseRef(value) {
  let ref = value;
  if (typeof value === 'string') {
    try { ref = JSON.parse(value); } catch { refuse(`--ref takes a JSON object such as '${EXAMPLE}', not ${value}`); }
  }
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) refuse(`--ref takes a JSON object such as '${EXAMPLE}', not ${JSON.stringify(value)}`);
  const extra = Object.keys(ref).filter((k) => !['type', 'project', 'id'].includes(k));
  if (extra.length) refuse(`--ref holds type, project and id only, not ${extra.join(', ')}`);
  const { type, project, id } = ref;
  if (!REF_TYPES.includes(type)) refuse(`--ref's type is ${REF_TYPES.map((t) => `"${t}"`).join(', ')}, not ${JSON.stringify(type)}`);
  if (type === 'linear' ? !LINEAR_TEAM.test(String(project)) : !GITHUB_PROJECT.test(String(project)) || typeof project !== 'string') {
    refuse(`--ref's project for a ${type === 'linear' ? 'Linear ticket is its team key, such as "ENG"' : `${type === 'pr' ? 'PR' : 'GitHub issue'} is its owner/repo, such as "lovek4d/kickflip"`}, not ${JSON.stringify(project)}`);
  }
  if (!Number.isInteger(id) || id < 1) refuse(`--ref's id is the number, a whole number from 1, not ${JSON.stringify(id)}`);
  return { type, project, id };
}

// Whether value is a ref object, as a status line's inputs hold one (board/hub-lines.mjs hubLine).
export const isRef = (value) => Boolean(value) && typeof value === 'object' && (value.type === TASK || REF_TYPES.includes(value.type));

// A card's stored ticket as a ref: #N an issue in repo, the card's GitHub repo, and TEAM-N a Linear ticket; null for a
// #N with no repo, which names no issue anyone can open, or for no ticket.
export function ticketRef(ticket, repo) {
  const issue = /^#([1-9]\d*)$/.exec(ticket ?? '');
  if (issue) return repo ? { type: 'issue', project: repo, id: Number(issue[1]) } : null;
  const linear = /^([A-Z][A-Z0-9]*)-([1-9]\d*)$/.exec(ticket ?? '');
  return linear ? { type: 'linear', project: linear[1], id: Number(linear[2]) } : null;
}

// The ref written out: owner/repo#N for a PR or issue, TEAM-N for a Linear ticket, and a task by its board's name, then
// its number.
export const longForm = (ref) => (ref.type === TASK ? `${ref.board} ${ref.ref}` : ref.type === 'linear' ? `${ref.project}-${ref.id}` : `${ref.project}#${ref.id}`);

// Where the ref opens: its GitHub PR or issue page, or its Linear ticket's in workspace linear (the workspace's URL
// key), null for a Linear ticket with no workspace given, or its task on its board's page.
export function refUrl(ref, { linear } = {}) {
  if (ref.type === TASK) return `/${ref.route}/#selectedCard=${encodeURIComponent(ref.key)}`;
  if (ref.type === 'pr') return `https://github.com/${ref.project}/pull/${ref.id}`;
  if (ref.type === 'issue') return `https://github.com/${ref.project}/issues/${ref.id}`;
  return linear ? `https://linear.app/${linear}/issue/${longForm(ref)}` : null;
}

// The ref as a markdown link to its page, its long form the link's text: for words written into a markdown file, where
// the link keeps whether it is a PR or an issue.
export function refLink(ref) {
  const url = refUrl(ref);
  return url ? `[${longForm(ref)}](${url})` : longForm(ref);
}

const PLACEHOLDER = /\{ref([1-9]\d*)\}/g;

// text with each {refN} written as form(refs[N-1]), the long form by default; a placeholder with no ref stays.
export const fillRefs = (text, refs = [], form = longForm) => String(text ?? '').replace(PLACEHOLDER, (whole, n) => (refs[n - 1] ? form(refs[n - 1]) : whole));

// What a status line says of something, before it is stored: plain words, a ref, or words that place refs, {text, refs},
// text holding a {refN} for each. → {text, refs}, refs [] for plain words
/** @typedef {string | {type: string, [field: string]: any} | {text: string, refs: any[]}} Said */
/** @param {any} said @returns {{text: string, refs: any[]}} */
export const placed = (said) => (isRef(said) ? { text: '{ref1}', refs: [said] } : Array.isArray(said?.refs) ? said : { text: String(said ?? ''), refs: [] });
// text and the refs it places as one Said, plain words when it places none.
/** @param {string} text @param {any[]} [refs] @returns {any} */
export const withRefs = (text, refs) => (refs?.length ? { text, refs } : text);
// said put into more words by write(text): plain words stay plain.
/** @param {any} said @param {(text: string) => string} write @returns {any} */
export function saying(said, write) {
  const { text, refs } = placed(said);
  return withRefs(write(text), refs);
}
// said as plain words, each ref written out.
/** @param {any} said */
export const spoken = (said) => { const { text, refs } = placed(said); return fillRefs(text, refs); };

// Fenced code and URLs, whose #N is no ref: blanked before the words are searched.
export const FENCED = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm;
const URL = /\b(?:https?:\/\/|www\.)[^\s<>()|\]]+/g;
// The number of a PR or issue written bare: five digits at most, so a colour of six, such as #232323, is none.
export const BARE_NUMBER = '[1-9]\\d{0,4}';
// A PR or issue written bare: #N, repo#N or owner/repo#N, not inside a longer word or an HTML entity (&#38;).
const BARE = new RegExp(`(?<![\\w&#/.-])(?:([\\w.-]+(?:\\/[\\w.-]+)?))?#(${BARE_NUMBER})(?![\\w-])`, 'g');

// Why words with refs can't be written, or null when they can: a {refN} with no Nth ref, a ref no {refN} places, or a PR
// or issue written bare, each named with what to pass instead. texts are the words, undefined ones skipped.
export function refsFault(texts, refs = []) {
  const words = texts.filter((t) => typeof t === 'string');
  const placed = new Set(words.flatMap((t) => [...t.matchAll(PLACEHOLDER)].map((m) => Number(m[1]))));
  const unbacked = [...placed].filter((n) => n > refs.length).sort((a, b) => a - b);
  if (unbacked.length) return `${unbacked.map((n) => `{ref${n}}`).join(', ')} ${unbacked.length > 1 ? 'have' : 'has'} no --ref: ${refs.length} --ref ${refs.length === 1 ? 'was' : 'were'} given, and {refN} is the Nth; pass the ref or drop the placeholder`;
  const unplaced = refs.map((ref, i) => [ref, i + 1]).filter(([, n]) => !placed.has(n));
  if (unplaced.length) return `${unplaced.map(([ref, n]) => `--ref ${n} (${longForm(ref)})`).join(', ')} ${unplaced.length > 1 ? 'are' : 'is'} placed nowhere: write ${unplaced.map(([, n]) => `{ref${n}}`).join(', ')} where ${unplaced.length > 1 ? 'each goes' : 'it goes'}, or drop the --ref`;
  let next = refs.length;
  const bare = [];
  for (const t of words) {
    for (const m of t.replace(FENCED, (s) => ' '.repeat(s.length)).replace(URL, (s) => ' '.repeat(s.length)).matchAll(BARE)) {
      const project = m[1]?.includes('/') ? m[1] : 'owner/repo';
      bare.push(`${m[0]} as --ref '{"type":"pr","project":"${project}","id":${m[2]}}' ("issue" for an issue) with {ref${++next}} in its place`);
    }
  }
  if (bare.length) return `the words name ${bare.length > 1 ? 'PRs or issues' : 'a PR or issue'} bare, which can link to the wrong repo: pass ${bare.join('; ')}`;
  return null;
}
