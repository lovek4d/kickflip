// [The app loads one script and one stylesheet](../docs/adr/2026-12-21-1150-the-app-loads-one-script-and-one-stylesheet.md)
// The app's files (/_hub/app/<file>), and its bundles: /_hub/app/bundle.js and bundle.css, the scripts and stylesheets
// app.html lists, joined in its order and minified. shell.mjs shellHtml links them in place of the files, on the hub and
// on each board server; the hub alone builds and serves them, once per version.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

/** @typedef {'js' | 'css'} Kind */
/** @typedef {{name: string, text: string}} Source */
/** @typedef {{text: string, gzip: Promise<Buffer>, brotli: Promise<Buffer>, br: Buffer | null}} Made br is brotli's copy once it is ready. */
/** @typedef {{version: string, made: Promise<Made>}} Bundle */

const HUB_DIR = path.dirname(fileURLToPath(import.meta.url));
export const BOARD_PUBLIC = path.join(HUB_DIR, '..', 'board', 'public');
// Where /_hub/app/<file> is read from, first match wins, as the board server reads its own public/ folders.
const APP_ROOTS = [BOARD_PUBLIC, path.join(HUB_DIR, '..', 'starter', 'public')];
export const COLORS = path.join(HUB_DIR, '..', 'shared', 'colors.css');
// The bundles scripts/build.mjs puts in the npm package, which has no esbuild. A clone has none.
const SHIPPED = path.join(HUB_DIR, 'bundle');

const LINKS = {
  js: /<script src="\/_hub\/app\/([\w.-]+\.js)"><\/script>\n?/g,
  css: /<link rel="stylesheet" href="\/_hub\/(?:app\/)?([\w.-]+\.css)">\n?/g,
};
const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png' };

// /_hub/app/<name>'s file, or null.
export function appFile(name) {
  if (!/^[\w.-]+\.(?:js|css|png)$/.test(name)) return null;
  for (const root of APP_ROOTS) { const f = path.join(root, name); try { if (fs.statSync(f).isFile()) return f; } catch {} }
  return null;
}

export const readPage = () => fs.readFileSync(path.join(BOARD_PUBLIC, 'app.html'), 'utf8');

// The files of a kind the page lists, in its order, read on each call so an edit is live on the next load.
/** @param {Kind} kind @returns {Source[]} */
export const sourcesOf = (kind, html = readPage()) => [...html.matchAll(LINKS[kind])].map(([, name]) => (
  { name, text: fs.readFileSync(name === 'colors.css' ? COLORS : appFile(name), 'utf8') }));

// A hash of the files' text, not their times: npm gives every file it installs the same one.
/** @param {Source[]} sources */
export const versionOf = (sources) => crypto.createHash('sha1').update(JSON.stringify(sources.map((f) => [f.name, f.text]))).digest('base64url').slice(0, 16);

// The page with its scripts' links replaced by the one script's, and its stylesheets' by the one stylesheet's.
/** @param {string} html @param {Record<Kind, string>} versions */
export function linkBundles(html, versions) {
  const once = (link) => { let first = true; return () => { const out = first ? link : ''; first = false; return out; }; };
  return html
    .replace(LINKS.css, once(`<link rel="stylesheet" href="/_hub/app/bundle.css?v=${versions.css}">\n`))
    .replace(LINKS.js, once(`<script src="/_hub/app/bundle.js?v=${versions.js}"></script>\n`));
}

// The files in one, each script ended so the next can't continue its last statement. The scripts end with AppFiles,
// [file, where it starts] in order, which board/public/jank.js names a freeze's file by.
/** @param {Kind} kind @param {Source[]} sources */
export function joined(kind, sources) {
  let text = '';
  const starts = [];
  for (const f of sources) {
    starts.push([f.name, text.length]);
    text += f.text + (kind === 'js' ? '\n;' : '\n');
  }
  return kind === 'js' ? `${text}var AppFiles=${JSON.stringify(starts)};\n` : text;
}

let building = 0;
// The files minified one by one, then joined. Names stay whole, so an error's stack and a freeze's record
// say which function ran. esbuild's own process ends with the last build.
/** @param {Kind} kind @param {Source[]} sources */
export async function minified(kind, sources) {
  const esbuild = await import('esbuild');
  building++;
  try {
    return joined(kind, await Promise.all(sources.map(async ({ name, text }) => {
      const { code } = await esbuild.transform(text, { loader: kind, sourcefile: name, minifyWhitespace: true, minifySyntax: true, legalComments: 'none' });
      return { name, text: code.trimEnd() };
    })));
  } finally { if (--building === 0) esbuild.stop(); }
}

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

/** @param {Kind} kind @param {Source[]} sources @returns {Promise<Made>} */
async function make(kind, sources) {
  const shipped = path.join(SHIPPED, `bundle.${kind}`);
  let text;
  if (fs.existsSync(shipped)) text = fs.readFileSync(shipped, 'utf8');
  else {
    // A clone with no node_modules, or a file that doesn't parse: the page still gets its files, whole.
    try { text = await minified(kind, sources); } catch (e) { console.error(`bundle.${kind} is served unminified: ${e.message}`); text = joined(kind, sources); }
  }
  /** @type {Made} */
  const made = { text, gzip: gzip(text), brotli: brotli(text), br: null };
  made.brotli.then((b) => { made.br = b; });
  return made;
}

/** @type {Partial<Record<Kind, Bundle>>} */
const kept = {};
// The bundle of the files as they are now, building when they changed since the last call.
/** @param {Kind} kind @returns {Bundle} */
export function appBundle(kind) {
  const sources = sourcesOf(kind);
  const version = versionOf(sources);
  if (kept[kind]?.version !== version) kept[kind] = { version, made: make(kind, sources) };
  return kept[kind];
}

// What the hub answers /_hub/app/<name> with, or null when there is no such file. A bundle asked for by the version it
// has is pinned. Brotli at its best level takes seconds, so gzip answers until its copy is ready.
/** @param {string} name @param {{version?: string | null, accept?: string, bundle?: Bundle}} asked */
export async function appAnswer(name, { version, accept = '', bundle } = {}) {
  const gzips = /\bgzip\b/.test(accept);
  const answer = (type, body, encoding, cache = 'no-cache') => ({
    type, body, headers: { 'cache-control': cache, vary: 'accept-encoding', 'content-length': body.length, ...(encoding ? { 'content-encoding': encoding } : {}) },
  });
  const kind = /** @type {Kind | undefined} */ (/^bundle\.(js|css)$/.exec(name)?.[1]);
  if (!kind) {
    const f = appFile(name);
    if (!f) return null;
    const body = fs.readFileSync(f);
    const type = TYPES[path.extname(f).slice(1)];
    return gzips && type !== TYPES.png ? answer(type, await gzip(body), 'gzip') : answer(type, body);
  }
  const { version: current, made } = bundle ?? appBundle(kind);
  const { text, gzip: gz, br } = await made;
  const cache = version === current ? 'public, max-age=31536000, immutable' : 'no-cache';
  if (br && /\bbr\b/.test(accept)) return answer(TYPES[kind], br, 'br', cache);
  return gzips ? answer(TYPES[kind], await gz, 'gzip', cache) : answer(TYPES[kind], Buffer.from(text), null, cache);
}
