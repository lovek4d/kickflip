// [The system says whether a run is alive](../docs/adr/2026-12-25-0621-the-system-says-whether-a-run-is-alive.md)
// A hold says a run is alive: a file in ~/.claude/kickflip/held, locked (flock) by the run's process for as long as it
// keeps the file open. The kernel lets the lock go once the last process with that open file has ended, however it
// ended, so anyone who can read the file can ask (isHeld), and nothing left behind by a crash or a restart reads as held.
// A child process has the open file only when it is given it (keeper.mjs), and it then holds on with its starter.
// Each hold's name is new and is locked before anything can read it, so a lock is only ever taken once: a free hold
// stays free, so its file can go. A look's own lock lasts a moment, and a taker would wait it out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

const heldDir = () => path.join(os.homedir(), '.claude', 'kickflip', 'held');
const { O_RDONLY, O_RDWR, O_CREAT, O_EXCL, O_NONBLOCK } = fs.constants;
// macOS's open takes the lock as it opens (sys/fcntl.h); node names neither flag. A look's is shared, so two looks at
// once don't read each other as the holder.
const O_SHLOCK = 0x10;
const O_EXLOCK = 0x20;
const MAC = process.platform === 'darwin';

// Off macOS, util-linux's flock locks the open file fd, which stays locked for this process once flock has ended.
// → a promise of whether it got the lock, which with no --nonblock it waits for
/** @param {number} fd @param {string[]} how @returns {Promise<boolean>} */
const flocked = (fd, ...how) => new Promise((resolve, reject) => {
  const child = spawn('flock', [...how, '3'], { stdio: ['ignore', 'ignore', 'pipe', fd] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (text) => { stderr += text; });
  child.once('error', (error) => reject(new Error(`flock, which says whether a run is alive, couldn't run: ${error.message}. Install util-linux`)));
  child.once('close', (status) => {
    if (status === 0 || status === 1) resolve(status === 0);
    else reject(new Error(`flock, which says whether a run is alive, failed: ${stderr.trim() || `exit ${status}`}`));
  });
});

/** @typedef {{name: string, fd: number | null, letGo: () => void}} Hold */

// A new hold of this process's: name is what others ask by, fd the open file, to hand to a child that holds on too, null
// once let go. letGo ends this process's part in it. Taking one clears the files of holds that are over.
/** @returns {Promise<Hold>} */
export async function takeHold() {
  const dir = heldDir();
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) if (!name.endsWith('.tmp') && !await isHeld(name)) fs.rmSync(path.join(dir, name), { force: true });
  const name = randomUUID();
  const file = path.join(dir, name);
  const fd = fs.openSync(`${file}.tmp`, O_RDWR | O_CREAT | O_EXCL | (MAC ? O_EXLOCK : 0), 0o600);
  if (!MAC) await flocked(fd, '--exclusive');
  fs.renameSync(`${file}.tmp`, file);
  /** @type {Hold} */
  const hold = { name, fd, letGo: () => { hold.fd = null; fs.closeSync(fd); } };
  return hold;
}

// fn(hold) run with a hold of its own, let go once it ends.
/** @template T @param {(hold: Hold) => Promise<T> | T} fn @returns {Promise<T>} */
export async function withHold(fn) {
  const hold = await takeHold();
  try { return await fn(hold); } finally { hold.letGo(); }
}

// Whether a process still has the hold name.
/** @param {string} name @returns {Promise<boolean>} */
export async function isHeld(name) {
  let fd;
  try { fd = fs.openSync(path.join(heldDir(), name), O_RDONLY | (MAC ? O_SHLOCK | O_NONBLOCK : 0)); } catch (e) {
    if (e.code === 'EAGAIN') return true;
    if (e.code === 'ENOENT') return false;
    throw e;
  }
  try { return !MAC && !await flocked(fd, '--shared', '--nonblock'); } finally { fs.closeSync(fd); }
}
