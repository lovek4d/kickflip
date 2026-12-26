// docs/adr/2026-12-25-1730-the-logo-is-the-owners-skateboard.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file));
const version = (file) => crypto.createHash('sha1').update(read(file)).digest('hex').slice(0, 8);
const size = (file) => [read(file).readUInt32BE(16), read(file).readUInt32BE(20)];

test("each address of the logo carries its file's version, so a browser drops its copy of a replaced one", () => {
  const logo = `/_hub/kickflip.png?v=${version('board/public/kickflip.png')}`;
  for (const file of ['board/public/ui-page-header.js', 'board/public/app.html', 'hub/hub.mjs']) assert.ok(read(file).includes(logo), `${file} links ${logo}`);
  const icon = `/_hub/icon-192.png?v=${version('hub/icon-192.png')}`;
  assert.ok(read('hub/sw.js').includes(icon), `hub/sw.js shows ${icon}`);
});

test('each icon is the size its name says, and the header logo is square', () => {
  for (const px of [180, 192, 512]) assert.deepEqual(size(`hub/icon-${px}.png`), [px, px]);
  assert.deepEqual(size('board/public/kickflip.png'), [192, 192]);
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

test('the old logo is kept beside the new one, out of the npm package', () => {
  for (const file of ['docs/logo/skateboard-512.png', 'docs/logo/skating-creature-512.png']) assert.deepEqual(size(file), [512, 512]);
  assert.ok(!JSON.parse(String(read('package.json'))).files.some((entry) => 'docs/logo/'.startsWith(entry)));
});
