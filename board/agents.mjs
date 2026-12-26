// docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md,
// docs/adr/2026-12-14-1700-every-claude-or-codex-branch-lives-in-the-agent-adapters.md
// The one place a headless worker (a builder, lander or planner) starts. Each kind of agent is an entry: its binary,
// its command line, and how its output names its session; the Claude entry's hook settings are built here too, the
// orchestrator sessions' (BG_SETTINGS) among them. What the board reads about a run of each kind is the other half of
// its adapter, shared/run-log.mjs ADAPTERS. Callers pass the kind and never branch on it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { execFileAndWait } from '../shared/waiting-command.mjs';
import { claudeBin } from '../hub/sessions.mjs';
import { claudeEnv, inherited } from '../hub/claude-login.mjs';
import { nodeBin, storedPath } from '../bin/install.mjs';
import { backgroundArgv, onPath } from './background.mjs';
import { mcpArgs, withKickflip } from '../shared/board-cli.mjs';
import { stampEnv } from './actor.mjs';
import { boardAt } from '../hub/boards.mjs';
import { effortArgs, readBuildersNormalPriority, readTestsNormalPriority } from '../shared/hub-settings.mjs';
import { ADAPTERS, logExitSignal } from '../shared/run-log.mjs';
import { inRunDir } from '../shared/run-dir.mjs';
import { ownsBuild } from './agent-kinds.mjs';

// The git folders a commit at cwd writes: the repo's shared .git, where objects and refs land, then a worktree's own
// git dir under it (.git/worktrees/<name>: its index, HEAD, FETCH_HEAD), which is the shared one in the main checkout.
// → absolute paths, none twice, or [] outside git.
function gitDirs(cwd) {
  let out;
  try { out = execFileAndWait('git', ['-C', cwd, 'rev-parse', '--git-common-dir', '--git-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return []; }
  return [...new Set(out.trim().split('\n').map((dir) => path.resolve(cwd, dir)))];
}

// The board's own folders a Codex build writes: every run log (the test step's saved output among them), and its
// board's builds folder, where the build locks sit. Each is made first, as Codex refuses a folder that isn't there.
// → absolute paths
function codexBoardDirs(site) {
  const kickflip = path.join(os.homedir(), '.claude', 'kickflip');
  const dirs = [path.join(kickflip, 'logs'), path.join(kickflip, 'builds', boardAt(site)?.route ?? path.basename(site))];
  for (const dir of dirs) fs.mkdirSync(dir, { recursive: true });
  return dirs;
}

const here = (file) => path.join(path.dirname(fileURLToPath(import.meta.url)), file);
const SKILL_DIR = storedPath(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const shellWord = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;

// docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md
// The settings a headless Claude agent launches with (launchAgent's --settings): the PermissionDenied hook for every
// tool (permission-denied-hook.mjs), naming the board's site folder, the card and the agent, so a denial lands on the
// agent's own run (denials.mjs recordDenial).
const hookOn = (matcher, script, args) => [{ matcher, hooks: [{ type: 'command', command: `"${nodeBin()}" "${script}" ${args.map(shellWord).join(' ')}`, timeout: 15 }] }];
export const denialHookSettings = (site, key, agent) => ({
  hooks: { PermissionDenied: hookOn('*', here('permission-denied-hook.mjs'), [site, key, agent]) },
});
// Those, and the PreToolUse guard a card's own build also launches with, which refuses git push and git aimed outside its
// worktree and records each refusal the same way (builder-git-guard.mjs).
export const guardedHookSettings = (site, key, agent, worktree) => ({
  hooks: { ...denialHookSettings(site, key, agent).hooks, PreToolUse: hookOn('Bash', here('builder-git-guard.mjs'), [site, key, agent, worktree]) },
});

// The settings every orchestrator session the hub starts or resumes runs with (hub/sessions.mjs).
// "none" is the value that turns isolation off; Claude Code drops any other value and isolates.
// denyInsteadOfPrompting refuses a call that would wait on a permission prompt, telling the session why, and leaves out
// AskUserQuestion, since nobody watches the terminal; Claude Code has it from bin/doctor.mjs's
// MIN_CLAUDE ([A board session refuses instead of prompting](../docs/adr/2026-12-21-2030-a-board-session-refuses-instead-of-prompting.md)).
// Every session the hub starts or resumes gets these. The PermissionDenied hook tells the hub
// when auto mode refused a call of any tool, which puts it on the card it was about as a red line (board/denials.mjs
// noteDenial, docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md). The deny rule refuses the Workflow tool
// (docs/adr/2026-11-04-0036-a-board-session-never-stalls-on-a-workflow-prompt.md). The allow rule lets a session run
// `kickflip doctor`, which only reads, since a starting session checks a failed step with it.
// The Stop hook keeps a board's session from ending a turn while its board has no watcher
// (hooks-plugin/hooks/watcher-stop.mjs); it comes with every session the hub launches, so the guard holds whatever the
// host's settings.json carries (docs/adr/2026-11-19-1310-the-hub-gives-every-board-session-the-watcher-stop-hook.md).
// The PreToolUse hook is the builder guard as the orchestrator's: it refuses a PR description edited with gh and the
// Slack connector's tools that send or change
// ([The board refuses an orchestrator's description edits and Slack posts](../docs/adr/2026-12-25-1605-the-board-refuses-an-orchestrators-description-edits-and-slack-posts.md)).
// The hub's own Slack call takes none of these settings (hub/slack-connector.mjs), so it still posts.
// The hub service's PATH may have no node, hence a full path.
// env's limits are a foreground Bash command's: at 15 seconds Claude Code moves it to the background, where it runs on
// and the session hears when it ends, so the session is free for the owner's next words. The maximum caps a call that
// asks for longer, and leaves a background command's own limit as it is
// ([An orchestrator's command goes to the background at 15 seconds](../docs/adr/2026-12-22-1055-an-orchestrators-command-goes-to-the-background-at-15-seconds.md)).
const FOREGROUND_MS = '15000';
export const BG_SETTINGS = JSON.stringify({
  worktree: { bgIsolation: 'none' },
  env: { BASH_DEFAULT_TIMEOUT_MS: FOREGROUND_MS, BASH_MAX_TIMEOUT_MS: FOREGROUND_MS },
  permissions: { denyInsteadOfPrompting: true, allow: ['Bash(kickflip doctor)'], deny: ['Workflow'] },
  hooks: {
    PreToolUse: hookOn('Bash|mcp__claude_ai_Slack__.*', path.join(SKILL_DIR, 'hooks-plugin', 'hooks', 'builder-guard.mjs'), ['orchestrator']),
    PermissionDenied: [{ matcher: '*', hooks: [{ type: 'command', command: `"${nodeBin()}" "${path.join(SKILL_DIR, 'hub', 'permission-denied-hook.mjs')}"`, timeout: 15 }] }],
    Stop: [{ hooks: [{ type: 'command', command: `"${nodeBin()}" "${path.join(SKILL_DIR, 'hooks-plugin', 'hooks', 'watcher-stop.mjs')}"` }] }],
  },
});

// docs/adr/2026-12-12-0404-a-builder-edits-and-runs-git-in-its-worktree-without-auto-modes-check.md
// docs/adr/2026-12-12-2215-a-builders-push-and-git-outside-its-worktree-are-refused.md
// The hooks a Claude agent running as a card's agent launches with, and for a card's own build (its builder, lander or
// rebase run: role builder, agent main or lander), the allow rules for its worktree cwd and the git guard. The rules let its edits
// and reads there, its git, and its type-check run without auto mode's check; the guard refuses the git push and the git
// aimed elsewhere that the git rule would also let through, and a shell write to a file, which no rule covers. Auto mode drops any wildcard node, npx or npm rule as one
// that bypasses its check, so only the type-check's exact command is here. Any other run, or a call these don't match,
// stays under auto mode's check. A rule's path is the worktree's real one, with a leading / that marks it absolute.
const ownBuild = (role, run) => role === 'builder' && ownsBuild(run?.agent);
function runSettings(site, cwd, role, run) {
  if (!ownBuild(role, run)) return denialHookSettings(site, run.key, run.agent);
  const worktree = fs.realpathSync(cwd);
  const files = `/${worktree}/**`;
  return {
    ...guardedHookSettings(site, run.key, run.agent, worktree),
    permissions: { allow: [`Edit(${files})`, `Read(${files})`, 'Bash(git:*)', 'Bash(npx tsc -p .)'] },
  };
}

// docs/adr/2026-12-14-1757-a-codex-build-runs-claudes-guards-as-codex-hooks.md
// The flags that give a Codex agent the PreToolUse guards a Claude one has, run by Codex's own hooks: for every run the
// builder guard the host's plugin gives each Claude session (push and broad kills in a worktree), and for a card's own
// build the worktree guard too (push, git aimed elsewhere, and shell writes, whose reason points to apply_patch). They
// pass as a config layer of the launch (-c hooks.PreToolUse, a TOML inline value), and the trust bypass lets them run,
// as Codex otherwise skips a hook nobody has trusted in its TUI, silently.
const toml = (v) => (Array.isArray(v) ? `[${v.map(toml).join(',')}]`
  : typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${k}=${toml(x)}`).join(',')}}` : JSON.stringify(v));
function codexGuards(site, cwd, role, run) {
  const hooks = [
    ...hookOn('^Bash$', path.join(SKILL_DIR, 'hooks-plugin', 'hooks', 'builder-guard.mjs'), []),
    ...(ownBuild(role, run) ? hookOn('^Bash$', here('builder-git-guard.mjs'), [site, run.key, run.agent, fs.realpathSync(cwd), 'apply_patch']) : []),
  ];
  return ['--dangerously-bypass-hook-trust', '-c', `hooks.PreToolUse=${toml(hooks)}`];
}

const AGENTS = {
  // claude -p in auto mode on model, Opus when none is given, at effort, a thinking level (hub-settings.mjs effortArgs),
  // and with resume, in that session, carrying on from it
  // (docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md). Its log is one stream-json
  // event per line, which the board's log sheet reads (app-reader.js); the first, the init event, carries the session id.
  // With role, the board's MCP tools for that role, left to auto mode as Bash is
  // (docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md). With run ({key, agent, label}), the
  // card and agent it runs as, which its MCP URL carries, and a PermissionDenied hook that puts auto mode's denials on its run's row
  // (denialHookSettings), and for a card's own build, its worktree's allow rules and git guard (runSettings). system is
  // words for its system prompt, for a run whose prompt is the owner's own, and deny the tools it launches without.
  claude: {
    bin: claudeBin,
    args: ({ prompt, model = 'opus', effort, resume, cwd, site, role, run, system, deny }) => [
      ...(resume ? ['--resume', resume] : []), '-p', prompt,
      ...(role ? [...mcpArgs(boardAt(site)?.route ?? path.basename(site), role, undefined, run, system)] : []),
      ...(deny ? ['--disallowedTools', deny.join(',')] : []),
      ...(run ? ['--settings', JSON.stringify(runSettings(site, cwd, role, run))] : []),
      '--permission-mode', 'auto', '--model', model, ...effortArgs(effort), '--output-format', 'stream-json', '--verbose',
    ],
    session: ADAPTERS.claude.session,
    // With kickflip's setup-token when one is saved (hub/claude-login.mjs claudeEnv).
    env: () => claudeEnv(),
  },
  // codex exec under workspace-write: a worker runs the board CLI, which writes the board's site folder, and commits,
  // which write the repo's .git outside a worktree, so both are writable too; network is on for gh. The worktree's own
  // git dir is named on its own, since newer Codex releases keep it read-only under a broader grant
  // ([A Codex build names its worktree's git dir writable](../docs/adr/2026-12-17-2230-a-codex-build-names-its-worktrees-git-dir-writable.md)).
  // Its log is plain text, whose banner names the session. Its guards are codexGuards.
  codex: {
    bin: () => process.env.KICKFLIP_CODEX || 'codex',
    args: ({ prompt, cwd, site, role, run }) => [
      'exec', '--color', 'never', '--cd', cwd, '--sandbox', 'workspace-write',
      ...[site, ...gitDirs(cwd), ...codexBoardDirs(site)].filter(Boolean).flatMap((dir) => ['--add-dir', dir]),
      '-c', 'sandbox_workspace_write.network_access=true', ...codexGuards(site, cwd, role, run), prompt,
    ],
    session: ADAPTERS.codex.session,
    // Its sandbox refuses the priority lift a test step makes, so it launches at the test step's priority
    // (launchAgent, normalPriority) and the test step runs bare under it (test-runs.mjs inGroup).
    normalPriority: readTestsNormalPriority,
    env: () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !inherited(k))), KICKFLIP_TEST_AT_LAUNCH_PRIORITY: '1' }),
  },
};

// The Codex binary and launch arguments, which the hub's sandbox check (hub/readiness.mjs) runs a scratch git add with.
export const codexLaunch = { bin: AGENTS.codex.bin, args: AGENTS.codex.args };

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
// Hub settings' Builders priority is Normal, detached in cwd, in its kind's env (no launching session's CLAUDE_*), its
// output going to log as it runs. builder is false for a planner or reader, which stays at background priority.
// role names the board's MCP tools a Claude agent gets (board/mcp-tools.mjs ROLES): builder, planner, visual, reading
// (a reader's) or skill; none, the CLI alone. A Codex agent keeps the CLI. system, with a role, is more words for a Claude agent's
// system prompt, and deny the tools it launches without.
// model is Claude's (opus | sonnet), and effort its thinking level; resume a Claude session id to carry
// on; site is the board's site folder. bin overrides the kind's binary. sessionWait is how many ms to wait for the session
// id. onSpawn(pid) is called as the process starts, before it names its session. → {pid, sessionId, log} once it has named its session (sessionId null if it exited or took too long first); rejects
// when it can't start.
/** @param {{ kind: string, model?: string, effort?: string, cwd: string, site: string, prompt: string, log: string, bin?: string, resume?: string, role?: string, run?: { key: string, agent: string, label?: string }, system?: string, deny?: string[], builder?: boolean, sessionWait?: number, onSpawn?: (pid: number) => void }} options */
export function launchAgent({ kind, model, effort, cwd, site, prompt, log, bin, resume, role, run, system, deny, builder = true, sessionWait = SESSION_WAIT_MS, onSpawn }) {
  const agent = AGENTS[kind];
  if (!agent) throw new Error(`no agent of kind ${kind}`);
  const command = bin ?? agent.bin();
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const out = fs.openSync(log, 'a');
  const offset = fs.fstatSync(out).size;
  const env = agent.env();
  // docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: the run's stamp, which every board command it runs
  // reads as its actor (actor.mjs actorFromEnv).
  if (run && role) Object.assign(env, stampEnv(role, run));
  env.PATH = withKickflip(env.PATH);
  if (path.isAbsolute(command)) env.PATH = `${path.dirname(command)}:${env.PATH}`;
  // The background wrapper starts whatever it's given, so a missing agent is caught here, not as the wrapper's exit.
  if (!onPath(command, env.PATH)) { fs.closeSync(out); return Promise.reject(Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' })); }
  // docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md: its TMPDIR is a run folder of its pid.
  const argv = inRunDir([command, ...agent.args({ prompt, model, effort, cwd, site, resume, role, run, system, deny })]);
  // docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
  const [wrapper, ...wrapped] = builder && (agent.normalPriority ?? readBuildersNormalPriority)() ? argv : backgroundArgv(argv);
  return new Promise((resolve, reject) => {
    const child = spawn(wrapper, wrapped, { cwd, env, detached: true, stdio: ['ignore', out, out] });
    // A run that outlives this process leaves its signal unread.
    child.once('exit', (_, signal) => { if (signal) logExitSignal(log, signal); });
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
