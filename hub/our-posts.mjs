// [One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)
// kickflip posts as the owner on Linear, Slack and GitHub and reads each place back. The functions that read a place ask
// here whether each entry is ours and return it with the answer, as ours: true or false: the Linear client's issueComments
// and ticketNews (tickets/linear.mjs), the PR reads and the issue feed (pr-report.mjs), and the Slack poll
// (slack-poll.mjs). Every other reader takes that field.
// Each post is noted where it goes out: by the Linear client, a comment and a created issue before it goes, and an edit
// under its history entry's key once Linear answers; and by the Slack poll's recordSends, once the call answers with the
// message's ts and before its record.
// GitHub's posts are not noted: each one Claude writes carries CLAUDE_MARK in its body, written as the owner. An issue's
// assign, close or reopen has no body, so the GitHub ticket source (tickets/tickets.mjs) notes its timeline event's id
// once GitHub answers.
// ~/.claude/kickflip/our-posts.json {linear: {<a comment's id, an issue's id or an edit's key>: at}, slack: {<message
// ts>: at}, github: {<a timeline event's id>: at}}, written under its lock by any process; an entry stays KEEP_DAYS,
// dropped by age rather than once read, since several listeners read one post.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { withFileLock } from './locks.mjs';
import { keepBadBytes } from '../shared/keep-bad.mjs';
import { failedRead, sureRead } from '../shared/sure-read.mjs';

// The hidden marker that ends every GitHub post Claude writes.
export const CLAUDE_MARK = '<!-- claude-bridge -->';
export const KEEP_DAYS = 30;
const PLACES = ['linear', 'slack', 'github'];
const fileOf = () => path.join(os.homedir(), '.claude', 'kickflip', 'our-posts.json');
function readJSON(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { failedRead(file, e); return fallback; }
  try { return JSON.parse(text); } catch { keepBadBytes(file, text); return fallback; }
}
function saveJSON(file, value) {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

// Notes id, a post on place (one of PLACES), and drops each entry older than KEEP_DAYS.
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

// Whether a post read back on place is one of ours, for the function that reads the place. Linear and Slack go by the
// noted id alone; the signature is words for people and decides nothing. GitHub goes by the owner's own post (mine)
// carrying CLAUDE_MARK in its text, and an issue's timeline event by its noted id.
/** @param {{ place: string, id?: string, text?: string, mine?: boolean }} post */
export function isOurs({ place, id = undefined, text = '', mine = false }) {
  if (place === 'github' && mine && String(text).includes(CLAUDE_MARK)) return true;
  if (!PLACES.includes(place)) throw new Error(`no record of our posts on ${place}`);
  // Taken for another's, a post of ours would come back as a message to answer, so an unread record stops the reader.
  return id !== undefined && Object.hasOwn(sureRead("which posts are ours isn't known", () => readJSON(fileOf(), {}))[place] || {}, id);
}
