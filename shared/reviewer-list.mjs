// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
// The hub's reviewer list, ~/.claude/kickflip/reviewers.json {reviewers: [{id, name, slack_user, github, dm?}]}: each
// entry a person with a Slack member id and a GitHub login, independent of each other, at least one of them set ('' for
// none). dm is the DM channel a reviewer carried from before the hub posted through Claude's Slack connector. A board
// picks from it in board.json's reviewer_picks [id] (pickedReviewers), and every reader resolves its picks through the
// list as it reads, so an edit here reaches every board at once. A name is unique ignoring case: a board's Slack
// records key on it (board/slack-store.mjs). Every write holds the file's lock across its read and write.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { withFileLock } from '../hub/locks.mjs';
import { BoardError } from '../board/checks.mjs';
import { hubAudit } from './audit.mjs';
import { recordFile } from './setting-audit.mjs';

export const reviewerListFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'reviewers.json');

const fail = (message) => { throw new BoardError(message); };
/** @type {Record<string, [RegExp, string]>} */
const FIELDS = {
  name: [/^[^\n]{1,40}$/, 'a name of 1 to 40 characters on one line'],
  slack_user: [/^([UW][A-Z0-9]+)?$/, 'a Slack member ID starting with U or W'],
  github: [/^([A-Za-z0-9][A-Za-z0-9-]{0,38})?$/, 'a GitHub login'],
};
export const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// The list, [] when there is no file.
export function readReviewerList(home = os.homedir()) {
  try { return JSON.parse(fs.readFileSync(reviewerListFile(home), 'utf8')).reviewers; } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}

// The board's picks as reviewers {id, name, slack_user, dm, github}, in the list's order. cfg is its board.json.
export function pickedReviewers(cfg, list = readReviewerList()) {
  const picks = new Set(cfg.reviewer_picks || []);
  return list.filter((r) => picks.has(r.id)).map(({ id, name, slack_user, github, dm = '' }) => ({ id, name, slack_user, dm, github }));
}

// The entry word names: its id, its name ignoring case, its Slack member or its GitHub login. None is refused.
export const reviewerNamed = (list, word) => list.find((r) => r.id === word || sameName(r.name, word) || (word && (r.slack_user === word || r.github.toLowerCase() === word.toLowerCase())))
  || fail(`the hub's reviewers have no "${word}"; they are ${list.map((r) => r.name).join(', ') || 'none yet: add them in Hub settings › Reviewers'}`);

// An entry's fields, trimmed and checked, and its name against the others'.
function checked(fields, others) {
  const entry = {};
  for (const [key, [re, words]] of Object.entries(FIELDS)) {
    const value = typeof fields[key] === 'string' ? fields[key].trim() : '';
    if (!re.test(value)) fail(`${key} must be ${words}`);
    entry[key] = value;
  }
  if (!entry.slack_user && !entry.github) fail(`${entry.name} needs a Slack member ID or a GitHub login`);
  if (others.some((r) => sameName(r.name, entry.name))) fail(`the hub's reviewers already have ${entry.name}`);
  return entry;
}

// change(list) → {list, ...anything else to return}, under the file's lock. Each entry it moved gets its line in the
// hub's audit (setting-audit.mjs).
function writeList(change, home = os.homedir()) {
  const file = reviewerListFile(home);
  return withFileLock(file, () => {
    const was = readReviewerList(home);
    const { list, ...out } = change([...was]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ reviewers: list }, null, 2) + '\n');
    fs.renameSync(tmp, file);
    recordFile(hubAudit(home), 'reviewers.json', { reviewers: was }, { reviewers: list });
    return { list, ...out };
  });
}

const newId = () => `r${crypto.randomBytes(4).toString('hex')}`;
const byId = (list, id) => list.find((r) => r.id === id) || fail(`the hub has no reviewer ${id}`);

// → {list, entry}
export const addReviewer = (fields, home) => writeList((list) => {
  const entry = { id: newId(), ...checked(fields, list) };
  return { list: [...list, entry], entry };
}, home);

// Changes the entry's name, Slack member and GitHub login in place, keeping its id and dm. → {list, entry, before}
export const editReviewer = (id, fields, home) => writeList((list) => {
  const before = byId(list, id);
  const entry = { ...before, ...checked({ ...before, ...fields }, list.filter((r) => r !== before)) };
  return { list: list.map((r) => (r === before ? entry : r)), entry, before };
}, home);

// → {list, entry}, the entry removed
export const removeReviewer = (id, home) => writeList((list) => {
  const entry = byId(list, id);
  return { list: list.filter((r) => r !== entry), entry };
}, home);

// The list's entry for each of people [{name, slack_user, github, dm?}], a board's old reviewers: the entry of the same
// name, its blank Slack member, GitHub login or DM filled from the person, else a new entry. → their ids, in order
export const enlistReviewers = (people, home) => writeList((list) => {
  const ids = [];
  for (const person of people) {
    const at = list.findIndex((r) => sameName(r.name, person.name));
    const fill = (r) => Object.fromEntries(['slack_user', 'github', 'dm'].map((key) => [key, r[key] || person[key] || '']).filter(([key, value]) => key !== 'dm' || value));
    if (at >= 0) list[at] = { ...list[at], ...fill(list[at]) };
    else list.push({ id: newId(), name: person.name.trim(), ...fill({}) });
    ids.push(list[at >= 0 ? at : list.length - 1].id);
  }
  return { list, ids };
}, home);
