// `board.mjs brief`: what a fresh orchestrator session reads after its join, in place of a long session's memory
// (docs/adr/2026-11-17-2330-an-idle-orchestrator-restarts-fresh-once-its-prompt-cache-lapses.md). The open waits are
// left to the watcher's first wake, which prints them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitAsync } from './git.mjs';
import { LANES } from './domain.mjs';
import { awaitsCheck } from './land-records.mjs';
import { spoken } from '../shared/refs.mjs';

const DAY = 24 * 60 * 60_000;

// The checkout whose .git dir shares, for a git worktree, else dir; each its real path.
export async function mainCheckout(dir) {
  const own = await gitAsync(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  const main = own.ok && fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false })?.isFile() ? path.dirname(own.out) : dir;
  try { return fs.realpathSync(main); } catch { return main; }
}

// Claude Code's memory index for sessions in a repo: <home>/.claude/projects/<checkout, its main checkout's real path
// (mainCheckout), each character but a letter or digit a dash>/memory/MEMORY.md, as session-activity.mjs names a
// transcript's folder. Claude Code keeps one memory for a repo's checkout and all its worktrees, such as boards' base
// worktrees.
export function memoryFile(checkout, { home = os.homedir() } = {}) {
  return path.join(home, '.claude', 'projects', checkout.replace(/[^a-zA-Z0-9]/g, '-'), 'memory', 'MEMORY.md');
}

// A card in progress as the brief says it: its land's line, handed back (with calls to verify, or checked), else its
// builder's line.
function progressOf(c) {
  // Its card words the owner's stop to them, as "You stopped the build".
  if (c.land?.stopped_by || c.builder?.stoppedBy) return `the owner stopped its ${c.land?.stopped_by ? 'land' : 'build'}`;
  if (c.landLine) return spoken(c.landLine.words);
  if (awaitsCheck(c)) return c.waits?.[0]?.kind === 'calls' ? 'handed back with judgment calls to verify' : `handed back, checked: ${c.next || 'land it'}`;
  // A finished build nobody is to check, its task asked for Done, leaves the ask to speak.
  if (c.waitsOn === 'checking') return '';
  if (!c.builder) return spoken(c.next || `waits on ${c.waitsOn}`);
  return `${spoken(c.builder.words || c.builder.phase || 'building')}${c.builder.stopped ? ` (stopped: ${c.builder.stopped})` : c.builder.stale ? ' (stale)' : ''}`;
}

function blockOf(c) {
  if (!c.blocked) return null;
  if (c.blockedBy?.length) return `blocked by ${c.blockedBy.map((b) => b.ref).join(', ')}`;
  return c.blockedUntil ? `blocked until ${c.blockedUntil}` : 'blocked';
}

// Where open or Done card c stands, from its stored fields: its lane's line (a Todo or Done card's phase, its builder's
// in progress, its land's or Next in review), then its block, what it waits on the owner for and that nobody owes it
// anything. A line that only repeats the owner's action is left to it.
function statusOf(c) {
  const stands = c.lane === 'progress' ? progressOf(c)
    : c.lane === 'review' ? spoken(c.landLine?.words || c.next || c.phase || '')
      : c.phase;
  const action = c.action && spoken(c.action.label);
  return [stands !== action && stands, blockOf(c), action && `waits on the owner: ${action}`, c.leftIdle && 'owes nobody anything']
    .filter(Boolean).join('; ');
}

// cards: the board's built work cards, in its order; memory: {file, exists}. → the brief's lines
export function briefLines({ route, cards, memory, now }) {
  const since = now.getTime() - DAY;
  const row = (c) => `  ${c.ref} ${c.key} ${c.title}: ${statusOf(c)}`;
  const section = (heading, rows) => [heading, ...(rows.length ? rows.map(row) : ['  none'])];
  const done = cards.filter((c) => c.lane === 'done' && Date.parse(c.closedAt) >= since)
    .sort((a, b) => String(b.closedAt).localeCompare(String(a.closedAt)));
  return [
    `Board brief for /${route} at ${now.toISOString()}. The watcher's first wake prints the open waits.`,
    "The owner's words are in each task's thread: read it before writing there.",
    'A task that owes nobody anything has had no next step since you last wrote there: ask for Start or Done, ask a question or block it, or leave it.',
    ...Object.entries(LANES).filter(([lane]) => lane !== 'done').flatMap(([lane, name]) => section(`${name}:`, cards.filter((c) => c.lane === lane))),
    ...section('Done in the last 24 h, newest first:', done),
    `Memory: ${memory.file}${memory.exists ? '' : ' (none yet)'}`,
    'A written answer for the owner goes in the thread, never a local path; a visual is an HTML page that draws one (visual add <key> --file <page.html> --title <t>).',
    'Anything you needed and could not find here or on the board is a board gap: file it.',
  ];
}
