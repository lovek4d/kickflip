// A site's uploads, the files the owner attaches: stored under data/uploads by the board's and the hub's upload routes,
// and served from there. A HEIC or HEIF one, which only Safari draws, is stored as a PNG beside the original
// (docs/adr/2026-12-14-1345-a-heic-upload-is-stored-as-a-png.md).
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { editJSON, readJSON, replaceJSON } from './files.mjs';
import { BoardError, needSite } from './checks.mjs';

export const UPLOAD_LIMIT = 20 * 1024 * 1024;
export const uploadsDir = (site) => path.join(site, 'data', 'uploads');
export const uploadMeta = (site, file) => path.join(uploadsDir(site), '.meta', `${file}.json`);
export const STORED = /^\d+-[\w.-]+$/;
const MIME = /^[\w.+-]+\/[\w.+-]+$/;
const tooLarge = () => Object.assign(new BoardError(`a file can be at most ${UPLOAD_LIMIT / 1024 / 1024} MB`), { status: 413 });
const safeName = (name) => path.basename(name).replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(-80) || 'file';

// A new empty file under data/uploads named <ms>-<safe>, the first free ms from `from`. → {file, full, handle}
async function claim(site, safe, from = Date.now()) {
  for (let t = from; ; t++) {
    const file = `${t}-${safe}`;
    const full = path.join(uploadsDir(site), file);
    const handle = await fs.open(full, 'wx').catch((e) => (e.code === 'EEXIST' ? null : Promise.reject(e)));
    if (handle) return { file, full, handle };
  }
}

async function record(site, file, { name, type, size }) {
  await replaceJSON(uploadMeta(site, file), { name, type, size, at: new Date().toISOString() });
  return { name, url: `uploads/${file}`, path: path.join(uploadsDir(site), file), type, size };
}

// A browser that doesn't know HEIC sends it with no type, so the name counts too.
const isHeic = (type, name) => /^image\/hei[cf](-sequence)?$/.test(type) || /\.hei[cf]$/i.test(name);
const sips = promisify(execFile);
// A PNG's EXIF orientation, 1 when it says none.
function orientationOf(png) {
  for (let at = 8; at + 8 <= png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) !== 'eXIf') continue;
    const tiff = png.subarray(at + 8, at + 8 + png.readUInt32BE(at));
    const little = tiff[0] === 0x49;
    const short = (o) => (little ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const first = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let i = 0; i < short(first); i++) if (short(first + 2 + i * 12) === 0x0112) return short(first + 10 + i * 12);
  }
  return 1;
}
// The PNG without the EXIF and XMP that hold its orientation.
function withoutMetadata(png) {
  const kept = [png.subarray(0, 8)];
  for (let at = 8; at + 8 <= png.length; at += 12 + png.readUInt32BE(at)) {
    if (!['eXIf', 'iTXt'].includes(png.toString('latin1', at + 4, at + 8))) kept.push(png.subarray(at, at + 12 + png.readUInt32BE(at)));
  }
  return Buffer.concat(kept);
}
// The clockwise turn that stands a photo of each EXIF orientation upright: the ones a camera writes, none mirrored.
const TURNS = { 3: '180', 6: '90', 8: '270' };
// Writes `from` as a PNG at `to`. sips carries a photo's orientation over as a tag, which not every browser reads in a
// PNG, so the pixels are turned by it and the tag dropped.
async function convert(from, to) {
  const run = (...args) => sips('sips', args, { timeout: 60_000 });
  await run('-s', 'format', 'png', from, '--out', to);
  const turn = TURNS[orientationOf(await fs.readFile(to))];
  if (!turn) return;
  await run('-r', turn, to);
  await fs.writeFile(to, withoutMetadata(await fs.readFile(to)));
}
// The PNG of the HEIC upload `original` (claim's answer), recorded under the same name ending .png, or null when sips
// can't make one: not on macOS, or not a picture.
async function asPNG(site, original, name) {
  const stem = (s) => s.replace(/\.hei[cf]$/i, '');
  const png = await claim(site, `${stem(original.file.replace(/^\d+-/, ''))}.png`, Number.parseInt(original.file, 10));
  await png.handle.close();
  try {
    await convert(original.full, png.full);
    const { size } = await fs.stat(png.full);
    if (!size) throw new Error('sips wrote nothing');
    return await record(site, png.file, { name: `${stem(name)}.png`, type: 'image/png', size });
  } catch {
    await fs.rm(png.full, { force: true });
    return null;
  }
}

// Streams body (an async iterable of chunks) to data/uploads/<ms>-<safe name>. Past UPLOAD_LIMIT bytes it
// removes the partial file and throws a BoardError with status 413. drain reads the rest of such a body first, keeping
// none of it, for a request sent to us: leaving the loop early destroys it, so its sender sees a dropped connection and
// no refusal. → {name, url, path, type, size}, the PNG's for a HEIC or HEIF file.
export async function saveUpload(site, body, { name, type, length, drain = false }) {
  needSite(site);
  if (length > UPLOAD_LIMIT) throw tooLarge();
  const shown = String(name || '').trim().slice(0, 200) || 'file';
  const mime = String(type || '').split(';')[0].trim().toLowerCase();
  const kind = MIME.test(mime) ? mime : 'application/octet-stream';
  await fs.mkdir(path.dirname(uploadMeta(site, 'x')), { recursive: true });
  const stored = await claim(site, safeName(shown));
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.length;
      if (size <= UPLOAD_LIMIT) await stored.handle.write(chunk);
      else if (!drain) break;
    }
    if (size > UPLOAD_LIMIT) throw tooLarge();
  } catch (e) {
    await stored.handle.close();
    await fs.rm(stored.full, { force: true });
    throw e;
  }
  await stored.handle.close();
  const original = await record(site, stored.file, { name: shown, type: kind, size });
  return (isHeic(kind, shown) && await asPNG(site, stored, shown)) || original;
}

// [A picked file is kept on the device until the board has it](../docs/adr/2026-12-30-2320-a-picked-file-is-kept-on-the-device-until-the-board-has-it.md)
// Stores a page's upload request: the raw file as its body, its name URI-encoded in x-filename, its type in content-type
// and the page's id for it in x-kickflip-upload. An id already stored answers as it did and stores nothing, and of two
// requests with one id side by side, the first to end is the one kept. → saveUpload's answer
export async function takeUpload(site, req) {
  const name = decodeURIComponent(String(req.headers['x-filename'] || ''));
  const id = String(req.headers['x-kickflip-upload'] || '');
  const save = () => saveUpload(site, req, { name, type: req.headers['content-type'], length: Number(req.headers['content-length']) || 0, drain: true });
  if (!id) return save();
  if (!/^[\w-]{1,64}$/.test(id)) throw new BoardError('not an upload id');
  const held = uploadMeta(site, `ids/${id}`);
  const before = await storedAs(site, (await readJSON(held, {})).file);
  if (before) { req.resume(); return before; }
  const mine = await save();
  const file = path.basename(mine.path);
  const first = await editJSON(held, async (kept) => {
    const other = await storedAs(site, kept.file);
    if (!other) kept.file = file;
    return other;
  });
  if (!first) return mine;
  await Promise.all([fs.rm(mine.path, { force: true }), fs.rm(uploadMeta(site, file), { force: true })]);
  return first;
}
// saveUpload's answer for a stored file, or null for one that isn't here.
async function storedAs(site, file) {
  const u = await readUpload(site, file);
  return u && { name: u.name, url: `uploads/${file}`, path: u.path, type: u.type, size: u.size };
}

// A stored upload by its file name under data/uploads, or null for any other name. → {path, name, type, size}
export async function readUpload(site, file) {
  if (!STORED.test(file || '')) return null;
  const full = path.join(uploadsDir(site), file);
  const st = await fs.stat(full).catch(() => null);
  if (!st?.isFile()) return null;
  const meta = await readJSON(uploadMeta(site, file), {});
  return { path: full, name: meta.name || file, type: MIME.test(meta.type || '') ? meta.type : 'application/octet-stream', size: st.size };
}

// A copy of an upload in another site's data/uploads under a fresh stored name, or the file's name alone when this
// site no longer has it, so the other board never shows a broken link.
export async function copyUpload(from, to, f) {
  const file = /^uploads\/([\w.-]+)$/.exec(f?.url || '')?.[1];
  const src = STORED.test(file || '') ? path.join(uploadsDir(from), file) : null;
  if (!src || !(await fs.stat(src).then((s) => s.isFile(), () => false))) return { name: String(f?.name || file || 'file') };
  await fs.mkdir(path.dirname(uploadMeta(to, 'x')), { recursive: true });
  const copy = await claim(to, file.replace(/^\d+-/, ''));
  await copy.handle.close();
  await fs.copyFile(src, copy.full);
  const meta = await readJSON(uploadMeta(from, file), null);
  if (meta) await replaceJSON(uploadMeta(to, copy.file), meta);
  return { ...f, url: `uploads/${copy.file}`, path: copy.full };
}

// Scriptable types run sandboxed, so an uploaded page or SVG can't act as the site.
const SCRIPTABLE = /^(text\/html|image\/svg\+xml|application\/(xhtml\+)?xml|text\/xml)$/;
// Answers a GET or HEAD for a site's stored upload, the file name under its data/uploads: 404 for any other name.
export async function sendUpload(req, res, site, file) {
  const u = await readUpload(site, file);
  if (!u) { res.writeHead(404).end(); return; }
  res.writeHead(200, {
    'content-type': u.type.startsWith('text/') ? `${u.type}; charset=utf-8` : u.type,
    'content-length': u.size,
    'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(u.name)}`,
    'cache-control': 'private, max-age=86400',
    'x-content-type-options': 'nosniff',
    ...(SCRIPTABLE.test(u.type) ? { 'content-security-policy': 'sandbox' } : {}),
  });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(u.path).pipe(res);
}
