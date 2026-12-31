// What the worktree guard (builder-git-guard.mjs) refuses of a Bash line: a shell edit of a file in the builder's
// worktree, so those change with Edit and Write, which its allow rules cover, and auto mode's check never sees a shell
// edit of them. The shell writes any file outside the worktree, such as notes or a scratch script
// (docs/adr/2026-12-31-1521-a-builder-writes-scratch-files-from-the-shell.md).
import path from 'node:path';
import { commandsAt, pathOf, real, SHELLS } from '../shared/shell-commands.mjs';

// tools names the agent's own edit tools: Edit or Write for Claude, apply_patch for Codex (agents.mjs codexGuards).
const editReason = (tools = 'Edit or Write') => `Change files only with ${tools} in your worktree, where the shell edits none, and redo this step with ${tools}. The shell may write any file outside the worktree.`;

// What an inline script writes to, where its text says: a string literal, a Path() of one, or a name the script binds
// to them. Any other expression, such as a joined or formatted path, names no file.
const TEXT = String.raw`'[^'\n]*'|"[^"\n]*"|\x60[^\x60\n]*\x60`;
const TARGET = String.raw`(?<![\w.])(?:(?:pathlib\.)?Path\(\s*(?:${TEXT}|\w+)\s*\)|${TEXT}|\w+)`;
// An argument before the one that names the target.
const PASSED = String.raw`(?:[^,()\n]|\([^()\n]*\))*,\s*`;
// A pattern over a script, its @ standing for the target.
const naming = (source) => new RegExp(source.replace('@', () => `(${TARGET})`), 'g');
const PYTHON_WRITES = [
  String.raw`\bopen\s*\(\s*@\s*,\s*(?:mode\s*=\s*)?['"](?:[rbt]*[wax][rbt+]*|r[bt]?\+[bt]?)['"]`,
  String.raw`@\s*\.open\s*\(\s*(?:mode\s*=\s*)?['"][wax][bt+]*['"]`,
  String.raw`@\s*\.write_(?:text|bytes)\s*\(`,
  String.raw`\b(?:shutil\.(?:copy\w*|move)|os\.(?:rename|renames|replace))\s*\(\s*${PASSED}@\s*(?=[,)])`,
].map(naming);
const NODE_WRITES = [
  String.raw`\b(?:(?:writeFile|appendFile)(?:Sync)?|createWriteStream)\s*\(\s*@\s*(?=[,)])`,
  String.raw`\b(?:(?:copyFile|rename)(?:Sync)?|cpSync)\s*\(\s*${PASSED}@\s*(?=[,)])`,
].map(naming);
const ASSIGNED = new RegExp(String.raw`(?<![\w.])(\w+)\s*=\s*(${TARGET})[ \t]*(?=[;,\n#]|//|$)`, 'g');
const LOOPED = new RegExp(String.raw`\bfor\s*\(?\s*(?:(?:const|let|var)\s+)?(\w+)\s+(?:in|of)\s+[[(]\s*((?:(?:${TEXT})\s*(?:,\s*)?)*)[\])]`, 'g');

// The interpreters whose inline script is read: the flags that carry it, those that take a value of their own, and how a
// script writes a file.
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

// The paths a target expression stands for, `bound` holding those of each name.
function pathsOf(expression, bound) {
  const inner = /^(?:pathlib\.)?Path\(\s*(.*?)\s*\)$/.exec(expression)?.[1] ?? expression;
  return /^['"`]/.test(inner) ? [inner.slice(1, -1)] : bound.get(inner) ?? [];
}

// The paths the script's text says it writes to.
function targetsOf(script, writes) {
  const bound = new Map();
  const bind = (name, paths) => bound.set(name, [...(bound.get(name) ?? []), ...paths]);
  for (const [, name, value] of script.matchAll(ASSIGNED)) bind(name, pathsOf(value, bound));
  for (const [, name, list] of script.matchAll(LOOPED)) bind(name, (list.match(new RegExp(TEXT, 'g')) ?? []).flatMap((text) => pathsOf(text, bound)));
  return writes.flatMap((write) => [...script.matchAll(write)].flatMap(([, target]) => pathsOf(target, bound)));
}

// The arguments that are no flag nor the value of one of `valued`.
const operands = (args, valued = new Set()) => args.filter((a, i) => !a.startsWith('-') && !valued.has(args[i - 1]));

// The value given to the flag, short or long, or undefined.
function valueOf(args, short, long) {
  const i = args.findIndex((a) => a === short || a === long);
  return i >= 0 ? args[i + 1] : args.find((a) => a.startsWith(`${long}=`))?.slice(long.length + 1);
}

// The files a sed or perl editing in place is given: its operands past the script, which is the first of them unless a
// flag `scripted` matches carries it. BSD sed's empty backup suffix is no operand.
function editedInPlace(args, scripted) {
  const files = args.filter((a, i) => a && !a.startsWith('-') && !scripted.test(args[i - 1] ?? ''));
  return files.slice(args.some((a) => scripted.test(a) || /^--(expression|file)=/.test(a)) ? 0 : 1);
}

// The files the command changes, as its words or inline script name them. What xargs feeds an editor is under the folder
// it runs in.
function changed({ words: [name, ...args], xargs, bodies }) {
  const fedByXargs = xargs ? ['.'] : [];
  if (name === 'sd') {
    if (args.some((a) => a === '-p' || a === '--preview')) return [];
    return [...operands(args, new Set(['-f', '--flags', '-n', '--max-replacements'])).slice(2), ...fedByXargs];
  }
  if (name === 'sed' && args.some((a) => /^-[nErsz]*i|^--in-place/.test(a))) return [...editedInPlace(args, /^(-[nErsz]*[ef]|--expression|--file)$/), ...fedByXargs];
  if (name === 'perl' && args.some((a) => /^-[pnlaswe0-9]*i/.test(a))) return [...editedInPlace(args, /^-[pnlaswi0-9]*[eE]$/), ...fedByXargs];
  if (name === 'patch') {
    if (args.includes('--dry-run')) return [];
    const [file] = operands(args, new Set(['-p', '--strip', '-i', '--input', '-d', '--directory', '-o', '--output', '-F', '-D', '-B', '-z']));
    return [valueOf(args, '-o', '--output') ?? valueOf(args, '-d', '--directory') ?? file ?? '.'];
  }
  if (name === 'tee') return operands(args);
  if (name === 'cp' || name === 'mv' || name === 'install') {
    const files = operands(args, new Set(['-t', '--target-directory', '-m', '-o', '-g']));
    const to = valueOf(args, '-t', '--target-directory') ?? (files.length > 1 ? files.at(-1) : undefined);
    return to === undefined ? [] : [to];
  }
  const language = /^python[\d.]*$/.test(name) ? PYTHON : name === 'node' ? NODE : null;
  const script = language && scriptOf(args, language, bodies);
  return script ? targetsOf(script, language.writes) : [];
}

// Why the Bash command, run from cwd, is refused in the builder whose worktree this is, naming its edit tools. → the
// reason, or null.
export function writeRefusalOf(command, cwd, worktree, tools) {
  const EDIT_REASON = editReason(tools);
  const root = real(worktree);
  for (const call of commandsAt(command, cwd)) {
    const { at, words, writes, bodies } = call;
    const inside = (word) => {
      const p = pathOf(at, word);
      return p !== null && (p === root || p.startsWith(root + path.sep));
    };
    if ([...writes, ...changed(call)].some(inside)) return EDIT_REASON;
    // A shell fed its script by a heredoc runs it as commands.
    if (SHELLS.has(words[0]) && operands(words.slice(1)).length === 0 && bodies.some((body) => writeRefusalOf(body, at ?? cwd, worktree, tools))) return EDIT_REASON;
  }
  return null;
}
