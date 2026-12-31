// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
// [A command records when it changed a setting](../docs/adr/2026-12-26-1227-a-command-records-when-it-changed-a-setting.md)
// The changes a page sends by itself until they are in (public/changes.js), on the server that takes them: a board's, or
// the hub's for its own pages. Each names itself in headers, so no route reads them:
//   x-kickflip-send      its send id. One already taken answers {already: 'sent'} and changes nothing.
//   x-kickflip-setting   what it sets. Two changes to one setting run one after the other.
//   x-kickflip-made      when the owner made it, by the page's clock. One older than the last taken for its setting
//                        answers {already: 'changed'} and changes nothing, but for a list (LISTS). A board's send says
//                        it too, and the events and lines it writes keep it (made.mjs).
// A tap on a task names what it sets and when, with its send id in its body: the events route records it once itself, and
// asks whether it is late (made.mjs lateTap), since its words are kept even then.
// x-kickflip-changed on every answer to a page is the latest time taken, which a page whose clock is behind stamps past.
// A setting changed any other way, such as by a command, records its time here too (savedSettings), and so does a part of
// a task (task-parts.mjs).
// Kept as {sends: {<send id>: ISO time taken}, made: {<setting, or "<list> <entry's id>">: ISO time made}}, each for
// KEPT_DAYS.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';
import { taking, writtenAt } from './made.mjs';
import { fileMark } from '../shared/file-mark.mjs';
import { sureRead } from '../shared/sure-read.mjs';

const KEPT_DAYS = 30;
const header = (req, name) => { const v = req.headers[`x-kickflip-${name}`]; return v ? decodeURIComponent(String(v)) : null; };
const newest = (made) => Object.values(made ?? {}).sort().at(-1);
// A setting's name as it is kept. Board Settings names a change by the address it reached the board at, which differs
// from device to device, so a board's name starts at its api/.
const kept = (setting) => setting?.replace(/^https?:\/\/\S*?\/(?=api\/)/, '') ?? null;

// Where a board's times are kept, and the hub's.
export const boardTimes = (site) => path.join(site, 'data', 'page-changes.json');
export const hubTimes = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'page-changes.json');

// One edit of file's times, which drops those older than KEPT_DAYS.
const keep = (file, now, edit) => editJSON(file, (held) => {
  const oldest = new Date(now() - KEPT_DAYS * 86_400_000).toISOString();
  for (const part of ['sends', 'made']) held[part] = Object.fromEntries(Object.entries(held[part] ?? {}).filter(([, at]) => at > oldest));
  edit(held);
}, { told: false });
// A change made at `made` never moves a setting's time back.
const later = (held, setting, made) => { if (!(held.made[setting] > made)) held.made[setting] = made; };

// The settings that are lists, whose entries each keep a time: a change older than the last to its list still runs, and
// goes entry by entry (made.mjs takesEntry).
const LISTS = new Set(['api/rules', 'api/reviewers', '/_hub/settings/rules']);

// Records in file that the settings named, each as the page's change to it names it, changed now. Every function that
// saves a setting calls it, so no command has to. It does nothing while a page's change is being taken, which records
// the time the page made it.
/** @param {string} file @param {string[]} settings */
export async function savedSettings(file, settings) {
  if (!settings.length || taking.getStore()?.open) return;
  await keep(file, Date.now, (held) => { const at = new Date().toISOString(); for (const setting of settings) later(held, setting, at); });
}

/** @param {string} file @param {{now?: () => number}} [options] */
export function pageChanges(file, { now = Date.now } = {}) {
  const read = async () => ({ sends: {}, made: {}, ...await readJSON(file, {}) });
  const sure = () => sureRead('nothing was changed', read);
  // The latest time taken, for the answers that wait on no file: read again only once the file has moved, as this
  // server's saves and a command's move it, and without giving up the turn. A file that can't be read here gives none to
  // tell; a change still reads the file itself (sure).
  let latest, mark;
  function latestTaken() {
    const moved = fileMark(file);
    if (moved !== mark) {
      mark = moved;
      try { latest = newest(JSON.parse(fs.readFileSync(file, 'utf8')).made); } catch { latest = undefined; }
    }
    return latest;
  }
  latestTaken();
  const lines = new Map();
  // fn after every earlier one of the same name has ended.
  function inLine(name, fn) {
    const run = (lines.get(name) ?? Promise.resolve()).then(fn);
    const ended = run.catch(() => {}).then(() => { if (lines.get(name) === ended) lines.delete(name); });
    lines.set(name, ended);
    return run;
  }
  const record = (id, settings, made) => keep(file, now, (held) => {
    if (id) held.sends[id] = new Date(now()).toISOString();
    for (const setting of settings) later(held, setting, made);
  });

  // Runs run(), which answers res, unless the request is a repeat or older than what is held. It is recorded once run has
  // taken it (a 2xx or 3xx), before the page hears so; a refused or failed one leaves no trace and may come again.
  /** @param {any} req @param {any} res @param {() => Promise<any>} run */
  async function take(req, res, run) {
    const id = header(req, 'send');
    const asked = Date.parse(header(req, 'made') ?? '');
    const runs = Number.isNaN(asked) ? run : () => writtenAt(new Date(asked).toISOString(), run);
    const setting = kept(header(req, 'setting'));
    if (!id && !setting) {
      const told = latestTaken();
      if (told) res.setHeader('x-kickflip-changed', told);
      return runs();
    }
    return inLine(setting ?? id, async () => {
      const held = await sure();
      const made = new Date(Math.min(Number.isNaN(asked) ? now() : asked, now())).toISOString();
      const list = LISTS.has(setting) ? setting : null;
      const late = Boolean(setting && !list && made < (held.made[setting] ?? ''));
      const already = id && (held.sends[id] ? 'sent' : late ? 'changed' : null);
      const told = [...Object.values(held.made), ...(already || late ? [] : [made])].sort().at(-1);
      if (told) res.setHeader('x-kickflip-changed', told);
      if (already) {
        req.resume();
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ already }));
        return true;
      }
      const end = res.end;
      let answer = null;
      res.end = (...args) => { answer = args; return res; };
      const own = { open: true, made, times: held.made, list, entries: setting && !late ? [setting] : [], late };
      try {
        const out = await taking.run(own, runs);
        if (answer && res.statusCode < 400 && (id || own.entries.length)) await record(id, own.entries, made);
        return out;
      } finally {
        own.open = false;
        res.end = end;
        if (answer) res.end(...answer);
      }
    });
  }
  return {
    take,
    // Whether the send id was taken.
    has: async (id) => Boolean((await read()).sends[id]),
    // Runs work() once for a send id, for a change whose id comes in its body. → its answer, or null for a repeat
    /** @param {string | null} id @param {() => Promise<any>} work */
    once: (id, work) => (id ? inLine(id, async () => {
      if ((await sure()).sends[id]) return null;
      const out = await work();
      await record(id, [], null);
      return out;
    }) : work()),
  };
}
