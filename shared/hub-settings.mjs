// The hub's settings file, ~/.claude/kickflip/settings.json, and its per-key accessors. Every writer goes through
// update(), which holds hub/locks.mjs withFileLock across the read and the write, so two processes changing different keys
// at once, such as a board's pause and a hub rules edit, both survive. Hub Web Push settings (notifications, the nightly time)
// are in hub/push.mjs and write through update() too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withFileLock, withFileLockSync } from '../hub/locks.mjs';
import { CODEX_SHARE_VALUES, codexStatus, effectiveCodexShare } from './codex.mjs';

export const settingsFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'settings.json');

// The whole file, or {} when it is missing or unreadable.
export function read(home = os.homedir()) {
  try {
    const value = JSON.parse(fs.readFileSync(settingsFile(home), 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

const write = (change, home) => {
  const file = settingsFile(home);
  const next = change(read(home));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return next;
};

// change(current) → the whole next file, built from the file as it is on disk under the lock; a throw writes nothing.
// → the file written.
export const update = (change, home = os.homedir()) => withFileLock(settingsFile(home), () => write(change, home));

// update for the one caller that can't await (tailscale.mjs repickDaemon): the same lock, held by blocking the thread.
export const updateSync = (change, home = os.homedir()) => withFileLockSync(settingsFile(home), () => write(change, home));

// status: a codex.mjs codexStatus. → the Codex setting in effect, codex.mjs effectiveCodexShare.
export const readCodexShare = (status = codexStatus(), home = os.homedir()) => effectiveCodexShare(read(home).codexShare, status);

// Throws {status: 400} for a value that isn't a choice, and {status: 409} with the fix while Codex isn't usable.
export async function setCodexShare(value, status = codexStatus(), home = os.homedir()) {
  if (!CODEX_SHARE_VALUES.includes(value)) throw Object.assign(new Error('codex-share takes auto, always, or off'), { status: 400 });
  if (!status.usable) throw Object.assign(new Error(`${status.words} Run ${status.fix}, then choose again.`), { status: 409 });
  await update((file) => ({ ...file, codexShare: value }), home);
  return value;
}

// Auto update (docs/adr/2026-11-13-2345-a-checkbox-under-the-hubs-version-turns-auto-update-off.md): off only when settings.json
// says autoUpdate: false; unset is on.
export const readAutoUpdate = (home = os.homedir()) => read(home).autoUpdate !== false;

export async function setAutoUpdate(on, home = os.homedir()) {
  await update(({ autoUpdate: _, ...rest }) => (on ? rest : { ...rest, autoUpdate: false }), home);
}

// docs/adr/2026-12-05-1700-the-idle-push-is-one-hub-setting-on-by-default.md
// Hub settings' Notifications › Idle notification, which every board's server reads (board/server.mjs checkIdle): off
// only when settings.json says idleNotification: false; unset is on.
export const readIdleNotification = (home = os.homedir()) => read(home).idleNotification !== false;

export async function setIdleNotification(on, home = os.homedir()) {
  await update(({ idleNotification: _, ...rest }) => (on ? rest : { ...rest, idleNotification: false }), home);
}

// Install choice (docs/adr/2026-11-30-1200-init-asks-fork-or-base-and-records-the-choice.md): `fork` or `base`, what kickflip init
// recorded; null before any choice.
const INSTALL_CHOICES = ['fork', 'base'];
export const readInstall = (home = os.homedir()) => {
  const { install } = read(home);
  return INSTALL_CHOICES.includes(install) ? install : null;
};

// Synchronous (updateSync), so the choice is on disk before the init that --fork runs next reads it; waits out a held lock
// and throws once the lock times out.
export function setInstall(value, home = os.homedir()) {
  if (!INSTALL_CHOICES.includes(value)) throw Object.assign(new Error('install takes fork or base'), { status: 400 });
  updateSync((file) => ({ ...file, install: value }), home);
}

// docs/adr/2026-11-16-0700-land-test-runs-take-turns-on-the-host.md,
// docs/adr/2026-12-04-0120-the-land-tests-setting-is-how-many-land-runs-share-half-the-cores.md
// Land test runs at once on the host: the hub's one number, 1 to 99, MAX_LAND_TESTS unless settings.json says otherwise.
export const MAX_LAND_TESTS = 1;
const validCount = (value) => Number.isInteger(value) && value >= 1 && value <= 99;
export const readLandTests = (home = os.homedir()) => {
  const stored = read(home).landTests;
  return validCount(stored) ? stored : MAX_LAND_TESTS;
};
// Throws {status: 400} for a value that isn't a whole number from 1 to 99.
export async function setLandTests(value, home = os.homedir()) {
  const n = /^\d+$/.test(String(value)) ? Number(value) : value;
  if (!validCount(n)) throw Object.assign(new Error('land-tests takes a whole number from 1 to 99'), { status: 400 });
  await update((file) => ({ ...file, landTests: n }), home);
  return n;
}

// docs/adr/2026-12-04-1930-hub-settings-set-the-test-time-limit-and-test-script-priority.md
// Test time limit: the minutes a land's test run goes with no test finishing, or a board's test script runs at all,
// before it is cut off (board/test-runs.mjs nodeTests, scriptTests), 5 to 240 in steps of 5, TEST_MINUTES unless
// settings.json says otherwise. A board's own test minutes take its test script's place
// ([A board sets its own test script limits](../docs/adr/2026-12-13-1400-a-board-sets-its-own-test-script-limits.md)).
export const TEST_MINUTES = 15;
export const validMinutes = (value) => Number.isInteger(value) && value >= 5 && value <= 240 && value % 5 === 0;
export const readTestMinutes = (home = os.homedir()) => {
  const stored = read(home).testMinutes;
  return validMinutes(stored) ? stored : TEST_MINUTES;
};
// Saves value under key. Throws {status: 400}, naming the setting, for a value validMinutes refuses. → the minutes saved
async function setMinutes(key, name, value, home) {
  const n = /^\d+$/.test(String(value)) ? Number(value) : value;
  if (!validMinutes(n)) throw Object.assign(new Error(`${name} takes 5 to 240 minutes, in steps of 5`), { status: 400 });
  await update((file) => ({ ...file, [key]: n }), home);
  return n;
}
// Throws {status: 400} for a value that isn't one.
export const setTestMinutes = (value, home = os.homedir()) => setMinutes('testMinutes', 'test-minutes', value, home);

// docs/adr/2026-12-05-1603-the-minutes-before-the-idle-and-stalled-pushes-are-one-hub-setting.md
// Hub settings' Notifications › Push after N minutes: how long a board stays idle, or a card waits on the orchestrator,
// before its push (board/domain.mjs idleStep, stalledStep), 5 to 240 in steps of 5, PUSH_MINUTES unless settings.json
// says otherwise.
export const PUSH_MINUTES = 15;
export const readPushMinutes = (home = os.homedir()) => {
  const stored = read(home).pushMinutes;
  return validMinutes(stored) ? stored : PUSH_MINUTES;
};
// Throws {status: 400} for a value that isn't one.
export const setPushMinutes = (value, home = os.homedir()) => setMinutes('pushMinutes', 'push-minutes', value, home);

// docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
// Hub settings' Priority: whether builders (board/agents.mjs launchAgent) and test suites (board/test-runs.mjs nodeTests,
// scriptTests) run at normal priority (board/background.mjs). Each is Background unless settings.json says true.
const normalPriority = (key, route) => ({
  read: (home = os.homedir()) => read(home)[key] === true,
  // value: background or normal. Throws {status: 400} for another. → whether it is normal
  async set(value, home = os.homedir()) {
    if (value !== 'background' && value !== 'normal') throw Object.assign(new Error(`${route} takes background or normal`), { status: 400 });
    const normal = value === 'normal';
    await update((file) => ({ ...file, [key]: normal }), home);
    return normal;
  },
});
export const { read: readBuildersNormalPriority, set: setBuildersNormalPriority } = normalPriority('buildersNormalPriority', 'builders-normal-priority');
export const { read: readTestsNormalPriority, set: setTestsNormalPriority } = normalPriority('testsNormalPriority', 'tests-normal-priority');

// docs/adr/2026-11-19-0602-one-hub-wide-build-cap-boards-take-turns.md
// Maximum tasks in progress: the cards In Progress at once across every board on the host, 1 to 99,
// MAX_TASKS_IN_PROGRESS unless settings.json says otherwise. Boards take turns at it (board/build-turns.mjs).
export const MAX_TASKS_IN_PROGRESS = 5;
export const readTasksInProgress = (home = os.homedir()) => {
  const stored = read(home).tasksInProgress;
  return validCount(stored) ? stored : MAX_TASKS_IN_PROGRESS;
};
// Throws {status: 400} for a value that isn't a whole number from 1 to 99.
export async function setTasksInProgress(value, home = os.homedir()) {
  const n = /^\d+$/.test(String(value)) ? Number(value) : value;
  if (!validCount(n)) throw Object.assign(new Error('tasks-in-progress takes a whole number from 1 to 99'), { status: 400 });
  await update((file) => ({ ...file, tasksInProgress: n }), home);
  return n;
}

// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
// Maximum parallel serves: the card serves up at once across every board on the host (hub/try.mjs), 1 to 99,
// MAX_SERVES unless settings.json says otherwise. Boards take turns at it (shared/turns.mjs).
export const MAX_SERVES = 10;
export const readServes = (home = os.homedir()) => {
  const stored = read(home).serves;
  return validCount(stored) ? stored : MAX_SERVES;
};
// Throws {status: 400} for a value that isn't a whole number from 1 to 99.
export async function setServes(value, home = os.homedir()) {
  const n = /^\d+$/.test(String(value)) ? Number(value) : value;
  if (!validCount(n)) throw Object.assign(new Error('serves takes a whole number from 1 to 99'), { status: 400 });
  await update((file) => ({ ...file, serves: n }), home);
  return n;
}

// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
// Hub settings' Board defaults: Auto serve, Auto review, Auto-merge, Automatically stage split
// tickets, Close, Auto implement, Pull in issues and Mirror Linear issues, settings.json's boardDefaults keyed as board.json keys them. A board
// takes each unless its board.json sets that key (board/settings.mjs settingsOf). A key unset here reads its built-in:
// stage_splits on (docs/adr/2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md), pull_issues off
// (docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md), linear_mirror off
// ([A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md)),
// the rest off.
export const BOARD_DEFAULT_BUILT_INS = { auto_build: false, auto_review: false, auto_merge: false, stage_splits: true, auto_close: false, auto_implement: false, pull_issues: 'off', linear_mirror: false };
export const BOARD_DEFAULT_KEYS = Object.keys(BOARD_DEFAULT_BUILT_INS);
// [The Autonomous switches are one permissions seam](../docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md):
// the Board defaults in Hub settings' Autonomous section, each the board.json key that lets the board act on its own,
// by the action board/autonomous.mjs allowed() names. Only the owner's tap on a settings page changes one.
export const AUTONOMOUS = { serve: 'auto_build', review: 'auto_review', merge: 'auto_merge', 'stage-splits': 'stage_splits', close: 'auto_close', implement: 'auto_implement' };
export const AUTONOMOUS_KEYS = Object.values(AUTONOMOUS);
// The Board defaults that take a word rather than on or off: each one's words.
export const BOARD_DEFAULT_CHOICES = { pull_issues: ['off', 'assigned', 'all'] };
// Whether value is one key can hold.
export const boardDefaultValue = (key, value) => (BOARD_DEFAULT_CHOICES[key] ? BOARD_DEFAULT_CHOICES[key].includes(value) : typeof value === 'boolean');
export const readBoardDefaults = (home = os.homedir()) => {
  const stored = read(home).boardDefaults;
  return Object.fromEntries(BOARD_DEFAULT_KEYS.map((k) => [k, boardDefaultValue(k, stored?.[k]) ? stored[k] : BOARD_DEFAULT_BUILT_INS[k]]));
};
// value: on, off, or a boolean; one of its words for a key in BOARD_DEFAULT_CHOICES. Throws {status: 400} for another
// key or value. → the value saved
export async function setBoardDefault(key, value, home = os.homedir()) {
  if (!BOARD_DEFAULT_KEYS.includes(key)) throw Object.assign(new Error(`no board default "${key}"`), { status: 400 });
  const words = BOARD_DEFAULT_CHOICES[key];
  const saved = words ? (words.includes(value) ? value : null)
    : value === true || value === 'on' ? true : value === false || value === 'off' ? false : null;
  if (saved === null) throw Object.assign(new Error(`${key.replace(/_/g, '-')} takes ${words ? `${words.slice(0, -1).join(', ')} or ${words.at(-1)}` : 'on or off'}`), { status: 400 });
  await update((file) => ({ ...file, boardDefaults: { ...file.boardDefaults, [key]: saved } }), home);
  return saved;
}

// Which Claude model builds a card that Claude builds (docs/adr/2026-11-03-1526-usage-picks-opus-auto-or-sonnet-for-claude-builders.md),
// Hub settings' Builders: opus or sonnet forces it, auto leaves it to the card (usage-gate.mjs builderPick), on every
// board. A missing or unknown stored value is auto.
const CLAUDE_MODEL_VALUES = ['opus', 'auto', 'sonnet'];
export const readClaudeModel = (home = os.homedir()) => {
  const stored = read(home).claudeModel;
  return CLAUDE_MODEL_VALUES.includes(stored) ? stored : 'auto';
};

// Throws {status: 400} for a value that isn't a choice.
export async function setClaudeModel(value, home = os.homedir()) {
  if (!CLAUDE_MODEL_VALUES.includes(value)) throw Object.assign(new Error('claude-model takes opus, auto or sonnet'), { status: 400 });
  await update((file) => ({ ...file, claudeModel: value }), home);
  return value;
}

// Hub settings' Orchestrators: the model every board's own session runs on (hub/sessions.mjs startArgv). Auto has no say here. A missing or unknown stored value is opus.
const ORCHESTRATOR_MODEL_VALUES = ['opus', 'sonnet'];
export const readOrchestratorModel = (home = os.homedir()) => {
  const stored = read(home).orchestratorModel;
  return ORCHESTRATOR_MODEL_VALUES.includes(stored) ? stored : 'opus';
};
// Throws {status: 400} for a value that isn't a choice.
export async function setOrchestratorModel(value, home = os.homedir()) {
  if (!ORCHESTRATOR_MODEL_VALUES.includes(value)) throw Object.assign(new Error('orchestrator-model takes opus or sonnet'), { status: 400 });
  await update((file) => ({ ...file, orchestratorModel: value }), home);
  return value;
}
