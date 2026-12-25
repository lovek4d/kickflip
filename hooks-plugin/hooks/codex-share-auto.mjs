#!/usr/bin/env node
// SessionStart and UserPromptSubmit: every session runs as the hub setting (docs/adr/2026-11-01-2355-the-hubs-codex-share-is-the-only-codex-setting.md),
// stated each prompt, off included, so a change replaces what an earlier turn was told. A board's orchestrator is told at
// each start of its context, a compaction included, and then only when the line changes.
// It also marks an orchestrator's compaction for its watcher, which says the words the context lost again
// (docs/adr/2026-12-25-0242-the-standing-words-print-once-while-a-context-lasts.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexStatus, effectiveCodexShare } from '../../shared/codex.mjs';

process.stdout.on('error', () => {});

function codexLine() {
  let stored;
  try { stored = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'kickflip', 'settings.json'), 'utf8')).codexShare; } catch {}
  const codexShare = effectiveCodexShare(stored, codexStatus());
  const pick = 'Before each build, run `board.mjs builder pick <key>`: it prints codex or claude (with its model) and why, from this setting and the pause line; start the kind it picks, as builder start refuses the other (--kind build takes the pick).';
  if (codexShare === 'auto') return `The hub's Codex setting is auto: run as codex-share auto. ${pick} When Codex reports it is out of usage, Opus builders take over until it resets.`;
  if (codexShare === 'always') return `The hub's Codex setting is always on: run as codex-share on. ${pick} When Codex reports it is out of usage, pause that work until the usage-reset probe answers.`;
  return "The hub's Codex setting is off: Claude builds and reviews, whatever an earlier turn said. Before each build, run `board.mjs builder pick <key>`; builder start refuses any other kind.";
}

// The boards the session of the hook's input orchestrates.
async function boardsOf(session) {
  if (typeof session !== 'string' || !session) return [];
  const { listBoards } = await import('../../hub/boards.mjs');
  return listBoards().filter((b) => b.owner?.session === session);
}

// Whether the session was told line since its context began, by the file on each of its boards that keeps what it was.
function toldBefore(boards, session, line) {
  const files = boards.map((b) => path.join(b.dir, 'data', `.codex-told-${session}`));
  const told = files.length > 0 && files.every((f) => { try { return fs.readFileSync(f, 'utf8') === line; } catch { return false; } });
  if (!told) for (const f of files) fs.writeFileSync(f, line);
  return told;
}

try {
  const line = codexLine();
  let input = {};
  let boards = [];
  let told = false;
  // An orchestrator that can't be told from another session hears the line, as every session does.
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8'));
    boards = await boardsOf(input.session_id);
    told = toldBefore(boards, input.session_id, line);
  } catch {}
  if (!told || input.hook_event_name !== 'UserPromptSubmit') console.log(line);
  if (boards.length && input.hook_event_name === 'SessionStart' && input.source === 'compact') {
    const { markCompacted } = await import('../../bin/standing-words.mjs');
    for (const b of boards) {
      markCompacted(b.dir, input.session_id);
      console.log(`Your context was compacted: /${b.route}'s rules, settings and next steps print whole again on its next wake; board.mjs --site ${b.route} standing prints the rules and settings now.`);
    }
  }
} catch { /* Errors are silent and never fail the session. */ }
process.exitCode = 0;
