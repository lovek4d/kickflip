#!/usr/bin/env node
// A PreToolUse hook on Bash that refuses `git push` and broad kills (pkill, killall, kill of a process group) in a
// builder session, one whose cwd is inside ~/.claude/kickflip/worktrees. The board's own PR push runs inside node, not
// through this tool, so it isn't blocked. `git add` in every form passes: builders commit in their worktrees
// (docs/adr/2026-11-14-0720-a-builder-guard-refuses-push-and-broad-kills.md). Every Codex agent the board launches runs
// it too, as a Codex hook (board/agents.mjs codexGuards,
// docs/adr/2026-12-14-1757-a-codex-build-runs-claudes-guards-as-codex-hooks.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitCall, shellCommands } from '../../shared/shell-commands.mjs';

const WORKTREES = path.join(os.homedir(), '.claude', 'kickflip', 'worktrees') + path.sep;

function refusal({ words }) {
  if (!words) return null;
  const [name, ...args] = words;
  if (name === 'pkill' || name === 'killall') return `${name} can hit other cards' runs`;
  if (name === 'kill' && args.some((a, i) => a === '0' || a === '--' || (i > 0 && /^-\d+$/.test(a)))) return 'a kill of a process group can hit other cards\' runs';
  if (name === 'git' && gitCall(words).sub === 'push') return 'git push';
  return null;
}

process.stdout.on('error', () => {});
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (input.hook_event_name === 'PreToolUse' && input.tool_name === 'Bash' && (input.cwd + path.sep).startsWith(WORKTREES)) {
    const what = shellCommands(String(input.tool_input?.command)).map(refusal).find(Boolean);
    if (what) console.log(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: 'deny',
      permissionDecisionReason: what === 'git push'
        ? 'A builder never pushes: the board pushes after land. Commit in your worktree and finish with `builder done`.'
        : `A builder session refuses ${what}. Stop one process by its pid, or the board's own stop commands.`,
    } }));
  }
} catch {}
process.exitCode = 0;
