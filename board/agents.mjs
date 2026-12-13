// docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md
// The one place a headless worker (a builder, lander or planner) starts. Each kind of agent is an entry: its binary,
// its command line, and how its output names its session. Callers pass the kind and never branch on it.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { claudeBin, inherited } from '../hub/sessions.mjs';
import { backgroundArgv, onPath } from './background.mjs';
import { mcpArgs, withKickflip } from '../shared/board-cli.mjs';
import { denialHookSettings, guardedHookSettings } from './denials.mjs';
import { stampEnv } from './actor.mjs';
import { boardAt } from '../hub/boards.mjs';
import { readBuildersNormalPriority } from '../shared/hub-settings.mjs';
import { ADAPTERS } from '../shared/run-log.mjs';

// The repo's shared .git for a worktree (or a repo) at cwd, where its commits land. → an absolute path, or null outside git.
function gitCommonDir(cwd) {
  try { return path.resolve(cwd, execFileSync('git', ['-C', cwd, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { return null; }
}

// docs/adr/2026-12-12-0404-a-builder-edits-and-runs-git-in-its-worktree-without-auto-modes-check.md
// docs/adr/2026-12-12-2215-a-builders-push-and-git-outside-its-worktree-are-refused.md
// The hooks a Claude agent running as a card's agent launches with, and for a card's own build (its builder, lander or
// rebase run: role builder, agent main), the allow rules for its worktree cwd and the git guard. The rules let its edits
// and reads there, its git, and its type-check run without auto mode's check; the guard refuses the git push and the git
// aimed elsewhere that the git rule would also let through, and a shell write to a file, which no rule covers. Auto mode drops any wildcard node, npx or npm rule as one
// that bypasses its check, so only the type-check's exact command is here. Any other run, or a call these don't match,
// stays under auto mode's check. A rule's path is the worktree's real one, with a leading / that marks it absolute.
function runSettings(site, cwd, role, run) {
  if (role !== 'builder' || run.agent !== 'main') return denialHookSettings(site, run.key, run.agent);
  const worktree = fs.realpathSync(cwd);
  const files = `/${worktree}/**`;
  return {
    ...guardedHookSettings(site, run.key, run.agent, worktree),
    permissions: { allow: [`Edit(${files})`, `Read(${files})`, 'Bash(git:*)', 'Bash(npx tsc -p .)'] },
  };
}

const AGENTS = {
  // claude -p in auto mode on model, Opus when none is given, and with resume, in that session, carrying on from it
  // (docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md). Its log is one stream-json
  // event per line, which the board's log sheet reads (app-reader.js); the first, the init event, carries the session id.
  // With role, the board's MCP tools for that role, left to auto mode as Bash is
  // (docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md). With run ({key, agent, label}), the
  // card and agent it runs as, which its MCP URL carries, and a PermissionDenied hook that puts auto mode's denials on its run's row
  // (denials.mjs denialHookSettings), and for a card's own build, its worktree's allow rules and git guard (runSettings).
  claude: {
    bin: claudeBin,
    args: ({ prompt, model = 'opus', resume, cwd, site, role, run }) => [
      ...(resume ? ['--resume', resume] : []), '-p', prompt,
      ...(role ? [...mcpArgs(boardAt(site)?.route ?? path.basename(site), role, undefined, run)] : []),
      ...(run ? ['--settings', JSON.stringify(runSettings(site, cwd, role, run))] : []),
      '--permission-mode', 'auto', '--model', model, '--output-format', 'stream-json', '--verbose',
    ],
    session: ADAPTERS.claude.session,
  },
  // codex exec under workspace-write: a worker runs the board CLI, which writes the board's site folder, and commits,
  // which write the repo's .git outside a worktree, so both are writable too; network is on for gh. Its log is plain
  // text, whose banner names the session.
  codex: {
    bin: () => process.env.KICKFLIP_CODEX || 'codex',
    args: ({ prompt, cwd, site }) => [
      'exec', '--color', 'never', '--cd', cwd, '--sandbox', 'workspace-write',
      ...[site, gitCommonDir(cwd)].filter(Boolean).flatMap((dir) => ['--add-dir', dir]),
      '-c', 'sandbox_workspace_write.network_access=true', prompt,
    ],
    session: ADAPTERS.codex.session,
  },
};

// How long a launch waits for the agent to name its session before going on without it, so a pull never stalls on an
// agent that stays silent (docs/adr/2026-11-13-2234-a-limit-a-person-sees-stays-and-its-test-passes-the-runner.md).
const SESSION_WAIT_MS = 15_000;

// Reads log from offset as it grows, every 100 ms or KICKFLIP_AGENT_SCAN_MS, until a line names the session, the child
// exits, or wait ms run out (never, for Infinity). A test whose fake agent names its session at once sets the scan to 0
// (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md). → the id or null.
function sessionOf(child, log, offset, session, wait) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (id) => { if (done) return; done = true; clearInterval(poll); clearTimeout(cap); child.off('exit', exited); resolve(id); };
    const scan = () => {
      const text = fs.readFileSync(log, 'utf8').slice(offset);
      for (const line of text.split('\n')) { const id = session(line); if (id) return finish(id); }
    };
    const poll = setInterval(scan, Number(process.env.KICKFLIP_AGENT_SCAN_MS ?? 100)); // poll: agent-session-wait
    const cap = Number.isFinite(wait) ? setTimeout(() => finish(null), wait) : undefined;
    const exited = () => { scan(); finish(null); };
    child.once('exit', exited);
  });
}

// Starts an agent of kind (claude | codex) on prompt at background priority (background.mjs), unless it is a builder and
// Hub settings' Builders priority is Normal, detached in cwd, without the launching session's CLAUDE_* environment, its
// output going to log as it runs. builder is false for a planner or reviewer, which stays at background priority.
// role names the board's MCP tools a Claude agent gets (board/mcp-tools.mjs ROLES): builder, planner, visual or
// reviewer; none, the CLI alone. A Codex agent keeps the CLI.
// model is Claude's (opus | sonnet); resume a Claude session id to carry
// on; site is the board's site folder. bin overrides the kind's binary. sessionWait is how many ms to wait for the session
// id. onSpawn(pid) is called as the process starts, before it names its session. → {pid, sessionId, log} once it has named its session (sessionId null if it exited or took too long first); rejects
// when it can't start.
export function launchAgent({ kind, model, cwd, site, prompt, log, bin, resume, role, run, builder = true, sessionWait = SESSION_WAIT_MS, onSpawn }) {
  const agent = AGENTS[kind];
  if (!agent) throw new Error(`no agent of kind ${kind}`);
  const command = bin ?? agent.bin();
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const out = fs.openSync(log, 'a');
  const offset = fs.fstatSync(out).size;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !inherited(k)));
  // docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: the run's stamp, which every board command it runs
  // reads as its actor (actor.mjs actorFromEnv).
  if (run && role) Object.assign(env, stampEnv(role, run));
  env.PATH = withKickflip(env.PATH);
  if (path.isAbsolute(command)) env.PATH = `${path.dirname(command)}:${env.PATH}`;
  // The background wrapper starts whatever it's given, so a missing agent is caught here, not as the wrapper's exit.
  if (!onPath(command, env.PATH)) { fs.closeSync(out); return Promise.reject(Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' })); }
  const argv = [command, ...agent.args({ prompt, model, cwd, site, resume, role, run })];
  // docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
  const [wrapper, ...wrapped] = builder && readBuildersNormalPriority() ? argv : backgroundArgv(argv);
  return new Promise((resolve, reject) => {
    const child = spawn(wrapper, wrapped, { cwd, env, detached: true, stdio: ['ignore', out, out] });
    child.once('spawn', async () => {
      fs.closeSync(out);
      onSpawn?.(child.pid);
      const sessionId = await sessionOf(child, log, offset, agent.session, sessionWait);
      child.unref();
      resolve({ pid: child.pid, sessionId, log });
    });
    child.once('error', (e) => { fs.closeSync(out); reject(e); });
  });
}
