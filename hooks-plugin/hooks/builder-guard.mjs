#!/usr/bin/env node
// A PreToolUse hook that refuses a session's wrong commands and names the right one.
//
// With no argument, on Bash: `git push` and broad kills (pkill, killall, kill of a process group) in a builder session,
// one whose cwd is inside ~/.claude/kickflip/worktrees. The board's own PR push runs inside node, not through this tool,
// so it isn't blocked. `git add` in every form passes: builders commit in their worktrees
// (docs/adr/2026-11-14-0720-a-builder-guard-refuses-push-and-broad-kills.md). Every Codex agent the board launches runs
// it too, as a Codex hook (board/agents.mjs codexGuards,
// docs/adr/2026-12-14-1757-a-codex-build-runs-claudes-guards-as-codex-hooks.md). While the host is busy it also refuses
// a heavy command (heavy-commands.mjs) of any agent the board launched, a reader in the main checkout among them, and
// names `turn`, which waits for the host
// ([A busy host holds only heavy work](../../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)).
//
// With `orchestrator`, on Bash and the Slack connector's tools, in every session the hub starts or resumes
// (board/agents.mjs BG_SETTINGS): a PR description edited with gh, and every Slack connector tool that isn't one that
// searches or reads
// (docs/adr/2026-12-25-1605-the-board-refuses-an-orchestrators-description-edits-and-slack-posts.md).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STAMP } from '../../board/actor.mjs';
import { readMachineState } from '../../shared/machine-gate.mjs';
import { gitCall, shellCommands } from '../../shared/shell-commands.mjs';
import { heavyIn } from './heavy-commands.mjs';

const WORKTREES = path.join(os.homedir(), '.claude', 'kickflip', 'worktrees') + path.sep;

function builderRefusal({ words }) {
  if (!words) return null;
  const [name, ...args] = words;
  if (name === 'pkill' || name === 'killall') return `${name} can hit other cards' runs`;
  if (name === 'kill' && args.some((a, i) => a === '0' || a === '--' || (i > 0 && /^-\d+$/.test(a)))) return 'a kill of a process group can hit other cards\' runs';
  if (name === 'git' && gitCall(words).sub === 'push') return 'git push';
  return null;
}

// The values flag takes in args, joined to it (-XPATCH, --method=PATCH) or as the next word.
const values = (args, flag) => args.flatMap((a, i) => {
  const m = flag.exec(a);
  return m ? [a.slice(m[0].length).replace(/^=/, '') || args[i + 1] || ''] : [];
});

// gh pr edit with a new body, or a gh api write of a body to a pull. A request with fields and no method is a POST, which
// GitHub takes as the PATCH; a payload file (--input) may hold a body, so it counts as one.
function editsDescription({ words }) {
  if (words?.[0] !== 'gh') return false;
  const args = words.slice(1);
  const [command, sub] = args.filter((a, i) => !a.startsWith('-') && !['-R', '--repo'].includes(args[i - 1]));
  if (command === 'pr') return sub === 'edit' && args.some((a) => /^(--body(-file)?(=|$)|-[bF])/.test(a));
  if (command !== 'api' || !args.some((a) => /(^|\/)pulls\/[^/]+$/.test(a))) return false;
  const [method = 'POST'] = values(args, /^(-X|--method(?=$|=))/);
  const body = values(args, /^(-[fF]|--(raw-)?field(?=$|=))/).some((f) => f.startsWith('body='))
    || args.some((a) => /^--input(=|$)/.test(a));
  return body && /^(patch|post)$/i.test(method);
}

const SLACK = 'mcp__claude_ai_Slack__';
// The connector's tools that only search or read. A tool not named here is refused, so a new one that sends never
// passes unnoticed.
const SLACK_READS = new Set([
  'slack_search_public', 'slack_search_public_and_private', 'slack_search_channels', 'slack_search_users', 'slack_search_emojis',
  'slack_read_channel', 'slack_read_thread', 'slack_read_user_profile', 'slack_read_canvas', 'slack_read_file',
  'slack_get_reactions', 'slack_list_channel_members',
]);

const ROLES = {
  builder(input) {
    if (input.tool_name !== 'Bash') return null;
    const inWorktree = (input.cwd + path.sep).startsWith(WORKTREES);
    if (!inWorktree && !process.env[STAMP]) return null;
    const command = String(input.tool_input?.command);
    const what = inWorktree && shellCommands(command).map(builderRefusal).find(Boolean);
    if (!what) {
      const heavy = readMachineState().state === 'busy' && heavyIn(command);
      return heavy ? `The host is busy, so ${heavy} waits its turn: run it with the board's turn tool, or as \`kickflip board --site <route> turn -- <command>\`, which starts it once the host eases. One test file and a type check run directly.` : null;
    }
    return what === 'git push'
      ? 'A builder never pushes: the board pushes after land. Commit in your worktree and finish with `builder done`.'
      : `A builder session refuses ${what}. Stop one process by its pid, or the board's own stop commands.`;
  },
  orchestrator({ tool_name: tool, tool_input: given }) {
    if (tool.startsWith(SLACK)) {
      return SLACK_READS.has(tool.slice(SLACK.length)) ? null
        : 'An orchestrator never posts to Slack itself; searching and reading pass. Hand the hub the words: `kickflip board --site <route> slack post <task> <thread link> --text <words>` for a thread the owner linked, or `slack say` when the owner asks for it.';
    }
    return tool === 'Bash' && shellCommands(String(given?.command)).some(editsDescription)
      ? 'A PR\'s description changes only through the board, which saves the old one first: `kickflip board --site <route> pr body <pr> --file <md>`. gh still edits its title, labels and reviewers.'
      : null;
  },
};

process.stdout.on('error', () => {});
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const reason = input.hook_event_name === 'PreToolUse' && ROLES[process.argv[2] ?? 'builder'](input);
  if (reason) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
} catch {}
process.exitCode = 0;
