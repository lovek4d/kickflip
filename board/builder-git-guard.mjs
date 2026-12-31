#!/usr/bin/env node
// A PreToolUse hook on Bash for a card's own build (agents.mjs runSettings), whose `Bash(git:*)` rule skips auto
// mode's check wherever git is aimed: it refuses git push, and git aimed outside the worktree, and records each refusal
// on its run's row as a denied action (denials.mjs recordDenial). It also refuses a shell edit of a file in the worktree
// (builder-shell-writes.mjs), which it records nowhere: the builder redoes it with Edit or Write. Its arguments are the
// board's site folder, the card, the agent, the worktree and, for an agent whose edit tools aren't Edit and Write, their
// name (a Codex build's apply_patch, agents.mjs codexGuards); its stdin the hook's input
// (docs/adr/2026-12-12-2215-a-builders-push-and-git-outside-its-worktree-are-refused.md).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordDenial } from './denials.mjs';
import { writeRefusalOf } from './builder-shell-writes.mjs';
import { commandsAt, gitCall, pathOf, real } from '../shared/shell-commands.mjs';

const PUSH = 'A builder never pushes: the board pushes after land. Commit in your worktree and finish with `builder done`.';
const ONLY = 'A builder runs git only in its own worktree';

// Why the Bash command, run from cwd, is refused in the builder whose worktree this is. → the reason, or null.
export function refusalOf(command, cwd, worktree) {
  const root = real(worktree);
  const inside = (p) => p === root || p.startsWith(root + path.sep);
  for (const { at, words, env } of commandsAt(command, cwd)) {
    if (words[0] !== 'git') continue;
    const { dirs, gitDir, workTree, sub } = gitCall(words);
    if (sub === 'push') return PUSH;
    const from = dirs.reduce(pathOf, at);
    const named = [gitDir, workTree, env.GIT_DIR, env.GIT_WORK_TREE].filter((w) => w !== undefined);
    for (const target of [from, ...named.map((w) => pathOf(from, w))]) {
      if (target === null) return `${ONLY}, and the guard can't tell where this git is aimed. Write the folder out as a plain path.`;
      if (!inside(target)) return `${ONLY}, and this git is aimed outside it, at ${target}. Run git in ${root}.`;
    }
  }
  return null;
}

async function main(args) {
  const [site, key, agent, worktree, tools] = args;
  process.stdin.setEncoding('utf8');
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw);
  if (input.tool_name !== 'Bash') return;
  const command = String(input.tool_input?.command);
  const git = refusalOf(command, input.cwd, worktree);
  const reason = git ?? writeRefusalOf(command, input.cwd, worktree, tools);
  if (!reason) return;
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  if (git) await recordDenial(site, key, agent, { ...input, reason }).catch(() => {});
}

if (process.argv[1] && real(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
