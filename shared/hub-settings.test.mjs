import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from './temp-dir.mjs';
import { read, update, settingsFile, readCodexShare, setCodexShare, readAutoUpdate, setAutoUpdate, readBoardDefaults, setBoardDefault, readBuildersNormalPriority, setBuildersNormalPriority, readTestsNormalPriority, setTestsNormalPriority, agentModelFor, effortArgs, readAgentModel, readThinking, setAgentModel, setThinking, CONTEXT_CAP, readResumeUpTo, setResumeUpTo, readSplitPRsOver, setSplitPRsOver } from './hub-settings.mjs';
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
  await assert.rejects(setCodexShare('maybe', { usable: true }, h), { status: 400 });
  const usable = /** @type {any} */ ({ usable: true });
  for (const old of ['auto', 'always']) await assert.rejects(setCodexShare(old, usable, h), { status: 400, message: 'codex-share takes off or on' });
  await assert.rejects(setCodexShare('on', { usable: false, words: 'No Codex.', fix: 'codex login' }, h), { status: 409 });
  assert.equal(fs.existsSync(settingsFile(h)), false);
  assert.equal(readCodexShare({ usable: true }, h), 'on');
});

// [A big build becomes a stack of PRs after it's built](../docs/adr/2026-12-31-2130-a-big-build-becomes-a-stack-of-prs-after-its-built.md)
test('Split PRs over is 2,500 unless set, any whole number from 500 to 20,000, and a bad stored value reads as 2,500', async () => {
  const h = home();
  assert.equal(readSplitPRsOver(h), 2500);
  assert.equal(await setSplitPRsOver('3200', h), 3200);
  for (const bad of ['499', '20001', '2500.5', '']) await assert.rejects(setSplitPRsOver(bad, h), { status: 400, message: 'split-prs-over takes a whole number from 500 to 20000' });
  assert.equal(readSplitPRsOver(h), 3200);
  await update((file) => ({ ...file, splitPRsOver: '3200' }), h);
  assert.equal(readSplitPRsOver(h), 2500);
});

// [How long a session can be and still resume is a hub setting](../docs/adr/2026-12-30-1905-how-long-a-session-can-be-and-still-resume-is-a-hub-setting.md)
test('Resume agents up to is 150k unless set, any whole number of thousands from 50k to 500k, and a bad stored value reads as 150k', async () => {
  const h = home();
  assert.equal(readResumeUpTo(h), 150);
  assert.equal(CONTEXT_CAP, 150_000);
  for (const n of [50, 500, 160, 263]) {
    assert.equal(await setResumeUpTo(String(n), h), n);
    assert.equal(readResumeUpTo(h), n);
  }
  for (const bad of ['49', '501', '150.5', '150k', '', 'x', null]) await assert.rejects(setResumeUpTo(bad, h), { status: 400, message: 'resume-up-to takes a whole number from 50 to 500' });
  assert.equal(read(h).resumeUpTo, 263, 'a refused value writes nothing');
  for (const bad of [49, 501, 160.5, '200', null, {}]) {
    await update((file) => ({ ...file, resumeUpTo: bad }), h);
    assert.equal(readResumeUpTo(h), 150, JSON.stringify(bad));
  }
});

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test('Agents is Auto until set: Auto is Sonnet or the model a brief names, and a fixed model wins over a brief', async () => {
  const h = home();
  assert.equal(readAgentModel(h), 'auto');
  await setAgentModel('opus', h);
  assert.equal(readAgentModel(h), 'opus');
  await update((file) => ({ ...file, agentModel: 'haiku' }), h);
  assert.equal(readAgentModel(h), 'auto', 'an unknown one stored');
  assert.deepEqual([agentModelFor('auto'), agentModelFor('auto', 'opus'), agentModelFor('sonnet', 'opus'), agentModelFor('opus')], ['sonnet', 'opus', 'sonnet', 'opus']);
});

test('a thinking level is kept for one model of one kind of run, default removes it, and only a picked one is a flag', async () => {
  const h = home();
  assert.equal(readThinking('builders', 'opus', h), 'default');
  await setThinking('builders', 'opus', 'high', h);
  await setThinking('agents', 'opus', 'low', h);
  assert.deepEqual(['builders', 'agents', 'orchestrators'].map((runs) => [readThinking(runs, 'opus', h), readThinking(runs, 'sonnet', h)]), [['high', 'default'], ['low', 'default'], ['default', 'default']]);
  await setThinking('builders', 'opus', 'default', h);
  assert.deepEqual(read(h), { thinking: { 'agents.opus': 'low' } });
  await assert.rejects(setThinking('agents', 'opus', 'auto', h), { status: 400 });
  assert.deepEqual([effortArgs('max'), effortArgs('default'), effortArgs(undefined)], [['--effort', 'max'], [], []]);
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

// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
test("Board defaults read their built-ins until settings.json says otherwise, all off, and save on or off, or Pull in issues' words, for their keys only", async () => {
  const h = home();
  assert.deepEqual(readBoardDefaults(h), { auto_merge: false, auto_close: false, auto_start: false, pull_issues: 'off', linear_mirror: false });
  await setBoardDefault('auto_close', 'on', h);
  await setBoardDefault('auto_merge', 'off', h);
  await setBoardDefault('auto_start', 'off', h);
  assert.deepEqual(read(h).boardDefaults, { auto_close: true, auto_merge: false, auto_start: false });
  assert.deepEqual(readBoardDefaults(h), { auto_merge: false, auto_close: true, auto_start: false, pull_issues: 'off', linear_mirror: false });
  await assert.rejects(setBoardDefault('auto_close', 'yes', h), { status: 400, message: 'auto-close takes on or off' });
  await assert.rejects(setBoardDefault('prs', 'on', h), { status: 400, message: 'no board default "prs"' });
  await assert.rejects(setBoardDefault('pull_issues', 'on', h), { status: 400, message: 'pull-issues takes off, assigned or all' });
  assert.deepEqual(read(h).boardDefaults, { auto_close: true, auto_merge: false, auto_start: false });
  assert.equal(await setBoardDefault('pull_issues', 'assigned', h), 'assigned');
  assert.equal(readBoardDefaults(h).pull_issues, 'assigned');
  assert.equal(await setBoardDefault('linear_mirror', 'on', h), true);
  assert.equal(readBoardDefaults(h).linear_mirror, true);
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

test('a setting waits out a held settings lock and is written when its save returns', async (t) => {
  const h = home();
  fs.mkdirSync(path.dirname(settingsFile(h)), { recursive: true });
  // A live holder that drops the lock once its release file is written, at lockWaits' 'wait', setAutoUpdate's first failed try.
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
  await setAutoUpdate(false, h);
  assert.deepEqual(waited, [settingsFile(h)], 'setAutoUpdate found the lock held and waited');
  assert.equal(readAutoUpdate(h), false);
  await exited;
});
