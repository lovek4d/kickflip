// docs/adr/2026-12-25-1730-the-logo-is-the-owners-skateboard.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PICTURES, launchRows, scanlines } from '../docs/logo/draw.mjs';
import { LAUNCH_PICTURES } from './launch-pictures.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const version = (file) => crypto.createHash('sha1').update(read(file)).digest('hex').slice(0, 8);
const size = (file) => [read(file).readUInt32BE(16), read(file).readUInt32BE(20)];

test("each address of the logo carries its file's version, so a browser drops its copy of a replaced one", () => {
  const logo = `/_hub/kickflip.png?v=${version('board/public/kickflip.png')}`;
  for (const file of ['board/public/ui-page-header.js', 'board/public/app.html', 'hub/shell.mjs']) assert.ok(read(file).includes(logo), `${file} links ${logo}`);
  const icon = `/_hub/icon-192.png?v=${version('hub/icon-192.png')}`;
  assert.ok(read('hub/sw.js').includes(icon), `hub/sw.js shows ${icon}`);
});

test('each icon is the size its name says, and the header logo is square', () => {
  for (const px of [180, 192, 512]) assert.deepEqual(size(`hub/icon-${px}.png`), [px, px]);
  assert.deepEqual(size('board/public/kickflip.png'), [192, 192]);
});

// A PNG's pixels as its IDAT chunks hold them, which a zlib of another version packs differently.
const packed = (png) => {
  const chunks = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') chunks.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  return zlib.inflateSync(Buffer.concat(chunks));
};

test('each logo PNG is the drawing as docs/logo/draw.mjs draws it now, at its own size', () => {
  const svg = String(read('docs/logo/skateboard.svg'));
  for (const picture of PICTURES) assert.ok(packed(read(picture.file)).equals(scanlines(svg, picture)), `${picture.file} is stale: node docs/logo/draw.mjs`);
  assert.deepEqual(PICTURES.filter((p) => p.ground).map((p) => [p.file, p.ground]),
    [180, 192, 512].map((px) => [`hub/icon-${px}.png`, '#f2f2f7']), 'the Home Screen icons sit on iOS gray, the rest on nothing');
});

test('each launch picture is the drawing on black, as docs/logo/draw.mjs draws it now', () => {
  const svg = String(read('docs/logo/skateboard.svg'));
  const rows = launchRows(svg);
  for (const picture of LAUNCH_PICTURES) assert.ok(packed(read(picture.file)).equals(rows(picture)), `${picture.file} is stale: node docs/logo/draw.mjs`);
});

test('an edge is only a blend of what is on each side of it, by how much of the pixel each covers', () => {
  const bar = (fill, to) => `<path fill="${fill}" d="M0 0L${to} 0L${to} 1L0 1Z"/>`;
  const drawn = (shapes, ground) => [...scanlines(`<svg viewBox="0 0 2 1">${shapes}</svg>`, { px: 2, ground })].slice(1, ground ? 4 : 5);
  assert.deepEqual(drawn(bar('#ff0000', 0.25), '#000000'), [64, 0, 0]);
  assert.deepEqual(drawn(bar('#ff0000', 0.25), undefined), [255, 0, 0, 64], 'on nothing, the shape keeps its colour and the blend is in its alpha');
  assert.deepEqual(drawn(bar('#ff0000', 0.25) + bar('#0000ff', 0.25), '#ffffff'), [191, 191, 255], 'a shape on another of the same outline leaves no rim of the one under it');
});

// [The logo's arrows show the state](../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
test("the headers' inline logo is the owner's drawing, shape for shape", () => {
  const shapes = (file) => [...String(read(file)).matchAll(/<(?:path|ellipse) [^>]*\/>/g)].map((m) => m[0]);
  const drawn = shapes('docs/logo/skateboard.svg');
  assert.ok(drawn.length);
  const header = shapes('board/public/ui-page-header.js');
  const from = header.indexOf(drawn[0]);
  assert.deepEqual(header.slice(from, from + drawn.length), drawn);
  assert.match(String(read('board/public/ui-page-header.js')), /<g class="logo-arrows" fill="#f0ad54">/, 'its arrows keep the orange until a state colours them');
});