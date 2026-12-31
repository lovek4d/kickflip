// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { deadRunDirs, hostTmpEnv, inRunDir, isRunDir, makeRunDir, removeRunDirs, runDir, tmpHome } from './run-dir.mjs';
import { home } from './scratch-home.mjs';

const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;

test('a run folder is made under ~/.claude/kickflip/tmp and named by its process', () => {
  const dir = makeRunDir();
  assert.equal(path.dirname(dir), path.join(home, '.claude', 'kickflip', 'tmp'));
  assert.match(path.basename(dir), new RegExp(`^run-${process.pid}-\\w{6}$`));
  assert.ok(isRunDir(dir));
  assert.equal(isRunDir(path.join(dir, 'x-abcdef')), false, 'a folder in one is not one');
  assert.equal(isRunDir('/var/folders/x/T/run-12-abcdef'), false, 'nor is one elsewhere');
});

test("a process in a run folder uses it, and one that isn't, or whose folder is gone, makes its own once, which goes as it exits", () => {
  const code = `import { runDir } from ${JSON.stringify(new URL('./run-dir.mjs', import.meta.url).href)}; console.log(JSON.stringify([runDir(), runDir(), process.pid]));`;
  const dirsOf = (TMPDIR) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, TMPDIR } }));
  const held = makeRunDir();
  assert.equal(dirsOf(held)[0], held);
  assert.ok(fs.existsSync(held), 'it leaves a folder it did not make');
  for (const TMPDIR of [home, path.join(tmpHome(), 'run-1-gonegg')]) {
    const [dir, again, pid] = dirsOf(TMPDIR);
    assert.equal(again, dir);
    assert.ok(path.basename(dir).startsWith(`run-${pid}-`));
    assert.equal(fs.existsSync(dir), false);
  }
  assert.ok(isRunDir(runDir()), 'this test runs in one');
});

test('the dead run folders are those whose process is gone', () => {
  const dead = path.join(tmpHome(), `run-${deadPid()}-abcdef`);
  fs.mkdirSync(dead, { recursive: true });
  const live = makeRunDir();
  fs.mkdirSync(path.join(tmpHome(), 'someone-elses'));
  assert.deepEqual(deadRunDirs(), [dead]);
  assert.ok(fs.existsSync(live));
  assert.deepEqual(deadRunDirs(path.join(home, 'none')), []);
});

// [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
test('removeRunDirs removes the folders of the processes it names, but for one still alive', async () => {
  const [ended, other] = [deadPid(), deadPid()].map((pid) => {
    const dir = path.join(tmpHome(), `run-${pid}-abcdef`);
    fs.mkdirSync(path.join(dir, 'scratch'), { recursive: true });
    return { pid, dir };
  });
  const live = makeRunDir();
  await removeRunDirs([ended.pid, process.pid], home);
  assert.deepEqual([ended.dir, other.dir, live].map((dir) => fs.existsSync(dir)), [false, true, true]);
});

test("a command started through inRunDir keeps its pid and has a run folder of that pid as its TMPDIR, and hostTmpEnv gives back the starter's", () => {
  const print = 'console.log(JSON.stringify({ pid: process.pid, args: process.argv.slice(1), env: process.env }))';
  const start = (env) => {
    const [command, ...args] = inRunDir([process.execPath, '-e', print, 'a b', '$HOME']);
    const r = spawnSync(command, args, { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return { ...JSON.parse(r.stdout), spawned: r.pid };
  };
  const { TMPDIR: _, KICKFLIP_HOST_TMPDIR: __, ...bare } = process.env;
  const child = start({ ...bare, TMPDIR: '/host tmp/' });
  assert.equal(child.pid, child.spawned);
  assert.deepEqual(child.args, ['a b', '$HOME']);
  assert.ok(child.env.TMPDIR.startsWith(path.join(tmpHome(), `run-${child.pid}-`)));
  assert.ok(isRunDir(child.env.TMPDIR) && fs.existsSync(child.env.TMPDIR));
  assert.equal(hostTmpEnv(child.env).TMPDIR, '/host tmp/');
  assert.equal(hostTmpEnv(start(child.env).env).TMPDIR, '/host tmp/', 'through an agent an agent started');
  assert.ok(!('TMPDIR' in hostTmpEnv(start(bare).env)), 'none, for a starter that had none');
  assert.deepEqual(hostTmpEnv({ TMPDIR: '/x' }), { TMPDIR: '/x' }, 'an env no agent was started with stays');
});
