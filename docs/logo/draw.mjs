// Draws every logo PNG from skateboard.svg, each straight at its own size, and the Home Screen app's launch pictures
// (hub/launch-pictures.mjs): node docs/logo/draw.mjs
//
// A pixel is the average of SAMPLES × SAMPLES points of it, each the colour of the one shape on top there, or of the ground.
// So an edge is only a blend of what is on each side of it, with no rim where the deck lies on its own dark edge, which
// painting one smoothed shape over another would leave.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { LAUNCH_PICTURES } from '../../hub/launch-pictures.mjs';

const SAMPLES = 16;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const GROUND = '#f2f2f7'; // the Home Screen icons' background, iOS gray

// px is the width, crop the part of the drawing's viewBox it shows (all of it without one), and a picture with no ground
// is transparent around the drawing.
export const PICTURES = [
  { file: 'hub/icon-180.png', px: 180, ground: GROUND },
  { file: 'hub/icon-192.png', px: 192, ground: GROUND },
  { file: 'hub/icon-512.png', px: 512, ground: GROUND },
  { file: 'board/public/kickflip.png', px: 192, crop: [112, 112, 656, 656] },
  { file: 'docs/logo/skateboard-512.png', px: 512 },
];

// The drawing's shapes, bottom first, each a fill and its outlines as polygons. It reads what skateboard.svg uses, paths
// of M, L, C and Z and turned ellipses, and refuses any other path command.
function shapesOf(svg) {
  const found = [];
  let group;
  for (const [, closing, tag, attrs] of svg.matchAll(/<(\/?)(g|path|ellipse)\b([^>]*)>/g)) {
    const attr = (name) => new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1];
    if (tag === 'g') group = closing ? undefined : attr('fill');
    else found.push({ fill: attr('fill') ?? group, outlines: tag === 'path' ? pathOutlines(attr('d')) : [ellipseOutline(attr)] });
  }
  return found;
}

function pathOutlines(d) {
  const outlines = [];
  let outline;
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (command === 'M') outlines.push(outline = [[n[0], n[1]]]);
    else if (command === 'L') outline.push([n[0], n[1]]);
    else if (command === 'C') {
      for (let i = 0; i < n.length; i += 6) {
        const [x0, y0] = outline.at(-1);
        const [x1, y1, x2, y2, x3, y3] = n.slice(i, i + 6);
        for (let step = 1; step <= 64; step++) {
          const t = step / 64;
          const u = 1 - t;
          const [a, b, c, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
          outline.push([a * x0 + b * x1 + c * x2 + e * x3, a * y0 + b * y1 + c * y2 + e * y3]);
        }
      }
    } else if (command !== 'Z') throw new Error(`draw.mjs reads no ${command} in a path`);
  }
  return outlines;
}

function ellipseOutline(attr) {
  const [cx, cy, rx, ry] = ['cx', 'cy', 'rx', 'ry'].map((name) => Number(attr(name)));
  const [turn = 0, ox = 0, oy = 0] = (attr('transform')?.match(/-?\d*\.?\d+/g) ?? []).map(Number);
  const [cos, sin] = [Math.cos(turn * Math.PI / 180), Math.sin(turn * Math.PI / 180)];
  return Array.from({ length: 256 }, (_, i) => {
    const x = cx + rx * Math.cos(i * Math.PI / 128) - ox;
    const y = cy + ry * Math.sin(i * Math.PI / 128) - oy;
    return [ox + x * cos - y * sin, oy + x * sin + y * cos];
  });
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** @typedef {{ px: number, crop?: number[], ground?: string }} Picture */

// The picture's rows as a PNG holds them before packing, each a filter byte of 0 and then its pixels: RGB on a ground,
// RGBA without one.
/** @param {string} svg @param {Picture} picture */
export function scanlines(svg, { px, crop, ground }) {
  const [left, top, wide, high] = crop ?? /viewBox="([^"]*)"/.exec(svg)[1].split(' ').map(Number);
  const height = Math.round(px * high / wide);
  const scale = px * SAMPLES / wide;
  const shapes = shapesOf(svg);
  const colors = [ground ? rgb(ground) : [0, 0, 0], ...shapes.map((s) => rgb(s.fill))];
  // Each shape's edges in samples, but the level ones, which no row of samples crosses.
  const edges = shapes.map((s) => s.outlines.flatMap((points) => points.map(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    return [(x - left) * scale, (y - top) * scale, (nx - left) * scale, (ny - top) * scale];
  })).filter((e) => e[1] !== e[3]));
  const channels = ground ? 3 : 4;
  const out = Buffer.alloc((1 + px * channels) * height);
  const row = new Uint8Array(px * SAMPLES); // the shape on top at each sample of one row, 0 for none
  const sums = new Float64Array(px * 4); // each pixel's red, green, blue and how many of its samples a shape covers
  for (let line = 0; line < height; line++) {
    sums.fill(0);
    for (let sub = 0; sub < SAMPLES; sub++) {
      const y = line * SAMPLES + sub + 0.5;
      row.fill(0);
      edges.forEach((list, shape) => {
        const crossings = [];
        for (const [x0, y0, x1, y1] of list) {
          if ((y0 <= y) !== (y1 <= y)) crossings.push([x0 + (y - y0) / (y1 - y0) * (x1 - x0), y1 > y0 ? 1 : -1]);
        }
        crossings.sort((a, b) => a[0] - b[0]);
        let winding = 0;
        crossings.forEach(([x, turn], i) => {
          winding += turn;
          if (winding) row.fill(shape + 1, Math.max(0, Math.ceil(x - 0.5)), Math.max(0, Math.ceil(crossings[i + 1][0] - 0.5)));
        });
      });
      for (let s = 0; s < row.length; s++) {
        const on = row[s];
        if (!on && !ground) continue;
        const at = Math.floor(s / SAMPLES) * 4;
        sums[at] += colors[on][0];
        sums[at + 1] += colors[on][1];
        sums[at + 2] += colors[on][2];
        sums[at + 3] += 1;
      }
    }
    for (let x = 0; x < px; x++) {
      const [r, g, b, covered] = sums.subarray(x * 4, x * 4 + 4);
      const at = line * (1 + px * channels) + 1 + x * channels;
      if (covered) out.set([r, g, b].map((v) => Math.round(v / covered)), at);
      if (!ground) out[at + 3] = Math.round(covered * 255 / SAMPLES ** 2);
    }
  }
  return out;
}

// A launch picture is the drawing's square, LAUNCH_LOGO points wide, in the middle of the app's dark ground (--bg).
const LAUNCH_GROUND = '#000000';
const LAUNCH_LOGO = 160;
const LAUNCH_CROP = [112, 112, 656, 656];

// → a launch picture's rows, as scanlines gives a picture's. The square is drawn once for each scale and copied in.
/** @param {string} svg */
export function launchRows(svg) {
  const squares = new Map();
  /** @param {{ width: number, height: number, scale: number }} picture */
  return ({ width, height, scale }) => {
    const side = LAUNCH_LOGO * scale;
    if (!squares.has(side)) squares.set(side, scanlines(svg, { px: side, crop: LAUNCH_CROP, ground: LAUNCH_GROUND }));
    const square = squares.get(side);
    const [row, part] = [1 + width * 3, 1 + side * 3];
    const out = Buffer.alloc(row * height);
    const [x, y] = [(width - side) / 2, (height - side) / 2].map(Math.round);
    for (let line = 0; line < side; line++) square.copy(out, (y + line) * row + 1 + x * 3, line * part + 1, (line + 1) * part);
    return out;
  };
}

/** @param {Buffer} rows @param {number} px @param {boolean} alpha */
function png(rows, px, alpha) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(px, 0);
  header.writeUInt32BE(rows.length / (1 + px * (alpha ? 4 : 3)), 4);
  header.set([8, alpha ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const svg = fs.readFileSync(path.join(HERE, 'skateboard.svg'), 'utf8');
  const write = (file, bytes) => fs.writeFileSync(path.join(HERE, '..', '..', file), bytes);
  for (const picture of PICTURES) write(picture.file, png(scanlines(svg, picture), picture.px, !picture.ground));
  fs.mkdirSync(path.join(HERE, '..', '..', 'hub', 'launch'), { recursive: true });
  const rows = launchRows(svg);
  for (const picture of LAUNCH_PICTURES) write(picture.file, png(rows(picture), picture.width, false));
}
