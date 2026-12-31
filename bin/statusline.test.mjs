import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { statusLine } from './statusline.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const script = fileURLToPath(new URL('./statusline.mjs', import.meta.url));
let home;
beforeEach(() => { home = fs.realpathSync(tempDir('kickflip-statusline-')); });
const env = () => ({ ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1' });
const usageFile = () => path.join(home, '.claude', 'kickflip', 'usage.json');
const run = (input, overrides = {}) => {
  const result = spawnSync(process.execPath, [script], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: env(), ...overrides,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout;
};
// A session at `window` percent of a 1M model window; percent is Claude Code's own, against its auto-compact window.
const used = (window, percent = window) => ({ context_window_size: 1_000_000, total_input_tokens: window * 10_000, used_percentage: percent });

test('status line prints the exact directory, branch, model and context for clean, unstaged and staged repos', () => {
  const repo = path.join(home, 'dev', 'kickflip');
  fs.mkdirSync(repo, { recursive: true });
  // All Git mutations in this test target its temporary fixture, never the worktree.
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { env: env(), stdio: 'ignore' });
  git('init', '-b', 'feature');
  const tracked = path.join(repo, 'tracked');
  fs.writeFileSync(tracked, 'original\n');
  git('add', 'tracked');
  git('commit', '-m', 'fixture');
  // The line's own git calls have a 500 ms limit so a slow repo never holds up a redraw; here git runs with none, so a
  // loaded host can't drop the branch or the *.
  const untimed = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...env(), GIT_OPTIONAL_LOCKS: '0' } });
  const inRepo = (input, expected) => assert.equal(statusLine(input, { git: untimed }), expected);
  const input = { cwd: repo, model: { display_name: 'Opus 4.6' }, context_window: used(42) };
  inRepo(input, 'dev/kickflip feature · Opus 4.6 / 42% ctx');
  fs.writeFileSync(path.join(repo, 'untracked'), 'untracked files do not count');
  inRepo(input, 'dev/kickflip feature · Opus 4.6 / 42% ctx');
  fs.writeFileSync(tracked, 'changed\n');
  inRepo(input, 'dev/kickflip feature* · Opus 4.6 / 42% ctx');
  inRepo({ ...input, rate_limits: { five_hour: { used_percentage: 81 }, seven_day: { used_percentage: 78 } } }, 'dev/kickflip feature* · Opus 4.6 / 42% ctx · 5h: 81% / 7d: 78%');
  git('add', 'tracked');
  inRepo(input, 'dev/kickflip feature* · Opus 4.6 / 42% ctx');
  git('commit', '-m', 'second fixture');
  git('checkout', '--detach', 'HEAD');
  inRepo(input, 'dev/kickflip · Opus 4.6 / 42% ctx');
});

test('status line shortens slash-separated directories and omits absent fields, including outside Git', (t) => {
  assert.equal(run({ cwd: home }), '~\n');
  assert.equal(fs.existsSync(usageFile()), false, 'a line without rate limits saves no usage');
  // The home the line shortens is this process's.
  const { HOME } = process.env;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = HOME; });
  const line = (input) => statusLine(input, { git: () => { throw new Error('not a git repository'); } });
  for (const [cwd, dir] of [[home, '~'], [path.join(home, 'dev'), '~/dev'], [path.join(home, 'dev', 'kickflip'), 'dev/kickflip'], ['/one/two/three', 'two/three'], ['/one', '/one'], ['/', '/'], [home + '-other/child', path.basename(home) + '-other/child']]) {
    assert.equal(line({ cwd }), dir);
  }
  assert.equal(line({ model: { display_name: 'Sonnet' }, context_window: used(0.5) }), 'Sonnet / 0% ctx');
  assert.equal(line({ context_window: used(12.5) }), '12% ctx');
  assert.equal(line({ model: { display_name: 'Opus 5.5' }, context_window: used(41.7),rate_limits: { five_hour: { used_percentage: 23.4, resets_at: 1793580000 }, seven_day: { used_percentage: 57, resets_at: 1794003836 } } }), 'Opus 5.5 / 41% ctx · 5h: 23% / 7d: 57%');
  assert.equal(line({ rate_limits: { seven_day: { used_percentage: 99.9 } } }), '7d: 99%');
  assert.equal(line({ model: { display_name: 'Opus' }, rate_limits: { five_hour: { used_percentage: 0 }, seven_day: { used_percentage: 'bad' } } }), 'Opus · 5h: 0%');
  assert.equal(line({ cwd: '/one/two/three', rate_limits: { five_hour: { used_percentage: 81 } } }), 'two/three · 5h: 81%');
  assert.equal(line({ cwd: '/one/two/three', context_window: used(20), rate_limits: { seven_day: { used_percentage: 78 } } }), 'two/three · 20% ctx · 7d: 78%');
  assert.equal(line({ cwd: '/one/two/three', model: { display_name: 'Opus 5.5' } }), 'two/three · Opus 5.5');
  assert.equal(line({ context_window: { used_percentage: null } }), '');
  assert.equal(line({}), '');
});

test('status line writes normalized Claude usage atomically, preserving other top-level data', () => {
  fs.mkdirSync(path.dirname(usageFile()), { recursive: true });
  const codex = { five_hour: { used_percentage: 15 }, at: '2026-11-01T12:00:00Z' };
  fs.writeFileSync(usageFile(), JSON.stringify({ codex, extra: { keep: true }, claude: { old: true } }));
  const inode = fs.statSync(usageFile()).ino;
  const resets = 1793552400;
  const iso = '2026-11-07T17:00:00.000Z';
  const before = Date.now();
  assert.equal(run({ model: { display_name: 'Opus' }, session_id: 'session-1', rate_limits: {
    five_hour: { used_percentage: 42, resets_at: resets }, seven_day: { used_percentage: '7.5', resets_at: iso },
  } }), 'Opus · 5h: 42% / 7d: 7%\n');
  const data = JSON.parse(fs.readFileSync(usageFile(), 'utf8'));
  assert.deepEqual(data.codex, codex);
  assert.deepEqual(data.extra, { keep: true });
  assert.deepEqual(data.claude.five_hour, { used_percentage: 42, resets_at: new Date(resets * 1000).toISOString(), resets_at_raw: resets });
  assert.deepEqual(data.claude.seven_day, { used_percentage: 7.5, resets_at: iso, resets_at_raw: iso });
  assert.equal(data.claude.session, 'session-1');
  assert.ok(Date.parse(data.claude.at) >= before && Date.parse(data.claude.at) <= Date.now());
  assert.equal(data.claude.old, undefined);
  assert.notEqual(fs.statSync(usageFile()).ino, inode);
  assert.deepEqual(fs.readdirSync(path.dirname(usageFile())), ['usage.json']);
});

test('usage is created only with rate_limits and absent or malformed limits leave existing usage untouched', () => {
  assert.equal(run({ model: { display_name: 'Opus' } }), 'Opus\n');
  assert.equal(fs.existsSync(path.join(home, '.claude')), false);
  run({ rate_limits: { five_hour: { used_percentage: 0, resets_at: '1793552400' } } });
  const data = JSON.parse(fs.readFileSync(usageFile(), 'utf8'));
  assert.deepEqual(data.claude.five_hour, { used_percentage: 0, resets_at: new Date(1793552400 * 1000).toISOString(), resets_at_raw: '1793552400' });
  assert.equal(data.claude.seven_day, null);
  assert.equal(data.claude.session, undefined);
  const before = fs.readFileSync(usageFile(), 'utf8');
  for (const input of [{}, { rate_limits: null }, { rate_limits: 'bad' }, { rate_limits: [] }, '{bad', 'null']) {
    run(input);
    assert.equal(fs.readFileSync(usageFile(), 'utf8'), before);
  }
});

test('bad stdin and filesystem failures are silent and always exit zero', () => {
  for (const input of ['', 'bad JSON', 'null', '42', '[]']) assert.equal(run(input), '');
  fs.writeFileSync(path.join(home, '.claude'), 'blocks the usage directory');
  assert.equal(run({ model: { display_name: 'Opus' }, rate_limits: { five_hour: { used_percentage: 42 } } }), 'Opus · 5h: 42%\n');
  assert.equal(fs.readFileSync(path.join(home, '.claude'), 'utf8'), 'blocks the usage directory');
});

test('usage replaces corrupt old data, tolerates an invalid reset timestamp, and saves no invalid percentage', () => {
  fs.mkdirSync(path.dirname(usageFile()), { recursive: true });
  for (const old of ['{bad', 'null', '[]']) {
    fs.writeFileSync(usageFile(), old);
    run({ rate_limits: { five_hour: { used_percentage: 12, resets_at: 'invalid' }, seven_day: { used_percentage: '', resets_at: 1e30 } } });
    const { claude } = JSON.parse(fs.readFileSync(usageFile(), 'utf8'));
    assert.deepEqual(claude.five_hour, { used_percentage: 12, resets_at: null, resets_at_raw: 'invalid' });
    assert.equal(claude.seven_day, null);
  }
});

// docs/adr/2026-12-24-2140-the-hub-reads-usage-first-each-beat-and-everything-else-reads-that-figure.md
test("an idle session's redraw never lowers the saved usage or its time, and a higher figure or a later window replaces it", () => {
  const reset = '2026-11-07T17:00:00.000Z';
  const later = '2026-11-07T22:00:00.000Z';
  const saved = { five_hour: { used_percentage: 60, resets_at: reset }, seven_day: { used_percentage: 30, resets_at: '2026-11-12T17:00:00.000Z' }, at: '2026-11-07T14:00:00.000Z' };
  fs.mkdirSync(path.dirname(usageFile()), { recursive: true });
  fs.writeFileSync(usageFile(), JSON.stringify({ claude: saved }));
  const draw = (five, resets_at = reset) => {
    run({ rate_limits: { five_hour: { used_percentage: five, resets_at }, seven_day: { used_percentage: 30, resets_at: saved.seven_day.resets_at } } });
    return JSON.parse(fs.readFileSync(usageFile(), 'utf8')).claude;
  };
  assert.deepEqual(draw(41), saved);
  assert.deepEqual(draw(60), saved);
  const raised = draw(61);
  assert.equal(raised.five_hour.used_percentage, 61);
  assert.deepEqual(raised.seven_day, saved.seven_day);
  assert.ok(raised.at > saved.at);
  assert.equal(draw(2, later).five_hour.used_percentage, 2);
  assert.equal(draw(99).five_hour.used_percentage, 2, 'the window before it never comes back');
});

test('status line flushes output before attempting a blocked usage read', async () => {
  // A FIFO keeps the usage read waiting, proving the line already reached stdout.
  if (process.platform === 'win32') return;
  fs.mkdirSync(path.dirname(usageFile()), { recursive: true });
  execFileSync('mkfifo', [usageFile()]);
  const child = spawn(process.execPath, [script], { env: env(), stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    child.stdin.end(JSON.stringify({ model: { display_name: 'Opus' }, rate_limits: {} }));
    const [data] = await once(child.stdout, 'data');
    assert.equal(data.toString(), 'Opus\n');
    assert.equal(child.exitCode, null);
  } finally {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
  }
});

test('status line saves each session\'s context percentage by session id, atomically, and only with both', () => {
  const dir = path.join(home, '.claude', 'kickflip', 'context');
  const before = Date.now();
  assert.equal(run({ session_id: 'abc-1', context_window: used(18.7, 62.7) }), '18% ctx\n');
  assert.equal(run({ session_id: 'def_2', context_window: used(5) }), '5% ctx\n');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'abc-1.json'), 'utf8'));
  assert.deepEqual([saved.window, saved.percent], [18, 62]);
  assert.ok(Date.parse(saved.at) >= before && Date.parse(saved.at) <= Date.now());
  run({ session_id: 'abc-1', context_window: used(21, 70) });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'abc-1.json'), 'utf8')).percent, 70);
  run({ session_id: 'abc-1', context_window: { used_percentage: null } });
  run({ context_window: used(40) });
  run({ session_id: '../escape', context_window: used(40) });
  assert.deepEqual(fs.readdirSync(dir).sort(), ['abc-1.json', 'def_2.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'abc-1.json'), 'utf8')).percent, 70);
  assert.equal(fs.existsSync(usageFile()), false);
});

test('status line shows the share of the whole model window, and none without token counts', () => {
  // A real Opus 5.5 input: 45612 tokens is 15% of its 300K auto-compact window and 4% of its 1M model window.
  const real = { context_window_size: 1_000_000, total_input_tokens: 45612, used_percentage: 15, current_usage: { input_tokens: 2 } };
  assert.equal(run({ session_id: 'real', context_window: real }), '4% ctx\n');
  const file = path.join(home, '.claude', 'kickflip', 'context', 'real.json');
  const saved = () => { const { window, percent } = JSON.parse(fs.readFileSync(file, 'utf8')); return { window, percent }; };
  assert.deepEqual(saved(), { window: 4, percent: 15 });
  // Before the first response and right after /compact there are no counts; the compact percent still saves.
  for (const none of [{ total_input_tokens: 0 }, { current_usage: null }, { total_input_tokens: undefined }, { context_window_size: 0 }]) {
    assert.equal(run({ session_id: 'real', model: { display_name: 'Opus' }, context_window: { ...real, ...none } }), 'Opus\n');
    assert.deepEqual(saved(), { window: undefined, percent: 15 });
  }
});
