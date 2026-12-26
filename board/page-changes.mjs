// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
// The changes a page sends by itself until they are in (public/changes.js), on the server that takes them: a board's, or
// the hub's for its own pages. Each names itself in headers, so no route reads them:
//   x-kickflip-send      its send id. One already taken answers {already: 'sent'} and changes nothing.
//   x-kickflip-setting   what it sets. Two changes to one setting run one after the other.
//   x-kickflip-made      when the owner made it, by the page's clock. One older than the last taken for its setting
//                        answers {already: 'changed'} and changes nothing.
// x-kickflip-changed on every answer to a page is the latest time taken, which a page whose clock is behind stamps past.
// Kept as {sends: {<send id>: ISO time taken}, made: {<setting>: ISO time made}}, each for KEPT_DAYS.
import fs from 'node:fs';
import { editJSON, readJSON } from './files.mjs';
import { sureRead } from '../shared/sure-read.mjs';

const KEPT_DAYS = 30;
const header = (req, name) => { const v = req.headers[`x-kickflip-${name}`]; return v ? decodeURIComponent(String(v)) : null; };
const newest = (made) => Object.values(made ?? {}).sort().at(-1);

/** @param {string} file @param {{now?: () => number}} [options] */
export function pageChanges(file, { now = Date.now } = {}) {
  const read = async () => ({ sends: {}, made: {}, ...await readJSON(file, {}) });
  const sure = () => sureRead('nothing was changed', read);
  // The latest time taken, for the answers that wait on no file. Only record moves the file's times while the server
  // runs. A file that can't be read here gives none to tell; a change still reads the file itself (sure).
  let latest;
  try { latest = newest(JSON.parse(fs.readFileSync(file, 'utf8')).made); } catch { /* none kept yet */ }
  const lines = new Map();
  // fn after every earlier one of the same name has ended.
  function inLine(name, fn) {
    const run = (lines.get(name) ?? Promise.resolve()).then(fn);
    const ended = run.catch(() => {}).then(() => { if (lines.get(name) === ended) lines.delete(name); });
    lines.set(name, ended);
    return run;
  }
  const record = (id, setting, made) => editJSON(file, (held) => {
    const oldest = new Date(now() - KEPT_DAYS * 86_400_000).toISOString();
    for (const part of ['sends', 'made']) held[part] = Object.fromEntries(Object.entries(held[part] ?? {}).filter(([, at]) => at > oldest));
    held.sends[id] = new Date(now()).toISOString();
    if (setting) held.made[setting] = made;
    latest = newest(held.made);
  }, { told: false });

  // Runs run(), which answers res, unless the request is a repeat or older than what is held. It is recorded once run has
  // taken it (a 2xx or 3xx), before the page hears so; a refused or failed one leaves no trace and may come again.
  /** @param {any} req @param {any} res @param {() => Promise<any>} run */
  async function take(req, res, run) {
    const id = header(req, 'send');
    if (!id) {
      if (latest) res.setHeader('x-kickflip-changed', latest);
      return run();
    }
    const setting = header(req, 'setting');
    return inLine(setting ?? id, async () => {
      const held = await sure();
      const asked = Date.parse(header(req, 'made') ?? '');
      const made = new Date(Math.min(Number.isNaN(asked) ? now() : asked, now())).toISOString();
      const already = held.sends[id] ? 'sent' : setting && made < (held.made[setting] ?? '') ? 'changed' : null;
      const told = [...Object.values(held.made), ...(already ? [] : [made])].sort().at(-1);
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
      try {
        const out = await run();
        if (answer && res.statusCode < 400) await record(id, setting, made);
        return out;
      } finally {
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
      await record(id, null, null);
      return out;
    }) : work()),
  };
}
