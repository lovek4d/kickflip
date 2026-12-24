// [A failure's line says why, with the whole error folded under it](../docs/adr/2026-12-24-1000-a-failures-line-says-why-with-the-whole-error-folded.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildFailure } from './build-log.mjs';
import { hubText } from '../board/hub-lines.mjs';
import { failureError } from '../shared/failure.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const dir = tempDir('kf-build-log-');
const logOf = (words) => { const file = path.join(dir, 'build.log'); fs.writeFileSync(file, words); return file; };
const lineOf = ({ why }) => hubText('run-failed', { code: 1, why });

test("a script's own failure folds the last 20 lines of its log, each whole, blank ones left out", async () => {
  const lines = Array.from({ length: 30 }, (_, i) => `${i} ${'x'.repeat(500)}`);
  const end = await buildFailure(logOf(`${lines.join('\n\n')}\n`), { code: 1 });
  assert.equal(end.whole, lines.slice(-20).join('\n'));
  assert.deepEqual([end.why, end.logged, end.reason], [undefined, false, 'The build script exited with code 1.']);
  assert.equal(lineOf(end), 'Build failed (exit 1)');
  assert.equal((await buildFailure(logOf('one\n'), { code: 1 })).whole, 'one');
  assert.equal((await buildFailure(logOf(''), { code: 1 })).whole, '');
});

test('a failure the hub knows the reason of says it, over the log and the whole error', async () => {
  const error = failureError("Couldn't open try port 8504: access denied", 'Warning: client version\naccess denied');
  const known = await buildFailure(logOf('port 1\n'), { code: 1, error });
  assert.equal(lineOf(known), "Build failed (exit 1): Couldn't open try port 8504: access denied");
  assert.equal(known.whole, 'port 1\nWarning: client version\naccess denied');
  const stopped = await buildFailure(logOf('port 1\n'), { code: null, signal: 'SIGKILL' });
  assert.deepEqual([lineOf(stopped), stopped.whole], ['Build failed (exit 1): The build script was stopped by SIGKILL', 'port 1']);
  const locked = await buildFailure(logOf('errSecInternalComponent\nend\n'), { code: 1 });
  assert.deepEqual([lineOf(locked), locked.whole], ['Build failed (exit 1): Unlock the login keychain on the host', 'errSecInternalComponent\nend']);
});
