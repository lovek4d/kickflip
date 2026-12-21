// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
// The hub's sweep of temp folders, part of its leftovers sweep (leftovers.mjs): the run folders under
// ~/.claude/kickflip/tmp whose process is gone, and, until one pass leaves none, what kickflip left in the user's own
// temp folder before run folders. It runs in the hub's process, so all but one folder listing is async.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { sweepOrphanChromes } from '../shared/chrome.mjs';
import { deadRunDirs, isRunDir, tmpHome } from '../shared/run-dir.mjs';

const DAY = 86400_000;

// Removes dirs. → {removed, failed: ["<folder>: why"]}
async function removeAll(dirs) {
  const removed = [];
  const failed = [];
  for (const dir of dirs) {
    try { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }); removed.push(dir); } catch (e) { failed.push(`${dir}: ${e.message}`); }
  }
  return { removed, failed };
}

// Removes each run folder whose process is gone, once the headless Chromes left running in it are ended. → as removeAll
export async function sweepRunDirs() {
  const dead = deadRunDirs();
  if (dead.length) await sweepOrphanChromes(dead);
  return removeAll(dead);
}

// The folders kickflip made straight in the user's temp folder: a test run's kr-, a base checkout's and the product's own
// kickflip- and render-check-, and the test prefixes that runs by hand left there. mkdtemp ends each in six characters.
const OLD = /^(?:kr|kickflip-base(?:-\d+)?|kickflip-(?:offer|export|codex-sandbox)|render-check|board|board-repo|home|hub-test|mainpull|modal-shared|push|shared-chrome|stamp|suite-run|ticket-paths|typecheck|usage-gate)-[A-Za-z0-9]{6}$/;

// A command's output, whole. lsof exits 1 when it couldn't read some process and still lists the rest. → '' when it said nothing
const output = (command, args) => new Promise((resolve) => {
  execFile(command, args, { maxBuffer: 256 << 20, timeout: 120_000 }, (error, stdout) => resolve(error?.killed ? '' : stdout));
});

// What this user's processes hold, as text: their arguments and environments (ps), and their open files and folders
// (lsof). → null when either can't be read
async function heldText() {
  const [env, files] = await Promise.all([output('ps', ['axeww', '-o', 'command=']), output('lsof', ['-n', '-P', '-w', '-u', String(process.getuid()), '-Fn'])]);
  return env && files ? env + files : null;
}

// Removes kickflip's old folders from userTemp, but for one changed in the last day or that a live process holds. A pass
// that leaves none of them writes DONE, and no later one looks. userTemp is the hub's own temp dir, and none for a hub
// under another HOME (a test's, or a copy to profile). → as removeAll
const DONE = '.user-temp-swept';
export async function sweepUserTemp({ userTemp = os.homedir() === os.userInfo().homedir && !isRunDir(os.tmpdir()) ? os.tmpdir() : null } = {}) {
  const none = { removed: [], failed: [] };
  const done = path.join(tmpHome(), DONE);
  if (!userTemp || await fs.stat(done).then(() => true, () => false)) return none;
  const old = (await fs.readdir(userTemp, { withFileTypes: true })).filter((e) => e.isDirectory() && OLD.test(e.name)).map((e) => e.name);
  const held = old.length ? await heldText() : '';
  if (held === null) return none;
  const free = [];
  for (const name of old) {
    const dir = path.join(userTemp, name);
    // One its own run removed since the listing counts as changed just now.
    const changed = await fs.stat(dir).then((s) => s.mtimeMs, () => Date.now());
    if (Date.now() - changed > DAY && !held.includes(`/${name}`)) free.push(dir);
  }
  const swept = await removeAll(free);
  if (swept.removed.length === old.length) {
    await fs.mkdir(tmpHome(), { recursive: true });
    await fs.writeFile(done, '');
  }
  return swept;
}
