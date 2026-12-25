// The images an agent attaches to a thread message (--image), stored as the owner's files are (uploads.mjs). They are read
// and checked as the command starts, and stored only once nothing else can refuse it, so a refusal leaves no upload.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BoardError, fail } from './checks.mjs';
import { saveUpload, UPLOAD_LIMIT } from './uploads.mjs';

// An image's type by its first bytes (latin1), whatever its name says: the ones a browser draws, and HEIC, which is
// stored as a PNG.
/** @type {[string, RegExp][]} */
const TYPES = [
  ['image/png', /^\x89PNG\r\n/],
  ['image/jpeg', /^\xff\xd8\xff/],
  ['image/gif', /^GIF8[79]a/],
  ['image/webp', /^RIFF[\s\S]{4}WEBP/],
  ['image/avif', /^[\s\S]{4}ftypavi[fs]/],
  ['image/heic', /^[\s\S]{4}ftyp(heic|heix|hevc|heim|heis|mif1|msf1)/],
];

async function readImage(file) {
  const name = path.basename(file);
  const unreadable = (e) => { throw new BoardError(`--image ${name} can't be read (${e.code || e.message})`); };
  const stat = await fs.stat(file).catch(unreadable);
  if (!stat.isFile()) fail(`--image ${name} is not a file`);
  if (stat.size > UPLOAD_LIMIT) fail(`--image ${name} is too large: a file can be at most ${UPLOAD_LIMIT / 1024 / 1024} MB`);
  const bytes = await fs.readFile(file).catch(unreadable);
  const type = TYPES.find(([, magic]) => magic.test(bytes.toString('latin1', 0, 12)))?.[0];
  if (!type) fail(`--image ${name} is not an image (PNG, JPEG, GIF, WebP, AVIF or HEIC)`);
  return { name, type, bytes };
}

/** @typedef {{name: string, type: string, bytes: Buffer}} Image */
// Every file named by --image, read and checked; undefined with none.
/** @param {string[]} [files] @returns {Promise<Image[] | undefined>} */
export const readImages = async (files) => (files?.length ? Promise.all(files.map(readImage)) : undefined);

// Each image stored under site's uploads, in the order named, as the owner's files are kept: {name, url, path, type, size};
// undefined with none.
/** @param {string} site @param {Image[]} [images] */
export async function storeImages(site, images) {
  if (!images) return undefined;
  const stored = [];
  for (const { name, type, bytes } of images) stored.push(await saveUpload(site, [bytes], { name, type, length: bytes.length }));
  return stored;
}
