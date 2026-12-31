// [Every line of a build's output shows its time into the build](../docs/adr/2026-12-24-1100-every-line-of-a-builds-output-shows-its-time.md)
// The output of the latest run of a board's build script, written by the hub (hub/try.mjs) and read by the board server.
// The log (build-script.mjs buildLogFile) is the script's own words. Its times file beside it holds when they came, in
// records of two numbers: the first is 0 and the build's start, and each one after it is the byte a line of the log
// starts at and when that byte arrived, in ms.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { buildLogFile } from './build-script.mjs';
import { lastLineOf, tailOf } from '../shared/run-log.mjs';

const RECORD = 16;
// How many records one read of a times file takes.
const PAGE = 4096;
const NEWLINE = 10;
export const timesFileOf = (log) => log.replace(/\.log$/, '.times');

function record(offset, at) {
  const bytes = Buffer.alloc(RECORD);
  bytes.writeDoubleLE(offset, 0);
  bytes.writeDoubleLE(at, 8);
  return bytes;
}

// Starts the output of a new build of key afresh, with text as its first words. → its log
export function startOutput(site, key, text = '', at = Date.now()) {
  const log = buildLogFile(site, key);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  for (const [file, first] of /** @type {[string, string | Buffer][]} */ ([[timesFileOf(log), record(0, at)], [log, '']])) {
    fs.writeFileSync(file, first, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  }
  addOutput(log, text, { at });
  return log;
}

// The build whose log this is begins now, after its wait for a turn on the host: its times count from here.
export function beginOutput(log, at = Date.now()) {
  const fd = fs.openSync(timesFileOf(log), 'r+');
  try { fs.writeSync(fd, record(0, at), 0, RECORD, 0); } finally { fs.closeSync(fd); }
}

// Adds a chunk to log. Its place and whether it starts a line are read from the file itself, since a script's two pipes
// and the hub's own lines write to one log. ownLine starts it on a line of its own.
/** @param {string} log @param {string | Buffer} chunk @param {{at?: number, ownLine?: boolean}} [options] */
export function addOutput(log, chunk, { at = Date.now(), ownLine = false } = {}) {
  let bytes = Buffer.from(chunk);
  if (!bytes.length) return;
  const fd = fs.openSync(log, 'a+', 0o600);
  try {
    const { size } = fs.fstatSync(fd);
    const before = Buffer.alloc(1);
    if (size) fs.readSync(fd, before, 0, 1, size - 1);
    const atLineStart = !size || before[0] === NEWLINE;
    if (ownLine && !atLineStart) bytes = Buffer.concat([Buffer.from('\n'), bytes]);
    const starts = atLineStart ? [record(size, at)] : [];
    for (let i = bytes.indexOf(NEWLINE); i >= 0 && i + 1 < bytes.length; i = bytes.indexOf(NEWLINE, i + 1)) starts.push(record(size + i + 1, at));
    //The times first, so a read never finds a line that has none.
    if (starts.length) fs.appendFileSync(timesFileOf(log), Buffer.concat(starts), { mode: 0o600 });
    fs.appendFileSync(fd, bytes);
  } finally { fs.closeSync(fd); }
}

// The build's start and the [byte, time] of each line from the one holding byte from, read back from the file's end.
// → null with no times file
async function readTimes(file, from) {
  let handle;
  try { handle = await fsp.open(file, 'r'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try {
    const read = async (first, count) => {
      const bytes = Buffer.alloc(count * RECORD);
      await handle.read(bytes, 0, bytes.length, first * RECORD);
      return Array.from({ length: count }, (_, i) => [bytes.readDoubleLE(i * RECORD), bytes.readDoubleLE(i * RECORD + 8)]);
    };
    const [[, started]] = await read(0, 1);
    const pages = [];
    let end = Math.floor((await handle.stat()).size / RECORD);
    while (end > 1 && !(pages[0]?.[0][0] <= from)) {
      const first = Math.max(1, end - PAGE);
      pages.unshift(await read(first, end - first));
      end = first;
    }
    return { started, lines: pages.flat() };
  } finally { await handle.close(); }
}

// The end of key's output, at most its last bytes, as shared/run-log.mjs readTail gives a log's with its options: {text,
// start, line, size}, with times, each line's ms into the build; started, when the build began; last, when output last
// came, null for none yet; and now, this host's time, all in ms. A log with no times file, written before there was one,
// has the first four alone. null with no log.
/** @param {string} site @param {string} key @param {number} [bytes] @param {{from?: number | null, before?: number}} [options] */
export async function readOutput(site, key, bytes = undefined, options = {}) {
  const log = buildLogFile(site, key);
  const tail = await tailOf(log, bytes, options);
  if (!tail) return null;
  const { buffer, start, size, written } = tail;
  const answer = { text: buffer.toString('utf8'), start, line: lastLineOf(tail), size };
  const stored = await readTimes(timesFileOf(log), start);
  if (!stored) return answer;
  const { started, lines } = stored;
  const times = [];
  let line = 0;
  for (let i = 0; i < buffer.length; i = buffer.indexOf(NEWLINE, i) + 1 || buffer.length) {
    while (lines[line + 1]?.[0] <= start + i) line++;
    // A build that starts between the two reads has emptied the times file: its first lines come with the next answer.
    times.push(lines[line] ? Math.max(0, lines[line][1] - started) : null);
  }
  return { ...answer, times, started, last: size ? Math.max(started, written) : null, now: Date.now() };
}
