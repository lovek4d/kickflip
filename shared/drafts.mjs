// docs/adr/2026-11-18-1200-composer-drafts-live-on-the-server.md
// docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md
// docs/adr/2026-12-26-1900-every-form-keeps-what-you-typed.md
// The owner's drafts, what they typed or chose and haven't confirmed, one set for every device, in a site's
// data/drafts.json {drafts: {id: {text, files, choice?, fields?, at, times}}}: its thread replies (item:<card key>), its
// New task box (ask), each question's unsent pick, note and files (q:<question id>), the design each prototype page last
// showed (shown:prototype-<topic>.html), and each form's fields (form:<form> for a form of the site's own, and
// form:<form>:item:<card key> for one on a task). A question's text is the note and choice the pick, absent until the
// owner picks or clears it (null); a prototype's choice is the design, with no text or files; a form's fields are {name:
// string or boolean}, each absent while it has nothing to keep, with no text or files. The hub is a site here too, its
// folder ~/.claude/kickflip, holding the forms of no board (hub/draft-routes.mjs).
// times is when each field last changed, by the clock of the device it changed on, a form's by its fields' names; at is
// the server's time of the last save that changed any, each later than the one before, so a page takes only a draft
// newer than the one it has. An emptied draft stays, empty, with its times, and each goes with what it belongs to
// (draftKeeper).
import path from 'node:path';
import { editJSON, readJSON } from '../board/files.mjs';
import '../board/public/draft-box.js';

const DRAFT_ID = /^(ask|item:\S{1,200}|q:\S{1,200}|shown:prototype-[\w-]{1,200}\.html|form:[a-z][a-z-]{0,40}(:\S{1,200})?)$/;
const FIELDS = ['text', 'files', 'choice'];
const FORM_FIELD = /^[a-z]\w{0,60}$/i;
const TASK_FORM = /^form:[a-z-]+:item:(.+)$/;
const SCHEDULE_FORM = 'form:schedule:';
export const RULE_FORM = 'form:rule:';
export const isForm = (id) => id.startsWith('form:');
// The cap of the boxes drafted, which the page and this route share.
const { CAP } = globalThis.BoardDraftBox;
const UPLOAD_URL = /^uploads\/\d+-[\w.-]+$/;

export const draftsFile = (site) => path.join(site, 'data', 'drafts.json');
export const readDrafts = async (site) => (await readJSON(draftsFile(site), {})).drafts || {};

const refuse = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const areTimes = (times, names) => isObject(times)
  && Object.entries(times).every(([field, time]) => names.includes(field) && typeof time === 'string' && !Number.isNaN(Date.parse(time)));
const areFields = (fields) => isObject(fields)
  && Object.entries(fields).every(([name, value]) => FORM_FIELD.test(name) && (value === null || typeof value === 'boolean' || typeof value === 'string'));
// A page's POST body → {id, text, files, choice?, fields?, times?}: each file one the site's own upload made, its path
// rebuilt from the site's data dir. A form's names each field that changed, null for one emptied, with its time.
// Anything else throws an Error with status 400.
export function draftOf(site, body) {
  const { id, text, files = [], choice, fields, times } = body || {};
  if (typeof id !== 'string' || !DRAFT_ID.test(id)) refuse('id is ask, item:<card key>, q:<question id>, shown:prototype-<topic>.html, form:<form> or form:<form>:item:<card key>.');
  if (isForm(id)) {
    if (!areFields(fields) || text || files.length || choice !== undefined) refuse('A form’s draft is its fields alone, each a string, true, false or null.');
    if (JSON.stringify(fields).length > CAP) refuse(`fields are at most ${CAP} characters.`);
    const names = Object.keys(fields);
    if (!areTimes(times, names) || names.some((name) => !times[name])) refuse('times are the ISO times each of fields changed at.');
    return { id, text: '', files: [], fields, times };
  }
  if (typeof text !== 'string' || text.length > CAP) refuse(`text is a string of at most ${CAP} characters.`);
  if (!Array.isArray(files) || !files.every((f) => typeof f?.url === 'string' && UPLOAD_URL.test(f.url))) refuse('files are uploads/<file> from this site.');
  const question = id.startsWith('q:');
  const shown = id.startsWith('shown:');
  if (shown && (typeof choice !== 'string' || text || files.length)) refuse('A prototype’s draft is its choice alone, a string.');
  if (choice !== undefined && !shown && !(question && (choice === null || typeof choice === 'string'))) refuse('Only a question’s draft has a choice, a string or null.');
  if (fields !== undefined) refuse('Only a form’s draft has fields.');
  if (times !== undefined && !areTimes(times, FIELDS)) refuse('times are the ISO times text, files and choice changed at.');
  return { id, text, ...(choice === undefined ? {} : { choice }), files: files.map(({ name, url, type, size }) => ({ name: String(name ?? ''), url, type: String(type ?? ''), size: Number(size) || 0, path: path.join(site, 'data', url) })), ...(times ? { times } : {}) };
}

// Saves the fields times names, each changed then by the device's clock, where the draft's own aren't newer. A time ahead
// of the server's counts as the server's now, so a clock set ahead holds nothing for good. With no times, every field
// changed now. unlessTypedSince: a draft with words or a pick, or whose text or pick changed after that time, emptied
// included, stays as it is. → the draft as kept, {text, files, choice?, fields?, at, times}
/** @param {string} site @param {{ id: string, text: string, files: any[], choice?: string | null, fields?: Record<string, string | boolean | null>, times?: Record<string, string> }} draft @param {{ unlessTypedSince?: string }} [how] */
export function saveDraft(site, { id, times, ...sent }, { unlessTypedSince } = {}) {
  return editJSON(draftsFile(site), (value) => {
    value.drafts ||= {};
    const had = value.drafts[id];
    const typed = () => had?.text || had?.choice || ['text', 'choice'].some((field) => had?.times?.[field] > unlessTypedSince);
    if (unlessTypedSince && typed()) return had;
    // A millisecond past the draft it replaces when the clock hasn't moved.
    const now = Math.max(Date.now(), Date.parse(had?.at || 0) + 1);
    // A draft from before its fields had times changed whole at its at.
    const hadTimes = had ? had.times ?? Object.fromEntries(FIELDS.map((field) => [field, had.at])) : {};
    const newer = {};
    for (const field of sent.fields ? Object.keys(sent.fields) : FIELDS) {
      if (times && !times[field]) continue;
      const made = times ? Math.min(Date.parse(times[field]), now) : now;
      if (!hadTimes[field] || made >= Date.parse(hadTimes[field])) newer[field] = new Date(made).toISOString();
    }
    if (had && !Object.keys(newer).length) return had;
    const kept = { text: '', files: [], ...had, at: new Date(now).toISOString(), times: { ...hadTimes, ...newer } };
    if (sent.fields) {
      const changed = Object.keys(newer).map((name) => [name, sent.fields[name]]);
      kept.fields = Object.fromEntries(Object.entries({ ...had?.fields, ...Object.fromEntries(changed) }).filter(([, v]) => v !== null));
    } else for (const field of Object.keys(newer)) kept[field] = sent[field];
    if (kept.choice === undefined) delete kept.choice;
    value.drafts[id] = kept;
    return kept;
  });
}

// GET and POST <site>/api/drafts: every draft as {drafts}, or the one read() sends, saved, as kept. formsOnly: for the
// hub, which holds nothing else. → [status, answer]
/** @param {string} site @param {(() => Promise<any>) | null} read @param {{ formsOnly?: boolean }} [options] */
export async function answerDrafts(site, read, { formsOnly = false } = {}) {
  if (!read) return [200, { drafts: await readDrafts(site) }];
  try {
    const draft = draftOf(site, await read());
    if (formsOnly && !isForm(draft.id)) refuse('The hub keeps only forms’ drafts.');
    return [200, await saveDraft(site, draft)];
  } catch (e) { if (e.status !== 400) throw e; return [400, { error: e.message }]; }
}

// → keeps(id), whether what a draft belongs to is still on the board: a reply's card, a form's task until it is done, a
// question not resolved, a prototype page of a card or of such a question, an edit of one of schedules, and an edit of one
// of rules.
/** @param {any} board @param {{ id: string }[]} [schedules] @param {{ id: string }[]} [rules] */
export function draftKeeper(board, schedules = [], rules = []) {
  const cards = new Set(board.items.map((i) => i.key));
  const unfinished = new Set(board.items.filter((i) => i.lane !== 'done').map((i) => i.key));
  const open = board.owner.filter((q) => q.state !== 'resolved');
  const questions = new Set(open.map((q) => q.id));
  const linked = [...open, ...board.items.flatMap((i) => i.prototypes?.pages || [])];
  const pages = new Set(linked.map(({ url }) => (url || '').split(/[?#]/)[0].split('/').pop()));
  return (id) => {
    const of = id.slice(id.indexOf(':') + 1);
    if (id.startsWith('item:')) return cards.has(of);
    if (id.startsWith('q:')) return questions.has(of);
    const task = TASK_FORM.exec(id);
    if (task) return unfinished.has(task[1]);
    if (id.startsWith(SCHEDULE_FORM)) return schedules.some((s) => SCHEDULE_FORM + s.id === id);
    if (id.startsWith(RULE_FORM)) return rules.some((r) => RULE_FORM + r.id === id);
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
