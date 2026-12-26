// [Every setting change is an audit line, kept for good](../docs/adr/2026-12-24-0951-every-setting-change-is-an-audit-line-kept-for-good.md)
// One audit line for each setting whose value moved: {at, call: 'setting', setting, old?, new?, actor}, old or new absent
// where the setting was or is unset, in the audit log of the board whose setting it is, else the hub's
// (shared/audit.mjs). The one place that saves each settings file records here what a save moved, by comparing the file
// before and after, so a key added later is covered with nothing to remember.
// - A key of secrets.json or the push key is only `change`: set, replaced or removed, never a value.
// - A script's line holds its whole text, and an audit log is readable by the owner's user alone.
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { actorNow } from '../board/actor.mjs';
import { boardAudit, hubAudit } from './audit.mjs';
import { appendDayLine, readDayLines } from './retention.mjs';

export const SETTING = 'setting';

// The settings files, by name. running: the keys that are the code's own running state, which get no line; every other
// key does. "schedules.due_at" is due_at in each entry of schedules. groups: the keys that hold several settings, each
// its own line, such as boardDefaults.auto_merge. prefix leads each setting's name.
/** @type {Record<string, {running?: string[], groups?: string[], prefix?: string}>} */
const FILES = {
  'settings.json': { running: ['tailscale', 'install'], groups: ['boardDefaults', 'overnight', 'notifications', 'thinking'] },
  'slack.json': { groups: ['pr_emoji'], prefix: 'slack.' },
  'reviewers.json': {},
  'board.json': { running: ['home', 'schedules.due_at', 'schedules.last', 'schedules.fired_at', 'schedules.skipped'] },
  'scripts-home.json': { running: ['back_on', 'to_repo'], prefix: 'scripts.' },
};
// The fields of a site's manifest entry that are its settings; the rest is the hub's running state.
const SITE_SETTINGS = ['description', 'icon', 'color', 'hub', 'branch', 'watch', 'filter'];

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const hasIds = (v) => Array.isArray(v) && v.length > 0 && v.every((e) => isObject(e) && typeof e.id === 'string');
const omit = (value, drop) => Object.fromEntries(Object.entries(value).filter(([k]) => !drop(k)));
// Empty text and an empty list read as unset.
const held = (v) => (v === null || v === '' || (Array.isArray(v) && !v.length) ? undefined : v);

// file's value as {name: value} for each setting in it: a list whose entries have ids, such as rules, is one per entry.
function settingsIn(file, value) {
  const { running = [], groups = [], prefix = '' } = FILES[file];
  return new Map(Object.entries(omit(value, (k) => running.includes(k))).flatMap(([key, v]) => {
    const name = prefix + key;
    if (groups.includes(key) && isObject(v)) return Object.entries(v).map(([k, inner]) => [`${name}.${k}`, inner]);
    if (hasIds(v)) return v.map((entry) => [`${name}.${entry.id}`, omit(entry, (k) => running.includes(`${key}.${k}`))]);
    return [[name, v]];
  }));
}

function append(log, line) {
  const now = new Date();
  appendDayLine(log, { at: now.toISOString(), call: SETTING, ...line, actor: actorNow() }, { now, mode: 0o600 });
}

// One setting's line in log, none when its value didn't move. extra: what else the line says, such as a Board default's
// boards.
export function recordSetting(log, setting, before, after, extra = {}) {
  const [old, next] = [held(before), held(after)];
  if (!isDeepStrictEqual(old, next)) append(log, { setting, old, new: next, ...extra });
}

// A line in log for each setting that moved in file, a name in FILES, from before to after.
export function recordFile(log, file, before, after, extra) {
  const [was, now] = [settingsIn(file, before), settingsIn(file, after)];
  for (const setting of new Set([...was.keys(), ...now.keys()])) recordSetting(log, setting, was.get(setting), now.get(setting), extra);
}

// The site whose settings file holds, or null for any other file.
const siteOf = (file) => ({ 'board.json': path.dirname(file), 'scripts-home.json': path.dirname(path.dirname(file)) })[path.basename(file)] ?? null;
// A save of any of a board's JSON files (board/files.mjs editJSON): its lines when the file holds settings.
export function recordBoardFile(file, before, after) {
  const site = siteOf(file);
  if (site) recordFile(boardAudit(site), path.basename(file), before, after);
}

// A save of the hub's manifest (hub/boards.mjs writeManifest): a line for each setting that moved on a site in both.
// logOf(site) → the site's audit log, or null for a page, whose lines are the hub's and name its route.
export function recordManifest(before, after, logOf) {
  for (const [route, site] of Object.entries(after.sites || {})) {
    const was = before.sites?.[route];
    if (!was) continue;
    const log = logOf(site);
    for (const key of SITE_SETTINGS) recordSetting(log ?? hubAudit(), log ? key : `/${route} ${key}`, was[key], site[key]);
  }
}

// A key's line: before and after are the key, undefined with none, and only which of the three happened is kept.
/** @param {string} setting @param {string | undefined} before @param {string | undefined} after @param {{home?: string, workspace?: string}} [options] */
export function recordKey(setting, before, after, { home = os.homedir(), ...extra } = {}) {
  if (before !== after) append(hubAudit(home), { setting, change: !before ? 'set' : after ? 'replaced' : 'removed', ...extra });
}

// Every setting line of log, oldest first, however old.
export const readSettingLines = (log) => readDayLines(log, { days: null }).filter((e) => e.call === SETTING);
