// A board's session permissions (docs/adr/2026-11-03-1921-board-settings-grant-a-boards-session-permissions.md): a fixed
// list of switches, each one allow rule that the hub writes into the board folder's .claude/settings.local.json, which
// Claude Code reads for sessions in that folder alone. The hub keeps every other key and rule there, and switching one
// off removes only its own rule. The board's data/permission-refusals.json {boardCli: {command, at}}
// keeps the latest refused board CLI call (recordRefusal). A switch that needs a release script
// (docs/adr/2026-11-16-0200-a-repos-kickflip-release-replaces-lands-tag-release.md) can't be turned on while the board
// has none: kickflip holds none for its repo and the repo's HEAD has no .kickflip/release; that switch's rule names the
// release script the board runs (docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md).
import fs from 'node:fs/promises';
import path from 'node:path';
import { BoardError } from './checks.mjs';
import { editJSON } from './files.mjs';
import { boardTimes, savedSettings } from './page-changes.mjs';
import { hasReleaseScript, releaseShownOf } from './release.mjs';
import { boardAudit } from '../shared/audit.mjs';
import { recordSetting } from '../shared/setting-audit.mjs';

export const PERMISSIONS = [
  { id: 'runRelease', name: 'Run release script', allows: 'Runs the board’s release script ship after main as a release task lands, and lets the session run the script.', rule: 'Bash(.kickflip/release *)', needsReleaseScript: true },
  { id: 'draftPr', name: 'Open draft PRs', allows: 'Lets the session open a PR as a draft.', rule: 'Bash(gh pr create --draft *)' },
  { id: 'approvePr', name: 'Approve PRs', allows: 'Lets the session review a PR with gh: approve, request changes or comment. It reviews only PRs the owner names on the board.', rule: 'Bash(gh pr review *)' },
  { id: 'updatePrBranch', name: 'Update PR branches from base', allows: 'Lets the session run gh pr update-branch on a task’s open PR that is red from a failure the current base doesn’t have, or whose base moved past a fix it needs; the session merges the base in and never passes --rebase.', rule: 'Bash(gh pr update-branch *)' },
];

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
async function changeAllow(file, change) {
  const settings = await readSettings(file);
  if (JSON.stringify(change(settings)) === JSON.stringify(allowOf(settings))) return;
  await editJSON(file, async (now) => {
    // editJSON would start a broken file over; this refuses it.
    await readSettings(file);
    now.permissions = { ...now.permissions, allow: change(now) };
  });
}

const allowOf = (settings) => (Array.isArray(settings.permissions?.allow) ? settings.permissions.allow : []);
// The rule a switch writes for the board in site: Run release script's names the board's release script.
const ruleOf = (permission, site) => (permission.needsReleaseScript ? `Bash(${releaseShownOf(site)} *)` : permission.rule);

// → {<id>: boolean}
export async function readPermissions(folder, site) {
  const allow = allowOf(await readSettings(settingsFile(folder)));
  return Object.fromEntries(PERMISSIONS.map((p) => [p.id, allow.includes(ruleOf(p, site))]));
}

// Turns one switch on or off in the folder's settings.local.json; a switch that moved gets its line in the board's audit.
// → readPermissions's answer after the write
export async function setPermission(folder, site, id, on) {
  const permission = PERMISSIONS.find((p) => p.id === id);
  if (!permission || typeof on !== 'boolean') throw new BoardError(`Send {id, on} with id one of ${PERMISSIONS.map((p) => p.id).join(', ')} and on true or false.`);
  const file = settingsFile(folder);
  const rule = ruleOf(permission, site);
  const why = on ? await unavailable(folder, site, permission) : null;
  // The switch in the file the change was last made from, which is the one saved over.
  let was = on;
  await changeAllow(file, (settings) => {
    if (settings.permissions !== undefined && (typeof settings.permissions !== 'object' || Array.isArray(settings.permissions) || settings.permissions === null)) throw new BoardError(`${file}’s permissions isn’t an object, so the hub leaves it as it is. Fix it by hand first.`);
    if (why) throw new BoardError(`${why}, so ${permission.name} stays off.`);
    const allow = allowOf(settings);
    was = allow.includes(rule);
    return !on ? allow.filter((r) => r !== rule) : allow.includes(rule) ? allow : [...allow, rule];
  });
  recordSetting(boardAudit(site), `permission ${id}`, was, on);
  await savedSettings(boardTimes(site), [`api/permissions ${id}`]);
  return readPermissions(folder, site);
}

// Once the release script the board in site runs moved from was, as releaseShownOf named it, by a save, a Delete or the
// move to its repo's folder, an on Run release script switch stays on: its rule now names the one that runs. folder is the
// folder the board works in, none for a board with none recorded, which has no switches.
export async function followReleaseHome(folder, site, was) {
  if (!folder) return;
  const old = `Bash(${was} *)`;
  const rule = ruleOf(PERMISSIONS.find((p) => p.needsReleaseScript), site);
  await changeAllow(settingsFile(folder), (settings) => allowOf(settings).map((r) => (r === old ? rule : r)));
}

// The switch whose rule allows a Bash command, as Claude Code matches it: `*` stands for any run of characters.
export function permissionFor(command, site) {
  if (typeof command !== 'string') return null;
  return PERMISSIONS.find((p) => {
    const pattern = /^Bash\((.*)\)$/.exec(ruleOf(p, site))[1];
    return new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(command.trim());
  }) || null;
}

// A PermissionDenied hook's input from the board's session: auto mode refused a Bash command. One a switch allows while
// it is on names that switch, which the hub logs; no switch shows it. A refused call of the board CLI, in any of its forms and inside a compound command too,
// is recorded as boardCli, which kickflip doctor reports
// (docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md). → the switch's id or boardCli, or null
export async function recordRefusal(folder, site, input, now = new Date()) {
  if (input?.tool_name !== 'Bash') return null;
  const command = input.tool_input?.command;
  const permission = permissionFor(command, site);
  if (permission && (await readPermissions(folder, site))[permission.id]) return permission.id;
  if (!boardCliCall(command)) return null;
  await editJSON(refusalsFile(site), (refusals) => { refusals.boardCli = { command, at: now.toISOString() }; });
  return 'boardCli';
}
const boardCliCall = (command) => typeof command === 'string' && /(?:^|[\s;&|(])(?:kickflip board --site|node \S*board\.mjs)\s/.test(command);

// Why permission can't be turned on for the board in site, whose repo is folder, or null.
const unavailable = async (folder, site, permission) => {
  if (!permission.needsReleaseScript || await hasReleaseScript(folder, 'HEAD', site)) return null;
  return `No ${releaseShownOf(site)} in this repo, and none in kickflip`;
};

// GET and POST /api/permissions's answer: each switch with its state and unavailable, why it can't be turned on. One
// that can't be turned on is listed only while it is on, so a board with no release script sees no word of one.
export async function permissionsView(folder, site) {
  const on = await readPermissions(folder, site);
  const switches = await Promise.all(PERMISSIONS.map(async ({ needsReleaseScript, ...p }) => ({ ...p, rule: ruleOf({ needsReleaseScript, rule: p.rule }, site), on: on[p.id], unavailable: await unavailable(folder, site, { needsReleaseScript }) })));
  return { file: settingsFile(folder), permissions: switches.filter((p) => p.on || !p.unavailable) };
}
