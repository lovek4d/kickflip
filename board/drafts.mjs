// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
// docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md
// The owner's drafts, what they typed or chose and haven't confirmed, one set for every device, in a site's
// data/drafts.json {drafts: {id: {text, files, choice?, at, times}}}: its thread replies (item:<card key>), its New task
// box (ask), each question's unsent pick and note (q:<question id>) and the design each prototype page last showed
// (shown:prototype-<topic>.html). A question's text is the note, with no files, and choice the pick, absent until the
// owner picks or clears it (null); a prototype's choice is the design, with no text or files.
// times is when each field last changed, by the clock of the device it changed on; at is the server's time of the last
// save that changed any, each later than the one before, so a page takes only a draft newer than the one it has. An
// emptied draft stays, empty, with its times, and each goes with what it belongs to (draftKeeper).
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';
import './public/draft-box.js';

const DRAFT_ID = /^(ask|item:\S{1,200}|q:\S{1,200}|shown:prototype-[\w-]{1,200}\.html)$/;
const FIELDS = ['text', 'files', 'choice'];
// The cap of the boxes drafted, which the page and this route share.
const { CAP } = globalThis.BoardDraftBox;
const UPLOAD_URL = /^uploads\/\d+-[\w.-]+$/;

export const draftsFile = (site) => path.join(site, 'data', 'drafts.json');
export const readDrafts = async (site) => (await readJSON(draftsFile(site), {})).drafts || {};

const refuse = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
const areTimes = (times) => Boolean(times) && typeof times === 'object'
  && Object.entries(times).every(([field, time]) => FIELDS.includes(field) && typeof time === 'string' && !Number.isNaN(Date.parse(time)));
// A page's POST body → {id, text, files, choice?, times?}: each file one the site's own upload made, its path rebuilt from
// the site's data dir. Anything else throws an Error with status 400.
export function draftOf(site, body) {
  const { id, text, files = [], choice, times } = body || {};
  if (typeof id !== 'string' || !DRAFT_ID.test(id)) refuse('id is ask, item:<card key>, q:<question id> or shown:prototype-<topic>.html.');
  if (typeof text !== 'string' || text.length > CAP) refuse(`text is a string of at most ${CAP} characters.`);
  if (!Array.isArray(files) || !files.every((f) => typeof f?.url === 'string' && UPLOAD_URL.test(f.url))) refuse('files are uploads/<file> from this site.');
  const question = id.startsWith('q:');
  const shown = id.startsWith('shown:');
  if (shown && (typeof choice !== 'string' || text)) refuse('A prototype’s draft is its choice alone, a string.');
  if (choice !== undefined && !shown && !(question && (choice === null || typeof choice === 'string'))) refuse('Only a question’s draft has a choice, a string or null.');
  if ((question || shown) && files.length) refuse('Only a composer’s draft has files.');
  if (times !== undefined && !areTimes(times)) refuse('times are the ISO times text, files and choice changed at.');
  return { id, text, ...(choice === undefined ? {} : { choice }), files: files.map(({ name, url, type, size }) => ({ name: String(name ?? ''), url, type: String(type ?? ''), size: Number(size) || 0, path: path.join(site, 'data', url) })), ...(times ? { times } : {}) };
}

// Saves the fields times names, each changed then by the device's clock, where the draft's own aren't newer. A time ahead
// of the server's counts as the server's now, so a clock set ahead holds nothing for good. With no times, every field
// changed now. unlessTyped: a draft with words or a pick stays as it is. → the draft as kept, {text, files, choice?, at,
// times}
/** @param {string} site @param {{ id: string, text: string, files: any[], choice?: string | null, times?: Record<string, string> }} draft @param {{ unlessTyped?: boolean }} [how] */
export function saveDraft(site, { id, times, ...sent }, { unlessTyped = false } = {}) {
  return editJSON(draftsFile(site), (value) => {
    value.drafts ||= {};
    const had = value.drafts[id];
    if (unlessTyped && (had?.text || had?.choice)) return had;
    // A millisecond past the draft it replaces when the clock hasn't moved.
    const now = Math.max(Date.now(), Date.parse(had?.at || 0) + 1);
    // A draft from before its fields had times changed whole at its at.
    const hadTimes = had ? had.times ?? Object.fromEntries(FIELDS.map((field) => [field, had.at])) : {};
    const newer = {};
    for (const field of FIELDS) {
      if (times && !times[field]) continue;
      const made = times ? Math.min(Date.parse(times[field]), now) : now;
      if (!hadTimes[field] || made >= Date.parse(hadTimes[field])) newer[field] = new Date(made).toISOString();
    }
    if (had && !Object.keys(newer).length) return had;
    const kept = { text: '', files: [], ...had, at: new Date(now).toISOString(), times: { ...hadTimes, ...newer } };
    for (const field of Object.keys(newer)) kept[field] = sent[field];
    if (kept.choice === undefined) delete kept.choice;
    value.drafts[id] = kept;
    return kept;
  });
}

// → keeps(id), whether what a draft belongs to is still on the board: a reply's card, a question not resolved, and a
// prototype page of a card or of such a question.
export function draftKeeper(board) {
  const cards = new Set(board.items.map((i) => i.key));
  const open = board.owner.filter((q) => q.state !== 'resolved');
  const questions = new Set(open.map((q) => q.id));
  const linked = [...open, ...board.items.flatMap((i) => i.prototypes?.pages || [])];
  const pages = new Set(linked.map(({ url }) => (url || '').split(/[?#]/)[0].split('/').pop()));
  return (id) => {
    const of = id.slice(id.indexOf(':') + 1);
    if (id.startsWith('item:')) return cards.has(of);
    if (id.startsWith('q:')) return questions.has(of);
    return !id.startsWith('shown:') || pages.has(of);
  };
}

// Drops each draft whose id keep refuses, writing only when one goes.
export async function pruneDrafts(site, keep, { told = true } = {}) {
  if (Object.keys(await readDrafts(site)).every(keep)) return;
  await editJSON(draftsFile(site), (value) => {
    value.drafts = Object.fromEntries(Object.entries(value.drafts || {}).filter(([id]) => keep(id)));
  }, { told });
}
