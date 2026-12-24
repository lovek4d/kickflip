import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { compareAToZ } from '../shared/a-to-z.mjs';
import { boardAudit } from '../shared/audit.mjs';
import { recordSetting } from '../shared/setting-audit.mjs';
import { BoardError } from './checks.mjs';

const execFileAsync = promisify(execFile);

export function buildScriptError(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return 'Build script must be an absolute path.';
  let stat;
  try { stat = fs.lstatSync(file); } catch { return `Build script ${path.basename(file)} must be an existing regular file.`; }
  if (!stat.isFile()) return `Build script ${path.basename(file)} must be an existing regular file.`;
  if (stat.uid !== process.getuid()) return 'Build script must be owned by the current user.';
  if (stat.mode & 0o022) return 'Build script must not be writable by group or others.';
  if (!(stat.mode & 0o100)) return 'Build script must be executable.';
  return null;
}

// A board's build target, board.json build_target, names its `build-<target>` script; with none the hub runs `build`
// (docs/adr/2026-11-05-1823-board-settings-picks-which-build-script-a-board-runs.md).
export const validBuildTarget = (value) => typeof value === 'string' && /^[A-Za-z0-9][\w.-]{0,63}$/.test(value);
// → the build script's name, `build` or `build-<target>`
export const buildNameOf = (target) => (target ? `build-${target}` : 'build');
// → the repo's build script relative to a worktree, `.kickflip/build` or `.kickflip/build-<target>`
export const buildScriptOf = (target) => `.kickflip/${buildNameOf(target)}`;
// The scripts a board runs: build, build-<target>, release and test.
const validScriptName = (name) => name === 'build' || name === 'release' || name === 'test' || (typeof name === 'string' && name.startsWith('build-') && validBuildTarget(name.slice(6)));

// Where each of a board's scripts lives (docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md,
// amending docs/adr/2026-11-17-1451-a-boards-scripts-live-in-its-repo-or-in-kickflip.md): the board's own
// <site>/scripts/<name> once it holds one, one copy for every card and main, which overrides the repo's; else each run's
// worktree or checkout's .kickflip/<name>. A run with no board (board.mjs land or test without --site) runs the repo's.
export const scriptsDirOf = (site) => path.join(site, 'scripts');
// [Board Settings turns kickflip's copy of a script off](../docs/adr/2026-12-16-1432-board-settings-turns-kickflips-copy-of-a-script-off.md):
// the site's data/scripts-home.json {off: [name], back_on: [name], to_repo: {name: key}} (script-homes.mjs writes it).
export const scriptsHomeFile = (site) => path.join(site, 'data', 'scripts-home.json');
/** @returns {{ off?: string[], back_on?: string[], to_repo?: Record<string, string> }} */
export const readScriptsHome = (site) => { try { return JSON.parse(fs.readFileSync(scriptsHomeFile(site), 'utf8')); } catch { return {}; } };
// → 'kickflip' or 'repo', where the board in site runs script name from: kickflip's copy unless Board Settings turned
// it off, when the repo's runs. A run in dir whose tree lacks .kickflip/<name>, a branch older than main's copy, runs
// kickflip's all the same, so it is never left without one.
export const scriptHomeOf = (site, name, dir = null) => {
  if (!site || !fs.existsSync(path.join(scriptsDirOf(site), name))) return 'repo';
  if (!readScriptsHome(site).off?.includes(name)) return 'kickflip';
  return dir && !fs.existsSync(path.join(dir, '.kickflip', name)) ? 'kickflip' : 'repo';
};
// → the absolute file a run in dir (a worktree or the repo checkout) spawns for the board in site's script name
export const scriptFileOf = (site, name, dir) => (scriptHomeOf(site, name, dir) === 'kickflip' ? path.join(scriptsDirOf(site), name) : path.join(dir, '.kickflip', name));
// → how the board's messages name script name in home, by default the one it runs: kickflip's file, else `.kickflip/<name>`
export const scriptShownOf = (site, name, home = scriptHomeOf(site, name)) => (home === 'kickflip' ? path.join(scriptsDirOf(site), name) : `.kickflip/${name}`);

export const checkName = (name) => {
  if (!validScriptName(name)) throw new BoardError(`no script "${name}": a board's scripts are build, build-<target>, release and test`);
};
// board.mjs script show: the text of the board's kickflip-held script name.
export function readScript(site, name) {
  checkName(name);
  try { return fs.readFileSync(path.join(scriptsDirOf(site), name), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') throw new BoardError(`this board has no ${name} script in kickflip; write one with script set ${name} --file <file>`); throw e; }
}
// board.mjs script set: replaces the board's kickflip-held script name with text, written mode 0700 so
// buildScriptError passes it, which from then on overrides the repo's. A save replaces the file; the earlier text is in
// the board's audit alone, on the change's line (shared/setting-audit.mjs). → the file
export function writeScript(site, name, text) {
  checkName(name);
  if (typeof text !== 'string' || !text.trim()) throw new BoardError(`script set ${name} needs the script's text`);
  const dir = scriptsDirOf(site);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, name);
  const was = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
  const temp = path.join(dir, `.${name}.${process.pid}.tmp`);
  fs.writeFileSync(temp, text, { mode: 0o700 });
  fs.chmodSync(temp, 0o700);
  fs.renameSync(temp, file);
  recordSetting(boardAudit(site), `script ${name}`, was, text);
  return file;
}

// The output of the latest run of a task's build script, key <file>/<id>, or of main's, key main, which the hub writes
// (hub/try.mjs) and the task's build sheet shows. It is named by the whole key, as a thread's file is, so no two tasks
// share one.
/** @param {string} site @param {string} key */
export const buildLogFile = (site, key) => path.join(site, 'data', 'try', `${key.replace('/', '__')}.log`);

// What settings set build-target and script set print when the change rebuilds main, so a builder doesn't run the same
// script by hand beside the hub's build.
export const MAIN_BUILD_STARTED = "main's build started; log data/try/main.log";
// board.mjs script set's lines for the script name it saved to file: a save of the build script board.json's build_target
// names rebuilds main.
export function savedScriptLines(site, name, file) {
  const { build_target: target } = JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8'));
  if (scriptHomeOf(site, name) === 'repo') return [`saved ${file}`, `kickflip’s copy is off in Board Settings, so this board runs the repo’s .kickflip/${name}`];
  return [`saved ${file}`, `this board runs it over the repo’s .kickflip/${name}`, ...(name === buildNameOf(validBuildTarget(target) ? target : null) ? [MAIN_BUILD_STARTED] : [])];
}

// Board Settings' Delete: removes the board's kickflip-held script name, so the repo's runs again. repo lists the
// repo's scripts at main (listRepoScripts); a script the repo lacks is kept, since deleting it would leave the board
// without one.
export function deleteScript(site, name, repo) {
  checkName(name);
  if (!repo.includes(name)) throw new BoardError(`the repo's main has no .kickflip/${name}, so kickflip's ${name} stays: deleting it would leave the board without one`);
  const file = path.join(scriptsDirOf(site), name);
  let was;
  try { was = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') throw new BoardError(`this board has no ${name} script in kickflip`); throw e; }
  fs.unlinkSync(file);
  recordSetting(boardAudit(site), `script ${name}`, was, undefined);
}

// Board Settings' Scripts code boxes: build, each build-<target> in the site's scripts folder, sorted, release once the
// site holds it, and test. → [{name, text}], text '' for a build or test not written yet
export function kickflipScripts(site) {
  let names = [];
  try { names = fs.readdirSync(scriptsDirOf(site)).filter((name) => validScriptName(name) && name.startsWith('build-')).sort(compareAToZ); } catch {}
  const release = fs.existsSync(path.join(scriptsDirOf(site), 'release')) ? ['release'] : [];
  return ['build', ...names, ...release, 'test'].map((name) => {
    try { return { name, text: fs.readFileSync(path.join(scriptsDirOf(site), name), 'utf8') }; } catch (e) { if (e.code === 'ENOENT') return { name, text: '' }; throw e; }
  });
}

// The board's scripts in the repo: each executable build, build-<target>, release and test in `.kickflip/` of its tree at
// ref, sorted. run runs git as execFile does; git reads a local tree with no time limit
// (docs/adr/2026-11-13-2231-build-targets-wait-on-git.md). → [name], [] when the repo or ref can't be read
export async function listRepoScripts(repo, ref, { run = execFileAsync } = {}) {
  if (!repo) return [];
  let out;
  try { out = (await run('git', ['-C', repo, 'ls-tree', `${ref}:.kickflip`], { encoding: 'utf8' })).stdout; } catch { return []; }
  return out.split('\n').map((line) => /^100755 blob \S+\t(.+)$/.exec(line)?.[1]).filter(validScriptName).sort(compareAToZ);
}

// The text of each of names (listRepoScripts) in the repo's tree at ref. → {name: text}, without one git can't read
/** @returns {Promise<Record<string, string>>} */
export async function readRepoScripts(repo, ref, names, { run = execFileAsync } = {}) {
  const read = await Promise.all(names.map(async (name) => {
    try { return [[name, (await run('git', ['-C', repo, 'show', `${ref}:.kickflip/${name}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })).stdout]]; } catch { return []; }
  }));
  return Object.fromEntries(read.flat());
}

// The targets Board Settings offers from the repo: each executable `.kickflip/build-<target>` in its tree at ref,
// sorted. → [target], [] when the repo or ref can't be read
export async function listBuildTargets(repo, ref, options) {
  return (await listRepoScripts(repo, ref, options)).filter((name) => name.startsWith('build-')).map((name) => name.slice(6));
}

// The targets Board Settings offers from kickflip: each executable `build-<target>` in the site's scripts folder, sorted.
export function listKickflipTargets(site) {
  let names = [];
  try { names = fs.readdirSync(scriptsDirOf(site)); } catch {}
  return names.filter((name) => validScriptName(name) && name.startsWith('build-') && !buildScriptError(path.join(scriptsDirOf(site), name)))
    .map((name) => name.slice(6)).sort(compareAToZ);
}
