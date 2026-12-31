import fs from 'node:fs';
import path from 'node:path';

// An atomic write names its temp file <file>.<pid>.tmp, <file>.<pid>.<time>.tmp or, with a random name, <file>.<uuid>.tmp,
// and renames it over <file>. A write killed between the two leaves the temp file behind, and nothing else removes it.
const TEMP = /\.(\d+)(?:\.\d+)?\.tmp$/;
// [A failed save leaves no temp file](../docs/adr/2026-12-31-1556-a-failed-save-leaves-no-temp-file.md)
// A random name says nothing of its writer, which may be another process still writing, so such a file is a dead
// writer's once it has lain this long.
const RANDOM = /\.[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.tmp$/;
const RANDOM_KEPT = 60_000;

const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const stale = (file) => {
  const pid = TEMP.exec(file)?.[1];
  if (pid) return !running(Number(pid));
  return RANDOM.test(file) && Date.now() - fs.statSync(file).mtimeMs > RANDOM_KEPT;
};

// Removes each temp file directly in a folder that a dead writer left. → the paths removed.
function sweepStaleTemps(folder) {
  let names;
  try { names = fs.readdirSync(folder); } catch { return []; }
  const removed = [];
  for (const name of names) {
    const file = path.join(folder, name);
    try {
      if (!stale(file)) continue;
      fs.rmSync(file);
      removed.push(file);
    } catch {}
  }
  return removed;
}

// Sweeps the kickflip folder and each site's data folder.
export function sweepStaleTempsUnder(home) {
  const sites = path.join(home, 'sites');
  let names = [];
  try { names = fs.readdirSync(sites); } catch {}
  return [home, ...names.map((s) => path.join(sites, s, 'data'))].flatMap(sweepStaleTemps);
}
