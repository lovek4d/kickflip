import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from './temp-dir.mjs';
import { read, update, updateSync, settingsFile, readCodexShare, setCodexShare, readAutoUpdate, setAutoUpdate, readLandTests, setLandTests, MAX_LAND_TESTS, readBoardDefaults, setBoardDefault, readInstall, setInstall, readTestMinutes, setTestMinutes, TEST_MINUTES, readBuildersNormalPriority, setBuildersNormalPriority, readTestsNormalPriority, setTestsNormalPriority, readIdleNotification, readPushMinutes, setPushMinutes, setIdleNotification } from './hub-settings.mjs';
import { setPauseAt } from './usage-gate.mjs';
import { writeHubRules, readHubRules } from '../hub/rules.mjs';
import { lockWaits } from '../hub/locks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const home = () => tempDir('hub-settings-');

test('read gives {} for a missing, broken or non-object file, and update keeps the keys it does not change', async () => {
  const h = home();
  assert.deepEqual(read(h), {});
  fs.mkdirSync(path.dirname(settingsFile(h)), { recursive: true });
  for (const bad of ['{', 'null', '[]', '"x"']) { fs.writeFileSync(settingsFile(h), bad); assert.deepEqual(read(h), {}); }
  await update(() => ({ rules: ['kept'], pauseAt: 80 }), h);
  await setAutoUpdate(false, h);
  assert.deepEqual(read(h), { rules: ['kept'], pauseAt: 80, autoUpdate: false });
  assert.equal(readAutoUpdate(h), false);
  await setAutoUpdate(true, h);
  assert.equal(readAutoUpdate(h), true);
});

test('an update that throws writes nothing and leaves no lock behind', async () => {
  const h = home();
  await update(() => ({ pauseAt: 70 }), h);
  await assert.rejects(update(() => { throw new Error('no'); }, h), { message: 'no' });
  assert.deepEqual(read(h), { pauseAt: 70 });
  assert.equal(fs.existsSync(`${settingsFile(h)}.lock`), false);
});

test('the setters refuse a bad value with a status and write nothing', async () => {
  const h = home();
  await assert.rejects(setLandTests('0', h), { status: 400 });
  await assert.rejects(setCodexShare('maybe', { usable: true }, h), { status: 400 });
  await assert.rejects(setCodexShare('always', { usable: false, words: 'No Codex.', fix: 'codex login' }, h), { status: 409 });
  assert.equal(fs.existsSync(settingsFile(h)), false);
  assert.equal(readLandTests(h), MAX_LAND_TESTS);
  assert.equal(await setLandTests('3', h), 3);
  assert.equal(readCodexShare({ usable: true }, h), 'auto');
});

// docs/adr/2026-12-04-1930-hub-settings-set-the-test-time-limit-and-test-script-priority.md
test('Test time limit reads 15 minutes until set, and saves 5 to 240 in steps of 5', async () => {
  const h = home();
  assert.equal(readTestMinutes(h), TEST_MINUTES);
  assert.equal(TEST_MINUTES, 15);
  for (const value of ['0', '7', '245', '1.5', 'x']) await assert.rejects(setTestMinutes(value, h), { status: 400, message: 'test-minutes takes 5 to 240 minutes, in steps of 5' });
  assert.equal(await setTestMinutes('45', h), 45);
  assert.equal(readTestMinutes(h), 45);
});

// docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
test('Builders and Test Suites priority read Background until set to Normal, save only those two words, and a stored test scripts On reads Normal', async () => {
  for (const [isNormal, set, key, route] of [[readBuildersNormalPriority, setBuildersNormalPriority, 'buildersNormalPriority', 'builders-normal-priority'], [readTestsNormalPriority, setTestsNormalPriority, 'testsNormalPriority', 'tests-normal-priority']]) {
    const h = home();
    fs.mkdirSync(path.dirname(settingsFile(h)), { recursive: true });
    assert.equal(isNormal(h), false);
    for (const value of ['on', 'yes']) await assert.rejects(set(value, h), { status: 400, message: `${route} takes background or normal` });
    assert.equal(await set('normal', h), true);
    assert.equal(isNormal(h), true);
    assert.equal(await set('background', h), false);
    assert.deepEqual(read(h), { [key]: false });
  }
  const h = home();
  fs.mkdirSync(path.dirname(settingsFile(h)), { recursive: true });
  fs.writeFileSync(settingsFile(h), JSON.stringify({ testsNormalPriority: true }));
  assert.deepEqual([readTestsNormalPriority(h), readBuildersNormalPriority(h)], [true, false]);
});

// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md,
// docs/adr/2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md
test("Board defaults read their built-ins until settings.json says otherwise, Automatically stage split tickets on, Pull in issues off and the rest off, and save on or off, or Pull in issues' words, for their keys only", async () => {
  const h = home();
  assert.deepEqual(readBoardDefaults(h), { auto_build: false, auto_review: false, auto_merge: false, stage_splits: true, auto_close: false, auto_implement: false, pull_issues: 'off', linear_mirror: false });
  await setBoardDefault('auto_review', 'on', h);
  await setBoardDefault('auto_merge', 'off', h);
  await setBoardDefault('stage_splits', 'off', h);
  assert.deepEqual(read(h).boardDefaults, { auto_review: true, auto_merge: false, stage_splits: false });
  assert.deepEqual(readBoardDefaults(h), { auto_build: false, auto_review: true, auto_merge: false, stage_splits: false, auto_close: false, auto_implement: false, pull_issues: 'off', linear_mirror: false });
  await assert.rejects(setBoardDefault('auto_review', 'yes', h), { status: 400, message: 'auto-review takes on or off' });
  await assert.rejects(setBoardDefault('prs', 'on', h), { status: 400, message: 'no board default "prs"' });
  await assert.rejects(setBoardDefault('pull_issues', 'on', h), { status: 400, message: 'pull-issues takes off, assigned or all' });
  assert.deepEqual(read(h).boardDefaults, { auto_review: true, auto_merge: false, stage_splits: false });
  assert.equal(await setBoardDefault('pull_issues', 'assigned', h), 'assigned');
  assert.equal(readBoardDefaults(h).pull_issues, 'assigned');
  assert.equal(await setBoardDefault('linear_mirror', 'on', h), true);
  assert.equal(readBoardDefaults(h).linear_mirror, true);
});

// docs/adr/2026-12-05-1700-the-idle-push-is-one-hub-setting-on-by-default.md
test('the idle push is one Hub setting, on until turned off, stored as idleNotification: false', async () => {
  const h = home();
  fs.mkdirSync(path.dirname(settingsFile(h)), { recursive: true });
  assert.equal(readIdleNotification(h), true);
  await setIdleNotification(false, h);
  assert.deepEqual([read(h).idleNotification, readIdleNotification(h)], [false, false]);
  await setIdleNotification(true, h);
  assert.deepEqual(['idleNotification' in read(h), readIdleNotification(h)], [false, true]);
});

// docs/adr/2026-12-05-1603-the-minutes-before-the-idle-and-stalled-pushes-are-one-hub-setting.md
test('Push after N minutes reads 15 until set, and saves 5 to 240 in steps of 5 as pushMinutes', async () => {
  const h = home();
  fs.mkdirSync(path.dirname(settingsFile(h)), { recursive: true });
  assert.equal(readPushMinutes(h), 15);
  for (const value of ['0', '7', '245', '1.5', 'x']) await assert.rejects(setPushMinutes(value, h), { status: 400, message: 'push-minutes takes 5 to 240 minutes, in steps of 5' });
  assert.equal(await setPushMinutes('30', h), 30);
  assert.deepEqual([read(h).pushMinutes, readPushMinutes(h)], [30, 30]);
});

test('a pause-at and a hub rules edit made at once both survive, in this process and across processes', async () => {
  const h = home();
  const home0 = process.env.HOME;
  process.env.HOME = h;
  try {
    await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? setPauseAt(75, { home: h }) : writeHubRules([{ id: `r${i}`, text: 'x' }]))));
    assert.equal(read(h).pauseAt, 75);
    assert.equal(readHubRules().length, 1);
  } finally { process.env.HOME = home0; }

  const child = (code) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, HOME: h, KICKFLIP_LOCK_TIMEOUT_MS: '60000', KICKFLIP_LOCK_RETRY_MS: '0' }, stdio: 'inherit' });
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`child exited ${c}`))));
  });
  const settings = JSON.stringify(path.join(here, 'hub-settings.mjs'));
  await Promise.all(Array.from({ length: 8 }, (_, i) => child(`
    import { update } from ${settings};
    for (let n = 0; n < 15; n++) await update((file) => ({ ...file, ['k${i}']: n }));`)));
  const file = read(h);
  for (let i = 0; i < 8; i++) assert.equal(file[`k${i}`], 14, `k${i} kept its last write`);
  assert.equal(file.pauseAt, 75);
});

test('updateSync writes before it returns and leaves no lock behind', async () => {
  const h = home();
  await update(() => ({ a: 1 }), h);
  updateSync((file) => ({ ...file, b: 2 }), h);
  assert.deepEqual(read(h), { a: 1, b: 2 });
  assert.equal(fs.existsSync(`${settingsFile(h)}.lock`), false);
  await update((file) => ({ ...file, c: 3 }), h);
  assert.deepEqual(read(h), { a: 1, b: 2, c: 3 });
});

test('the install choice reads null until init records fork or base, and refuses another word', async () => {
  const h = home();
  assert.equal(readInstall(h), null);
  setInstall('fork', h);
  assert.equal(readInstall(h), 'fork');
  setInstall('base', h);
  assert.deepEqual(read(h), { install: 'base' });
  assert.throws(() => setInstall('both', h), { status: 400 });
  assert.equal(readInstall(h), 'base');
});

test('setInstall waits out a held settings lock and has written the choice when it returns', async (t) => {
  const h = home();
  fs.mkdirSync(path.dirname(settingsFile(h)), { recursive: true });
  // A live holder that drops the lock once its release file is written. setInstall blocks this thread, so the release is
  // written from lockWaits' 'wait', which withFileLockSync emits on its first failed try, before it waits.
  const release = settingsFile(h) + '.release';
  const code = "const fs=require('fs');const l=process.argv[1]+'.lock';fs.mkdirSync(l);fs.writeFileSync(l+'/pid',String(process.pid));console.log('held');while(!fs.existsSync(process.argv[1]+'.release'))Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5);fs.rmSync(l,{recursive:true})";
  const holder = spawn(process.execPath, ['-e', code, settingsFile(h)], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => holder.once('exit', resolve));
  await new Promise((resolve) => holder.stdout.once('data', resolve));
  const waited = [];
  const releaseOnWait = (file) => { waited.push(file); fs.writeFileSync(release, ''); };
  lockWaits.once('wait', releaseOnWait);
  t.after(() => { lockWaits.off('wait', releaseOnWait); delete process.env.KICKFLIP_LOCK_RETRY_MS; });
  process.env.KICKFLIP_LOCK_RETRY_MS = '0';
  setInstall('fork', h);
  assert.deepEqual(waited, [settingsFile(h)], 'setInstall found the lock held and waited');
  assert.equal(readInstall(h), 'fork');
  await exited;
});
