// The hub's settings file, ~/.claude/kickflip/settings.json, and its per-key accessors. Every writer goes through
// update(), which holds hub/locks.mjs withFileLock across the read and the write, so two processes changing different keys
// at once, such as Pause hub and a hub rules edit, both survive. Hub Web Push settings (notifications, the nightly time)
// are in hub/push.mjs and write through update() too.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withFileLock } from '../hub/locks.mjs';
import { CODEX_SHARE_VALUES, codexStatus, effectiveCodexShare } from './codex.mjs';
import { hubAudit } from './audit.mjs';
import { recordFile } from './setting-audit.mjs';
import { failedRead } from './sure-read.mjs';

export const settingsFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'settings.json');

// The whole file, or {} when it is missing or unreadable.
export function read(home = os.homedir()) {
  try {
    const value = JSON.parse(fs.readFileSync(settingsFile(home), 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (e) { failedRead(settingsFile(home), e); return {}; }
}

const write = (change, home, extra) => {
  const file = settingsFile(home);
  const was = read(home);
  const next = change(structuredClone(was));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
  fs.renameSync(tmp, file);
  recordFile(hubAudit(home), 'settings.json', was, next, extra);
  return next;
};

// change(current) → the whole next file, built from the file as it is on disk under the lock; a throw writes nothing.
// Each setting it moved gets its line in the hub's audit (setting-audit.mjs), with extra on it. names: the settings the
// change saves, each as its change on a page names it after /_hub/settings/, recorded as changed now, moved or not: an
// older change may still be on its way from a page (board/page-changes.mjs). → the file written.
export async function update(change, home = os.homedir(), extra = {}, names = []) {
  const next = await withFileLock(settingsFile(home), () => write(change, home, extra));
  if (names.length) {
    // Loaded here, as page-changes.mjs's imports lead back to this file.
    const { hubTimes, savedSettings } = await import('../board/page-changes.mjs');
    await savedSettings(hubTimes(home), names.map((name) => `/_hub/settings/${name}`));
  }
  return next;
}

// What a new install's settings.json starts with, where that differs from the built-ins below
// ([A new install's settings are written once](../docs/adr/2026-12-22-0712-a-new-installs-settings-are-written-once.md)).
export const STARTING_SETTINGS = Object.freeze({
  buildersNormalPriority: true,
  testsNormalPriority: true,
  keep_awake: true,
  boardDefaults: Object.freeze({ pull_issues: 'assigned' }),
  codexShare: 'off',
});

// For a host's first init. A value settings.json already holds stays.
export const writeStartingSettings = (home = os.homedir()) => update((file) => ({
  ...STARTING_SETTINGS, ...file, boardDefaults: { ...STARTING_SETTINGS.boardDefaults, ...file.boardDefaults },
}), home);

// status: a codex.mjs codexStatus. → the Codex setting in effect, codex.mjs effectiveCodexShare.
export const readCodexShare = (status = codexStatus(), home = os.homedir()) => effectiveCodexShare(read(home).codexShare, status);

// Throws {status: 400} for a value that isn't a choice, and {status: 409} with the fix while Codex isn't usable.
export async function setCodexShare(value, status = codexStatus(), home = os.homedir()) {
  if (!CODEX_SHARE_VALUES.includes(value)) throw Object.assign(new Error('codex-share takes off or on'), { status: 400 });
  if (!status.usable) throw Object.assign(new Error(`${status.words} Run ${status.fix}, then choose again.`), { status: 409 });
  await update((file) => ({ ...file, codexShare: value }), home, {}, ['codex']);
  return value;
}

// Auto update (docs/adr/2026-11-13-2345-a-checkbox-under-the-hubs-version-turns-auto-update-off.md): off only when settings.json
// says autoUpdate: false; unset is on.
export const readAutoUpdate = (home = os.homedir()) => read(home).autoUpdate !== false;

export async function setAutoUpdate(on, home = os.homedir()) {
  await update(({ autoUpdate: _, ...rest }) => (on ? rest : { ...rest, autoUpdate: false }), home, {}, ['auto-update']);
}

// Install choice (docs/adr/2026-11-30-1200-init-asks-fork-or-base-and-records-the-choice.md): `fork` or `base`, what kickflip init
// recorded; null before any choice.
const INSTALL_CHOICES = ['fork', 'base'];
export const readInstall = (home = os.homedir()) => {
  const { install } = read(home);
  return INSTALL_CHOICES.includes(install) ? install : null;
};

export async function setInstall(value, home = os.homedir()) {
  if (!INSTALL_CHOICES.includes(value)) throw Object.assign(new Error('install takes fork or base'), { status: 400 });
  await update((file) => ({ ...file, install: value }), home);
}

// docs/adr/2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md
// Hub settings' Priority: whether agents (the Builders names; board/agents.mjs launchAgent) and builds and test suites,
// with all else that takes the host's turn (the Tests names; board/turn-line.mjs turnArgv), run at normal priority.
// Each is Background unless settings.json says true.
const normalPriority = (key, route) => ({
  read: (home = os.homedir()) => read(home)[key] === true,
  // value: background or normal. Throws {status: 400} for another. → whether it is normal
  async set(value, home = os.homedir()) {
    if (value !== 'background' && value !== 'normal') throw Object.assign(new Error(`${route} takes background or normal`), { status: 400 });
    const normal = value === 'normal';
    await update((file) => ({ ...file, [key]: normal }), home, {}, [route]);
    return normal;
  },
});
export const { read: readBuildersNormalPriority, set: setBuildersNormalPriority } = normalPriority('buildersNormalPriority', 'builders-normal-priority');
export const { read: readTestsNormalPriority, set: setTestsNormalPriority } = normalPriority('testsNormalPriority', 'tests-normal-priority');

const validCount = (value) => Number.isInteger(value) && value >= 1 && value <= 99;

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
  await update((file) => ({ ...file, tasksInProgress: n }), home, {}, ['tasks-in-progress']);
  return n;
}

// docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
// Maximum parallel builds: the web card builds up at once across every board on the host (hub/try.mjs), 1 to 99,
// MAX_SERVES unless settings.json says otherwise, under its key serves. A Build past it is refused.
export const MAX_SERVES = 10;
export const readServes = (home = os.homedir()) => {
  const stored = read(home).serves;
  return validCount(stored) ? stored : MAX_SERVES;
};
// Throws {status: 400} for a value that isn't a whole number from 1 to 99.
export async function setServes(value, home = os.homedir()) {
  const n = /^\d+$/.test(String(value)) ? Number(value) : value;
  if (!validCount(n)) throw Object.assign(new Error('serves takes a whole number from 1 to 99'), { status: 400 });
  await update((file) => ({ ...file, serves: n }), home, {}, ['serves']);
  return n;
}

// [How long a session can be and still resume is a hub setting](../docs/adr/2026-12-30-1905-how-long-a-session-can-be-and-still-resume-is-a-hub-setting.md)
// Resume agents up to: the context, in thousands of tokens, past which a cold session isn't resumed (board/headless.mjs
// resumeChoice), 50 to 500 in steps of 25. CONTEXT_CAP, in tokens, unless settings.json says otherwise.
export const CONTEXT_CAP = 150_000;
const validResumeUpTo = (value) => Number.isInteger(value) && value >= 50 && value <= 500 && value % 25 === 0;
export const readResumeUpTo = (home = os.homedir()) => {
  const stored = read(home).resumeUpTo;
  return validResumeUpTo(stored) ? stored : CONTEXT_CAP / 1000;
};
// Throws {status: 400} for a value out of those.
export async function setResumeUpTo(value, home = os.homedir()) {
  const n = /^\d+$/.test(String(value)) ? Number(value) : value;
  if (!validResumeUpTo(n)) throw Object.assign(new Error('resume-up-to takes 50 to 500 in steps of 25'), { status: 400 });
  await update((file) => ({ ...file, resumeUpTo: n }), home, {}, ['resume-up-to']);
  return n;
}

// The Capacity section's numbers, as hub/views.mjs hubView takes them.
export const readCapacity = (home = os.homedir()) => ({ tasksInProgress: readTasksInProgress(home), serves: readServes(home), resumeUpTo: readResumeUpTo(home) });

// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
// Hub settings' Board defaults: Auto merge, Close, Auto start, Pull in issues and Mirror Linear issues,
// settings.json's boardDefaults keyed as board.json keys them. A board takes each unless its board.json sets that key
// (board/settings.mjs settingsOf). A key unset here reads its built-in: pull_issues off
// (docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md), linear_mirror off
// ([A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md)),
// the rest off.
export const BOARD_DEFAULT_BUILT_INS = {auto_merge: false, auto_close: false, auto_start: false, pull_issues: 'off', linear_mirror: false };
export const BOARD_DEFAULT_KEYS = Object.keys(BOARD_DEFAULT_BUILT_INS);
// [The Autonomous switches are one permissions seam](../docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md):
// the Board defaults in Hub settings' Autonomous section, each the board.json key that lets the board act on its own,
// by the action board/autonomous.mjs allowed() names. Only the owner's tap on a settings page changes one.
export const AUTONOMOUS = {merge: 'auto_merge', close: 'auto_close', start: 'auto_start' };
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
// key or value. extra goes on its audit line: the boards that take it (board/settings.mjs saveBoardDefault). → the value
// saved
export async function setBoardDefault(key, value, home = os.homedir(), extra = {}) {
  if (!BOARD_DEFAULT_KEYS.includes(key)) throw Object.assign(new Error(`no board default "${key}"`), { status: 400 });
  const words = BOARD_DEFAULT_CHOICES[key];
  const saved = words ? (words.includes(value) ? value : null)
    : value === true || value === 'on' ? true : value === false || value === 'off' ? false : null;
  if (saved === null) throw Object.assign(new Error(`${key.replace(/_/g, '-')} takes ${words ? `${words.slice(0, -1).join(', ')} or ${words.at(-1)}` : 'on or off'}`), { status: 400 });
  await update((file) => ({ ...file, boardDefaults: { ...file.boardDefaults, [key]: saved } }), home, extra, [key.replace(/_/g, '-')]);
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
  await update((file) => ({ ...file, claudeModel: value }), home, {}, ['claude-model']);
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
  await update((file) => ({ ...file, orchestratorModel: value }), home, {}, ['orchestrator-model']);
  return value;
}

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
// Hub settings' Agents: the model of every agent that plans or reads (board/agent-kinds.mjs plans). A missing or unknown
// stored value is auto.
export const readAgentModel = (home = os.homedir()) => {
  const stored = read(home).agentModel;
  return CLAUDE_MODEL_VALUES.includes(stored) ? stored : 'auto';
};
// Throws {status: 400} for a value that isn't a choice.
export async function setAgentModel(value, home = os.homedir()) {
  if (!CLAUDE_MODEL_VALUES.includes(value)) throw Object.assign(new Error('agent-model takes opus, auto or sonnet'), { status: 400 });
  await update((file) => ({ ...file, agentModel: value }), home, {}, ['agent-model']);
  return value;
}
// The model setting (readAgentModel's) gives an agent whose brief names the model named, or none: a fixed one always, and
// Auto the brief's, else Sonnet.
/** @param {string} setting @param {string} [named] */
export const agentModelFor = (setting, named) => (setting === 'auto' ? named ?? 'sonnet' : setting);
// agentModelFor the setting as it is now.
/** @param {string} [named] */
export const agentModel = (named) => agentModelFor(readAgentModel(), named);

// Hub settings' thinking levels, one for each model of each kind of run, Claude Code's own --effort. settings.json's
// thinking keeps each picked one under <runs>.<model>. One not there is DEFAULT_LEVEL: no level is passed, and Claude
// Code decides.
export const DEFAULT_LEVEL = 'default';
export const THINKING_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const THINKING_RUNS = ['builders', 'agents', 'orchestrators'];
export const THINKING_MODELS = ['opus', 'sonnet'];
// runs: one of THINKING_RUNS; model: the one the run got. → its level, or DEFAULT_LEVEL
export const readThinking = (runs, model, home = os.homedir()) => {
  const stored = read(home).thinking?.[`${runs}.${model}`];
  return THINKING_LEVELS.includes(stored) ? stored : DEFAULT_LEVEL;
};
// Throws {status: 400} for a value that isn't a level or DEFAULT_LEVEL.
export async function setThinking(runs, model, value, home = os.homedir()) {
  if (value !== DEFAULT_LEVEL && !THINKING_LEVELS.includes(value)) throw Object.assign(new Error(`${runs}-${model}-thinking takes ${THINKING_LEVELS.join(', ')} or ${DEFAULT_LEVEL}`), { status: 400 });
  await update((file) => {
    const { [`${runs}.${model}`]: _, ...others } = file.thinking ?? {};
    return { ...file, thinking: value === DEFAULT_LEVEL ? others : { ...others, [`${runs}.${model}`]: value } };
  }, home, {}, [`${runs}-${model}-thinking`]);
  return value;
}
// The flags that give a claude launch level, none for DEFAULT_LEVEL.
/** @param {string} [level] */
export const effortArgs = (level = DEFAULT_LEVEL) => (level === DEFAULT_LEVEL ? [] : ['--effort', level]);

// {<runs>: {<model>: levelOf(runs, model)}}
const eachLevel = (levelOf) => Object.fromEntries(THINKING_RUNS.map((runs) => [runs, Object.fromEntries(THINKING_MODELS.map((model) => [model, levelOf(runs, model)]))]));
export const DEFAULT_THINKING = eachLevel(() => DEFAULT_LEVEL);
// Every model and level, as hub/views.mjs hubView takes them: thinking is eachLevel's.
export const readModels = (home = os.homedir()) => ({
  claudeModel: readClaudeModel(home), agentModel: readAgentModel(home), orchestratorModel: readOrchestratorModel(home),
  thinking: eachLevel((runs, model) => readThinking(runs, model, home)),
});
