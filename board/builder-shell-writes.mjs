// What the worktree guard (builder-git-guard.mjs) refuses of a Bash line that writes a file, so a builder changes files
// with Edit and Write, which its allow rules cover, and auto mode's check never sees a shell edit
// (docs/adr/2026-12-13-1340-a-builder-edits-with-edit-and-write-and-the-guard-refuses-shell-writes.md).
import path from 'node:path';
import { commandsAt, pathOf, real, SHELLS } from '../shared/shell-commands.mjs';

// tools names the agent's own edit tools: Edit or Write for Claude, apply_patch for Codex (agents.mjs codexGuards).
const editReason =(tools = 'Edit or Write') => `Change files only with ${tools}, which your worktree allows, and redo this step with ${tools}: the shell changes no file and writes no heredoc, echo or printf into one. A command's output may still go to a file outside the worktree, such as a log.`;

const PYTHON_WRITES = /\.write_(text|bytes)\s*\(|\bshutil\.(copy\w*|move)\s*\(|\bos\.(rename|renames|replace)\s*\(|\bopen\s*\((?:[^\n()]|\([^\n()]*\))*?,\s*(?:mode\s*=\s*)?['"](?:[rbt]*[wax][rbt+]*|r[bt]?\+[bt]?)['"]|\.open\s*\(\s*(?:mode\s*=\s*)?['"][wax]/;
const NODE_WRITES = /\b(?:writeFile|appendFile|copyFile|rename)(?:Sync)?\s*\(|\b(?:createWriteStream|cpSync)\s*\(/;
// The interpreters whose inline script is read: the flags that carry it, those that take a value of their own, and what
// in a script writes a file.
const PYTHON = { inline: /^-c$/, valued: new Set(['-W', '-X']), module: '-m', writes: PYTHON_WRITES };
const NODE = { inline: /^(-e|-p|-pe|--eval|--print)$/, valued: new Set(['-r', '--require', '--import', '--input-type']), module: null, writes: NODE_WRITES };

// The script a command runs from its own line: the flag's text, or what a heredoc or herestring feeds it when it names no
// script file. → the text, or null.
function scriptOf(args, { inline, valued, module }, bodies) {
  for (let i = 0; i < args.length; i++) {
    if (inline.test(args[i])) return args[i + 1] ?? '';
    if (args[i] === module) return null;
    if (args[i] === '-') break;
    if (!args[i].startsWith('-')) return null;
    if (valued.has(args[i])) i++;
  }
  return bodies.join('\n');
}

// The arguments that are no flag nor the value of one of `valued`.
const operands = (args, valued = new Set()) => args.filter((a, i) => !a.startsWith('-') && !valued.has(args[i - 1]));

// Whether the command's own arguments change a file, one inside the worktree when `inside` could say where.
function writes({ words: [name, ...args], xargs, fed, bodies }, inside) {
  if (name === 'sd') return !args.some((a) => a === '-p' || a === '--preview') && (xargs || operands(args, new Set(['-f', '--flags', '-n', '--max-replacements'])).length > 2);
  if (name === 'sed') return args.some((a) => /^-[nErsz]*i|^--in-place/.test(a));
  if (name === 'perl') return args.some((a) => /^-[pnlaswe0-9]*i/.test(a));
  if (name === 'patch') return !args.includes('--dry-run');
  if (name === 'tee') return operands(args).some((file) => (fed && !file.startsWith('/dev/')) || inside(file));
  if (name === 'cp' || name === 'mv' || name === 'install') {
    const named = args.findIndex((a) => a === '-t' || a === '--target-directory');
    const files = operands(args, new Set(['-t', '--target-directory', '-m', '-o', '-g']));
    const to = named >= 0 ? args[named + 1] : args.find((a) => a.startsWith('--target-directory='))?.split('=')[1] ?? (files.length > 1 ? files.at(-1) : undefined);
    return to !== undefined && inside(to);
  }
  const language = /^python[\d.]*$/.test(name) ? PYTHON : name === 'node' ? NODE : null;
  const script = language && scriptOf(args, language, bodies);
  return Boolean(script) && language.writes.test(script);
}

// Why the Bash command, run from cwd, is refused in the builder whose worktree this is, naming its edit tools. → the
// reason, or null.
export function writeRefusalOf(command, cwd, worktree, tools) {
  const EDIT_REASON = editReason(tools);
  const root = real(worktree);
  for (const call of commandsAt(command, cwd)) {
    const { at, words, fed, bodies } = call;
    const inside = (word) => {
      const p = pathOf(at, word);
      return p !== null && (p === root || p.startsWith(root + path.sep));
    };
    // Text typed into the line, by echo, printf or a heredoc or herestring cat copies, goes to no file; other output,
    // a script's from its heredoc among it, only to one outside the worktree.
    const authored = words[0] === 'echo' || words[0] === 'printf' || (fed && (!words.length || words[0] === 'cat'));
    if (call.writes.some((file) => !file.startsWith('/dev/') && (authored || inside(file)))) return EDIT_REASON;
    if (words.length && writes(call, inside)) return EDIT_REASON;
    // A shell fed its script by a heredoc runs it as commands.
    if (SHELLS.has(words[0]) && operands(words.slice(1)).length === 0 && bodies.some((body) => writeRefusalOf(body, at ?? cwd, worktree, tools))) return EDIT_REASON;
  }
  return null;
}
