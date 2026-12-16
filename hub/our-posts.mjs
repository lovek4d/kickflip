// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
// kickflip posts as the owner on Linear, Slack and GitHub and reads each place back, so every reader asks here whether a
// post is ours before it takes it as the owner's (or anyone's) word. Each post is noted where it goes out, at one spot
// per place: the Linear client's postComment (tickets/linear.mjs), before it posts, and the Slack poll's recordSends
// (slack-poll.mjs), after.
// GitHub notes nothing: each post Claude writes there carries CLAUDE_MARK in its body, written as the owner.
// ~/.claude/kickflip/our-posts.json {linear: {<comment id>: at}, slack: {<message ts>: at}}, written under its lock by
// any process; an entry stays KEEP_DAYS, dropped by age rather than once read, since several listeners read one post.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { withFileLock } from './locks.mjs';
import { isSignedOff } from './slack.mjs';
import { keepBadBytes } from '../shared/keep-bad.mjs';

// The hidden marker that ends every GitHub post Claude writes.
export const CLAUDE_MARK = '<!-- claude-bridge -->';
export const KEEP_DAYS = 30;
const PLACES = ['linear', 'slack'];
const fileOf = () => path.join(os.homedir(), '.claude', 'kickflip', 'our-posts.json');
function readJSON(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return fallback; }
  try { return JSON.parse(text); } catch { keepBadBytes(file, text); return fallback; }
}
function saveJSON(file, value) {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

// Notes id, a post on place (linear or slack), and drops each entry older than KEEP_DAYS.
export function noteOurs(place, id, now = new Date()) {
  if (!PLACES.includes(place)) throw new Error(`our posts are noted on ${PLACES.join(' or ')}, not ${place}`);
  const horizon = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString();
  return withFileLock(fileOf(), () => {
    const all = readJSON(fileOf(), {});
    for (const p of PLACES) all[p] = Object.fromEntries(Object.entries(all[p] || {}).filter(([, at]) => at > horizon));
    all[place][id] = now.toISOString();
    saveJSON(fileOf(), all);
  });
}

// Whether a post read back on place is one of ours. id: a Linear comment's id or a Slack message's ts; text: its words;
// mine: whether its author is the account we post as. Linear goes by the noted id. Slack by the noted ts, else, for a
// post made before it was noted, the owner's own message signed off (slack.mjs isSignedOff). GitHub by the owner's
// own post carrying CLAUDE_MARK.
/** @param {{ place: string, id?: string, text?: string, mine?: boolean }} post */
export function isOurs({ place, id = undefined, text = '', mine = false }) {
  if (place === 'github') return mine && String(text).includes(CLAUDE_MARK);
  if (!PLACES.includes(place)) throw new Error(`no record of our posts on ${place}`);
  if (id !== undefined && Object.hasOwn(readJSON(fileOf(), {})[place] || {}, id)) return true;
  return place === 'slack' && mine && isSignedOff(text);
}
