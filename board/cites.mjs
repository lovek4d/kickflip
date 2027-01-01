// docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md
// Text that leaves the board (a PR's title and body, a commit message, a PR or review comment, a Slack post, a ticket's
// body) cites earlier work only by what outside readers can open: its ticket, its PR, its landed commit. A task key
// (T-12, an old INT-3) is the board's own, and work that never left the board isn't cited at all.
//
// tasks are the board's cards, open and archived: [{key, id, ticket, cited, prs: [{repo, number}], landed}], id the card's
// internal key (T-12), ticket its ticket from the board's source or null, cited that ticket's long form
// (cards.mjs boardTasks), prs cardPRs', landed its landed commit's sha.
import { BARE_NUMBER, FENCED } from '../shared/refs.mjs';

// Someone's words in double quotes, which name nothing of the writer's own.
export const QUOTED = /"[^"\n]*"|“[^”\n]*”/g;
const INLINE_CODE = /`[^`\n]*`/g;

// A token shaped like a card key, a word of capitals, a dash and a number, with its board file when given (hub/T-12),
// and not inside a URL or a longer word.
const KEY = /(?<![\w/#.-])(?:[a-z][\w-]*\/)?([A-Z][A-Z0-9]*-[1-9]\d*)(?![\w-])/g;

// The task's external form: its ticket with its PR ("o/r#12, PR o/r#15"), else its PR, else its landed commit, else null
// when nothing of it left the board. A ticket and a PR read in full, as GitHub links them wherever the text lands
// (docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md): cited, the ticket's long form,
// else the ticket as stored.
export function externalRef(task) {
  const prs = (task.prs || []).map((p) => `${p.repo}#${p.number}`);
  const pr = prs.length ? `PR ${prs.join(', ')}` : null;
  const ticket = task.cited ?? task.ticket;
  if (ticket) return pr ? `${ticket}, ${pr}` : ticket;
  if (pr) return pr;
  return task.landed ? `commit ${task.landed.slice(0, 7)}` : null;
}

// The tasks texts name by their internal key, each once, in the order first named: a key no card holds (a quoted
// example such as "T-123") isn't one.
function named(tasks, texts) {
  const byId = new Map(tasks.filter((t) => t.id !== t.ticket).map((t) => [t.id, t]));
  const found = new Map();
  for (const t of texts) {
    if (typeof t !== 'string') continue;
    for (const m of t.matchAll(KEY)) if (byId.has(m[1]) && !found.has(m[1])) found.set(m[1], byId.get(m[1]));
  }
  return [...found.values()];
}

// text without its code and quotes, where a task's key or name is an example or someone else's.
export const outsideExamples = (text) => text.replace(FENCED, ' ').replace(INLINE_CODE, ' ').replace(QUOTED, ' ');

// Why texts can't leave the board, naming each task key in them outside code and quotes and what to cite instead, or
// null when they can.
export function citeFault(tasks, texts) {
  const cited = named(tasks, texts.map((t) => (typeof t === 'string' ? outsideExamples(t) : t)));
  if (!cited.length) return null;
  const each = cited.map((t) => {
    const ref = externalRef(t);
    return ref ? `cite ${t.id} as ${ref}` : `leave ${t.id} out, as it never left the board`;
  });
  return `the text leaves the board, where a task key means nothing: ${each.join('; ')}. Outside text cites only tickets, PRs and commits`;
}

// docs/adr/2026-12-08-0800-the-boards-own-lines-and-commits-name-each-ref-in-full.md
// Why texts can't leave the board for naming a PR or issue short (#n, GH-<n>), each written in repo's full form, or null
// when they name none or the board has no repo to name them by.
export function shortRefFault(texts, repo) {
  if (!repo) return null;
  const short = [...new Set(texts.filter((t) => typeof t === 'string').flatMap((t) => refsIn(t, { repo })).filter((r) => r.number).map((r) => r.number))];
  if (!short.length) return null;
  return `the text leaves the board, where a short #N can read as another repo's: write ${short.map((n) => `#${n} as ${repo}#${n}`).join(', ')}`;
}

// text with each task key in it written as its external form, and a task that never left the board as "an earlier
// task": for a ticket's body made from a card's notes, which are the board's own and so rendered, not refused.
export function renderCites(tasks, text) {
  const byId = new Map(named(tasks, [text]).map((t) => [t.id, t]));
  return text.replace(KEY, (whole, id) => (byId.has(id) ? externalRef(byId.get(id)) ?? 'an earlier task' : whole));
}

// docs/adr/2026-12-04-2350-a-slack-reply-draws-only-on-its-own-task.md
// The written forms of a PR or ticket: its GitHub or Linear URL, owner/repo#n, #n or GH-<n>, and a Linear id.
const GITHUB_URL = /((?:https?:\/\/)?(?<![\w.-])(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/([1-9]\d*))(?![\w-])(?:[/?#][^\s<>()|\]]*)?/gi;
const LINEAR_URL = /((?:https?:\/\/)?(?<![\w.-])linear\.app\/[\w-]+\/issue\/([a-z][a-z\d]*-[1-9]\d*))(?![\w-])(?:[/?#][^\s<>()|\]]*)?/gi;
const ANY_URL = /https?:\/\/[^\s<>()|\]]+/g;
const QUALIFIED = /(?<![\w/.-])([\w.-]+\/[\w.-]+)#([1-9]\d*)(?![\w-])/g;
const NUMBERED = new RegExp(`(?:(?<![#&])#|(?<![\\w/#.-])GH-)(${BARE_NUMBER})(?![\\w-])`, 'g');

// The PRs and tickets text names → [{id, said, number?}]: id the same for every form of one (owner/repo#n in lower case,
// a Linear id in upper), said as written, number set for a #n or GH-<n>, which names no repo and reads as repo's. teams
// are the Linear team keys whose bare ids count; a Linear URL names its issue whatever the team.
export function refsIn(text, { repo, teams = [] }) {
  const found = [];
  const take = (pattern, from, read) => from.replace(pattern, (...m) => { found.push({ at: m.at(-2), said: m[0], ...read(m) }); return ' '.repeat(m[0].length); });
  const inRepo = (name, n) => `${String(name || '').toLowerCase()}#${n}`;
  let rest = take(GITHUB_URL, String(text), (m) => ({ said: m[1], id: inRepo(m[2], m[3]) }));
  rest = take(LINEAR_URL, rest, (m) => ({ said: m[1], id: m[2].toUpperCase() }));
  rest = rest.replace(ANY_URL, (url) => ' '.repeat(url.length));
  rest = take(QUALIFIED, rest, (m) => ({ id: inRepo(m[1], m[2]) }));
  rest = take(NUMBERED, rest, (m) => ({ id: inRepo(repo, m[1]), number: Number(m[1]) }));
  if (teams.length) take(new RegExp(`(?<![\\w/#.-])((?:${teams.join('|')})-[1-9]\\d*)(?![\\w-])`, 'g'), rest, (m) => ({ id: m[1] }));
  return found.sort((a, b) => a.at - b.at).map(({ at, ...ref }) => ref);
}
