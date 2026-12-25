// The replies to events, under data/replies, and the images each carries.
import path from 'node:path';
import { actorNow } from './actor.mjs';
import { namesIn, readJSON, replace, replaceJSON } from './files.mjs';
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

// A reply's images are listed beside its file, in <reply file>.files, which no listing takes for a reply. The reply's own
// words hold none, so what posts them outside the board sends the text alone.
const imagesOf = (reply) => `${reply}.files`;
// The images of the reply at file, or null with none.
export const replyImages = (file) => readJSON(imagesOf(file), null);

// Writes the next reply to eventId, md with images (message-images.mjs readImages'), the images' list first, so that a
// reply that is there has them. Each image stores who sent it, actor, and the Visual requests it answers, answers
// (visual-answers.mjs showing). → its file
/** @param {string} site @param {string} eventId @param {string} md @param {import('./message-images.mjs').Image[]} [images] @param {{visual_requests?: string[]}} [answers] */
export async function writeReplyFile(site, eventId, md, images, answers = {}) {
  const dir = path.join(site, 'data', 'replies');
  const earlier = await replyFilesOf(dir, eventId);
  const file = path.join(dir, earlier.length ? `${eventId}~${earlier.at(-1).n + 1}.md` : `${eventId}.md`);
  const files = await storeImages(site, images);
  if (files) await replaceJSON(imagesOf(file), files.map((f) => ({ ...f, actor: actorNow(), ...answers })));
  await replace(file, md);
  return file;
}
