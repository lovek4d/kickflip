// A Bash line read as its simple commands, for the PreToolUse guards that judge a call before it runs
// (hooks-plugin/hooks/builder-guard.mjs, board/builder-git-guard.mjs). It splits on the shell's separators, keeps quoted
// text one word, and leaves out comments. A redirect's file and a heredoc's body are kept apart from the words, so words
// that only mention a command are no command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Words that run what follows them, so the command is the one after.
const WRAPPERS = new Set(['sudo', 'command', 'exec', 'xargs', 'env', 'nohup', 'nice', 'time', 'timeout', 'if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{']);
export const SHELLS = new Set(['sh', 'bash', 'zsh']);
const HEREDOC = /^<<-?[ \t]*(\\?)(["']?)([\w-]+)\2/;
const REDIRECT = /^(&>>?|>>|>\||>&|>)/;

// → in the order they run, {words, env, writes, fed, bodies, xargs} for each command: its leading wrappers dropped (xargs
// noted), its program named without its folder, its leading VAR=value words in env, the files it redirects its output to
// in writes, whether a heredoc or herestring feeds it in fed, with their texts in bodies. A redirect with no command of its
// own, such as after a subshell, is a command with no words. {open: true} … {close: true} surround a subshell's commands,
// whose cd and variables end with it. A $(…) stays in its word as written, its commands listed before the one holding it.
export function shellCommands(line) {
  const out = [];
  const heredocs = [];
  let i = 0;
  const emit = (words, redirects) => {
    const env = {};
    let wrapped = false;
    let xargs = false;
    for (;;) {
      const assigned = /^([A-Za-z_]\w*)=(.*)$/s.exec(words[0] ?? '');
      if (assigned) env[assigned[1]] = assigned[2];
      else if (WRAPPERS.has(words[0])) { wrapped = true; xargs ||= words[0] === 'xargs'; }
      else if (!(wrapped && /^(-.*|\d+[smhd]?)$/.test(words[0] ?? ''))) break;
      words.shift();
    }
    if (!words.length && !redirects.writes.length) return;
    if (words.length) words[0] = path.basename(words[0]);
    out.push({ words, env, xargs, ...redirects });
    const c = SHELLS.has(words[0]) ? words.findIndex((w) => /^-\w*c$/.test(w)) : -1;
    const script = words[0] === 'eval' ? words.slice(1).join(' ') : c > 0 ? words[c + 1] : undefined;
    if (script !== undefined) out.push({ open: true }, ...shellCommands(script), { close: true });
  };
  const subshell = () => { out.push({ open: true }); scan(true); out.push({ close: true }); };
  // Arithmetic, whose > compares: from `((` to its `))`. → the text, or null when it has no end.
  const arithmetic = (head) => {
    const end = line.indexOf('))', i + head.length);
    if (!line.startsWith(head, i) || end < 0) return null;
    const text = line.slice(i, end + 2);
    i = end + 2;
    return text;
  };
  const substitution = () => {
    const sum = arithmetic('$((');
    if (sum !== null) return sum;
    const from = i; i += 2; subshell(); return line.slice(from, i);
  };
  const skipHeredocs = () => {
    while (heredocs.length) {
      const { delimiter, bodies } = heredocs.shift();
      const text = [];
      while (i < line.length) {
        const end = line.indexOf('\n', i);
        const row = line.slice(i, end < 0 ? line.length : end);
        i = end < 0 ? line.length : end + 1;
        if (row.trim() === delimiter) break;
        text.push(row);
      }
      bodies.push(text.join('\n'));
    }
  };
  function scan(nested) {
    let words, word = '', started = false, redirects, next;
    const reset = () => { words = []; redirects = { writes: [], fed: false, bodies: [] }; next = null; };
    reset();
    const add = (text) => { word += text; started = true; };
    // The word after a redirect operator is its file or herestring, not the command's.
    const endWord = () => {
      if (started) {
        if (next === 'write') redirects.writes.push(word);
        else if (next === 'string') redirects.bodies.push(word);
        else if (next !== 'read') words.push(word);
        next = null;
      }
      word = ''; started = false;
    };
    const endCommand = () => { endWord(); emit(words, redirects); reset(); };
    while (i < line.length) {
      const c = line[i];
      const testing = words[0] === '[[' && !words.includes(']]');
      const heredoc = c === '<' && line[i - 1] !== '<' && HEREDOC.exec(line.slice(i));
      const redirect = !testing && (c === '>' || (c === '&' && line[i + 1] === '>')) && REDIRECT.exec(line.slice(i));
      if (c === '\\') { if (line[i + 1] !== '\n') add(line[i + 1] ?? ''); i += 2; }
      else if (c === "'") { const end = line.indexOf("'", i + 1); add(line.slice(i + 1, end < 0 ? line.length : end)); i = end < 0 ? line.length : end + 1; }
      else if (c === '"') {
        add('');
        for (i++; i < line.length && line[i] !== '"';) {
          if (line[i] === '\\' && '"\\$`\n'.includes(line[i + 1])) { if (line[i + 1] !== '\n') add(line[i + 1]); i += 2; }
          else if (line.startsWith('$(', i)) add(substitution());
          else add(line[i++]);
        }
        i++;
      }
      else if (line.startsWith('$(', i)) add(substitution());
      else if (c === '#' && !started) { const end = line.indexOf('\n', i); i = end < 0 ? line.length : end; }
      else if (heredoc) { endWord(); redirects.fed = true; heredocs.push({ delimiter: heredoc[3], bodies: redirects.bodies }); i += heredoc[0].length; }
      else if (line.startsWith('<<<', i)) { endWord(); redirects.fed = true; next = 'string'; i += 3; }
      else if (!testing && c === '<' && line[i + 1] !== '(') { endWord(); next = 'read'; i++; }
      else if (redirect) {
        if (/^\d+$/.test(word)) { word = ''; started = false; } else endWord();
        i += redirect[0].length;
        const fd = redirect[0] === '>&' && /^[ \t]*(\d+|-)/.exec(line.slice(i));
        if (fd) i += fd[0].length;
        else if (line[i] !== '(') next = 'write';
      }
      else if (c === '\n') { endCommand(); i++; skipHeredocs(); }
      else if (c === '(' && arithmetic('((') !== null) endCommand();
      else if (c === '(') { endCommand(); i++; subshell(); }
      else if (c === ')') { endCommand(); i++; if (nested) return; }
      else if (';&|'.includes(c)) { endCommand(); i++; }
      else if (/\s/.test(c)) { endWord(); i++; }
      else { add(c); i++; }
    }
    endCommand();
  }
  scan(false);
  return out;
}

// The real path of p, through the symlinks of as much of it as exists.
export function real(p) {
  try { return fs.realpathSync(p); } catch { return path.dirname(p) === p ? p : path.join(real(path.dirname(p)), path.basename(p)); }
}

// The folder or file a path word names from the folder `from`, or null when only the shell could tell.
export function pathOf(from, word) {
  const home = os.homedir();
  const words = String(word ?? '')
    .replace(/^~(?=\/|$)/, home)
    .replace(/\$\{HOME\}|\$HOME\b/g, home)
    .replace(/\$\{PWD\}|\$PWD\b|\$\(pwd\)/g, from ?? '$PWD');
  if (/[$`]|^~/.test(words) || (from === null && !path.isAbsolute(words))) return null;
  return real(path.resolve(from ?? '/', words));
}

// shellCommands' commands, run from cwd, each with `at`, the folder the shell is in for it after the cds before it, or
// null when only the shell could tell.
export function commandsAt(line, cwd) {
  let at = real(cwd);
  const outer = [];
  return shellCommands(line).flatMap((command) => {
    const { open, close, words } = command;
    if (open) outer.push(at);
    if (close) at = outer.pop() ?? at;
    if (open || close) return [];
    const here = { ...command, at };
    if (words[0] === 'cd' || words[0] === 'pushd') {
      const to = words.slice(1).find((w) => w === '-' || !w.startsWith('-'));
      at = to === '-' ? null : pathOf(at, to ?? os.homedir());
    }
    return [here];
  });
}

// A git command's words read past its global options. → {dirs, gitDir, workTree, sub}: each -C in order, the --git-dir
// and --work-tree values or undefined, and the subcommand.
export function gitCall([, ...args]) {
  const call = { dirs: [] };
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i++) {
    const [flag, ...joined] = args[i].split('=');
    const value = () => (joined.length ? joined.join('=') : args[++i]);
    if (flag === '-C') call.dirs.push(value());
    else if (flag === '--git-dir') call.gitDir = value();
    else if (flag === '--work-tree') call.workTree = value();
    else if (flag === '-c' || flag === '--namespace') value();
  }
  call.sub = args[i];
  return call;
}
