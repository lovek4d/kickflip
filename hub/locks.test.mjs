import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { lockWaits, withFileLock, withFileLockSync } from './locks.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const tmp = () => path.join(tempDir('locks-'), 'data.json');
const noWait = () => assert.fail('waited for the lock');

const lockOf = (file) => `${file}.lock`;
// file's lock as the process pid holds it, in place of any there.
const heldBy = (file, pid) => {
  fs.rmSync(lockOf(file), { recursive: true, force: true });
  fs.mkdirSync(lockOf(file));
  fs.writeFileSync(path.join(lockOf(file), `${pid}-test`), '');
};
const gonePid = () => spawnSync(process.execPath, ['-e', '']).pid;

// docs/adr/2026-11-09-2200-a-file-lock-records-its-holder-and-a-gone-holder-loses-it.md
test('a lock whose holder process is gone is taken at once, not after staleAfter', async () => {
  const file = tmp();
  heldBy(file, gonePid());
  assert.equal(await withFileLock(file, () => 'ran', { wait: noWait }), 'ran');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [], 'the lock is released');
});

// [A lock names its holder, so only a dead holder's lock is taken over](../docs/adr/2026-12-22-1405-a-lock-names-its-holder-so-only-a-dead-holders-is-taken-over.md)
for (const [how, take] of Object.entries({ waits: withFileLock, blocks: withFileLockSync })) {
  test(`a taker that ${how} and finds the dead holder's lock taken over by another waits for that one`, async (t) => {
    t.after(() => { delete process.env.KICKFLIP_LOCK_RETRY_MS; });
    process.env.KICKFLIP_LOCK_RETRY_MS = '0';
    const file = tmp();
    heldBy(file, gonePid());
    // The other takes it between this one's look and its takeover.
    lockWaits.once('takeover', () => heldBy(file, process.pid));
    const waitedOn = [];
    lockWaits.once('wait', () => { waitedOn.push(...fs.readdirSync(lockOf(file))); fs.rmSync(lockOf(file), { recursive: true }); });
    assert.equal(await take(file, () => 'ran'), 'ran');
    assert.deepEqual(waitedOn, [`${process.pid}-test`], "the other's lock stood");
  });

  test(`a lock a process was killed in the middle of taking over is free at once to a taker that ${how}`, async () => {
    const file = tmp();
    fs.mkdirSync(lockOf(file));
    const waits = [];
    const waited = (at) => waits.push(at);
    lockWaits.on('wait', waited);
    try { assert.equal(await take(file, () => 'ran'), 'ran'); } finally { lockWaits.off('wait', waited); }
    assert.deepEqual(waits, []);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
  });

  test(`a holder that ${how} and lost its lock leaves the new holder's in place, and its check throws`, async () => {
    const file = tmp();
    await take(file, (checkHeld) => {
      checkHeld();
      heldBy(file, process.pid);
      assert.throws(checkHeld, { code: 'ELOCKLOST' });
    });
    assert.deepEqual(fs.readdirSync(lockOf(file)), [`${process.pid}-test`]);
  });
}

test('a lock held by a live process still makes a waiter wait, saying so each time, then fail at its deadline', async () => {
  const file = tmp();
  let clock = 0;
  const waits = [];
  const said = [];
  const heard = (waited) => said.push(waited);
  lockWaits.on('wait', heard);
  try {
    await assert.rejects(
      withFileLock(file, () => withFileLock(file, () => {}, { timeout: 300, now: () => clock, wait: async (ms) => { waits.push(ms); clock += ms; } })),
      { code: 'ELOCKED' },
    );
  } finally { lockWaits.off('wait', heard); }
  assert.deepEqual(waits, [100, 100, 100, 100], 'it waits until the deadline has passed, then fails');
  assert.deepEqual(said, [file, file, file, file]);
  assert.equal(fs.existsSync(`${file}.lock`), false);
});

test("a live process's lock still goes stale by age", async () => {
  const file = tmp();
  heldBy(file, process.pid);
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(lockOf(file), `${process.pid}-test`), old, old);
  assert.equal(await withFileLock(file, () => 'ran', { wait: noWait }), 'ran');
});

// docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md
test('KICKFLIP_LOCK_RETRY_MS sets the pause between tries at a held lock', async (t) => {
  t.after(() => { delete process.env.KICKFLIP_LOCK_RETRY_MS; });
  process.env.KICKFLIP_LOCK_RETRY_MS = '0';
  const file = tmp();
  let clock = 0;
  const waits = [];
  await assert.rejects(
    withFileLock(file, () => withFileLock(file, () => {}, { now: () => clock, wait: async (ms) => { waits.push(ms); clock += 6_000; } })),
    { code: 'ELOCKED' },
  );
  assert.deepEqual(waits, [0, 0]);
});

test('withFileLockSync says it waits at a held lock, and takes it once the holder lets go', (t) => {
  t.after(() => { delete process.env.KICKFLIP_LOCK_RETRY_MS; });
  process.env.KICKFLIP_LOCK_RETRY_MS = '0';
  const file = tmp();
  fs.mkdirSync(`${file}.lock`, { recursive: true });
  fs.writeFileSync(path.join(`${file}.lock`, 'pid'), String(process.pid));
  const said = [];
  lockWaits.once('wait', (waited) => { said.push(waited); fs.rmSync(`${file}.lock`, { recursive: true }); });
  assert.equal(withFileLockSync(file, () => 'ran'), 'ran');
  assert.deepEqual(said, [file]);
  assert.equal(fs.existsSync(`${file}.lock`), false);
});
