import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { codexSandboxFault } from './codex-sandbox.mjs';
import { tempDir } from './temp-dir.mjs';

// A stand-in codex: --version prints its version; otherwise it runs the probe's git add in the --cd folder, unless
// REFUSE is set, which stands for a sandbox that keeps the git dir read-only: it adds nothing and exits 1.
function standIn(t, { refuse }) {
  const dir = tempDir('codex-sandbox-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'codex');
  fs.writeFileSync(bin, `#!/bin/sh
[ "$1" = "--version" ] && { echo "codex-cli 0.178.0"; exit 0; }
${refuse ? 'echo "index.lock: Operation not permitted" >&2; exit 1' : 'cd "$2" && git add probe.txt'}
`, { mode: 0o755 });
  return bin;
}
const launchArgs = ({ cwd, prompt }) => ['exec', cwd, prompt];

test('a sandbox that refuses the index write is a fault naming the version and the lock path', async (t) => {
  const fault = await codexSandboxFault({ bin: standIn(t, { refuse: true }), launchArgs });
  assert.equal(fault.version, 'codex-cli 0.178.0');
  assert.match(fault.path, /index\.lock$/);
  assert.match(fault.words, /codex-cli 0\.178\.0/);
  assert.ok(fault.words.includes(fault.path));
});

test('a sandbox that lets git add through is no fault', async (t) => {
  assert.equal(await codexSandboxFault({ bin: standIn(t, { refuse: false }), launchArgs }), null);
});
