import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { tempDir } from '../../shared/temp-dir.mjs';

const hook = fileURLToPath(new URL('./builder-guard.mjs', import.meta.url));
const worktree = path.join(os.homedir(), '.claude', 'kickflip', 'worktrees', 'T-323');
const run = (command, cwd = worktree, extra = {}, env = {}) => {
  const r = spawnSync(process.execPath, [hook], { env: { ...process.env, KICKFLIP_ACTOR: '', ...env }, input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command }, ...extra }), encoding: 'utf8' });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
};

// docs/adr/2026-11-14-0720-a-builder-guard-refuses-push-and-broad-kills.md
test('a builder session refuses git push and broad kills', () => {
  for (const command of [
    'git push', 'git push origin main', 'git -C /x push', 'git -c core.commentChar=";" push --force',
    'cd x && git push', 'echo hi; git push', 'FOO=1 git push', 'pkill node', 'sudo pkill -f board', 'killall node',
    'kill 0', 'kill -9 -1234', 'kill -- -1234', 'ls | xargs pkill',
  ]) {
    const out = run(command);
    assert.equal(out?.permissionDecision, 'deny', command);
    assert.equal(out.hookEventName, 'PreToolUse');
    assert.match(out.permissionDecisionReason, /builder/, command);
  }
});

test('everything else passes: commits, git add in every form, a kill of one pid, words that only mention push', () => {
  for (const command of [
    'git add -A', 'git add .', 'git add a.mjs', "git -c core.commentChar=';' commit -F msg", 'git status', 'git pull',
    'kill 1234', 'kill -9 1234', 'echo "git push"', 'rg pkill', 'git log --grep push', 'node board.mjs builder done x --text "no git push"',
    "cat > msg <<'EOF'\ngit push\nEOF", 'git status # git push',
  ]) assert.equal(run(command), null, command);
});

test('only a worktree builder is guarded, and only the Bash tool', () => {
  assert.equal(run('git push', path.join(os.homedir(), 'dev', 'kickflip')), null, 'the main checkout');
  assert.equal(run('git push', undefined, { tool_name: 'Edit' }), null);
  assert.equal(run('git push', worktree, { hook_event_name: 'PostToolUse' }), null);
  assert.equal(run('git push', path.join(worktree, 'hooks-plugin'))?.permissionDecision, 'deny');
});

// [A busy host holds only heavy work](../../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)
test("while the host is busy a launched agent's heavy command is refused, in any folder, and told of turn", () => {
  const home = tempDir('builder-guard-');
  const machine = path.join(home, '.claude', 'kickflip', 'machine-state.json');
  fs.mkdirSync(path.dirname(machine), { recursive: true });
  const host = (state) => fs.writeFileSync(machine, JSON.stringify({ state, reason: 'load high' }));
  const main = path.join(home, 'dev', 'shop');
  const reader = { HOME: home, KICKFLIP_ACTOR: JSON.stringify({ role: 'reading', run: { key: 'w/A1', agent: 'scan', label: 'Scan' } }) };
  host('busy');
  assert.match(run('npm test', main, {}, reader)?.permissionDecisionReason, /^The host is busy, so a run of more than one test file waits its turn: .* turn -- <command>/);
  assert.equal(run('npm test', path.join(home, '.claude', 'kickflip', 'worktrees', 'T-1'), {}, { HOME: home })?.permissionDecision, 'deny', 'a session in a worktree');
  assert.equal(run('node --test a.test.mjs', main, {}, reader), null);
  assert.equal(run('git push', main, {}, reader), null, 'a push is refused in a worktree alone');
  assert.equal(run('npm test', main, {}, { HOME: home }), null, "an orchestrator's or the owner's session");
  host('normal');
  assert.equal(run('npm test', main, {}, reader), null);
});

// docs/adr/2026-12-25-1605-the-board-refuses-an-orchestrators-description-edits-and-slack-posts.md
const asOrchestrator = (tool_name, tool_input = {}) => {
  const r = spawnSync(process.execPath, [hook, 'orchestrator'], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, cwd: path.join(os.homedir(), 'dev', 'shop'), tool_input }), encoding: 'utf8' });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
};
const shell = (command) => asOrchestrator('Bash', { command });

test('an orchestrator is refused a PR description edit with gh, and told of pr body', () => {
  for (const command of [
    'gh pr edit 12 --body "x"', 'gh pr edit 12 --body=x', 'gh pr edit 12 -b x', 'gh pr edit 12 -bx', 'gh pr edit 12 --body-file /tmp/b.md',
    'gh pr edit --body-file=/tmp/b.md 12', 'gh pr edit 12 -F /tmp/b.md', 'gh pr edit 12 -F/tmp/b.md', 'gh -R o/r pr edit 12 --body x',
    'gh pr -R o/r edit 12 --title t --body x', 'cd /x && gh pr edit 12 --body-file b.md', 'bash -c "gh pr edit 12 -b x"',
    'gh api -X PATCH repos/o/r/pulls/12 -f body=x', 'gh api --method=PATCH /repos/o/r/pulls/12 -F body=@b.md', 'gh api repos/{owner}/{repo}/pulls/12 -XPATCH --field body=x',
    'gh api repos/o/r/pulls/$n -X patch --raw-field=body=x', 'gh api repos/o/r/pulls/12 -X PATCH --input payload.json', 'gh api repos/o/r/pulls/12 -fbody=x',
  ]) {
    const out = shell(command);
    assert.equal(out?.permissionDecision, 'deny', command);
    assert.match(out.permissionDecisionReason, /pr body <pr> --file/, command);
  }
});

test("an orchestrator's other gh and shell commands pass, a builder's refusals among them", () => {
  for (const command of [
    'gh pr edit 12 --title t', 'gh pr edit 12 --add-label x --add-reviewer y', 'gh pr edit 12 -B main -t "a body"', 'gh pr view 12 --json body',
    'gh pr create --body x', 'gh issue edit 12 --body x', 'gh api repos/o/r/pulls/12', 'gh api repos/o/r/pulls/12 --jq .body',
    'gh api -X PATCH repos/o/r/pulls/12 -f title=x', 'gh api -X PATCH repos/o/r/pulls/comments/12 -f body=x', 'gh api repos/o/r/pulls/12/reviews -f body=x',
    'gh api -X GET repos/o/r/pulls/12 -f body=x', 'echo "gh pr edit 12 --body x"', 'git push', 'pkill node', 'git switch main',
  ]) assert.equal(shell(command), null, command);
});

test("an orchestrator is refused every Slack connector tool but the ones that search or read, and told of slack post and say", () => {
  const slack = (name) => asOrchestrator(`mcp__claude_ai_Slack__${name}`, { channel_id: 'C1' });
  for (const name of ['slack_send_message', 'slack_send_message_draft', 'slack_schedule_message', 'slack_add_reaction', 'slack_create_canvas', 'slack_update_canvas', 'slack_create_conversation', 'slack_read_and_mark', 'a_tool_nobody_knows']) {
    const out = slack(name);
    assert.equal(out?.permissionDecision, 'deny', name);
    assert.match(out.permissionDecisionReason, /slack post/, name);
    assert.match(out.permissionDecisionReason, /slack say/, name);
  }
  for (const name of ['slack_search_public', 'slack_search_public_and_private', 'slack_search_channels', 'slack_search_users', 'slack_read_channel', 'slack_read_thread', 'slack_read_user_profile', 'slack_read_canvas', 'slack_read_file', 'slack_get_reactions'])
    assert.equal(slack(name), null, name);
  assert.equal(asOrchestrator('mcp__claude_ai_Gmail__send_message'), null);
});

test('without the orchestrator role, the guard leaves Slack and description edits alone', () => {
  assert.equal(run('gh pr edit 12 --body x'), null);
  assert.equal(run('', worktree, { tool_name: 'mcp__claude_ai_Slack__slack_send_message' }), null);
});

test('the plugin runs the guard first before Bash, then the waits filter gate', () => {
  const plugin = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./hooks.json', import.meta.url)), 'utf8'));
  assert.deepEqual(plugin.hooks.PreToolUse.find((h) => h.matcher === 'Bash'),
    { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$HOME/.claude/skills/kickflip/hooks-plugin/hooks/builder-guard.mjs"' }, { type: 'command', command: 'node "$HOME/.claude/skills/kickflip/hooks-plugin/hooks/waits-filter-gate.mjs"' }] });
});
