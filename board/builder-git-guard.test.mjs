// docs/adr/2026-12-12-2215-a-builders-push-and-git-outside-its-worktree-are-refused.md
// The PreToolUse hook a card's own build launches with: it refuses git push and git aimed outside the worktree, and
// records each refusal on the card as a denied action.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { refusalOf } from './builder-git-guard.mjs';
import { guardedHookSettings } from './denials.mjs';
import { board, at as homeAt, home, site, write, lines, wave } from './board-fixture.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'builder-git-guard.mjs');
let savedHome;
beforeEach(() => { savedHome = process.env.HOME; process.env.HOME = home; });
afterEach(() => { process.env.HOME = savedHome; });

const root = fs.realpathSync(tempDir('git-guard-'));
const worktree = path.join(root, 'wt');
const other = path.join(root, 'repo');
fs.mkdirSync(path.join(worktree, 'board'), { recursive: true });
fs.mkdirSync(other);
fs.symlinkSync(other, path.join(worktree, 'link'));
const refused = (command, cwd = worktree) => refusalOf(command, cwd, worktree);

test('git push is refused however it is written', () => {
  for (const command of [
    'git push', 'git push origin main', `git -C ${worktree} push`, 'git -c core.commentChar=";" push --force',
    'cd board && git push', 'echo hi; git push', 'FOO=1 git push', 'env git push', '/usr/bin/git push',
    'if true; then git push; fi', 'bash -c "git push"', 'git \\\n push', 'echo "$(git push)"',
  ]) assert.match(refused(command) ?? '', /never pushes/, command);
});

test('git aimed at a folder outside the worktree is refused', () => {
  for (const command of [
    `git -C ${other} log`, 'git -C .. status', 'git -C board -C ../.. status', 'git -C link status', 'git -C ~ status',
    'git -C "$HOME" status', `git --git-dir=${other}/.git log`, `git --git-dir ${other}/.git log`,
    `git --work-tree=${other} status`, `GIT_DIR=${other}/.git git log`, `GIT_WORK_TREE=${other} git status`,
    `cd ${other} && git status`, 'cd .. && git commit -m x', `(cd ${other} && git log)`, `pushd ${other}; git log`,
    'cd "$SOMEWHERE" && git log', 'git -C "$SOMEWHERE" log', 'cd && git log',
  ]) assert.match(refused(command) ?? '', /outside|can't tell/, command);
  assert.match(refused('git status', other) ?? '', /outside/, 'a shell already outside');
});

test('git inside the worktree and commands that only mention git pass', () => {
  for (const command of [
    'git status', 'git add -A', "git -c core.commentChar=';' commit -F msg", 'git rebase main', 'git log --grep push',
    `git -C ${worktree} status`, 'git -C board log', 'cd board && git -C .. status', `cd ${other}; cd ${worktree}; git log`,
    `(cd ${other} && ls) && git status`, `git --git-dir=.git log`, 'git -C "$PWD" status', 'git -C "$(pwd)/board" log',
    `cd ${other} && ls`, 'echo "git push"', 'rg "git -C /x"', 'git status # git push',
    "cat > msg <<'EOF'\nrefuse git push\ngit -C /x\nEOF\ngit commit -F msg",
  ]) assert.equal(refused(command), null, command);
});

const hook = (command, key = 'w/A1') => spawnSync(process.execPath, [HOOK, site('orch'), key, 'bench', worktree], {
  input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: worktree, tool_input: { command } }),
  encoding: 'utf8', env: { ...process.env, HOME: homeAt('..') },
});
const thread = () => { try { return lines(site('orch', 'data', 'threads', 'w__A1.jsonl')); } catch { return []; } };

test('the hook denies with the reason and records a denied action on the card; an allowed command prints and records nothing', async () => {
  write(homeAt('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'progress' }] });
  assert.equal((await board('builder', 'start', 'w/A1', '--site', 'orch', '--agent', 'bench', '--kind', 'bench')).code, 0);
  const before = thread().length;
  const ok = hook('git status');
  assert.deepEqual([ok.status, ok.stdout, thread().length], [0, '', before]);

  const r = hook('git push origin main');
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.deepEqual([out.hookEventName, out.permissionDecision], ['PreToolUse', 'deny']);
  assert.match(out.permissionDecisionReason, /never pushes/);
  const line = thread().slice(before).find((m) => m.fault);
  assert.deepEqual([line.text, line.detail], ['Auto mode denied action', `git push origin main\n\n${out.permissionDecisionReason}`]);
  const record = thread().find((m) => m.kind === 'audit' && m.call === 'permission-denied');
  assert.deepEqual([record.inputs.tool, record.inputs.agent], ['Bash', 'bench']);
});

test("a card's build launches with the guard before Bash, naming its run and worktree, beside the denial hook", () => {
  const { hooks } = guardedHookSettings('/s/shop', 'w/A1', 'main', '/w/A1');
  const [{ matcher, hooks: [guard] }] = hooks.PreToolUse;
  assert.equal(matcher, 'Bash');
  assert.ok(guard.command.endsWith(`"${HOOK}" '/s/shop' 'w/A1' 'main' '/w/A1'`), guard.command);
  assert.equal(hooks.PermissionDenied.length, 1);
});

test('a refusal the board cannot record is still a refusal', () => {
  const r = hook('git push', 'w/Z9');
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
});
