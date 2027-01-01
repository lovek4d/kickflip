// A board's one session permission, Run release script
// (docs/adr/2027-01-01-1410-run-release-script-is-the-one-session-permission.md): an allow rule for the release script
// the board runs, which the hub writes into the board folder's .claude/settings.local.json, which Claude Code reads for
// sessions in that folder alone. The hub keeps every other key and rule there, and switching it off removes only its
// rule. It can't be turned on while the board has no release script
// (docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md): kickflip holds none for its repo and
// the repo's HEAD has no .kickflip/release. The rule names the release script the board runs
// (docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md). The board's
// data/permission-refusals.json {boardCli: {command, at}} keeps the latest refused board CLI call (recordRefusal).
import fs from 'node:fs/promises';
import path from 'node:path';
import { BoardError } from './checks.mjs';
import { editJSON } from './files.mjs';
import { boardTimes, savedSettings } from './page-changes.mjs';
import { hasReleaseScript, releaseShownOf } from './release.mjs';
import { boardAudit } from '../shared/audit.mjs';
import { recordSetting } from '../shared/setting-audit.mjs';

// folder: the board's repo, its session's folder (hub/board-repo.mjs boardRepo's repo).
export function settingsFile(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new BoardError('This board has no repo folder recorded, so it has no settings.local.json to write. Set its repo first.');
  return path.join(folder, '.claude', 'settings.local.json');
}
const refusalsFile = (site) => path.join(site, 'data', 'permission-refusals.json');

// The settings file's value, {} when there is none. It is the owner's file, so one that isn't a JSON object is refused.
async function readSettings(file) {
  let text;
  try { text = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw new BoardError(`${file} isn’t a JSON object, so the hub leaves it as it is. Fix it by hand first.`);
}
// change(settings) → the allow list file is to have, saved when it differs from the one it has.
export async function changeAllow(file, change) {
  const settings = await readSettings(file);
  if (JSON.stringify(change(settings)) === JSON.stringify(allowOf(settings))) return;
  await editJSON(file, async (now) => {
    // editJSON would start a broken file over; this refuses it.
    await readSettings(file);
    now.permissions = { ...now.permissions, allow: change(now) };
  });
}

const allowOf = (settings) => (Array.isArray(settings.permissions?.allow) ? settings.permissions.allow : []);
// The rule for the board in site, which names its release script.
const ruleOf = (site) => `Bash(${releaseShownOf(site)} *)`;

// → whether Run release script is on
export async function runsRelease(folder, site) {
  return allowOf(await readSettings(settingsFile(folder))).includes(ruleOf(site));
}

// Turns Run release script on or off in the folder's settings.local.json; a box that moved gets its line in the board's
// audit.
export async function setRunRelease(folder, site, on) {
  if (typeof on !== 'boolean') throw new BoardError('Send {on} true or false.');
  const file = settingsFile(folder);
  const rule = ruleOf(site);
  const why = on ? await unavailable(folder, site) : null;
  // The box in the file the change was last made from, which is the one saved over.
  let was = on;
  await changeAllow(file, (settings) => {
    if (settings.permissions !== undefined && (typeof settings.permissions !== 'object' || Array.isArray(settings.permissions) || settings.permissions === null)) throw new BoardError(`${file}’s permissions isn’t an object, so the hub leaves it as it is. Fix it by hand first.`);
    if (why) throw new BoardError(`${why}, so Run release script stays off.`);
    const allow = allowOf(settings);
    was = allow.includes(rule);
    return !on ? allow.filter((r) => r !== rule) : was ? allow : [...allow, rule];
  });
  recordSetting(boardAudit(site), 'permission runRelease', was, on);
  await savedSettings(boardTimes(site), ['api/run-release']);
}

// Once the release script the board in site runs moved from was, as releaseShownOf named it, by a save, a Delete or the
// move to its repo's folder, an on box stays on: its rule now names the one that runs. folder is the folder the board
// works in, none for a board with none recorded, which has no box.
export async function followReleaseHome(folder, site, was) {
  if (!folder) return;
  const old = `Bash(${was} *)`;
  await changeAllow(settingsFile(folder), (settings) => allowOf(settings).map((r) => (r === old ? ruleOf(site) : r)));
}

// Whether a Bash command is a run of the board's release script, which the rule allows.
export const runsReleaseScript = (command, site) => typeof command === 'string' && command.trim().startsWith(`${releaseShownOf(site)} `);

// A PermissionDenied hook's input from the board's session: auto mode refused a Bash command. The release script while
// the box is on is named runRelease, which the hub logs; the box shows none. A refused call of the board CLI, in any of
// its forms and inside a compound command too, is recorded as boardCli, which kickflip doctor reports
// (docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md). → runRelease, boardCli or null
export async function recordRefusal(folder, site, input, now = new Date()) {
  if (input?.tool_name !== 'Bash') return null;
  const command = input.tool_input?.command;
  if (runsReleaseScript(command, site) && await runsRelease(folder, site)) return 'runRelease';
  if (!boardCliCall(command)) return null;
  await editJSON(refusalsFile(site), (refusals) => { refusals.boardCli = { command, at: now.toISOString() }; });
  return 'boardCli';
}
const boardCliCall = (command) => typeof command === 'string' && /(?:^|[\s;&|(])(?:kickflip board --site|node \S*board\.mjs)\s/.test(command);

// Why Run release script can't be turned on for the board in site, whose repo is folder, or null.
const unavailable = async (folder, site) => (await hasReleaseScript(folder, 'HEAD', site) ? null : `No ${releaseShownOf(site)} in this repo, and none in kickflip`);

// GET and POST /api/run-release's answer: the box, the rule it writes, and why it can't be turned on.
export async function runReleaseView(folder, site) {
  return { on: await runsRelease(folder, site), rule: ruleOf(site), unavailable: await unavailable(folder, site) };
}
