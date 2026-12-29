// The replies to events, under data/replies, and the images each carries.
import fs from 'node:fs/promises';
import path from 'node:path';
import { routeRecord } from '../hub/routes.mjs';
import { actorNow } from './actor.mjs';
import { editJSON, namesIn, readJSON, readKept, replace, replaceJSON } from './files.mjs';
import { storeImages } from './message-images.mjs';

// A reply's file, data/replies/<eventId>.<ext>: .md, which `reply` writes; .html, which replies before markdown are; .json.
// An event's thread of replies is append-only: its first reply is <eventId>.<ext>, and each later one is its own file,
// <eventId>~2.<ext>, <eventId>~3.<ext>, … ("~" can't appear in an event id).
export const REPLY_EXTS = ['md', 'html', 'json'];

// Every reply file in dir by event id, from one listing: Map<eventId, [{name, ext, n}]>, each event's replies oldest first
// (n 1 for the first reply).
export async function readReplyIndex(dir) {
  const index = new Map();
  for (const name of await namesIn(dir)) {
    const m = /^(.+?)(?:~(\d+))?\.(md|html|json)$/.exec(name);
    if (!m) continue;
    if (!index.has(m[1])) index.set(m[1], []);
    index.get(m[1]).push({ name, ext: m[3], n: Number(m[2] || 1) });
  }
  for (const [id, files] of index) {
    index.set(id, files.sort((a, b) => a.n - b.n || REPLY_EXTS.indexOf(a.ext) - REPLY_EXTS.indexOf(b.ext)).filter((f, i, all) => f.n !== all[i - 1]?.n));
  }
  return index;
}

// → [{name, ext, n}] of eventId's reply files in dir, oldest first.
export async function replyFilesOf(dir, eventId) {
  return (await readReplyIndex(dir)).get(eventId) || [];
}

// [A reply's time is stored, not its file's date](../docs/adr/2026-12-29-1417-a-replys-time-is-stored-not-its-files-date.md)
// data/reply-times.json {times: {<reply file's name>: when it was written}}. A reply file written by hand has none, and
// its time is its file's date.
const repliesDir = (site) => path.join(site, 'data', 'replies');
const replyTimesFile =(site) => path.join(site, 'data', 'reply-times.json');
/** @param {string} site */
export const readReplyTimes = async (site) => (/** @type {import('./stored.d.ts').ReplyTimesFile | null} */ (await readKept(replyTimesFile(site))))?.times ?? {};
// When the reply in the file called name was written: times readReplyTimes', st the file's stat.
export const replyTime = (times, name, st) => routeRecord(times, name) ?? st.mtime.toISOString();
/** @param {string} site @param {Record<string, string>} times */
export const keepReplyTimes = (site, times) => editJSON(replyTimesFile(site), (file) => { file.times = { ...file.times, ...times }; }, { told: false });
const timesOf = async (site, files) => {
  const times = await readReplyTimes(site);
  return Promise.all(files.map(async ({ name }) => /** @type {[string, string]} */ ([name, replyTime(times, name, await fs.stat(path.join(repliesDir(site), name)))])));
};
// When each reply to eventId was written, oldest first.
export const repliedTimes = async (site, eventId) => (await timesOf(site, await replyFilesOf(repliesDir(site), eventId))).map(([, at]) => at);
// → {<reply file's name>: its time} for every reply on the board, for a copy whose files get new dates.
export const allReplyTimes = async (site) => Object.fromEntries(await timesOf(site, [...(await readReplyIndex(repliesDir(site))).values()].flat()));

// A reply's images are listed beside its file, in <reply file>.files, which no listing takes for a reply. The reply's own
// words hold none, so what posts them outside the board sends the text alone.
const imagesOf = (reply) => `${reply}.files`;
// The images of the reply at file, or null with none.
export const replyImages = (file) => readJSON(imagesOf(file), null);

// Writes the next reply to eventId, md with images (message-images.mjs readImages'), the images' list and its time first,
// so that a reply that is there has them. Each image stores who sent it, actor, and the Visual requests it answers, answers
// (visual-answers.mjs showing). → its file
/** @param {string} site @param {string} eventId @param {string} md @param {import('./message-images.mjs').Image[]} [images] @param {{visual_requests?: string[]}} [answers] */
export async function writeReplyFile(site, eventId, md, images, answers = {}) {
  const dir = repliesDir(site);
  const earlier = await replyFilesOf(dir, eventId);
  const file = path.join(dir, earlier.length ? `${eventId}~${earlier.at(-1).n + 1}.md` : `${eventId}.md`);
  const files = await storeImages(site, images);
  if (files) await replaceJSON(imagesOf(file), files.map((f) => ({ ...f, actor: actorNow(), ...answers })));
  await keepReplyTimes(site, { [path.basename(file)]: new Date().toISOString() });
  await replace(file, md);
  return file;
}
