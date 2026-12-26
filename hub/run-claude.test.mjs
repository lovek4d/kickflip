// [A claude's pipes are read once more before they're dropped](../docs/adr/2026-12-26-0109-a-claudes-pipes-are-read-once-more-before-theyre-dropped.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { shAwaits } from '../shared/test-helpers.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Blocks this thread, so the event loop reads nothing until the script that writes file has exited.
const blockUntilExited = (file) => {
  for (let i = 0; !fs.existsSync(file); i++) { assert.ok(i < 1000, `${file} was never written`); pause(10); }
  pause(100);
};

test('runClaude keeps what claude wrote when its exit is seen before its output is read', async (t) => {
  const { runClaude } = await import('./sessions.mjs');
  const dir = tempDir('run-claude-');
  const [go, wrote, otherWrote, leftover] = ['go', 'wrote', 'other-wrote', 'leftover.pid'].map((name) => path.join(dir, name));
  const holding = path.join(dir, 'claude');
  fs.writeFileSync(holding, `#!/bin/sh\nsleep 30 &\necho $! > '${leftover}'\n${shAwaits(go)}\necho started\n: > '${wrote}'\n`, { mode: 0o755 });
  const was = process.env.KICKFLIP_CLAUDE;
  t.after(() => {
    if (was === undefined) delete process.env.KICKFLIP_CLAUDE; else process.env.KICKFLIP_CLAUDE = was;
    try { process.kill(Number(fs.readFileSync(leftover, 'utf8')), 'SIGKILL'); } catch {}
  });
  process.env.KICKFLIP_CLAUDE = holding;
  const claude = runClaude(['--bg'], { cwd: dir, cutoff: undefined, settle: 0 });
  // Another child, whose output and exit both wait when the event loop next looks. Reading its output lets claude write
  // and exit, so one reap finds both children gone while claude's output is still in its pipe.
  const other = spawn('sh', ['-c', `echo; : > '${otherWrote}'`], { stdio: ['ignore', 'pipe', 'ignore'] });
  other.stdout.once('data', () => { fs.writeFileSync(go, ''); blockUntilExited(wrote); });
  blockUntilExited(otherWrote);
  const r = await claude;
  assert.deepEqual([r.status, r.stdout], [0, 'started\n']);
});
