import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// → the newest .jsonl ({file, stat}) in a run's Claude Code transcript folder
// (<home>/.claude/projects/<the worktree's real path with / and . turned into ->, as Claude Code names it from its cwd>),
// or undefined when it holds none; throws when the folder can't be read.
function newestTranscript(worktree, home) {
  let real = worktree;
  try { real = fs.realpathSync(worktree); } catch {}
  const folder = path.join(home, '.claude', 'projects', real.replace(/[/.]/g, '-'));
  return fs.readdirSync(folder).filter((f) => f.endsWith('.jsonl')).map((f) => ({ file: path.join(folder, f), stat: fs.statSync(path.join(folder, f)) }))
    .reduce((a, b) => (a && a.stat.mtimeMs >= b.stat.mtimeMs ? a : b), undefined);
}

// → when (ms) a run in worktree last moved: the mtime of its newest transcript, or null when there is none or it can't be read.
export function transcriptMovedAt(worktree, home = os.homedir()) {
  try {
    return newestTranscript(worktree, home)?.stat.mtimeMs ?? null;
  } catch {
    return null;
  }
}
