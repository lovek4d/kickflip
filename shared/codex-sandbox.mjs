import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { execFileAndWait } from './waiting-command.mjs';
import { promisify } from 'node:util';
import { runDir } from './run-dir.mjs';

const run = promisify(execFile);
const git = (cwd, ...args) => execFileAndWait('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const PROBE_FILE = 'probe.txt';
const PROBE_MS = 120_000;

// What `codex --version` prints, shown in a fault and keying the cached verdict; 'unknown version' when it doesn't answer.
export const codexVersion = (bin) => run(bin, ['--version'], { timeout: 5000 }).then((r) => r.stdout.trim() || 'unknown version', () => 'unknown version');

// Runs one sandboxed `git add` in a scratch worktree, launched as a builder's Codex is, so a release whose sandbox keeps
// the worktree's git dir read-only shows to the owner before a build meets it. bin is the codex executable; launchArgs({prompt,
// cwd, site}) its launch arguments (board/agents.mjs codexLaunch). The verdict reads the scratch index: the file is
// staged or it isn't, whatever Codex printed.
// → null when the add went through, else {version, path, words}: version is what `codex --version` prints, path the
// index lock the add must write, words the fault's sentence. A host whose own git can't make the scratch worktree
// says nothing about Codex, so it is null too.
export async function codexSandboxFault({ bin, launchArgs, timeout = PROBE_MS }) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(runDir(), 'codex-sandbox-')));
  try {
    const repo = path.join(dir, 'repo');
    const worktree = path.join(dir, 'worktree');
    fs.mkdirSync(repo);
    try {
      git(repo, 'init', '-q');
      git(repo, '-c', 'user.name=kickflip', '-c', 'user.email=kickflip@localhost', 'commit', '-q', '--allow-empty', '-m', 'probe');
      git(repo, 'worktree', 'add', '-q', '-b', 'probe', worktree);
    } catch {
      return null;
    }
    fs.writeFileSync(path.join(worktree, PROBE_FILE), 'probe\n');
    const lock = path.join(git(worktree, 'rev-parse', '--absolute-git-dir'), 'index.lock');
    const prompt = `Run exactly this shell command and nothing else: git add ${PROBE_FILE}`;
    await run(bin, launchArgs({ prompt, cwd: worktree, site: path.join(dir, 'site') }), { cwd: worktree, timeout }).catch(() => {});
    if (git(worktree, 'ls-files').split('\n').includes(PROBE_FILE)) return null;
    const version = await codexVersion(bin);
    return { version, path: lock, words: `${version}'s sandbox refused git add: it can't write ${lock}.` };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
