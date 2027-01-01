// [The page records its jumps, slow taps and freezes](../docs/adr/2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md)
// The jumps, slow taps, freezes and stuck pages the app's pages record on the owner's devices (board/public/jank.js),
// one JSON line each in ~/.claude/kickflip/jank-<day>.jsonl, the local day the hub got it. They are kept for good, so no
// sweep names them. figures (board/figures.mjs) reports them.
import os from 'node:os';
import path from 'node:path';
import { appendDayLine, logParts } from '../shared/retention.mjs';

/** @typedef {{kind: 'jump' | 'tap' | 'freeze' | 'stuck', size: number, at: string, page: string, device: string, build: string, sheet?: string, [more: string]: any}} Jank */

export const jankFile = () => path.join(os.homedir(), '.claude', 'kickflip', 'jank.jsonl');

const oneOf = (...values) => (v) => values.includes(v);
const matching = (re) => (v) => typeof v === 'string' && re.test(v);
const size = (v) => Number.isInteger(v) && v >= 0;
const fault = oneOf('slid', 'view', 'page');
const faults = (v) => Array.isArray(v) && v.length <= 3 && v.every(fault);
const measured = oneOf('inner', 'client', 'view', 'offsetTop', 'pageTop', 'dvh', 'foot', 'screen', 'tallest');
const sizes = (v) => v?.constructor === Object && Object.entries(v).every(([name, px]) => measured(name) && Number.isInteger(px));
const version = matching(/^\d{1,3}([._]\d{1,3}){0,2}$/);
// Each field an event may hold and what it takes, so nothing else a page sends is kept. size is px for a jump or a
// stuck page, else ms.
// sheet is the top open sheet's id. moved is what jumped. keyboard, sheetMoving, unfocused and sinceTouch (ms) say what
// was going on. cause is the app's script behind a freeze. A stuck page's size is the px its worst fault is out by; why
// the faults seen on coming back, left those still there after the repair, woke the event that told of the return, os
// and safari the versions in the user agent, and before and after the page's sizes around the repair
// (board/public/shell.js).
const REQUIRED = {
  kind: oneOf('jump', 'tap', 'freeze', 'stuck'), size, at: (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v)),
  page: oneOf('board', 'hub', 'settings', 'frame'), device: oneOf('iPhone', 'iPad', 'Mac', 'Android', 'Windows', 'Linux', 'other'), build: matching(/^[\w.-]{1,64}$/),
};
const MORE = {
  sheet: matching(/^[A-Za-z]{1,40}$/), moved: oneOf('page', 'sheet', 'part'), keyboard: oneOf(true), sheetMoving: oneOf(true), unfocused: oneOf(true), sinceTouch: size,
  cause: (v) => matching(/^[\w-]{1,60}\.js$/)(v?.file) && typeof v.fn === 'string' && v.fn.length <= 100 && size(v.ms) && Object.keys(v).length === 3,
  why: faults, left: faults, woke: oneOf('visibilitychange', 'pageshow', 'focus'), os: version, safari: version, before: sizes, after: sizes,
};

// Keeps the events of list that hold every required field, each with the fields above that it has right.
export function keepJank(list, { now = new Date() } = {}) {
  if (!Array.isArray(list)) return;
  for (const event of list) {
    if (!Object.entries(REQUIRED).every(([name, takes]) => takes(event?.[name]))) continue;
    const kept = Object.entries({ ...REQUIRED, ...MORE }).filter(([name, takes]) => takes(event[name])).map(([name]) => [name, event[name]]);
    appendDayLine(jankFile(), Object.fromEntries(kept), { now });
  }
}

// Every event kept from local day since on, oldest first. An event came to the hub on its own day or later. A line a
// crash cut short is skipped.
/** @returns {Jank[]} */
export const readJank = (since) => logParts(jankFile(), null, { from: since })
  .flatMap((p) => p.lines.flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }));
