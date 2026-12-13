#!/usr/bin/env node
// A PreToolUse hook on Bash for a card's own build (agents.mjs runSettings), whose `Bash(git:*)` rule skips auto
// mode's check wherever git is aimed: it refuses git push, and git aimed outside the worktree, and records each refusal
// on its run's row as a denied action (denials.mjs recordDenial). Its arguments are the board's site folder, the card,
// the agent and the worktree; its stdin the hook's input
// (docs/adr/2026-12-12-2215-a-builders-push-and-git-outside-its-worktree-are-refused.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordDenial } from './denials.mjs';
import { gitCall, shellCommands } from '../shared/shell-commands.mjs';

const PUSH = 'A builder never pushes: the board pushes after land. Commit in your worktree and finish with `builder done`.';
const ONLY = 'A builder runs git only in its own worktree';

// The real path of p, through the symlinks of as much of it as exists.
function real(p) {
  try { return fs.realpathSync(p); } catch { return path.dirname(p) === p ? p : path.join(real(path.dirname(p)), path.basename(p)); }
}

// The folder a path word names from the folder `from`, or null when only the shell could tell.
function folder(from, word) {
  const home = os.homedir();
  const words = String(word ?? '')
    .replace(/^~(?=\/|$)/, home)
    .replace(/\$\{HOME\}|\$HOME\b/g, home)
    .replace(/\$\{PWD\}|\$PWD\b|\$\(pwd\)/g, from ?? '$PWD');
  if (/[$`]|^~/.test(words) || (from === null && !path.isAbsolute(words))) return null;
  return real(path.resolve(from ?? '/', words));
}

// Why the Bash command, run from cwd, is refused in the builder whose worktree this is. → the reason, or null.
export function refusalOf(command, cwd, worktree) {
  const root = real(worktree);
  const inside = (p) => p === root || p.startsWith(root + path.sep);
  let at = real(cwd);
  const outer = [];
  for (const { open, close, words, env } of shellCommands(command)) {
    if (open) outer.push(at);
    else if (close) at = outer.pop() ?? at;
    else if (words[0] === 'cd' || words[0] === 'pushd') {
      const to = words.slice(1).find((w) => w === '-' || !w.startsWith('-'));
      at = to === '-' ? null : folder(at, to ?? os.homedir());
    } else if (words[0] === 'git') {
      const { dirs, gitDir, workTree, sub } = gitCall(words);
      if (sub === 'push') return PUSH;
      const from = dirs.reduce(folder, at);
      const named = [gitDir, workTree, env.GIT_DIR, env.GIT_WORK_TREE].filter((w) => w !== undefined);
      for (const target of [from, ...named.map((w) => folder(from, w))]) {
        if (target === null) return `${ONLY}, and the guard can't tell where this git is aimed. Write the folder out as a plain path.`;
        if (!inside(target)) return `${ONLY}, and this git is aimed outside it, at ${target}. Run git in ${root}.`;
      }
    }
  }
  return null;
}

async function main(args) {
  const [site, key, agent, worktree] = args;
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw);
  const reason = input.tool_name === 'Bash' && refusalOf(String(input.tool_input?.command), input.cwd, worktree);
  if (!reason) return;
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  await recordDenial(site, key, agent, { ...input, reason }).catch(() => {});
}

if (process.argv[1] && real(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
