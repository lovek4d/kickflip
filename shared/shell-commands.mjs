// A Bash line read as its simple commands, for the PreToolUse guards that judge a call before it runs
// (hooks-plugin/hooks/builder-guard.mjs, board/builder-git-guard.mjs). It splits on the shell's separators, keeps quoted
// text one word, and leaves out comments and heredoc bodies, so words that only mention a command are no command.
import path from 'node:path';

// Words that run what follows them, so the command is the one after.
const WRAPPERS = new Set(['sudo', 'command', 'exec', 'xargs', 'env', 'nohup', 'nice', 'time', 'timeout', 'if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{']);
const SHELLS = new Set(['sh', 'bash', 'zsh']);
const HEREDOC = /^<<-?[ \t]*(\\?)(["']?)([\w-]+)\2/;

// → in the order they run, {words, env} for each command, its leading wrappers dropped, its program named without its
// folder and its leading VAR=value words in env; and {open: true} … {close: true} around a subshell's commands, whose
// cd and variables end with it. A $(…) stays in its word as written, its commands listed before the one holding it.
export function shellCommands(line) {
  const out = [];
  const heredocs = [];
  let i = 0;
  const emit = (words) => {
    const env = {};
    let wrapped = false;
    for (;;) {
      const assigned = /^([A-Za-z_]\w*)=(.*)$/s.exec(words[0] ?? '');
      if (assigned) env[assigned[1]] = assigned[2];
      else if (WRAPPERS.has(words[0])) wrapped = true;
      else if (!(wrapped && /^(-.*|\d+[smhd]?)$/.test(words[0] ?? ''))) break;
      words.shift();
    }
    if (!words.length) return;
    words[0] = path.basename(words[0]);
    out.push({ words, env });
    const c = SHELLS.has(words[0]) ? words.findIndex((w) => /^-\w*c$/.test(w)) : -1;
    const script = words[0] === 'eval' ? words.slice(1).join(' ') : c > 0 ? words[c + 1] : undefined;
    if (script !== undefined) out.push({ open: true }, ...shellCommands(script), { close: true });
  };
  const subshell = () => { out.push({ open: true }); scan(true); out.push({ close: true }); };
  const substitution = () => { const from = i; i += 2; subshell(); return line.slice(from, i); };
  const skipHeredocs = () => {
    while (heredocs.length) {
      const delimiter = heredocs.shift();
      while (i < line.length) {
        const end = line.indexOf('\n', i);
        const text = line.slice(i, end < 0 ? line.length : end);
        i = end < 0 ? line.length : end + 1;
        if (text.trim() === delimiter) break;
      }
    }
  };
  function scan(nested) {
    let words = [], word = '', started = false;
    const add = (text) => { word += text; started = true; };
    const endWord = () => { if (started) words.push(word); word = ''; started = false; };
    const endCommand = () => { endWord(); if (words.length) emit(words); words = []; };
    while (i < line.length) {
      const c = line[i];
      const heredoc = c === '<' && line[i - 1] !== '<' && HEREDOC.exec(line.slice(i));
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
      else if (heredoc) { endWord(); heredocs.push(heredoc[3]); i += heredoc[0].length; }
      else if (c === '\n') { endCommand(); i++; skipHeredocs(); }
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
