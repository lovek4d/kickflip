import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tempDir } from '../shared/temp-dir.mjs';
import { readUpload, saveUpload, takeUpload } from './uploads.mjs';

// docs/adr/2026-12-14-1345-a-heic-upload-is-stored-as-a-png.md
const run = promisify(execFile);
const darwin = { skip: process.platform !== 'darwin' && 'only macOS has sips, which converts HEIC' };
// A 4 by 2 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEklEQVR4nGP4z8AAR0DEwMAAAD/bB/kHm9vOAAAAAElFTkSuQmCC', 'base64');
const PNG_MAGIC = PNG.subarray(0, 8);

const save = (site, bytes, name, type) => saveUpload(site, [bytes], { name, type, length: bytes.length });
const sizeOf = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
const stored = (site) => fs.readdirSync(path.join(site, 'data', 'uploads')).filter((f) => f !== '.meta').sort();

async function sipsTo(format, bytes, from) {
  const dir = tempDir('uploads-fixture-');
  const source = path.join(dir, `in.${from}`), out = path.join(dir, `out.${format}`);
  fs.writeFileSync(source, bytes);
  await run('sips', ['-s', 'format', format, source, '--out', out]);
  return fs.readFileSync(out);
}

// The JPEG with its EXIF replaced by one that holds only an orientation.
function oriented(jpeg, orientation) {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif]);
  const rest = [];
  let at = 2;
  while (jpeg[at + 1] !== 0xda) {
    const end = at + 2 + jpeg.readUInt16BE(at + 2);
    if (jpeg[at + 1] !== 0xe1) rest.push(jpeg.subarray(at, end));
    at = end;
  }
  return Buffer.concat([jpeg.subarray(0, 2), app1, ...rest, jpeg.subarray(at)]);
}

test('a HEIC upload is stored as a PNG, with the original kept next to it', darwin, async () => {
  const site = tempDir('uploads-site-');
  const heic = await sipsTo('heic', PNG, 'png');
  const file = await save(site, heic, 'Screen Shot.HEIC', 'image/heic');
  assert.equal(file.name, 'Screen Shot.png');
  assert.equal(file.type, 'image/png');
  assert.match(file.url, /^uploads\/\d+-Screen-Shot\.png$/);
  const png = fs.readFileSync(file.path);
  assert.deepEqual(png.subarray(0, 8), PNG_MAGIC);
  assert.deepEqual(sizeOf(png), [4, 2]);
  assert.equal(file.size, png.length);
  const [original, converted] = stored(site);
  assert.deepEqual([original.replace(/^\d+-/, ''), converted.replace(/^\d+-/, '')], ['Screen-Shot.HEIC', 'Screen-Shot.png']);
  assert.deepEqual(fs.readFileSync(path.join(site, 'data', 'uploads', original)), heic);
  const served = await readUpload(site, converted);
  assert.deepEqual([served.name, served.type, served.size], ['Screen Shot.png', 'image/png', png.length]);
  assert.equal((await readUpload(site, original)).type, 'image/heic');
});

test('a HEIF upload, and one the browser gave no type, are converted too', darwin, async () => {
  const site = tempDir('uploads-site-');
  const heic = await sipsTo('heic', PNG, 'png');
  for (const [name, type] of [['a.heif', 'image/heif'], ['b.heic', ''], ['c.heic', 'application/octet-stream'], ['d', 'image/heic']]) {
    const file = await save(site, heic, name, type);
    assert.deepEqual([file.type, file.name], ['image/png', `${name.split('.')[0]}.png`], `${name} as ${type || 'no type'}`);
  }
});

// A 32 by 16 BMP, its left half red and its right half blue.
function redThenBlue() {
  const header = Buffer.alloc(54);
  header.write('BM');
  for (const [at, value] of [[2, 54 + 32 * 16 * 3], [10, 54], [14, 40], [18, 32], [22, 16]]) header.writeUInt32LE(value, at);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  const row = Buffer.concat([0, 1].map((half) => Buffer.from(Array(16).fill(half ? [255, 0, 0] : [0, 0, 255]).flat())));
  return Buffer.concat([header, ...Array(16).fill(row)]);
}

// Whether the pixel x across and y down the PNG is red or blue.
async function colourAt(png, x, y) {
  const bmp = await sipsTo('bmp', png, 'png');
  const [width, height, bytes] = [bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28) / 8];
  const row = height < 0 ? y : height - 1 - y;
  const at = bmp.readUInt32LE(10) + row * Math.ceil((width * bytes) / 4) * 4 + x * bytes;
  return bmp[at + 2] > bmp[at] ? 'red' : 'blue';
}

test('a converted photo stands the way up its orientation says, with no tag left to turn it again', darwin, async () => {
  const jpeg = await sipsTo('jpeg', redThenBlue(), 'bmp');
  // Each orientation's upright size, then the colours at its top left and bottom right.
  for (const [orientation, size, corners] of [[1, [32, 16], ['red', 'blue']], [3, [32, 16], ['blue', 'red']], [6, [16, 32], ['red', 'blue']], [8, [16, 32], ['blue', 'red']]]) {
    const site = tempDir('uploads-site-');
    const heic = await sipsTo('heic', oriented(jpeg, orientation), 'jpg');
    const png = fs.readFileSync((await save(site, heic, 'photo.heic', 'image/heic')).path);
    assert.deepEqual(sizeOf(png), size, `orientation ${orientation}`);
    assert.deepEqual([await colourAt(png, 0, 0), await colourAt(png, size[0] - 1, size[1] - 1)], corners, `orientation ${orientation}`);
    assert.doesNotMatch(png.toString('latin1'), /Orientation>[2-8]</, `orientation ${orientation}`);
  }
});

test('a PNG with the same name as a HEIC upload is not overwritten', darwin, async () => {
  const site = tempDir('uploads-site-');
  const heic = await sipsTo('heic', PNG, 'png');
  const files = await Promise.all([save(site, PNG, 'shot.png', 'image/png'), save(site, heic, 'shot.heic', 'image/heic'), save(site, heic, 'shot.heic', 'image/heic')]);
  assert.equal(new Set(files.map((f) => f.path)).size, 3);
  assert.deepEqual(fs.readFileSync(files[0].path), PNG);
  assert.equal(stored(site).length, 5);
});

test('a HEIC upload that cannot be converted is stored as sent', async () => {
  const site = tempDir('uploads-site-');
  const bytes = Buffer.from('not a picture');
  const file = await save(site, bytes, 'broken.heic', 'image/heic');
  assert.deepEqual([file.name, file.type, file.size], ['broken.heic', 'image/heic', bytes.length]);
  assert.deepEqual(fs.readFileSync(file.path), bytes);
  assert.deepEqual(stored(site).map((f) => f.replace(/^\d+-/, '')), ['broken.heic']);
});

test('a body past the limit with no length is read to its end only when asked, and none of it is kept', async () => {
  for (const drain of [false, true]) {
    const site = tempDir('uploads-site-');
    let ended = false;
    async function* body() {
      for (let i = 0; i < 25; i++) yield Buffer.alloc(1024 * 1024);
      ended = true;
    }
    await assert.rejects(saveUpload(site, body(), { name: 'big.bin', type: '', length: 0, drain }), { status: 413 });
    assert.equal(ended, drain);
    assert.deepEqual(stored(site), []);
  }
});

// [A picked file is kept on the device until the board has it](../docs/adr/2026-12-30-2320-a-picked-file-is-kept-on-the-device-until-the-board-has-it.md)
// A page's upload request. held: a promise its body waits for before it ends.
const request = (id, bytes, held = null) => Object.assign((async function* body() { yield bytes; await held; })(),
  { headers: { 'x-filename': 'shot.png', 'content-type': 'image/png', 'content-length': String(bytes.length), 'x-kickflip-upload': id }, resume() {} });

test('an upload sent again under its id answers as it did and stores nothing, side by side too, and goes in again once its file is gone', async () => {
  const site = tempDir('uploads-site-');
  const first = await takeUpload(site, request('up-1', PNG));
  assert.deepEqual(await takeUpload(site, request('up-1', PNG)), first);
  assert.equal(stored(site).length, 1);
  const other = await takeUpload(site, request('up-2', PNG));
  assert.notEqual(other.url, first.url);

  let end;
  const cutOff = takeUpload(site, request('up-3', PNG, new Promise((resolve) => { end = resolve; })));
  const again = await takeUpload(site, request('up-3', PNG));
  end();
  assert.deepEqual([await cutOff, stored(site).length], [again, 3]);

  fs.rmSync(first.path);
  const anew = await takeUpload(site, request('up-1', PNG));
  assert.ok(fs.existsSync(anew.path));
  await assert.rejects(takeUpload(site, request('../x', PNG)), /not an upload id/);
});

test('any other upload is stored as sent', async () => {
  const site = tempDir('uploads-site-');
  const file = await save(site, PNG, 'shot.png', 'image/png');
  assert.deepEqual([file.name, file.type, file.size], ['shot.png', 'image/png', PNG.length]);
  assert.equal(stored(site).length, 1);
});
