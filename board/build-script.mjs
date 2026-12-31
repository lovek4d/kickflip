import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { compareAToZ } from '../shared/a-to-z.mjs';
import { boardAudit } from '../shared/audit.mjs';
import { recordSetting } from '../shared/setting-audit.mjs';
import { samePath } from '../hub/boards.mjs';
import { boardsSharing, scriptsDirAt } from '../hub/repo-scripts.mjs';
import { BoardError } from './checks.mjs';
import { editJSON, editText, readJSON } from './files.mjs';
import { boardTimes, savedSettings } from './page-changes.mjs';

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

// Where each of a board's scripts lives (docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md):
// kickflip's copy once it holds one, one for every board on the repo, its cards and main, which overrides the repo's; else
// each run's worktree or checkout's .kickflip/<name>. A run with no board (board.mjs land or test without --site) runs the
// repo's. kickflip's copies are in the repo's scripts folder (hub/repo-scripts.mjs)
// ([Boards on one repo share the scripts kickflip holds](../docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md));
// a board with no repo on record keeps them in its own <site>/scripts/.
export const scriptsDirOf = (site) => scriptsDirAt(site) ?? path.join(site, 'scripts');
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
// → how the board's messages name the script name it runs: kickflip's file, else `.kickflip/<name>`
export const scriptShownOf = (site, name) => (scriptHomeOf(site, name) === 'kickflip' ? path.join(scriptsDirOf(site), name) : `.kickflip/${name}`);

export const checkName = (name) => {
  if (!validScriptName(name)) throw new BoardError(`no script "${name}": a board's scripts are build, build-<target>, release and test`);
};
// board.mjs script show: the text of kickflip's copy of script name.
export function readScript(site, name) {
  checkName(name);
  try { return fs.readFileSync(path.join(scriptsDirOf(site), name), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') throw new BoardError(`this board has no ${name} script in kickflip; write one with script set ${name} --file <file>`); throw e; }
}
// [An export carries each file's time, and the import sets it](../docs/adr/2026-12-30-2200-an-export-carries-each-files-time.md)
// saved.json beside kickflip's copies, {saved: {<script>: when it was last saved}} (stored.d.ts ScriptTimesFile), which
// Board Settings says of a script. One with no stored time, such as one written by hand, has its file's date.
const scriptTimesFile = (site) => path.join(scriptsDirOf(site), 'saved.json');
// When kickflip's copy of each script of names was last saved. → {<script>: ISO time}
/** @param {string} site @param {string[]} names @returns {Promise<Record<string, string>>} */
export async function scriptTimes(site, names) {
  const saved = (/** @type {import('./stored.d.ts').ScriptTimesFile} */ (await readJSON(scriptTimesFile(site), {}))).saved ?? {};
  return Object.fromEntries(names.map((name) => [name, saved[name] ?? fs.statSync(path.join(scriptsDirOf(site), name)).mtime.toISOString()]));
}

// board.mjs script set: replaces kickflip's copy of script name with text, for every board on the repo, written mode 0700
// so buildScriptError passes it, which from then on overrides the repo's. A save replaces the file; the earlier text is in
// the audit of the board that saved it alone, on the change's line (shared/setting-audit.mjs). → the file
export async function writeScript(site, name, text) {
  checkName(name);
  if (typeof text !== 'string' || !text.trim()) throw new BoardError(`script set ${name} needs the script's text`);
  const file = path.join(scriptsDirOf(site), name);
  // Before the edit's lock makes the folder, open to others.
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  let was;
  await editText(file, (now) => { was = now ?? undefined; return text; }, { mode: 0o700 });
  await editJSON(scriptTimesFile(site), (file) => { file.saved = { ...file.saved, [name]: new Date().toISOString() }; }, { told: false });
  recordSetting(boardAudit(site), `script ${name}`, was, text);
  await scriptSaved(site, name);
  return file;
}

// A save or a Delete of kickflip's script name, recorded on each board that shares it under both changes Board Settings
// sends for a script's text (page-changes.mjs).
async function scriptSaved(site, name) {
  const boards = new Set([site, ...boardsSharing(site).map((board) => board.dir)]);
  for (const dir of boards) await savedSettings(boardTimes(dir), [`api/scripts ${name} text`, `api/scripts ${name} delete`]);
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
  const others = boardsSharing(site).filter((board) => !samePath(board.dir, site)).map((board) => `/${board.route}`);
  const shared = others.length ? [`every board on the repo shares it: ${others.join(', ')} too`] : [];
  if (scriptHomeOf(site, name) === 'repo') return [`saved ${file}`, `kickflip’s copy is off in Board Settings, so this board runs the repo’s .kickflip/${name}`, ...shared];
  return [`saved ${file}`, `this board runs it over the repo’s .kickflip/${name}`, ...shared, ...(name === buildNameOf(validBuildTarget(target) ? target : null) ? [MAIN_BUILD_STARTED] : [])];
}

// Board Settings' Delete: removes kickflip's copy of script name, so the repo's runs again on every board on it. repo
// lists the repo's scripts at this board's main (listRepoScripts); a script main lacks is kept, since deleting it would
// leave the board without one.
export async function deleteScript(site, name, repo) {
  checkName(name);
  if (!repo.includes(name)) throw new BoardError(`the repo's main has no .kickflip/${name}, so kickflip's ${name} stays: deleting it would leave the board without one`);
  let was;
  await editText(path.join(scriptsDirOf(site), name), (now) => {
    if (now === null) throw new BoardError(`this board has no ${name} script in kickflip`);
    was = now;
    return null;
  });
  await editJSON(scriptTimesFile(site), (file) => { delete file.saved?.[name]; }, { told: false });
  recordSetting(boardAudit(site), `script ${name}`, was, undefined);
  await scriptSaved(site, name);
}

// The scripts in dir, a scripts folder, sorted: a save's lock there and a copy the move kept (scripts-to-repo.mjs) are none.
export function scriptsHeldIn(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return entries.filter((entry) => entry.isFile() && validScriptName(entry.name)).map((entry) => entry.name).sort(compareAToZ);
}

// Board Settings' Scripts code boxes: build, each build-<target> kickflip holds, sorted, release once it holds one, and
// test. → [{name, text}], text '' for a build or test not written yet
export function kickflipScripts(site) {
  const dir = scriptsDirOf(site);
  const held = scriptsHeldIn(dir);
  return ['build', ...held.filter((name) => name.startsWith('build-')), ...held.filter((name) => name === 'release'), 'test']
    .map((name) => ({ name, text: held.includes(name) ? fs.readFileSync(path.join(dir, name), 'utf8') : '' }));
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

// The build targets kickflip holds in dir, a scripts folder: each executable `build-<target>`, sorted.
export const targetsHeldIn = (dir) => scriptsHeldIn(dir).filter((name) => name.startsWith('build-') && !buildScriptError(path.join(dir, name))).map((name) => name.slice(6));
// The targets Board Settings offers from kickflip.
export const listKickflipTargets = (site) => targetsHeldIn(scriptsDirOf(site));
