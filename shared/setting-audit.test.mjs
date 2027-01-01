// docs/adr/2026-12-24-0951-every-setting-change-is-an-audit-line-kept-for-good.md
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './temp-dir.mjs';
import { HUB, ORCHESTRATOR, OWNER, actorFromEnv, asActor, kickflipActor, stampEnv } from '../board/actor.mjs';
import { audit, boardAudit, hubAudit, settingLines } from './audit.mjs';
import { dayFilesOf, localDay, sweepDays } from './retention.mjs';
import { SETTING, readSettingLines } from './setting-audit.mjs';
import { setAgentModel, setBoardDefault, setThinking, update } from './hub-settings.mjs';
import { addReviewer, editReviewer, removeReviewer } from './reviewer-list.mjs';
import { readManifest, writeManifest } from '../hub/boards.mjs';
import { writeSecret } from '../hub/secrets.mjs';
import { publicKey } from '../hub/push.mjs';
import { setPREmoji, setSlackOn } from '../hub/slack.mjs';
import { addRule, writeHubRules } from '../hub/rules.mjs';
import { addRuleTo, editRuleIn, removeRuleFrom, saveBoardDefault, saveBoardDescription, saveBoardSettings } from '../board/settings.mjs';
import { addSchedule, fireSchedules, removeSchedule, setSchedule } from '../board/schedules.mjs';
import { deleteScript, writeScript } from '../board/build-script.mjs';
import { useKickflipCopy } from '../board/script-homes.mjs';
import { setRunRelease } from '../board/permissions.mjs';
import { editJSON } from '../board/files.mjs';

const KICKFLIP = fileURLToPath(new URL('../bin/kickflip.mjs', import.meta.url));
let home;
let site;
const kf = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
beforeEach(() => {
  home = fs.realpathSync(tempDir('setting-audit-'));
  process.env.HOME = home;
  site = kf('sites', 'shop');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json' });
  write(path.join(site, 'data', 'items.json'), { title: 'Shop', items: [] });
  write(kf('sites', 'desk', 'board.json'), { title: 'Desk', items: 'data/items.json', auto_merge: false, pull_issues: 'off' });
  write(kf('manifest.json'), { sites: {
    shop: { dir: site, cmd: ['node', '/k/board/server.mjs', site], title: 'Shop' },
    desk: { dir: kf('sites', 'desk'), cmd: ['node', '/k/board/server.mjs', kf('sites', 'desk')], title: 'Desk' },
    learn: { dir: kf('learn'), title: 'Learn' },
  } });
});

// The lines but their time, as [setting, old, new], after checking that actor made each.
const moved = (log, actor = OWNER) => readSettingLines(log).map((e) => { assert.deepEqual(e.actor, actor); return [e.setting, e.old, e.new]; });
const ofBoard = (actor) => moved(boardAudit(site), actor);
const ofHub = (actor) => moved(hubAudit(), actor);

test('a Board setting is one line with who, its old value and its new one, and a save that moves nothing writes none', async () => {
  await asActor(OWNER, () => saveBoardSettings(site, { skip_draft: true, github_login: 'Me' }));
  await asActor(OWNER, () => saveBoardSettings(site, { skip_draft: true }));
  await asActor(OWNER, () => saveBoardSettings(site, { skip_draft: false }));
  assert.deepEqual(ofBoard(), [['skip_draft', undefined, true], ['github_login', undefined, 'Me'], ['skip_draft', true, false]]);
  assert.ok(Date.parse(readSettingLines(boardAudit(site))[0].at));
});

test("the Agents model and each thinking level are lines of the hub's, naming the runs and the model", async () => {
  await asActor(OWNER, () => setAgentModel('opus'));
  await asActor(OWNER, () => setThinking('builders', 'opus', 'high'));
  await asActor(OWNER, () => setThinking('builders', 'opus', 'default'));
  assert.deepEqual(ofHub(), [['agentModel', undefined, 'opus'], ['thinking.builders.opus', undefined, 'high'], ['thinking.builders.opus', 'high', undefined]]);
});

test('an agent the board launched is named with its run', async () => {
  const run = { key: 'items/T-1', agent: 'main', label: 'Builder' };
  const builder = actorFromEnv(stampEnv('builder', run));
  await asActor(builder, () => saveBoardSettings(site, { skip_draft: true }));
  assert.deepEqual(ofBoard(builder), [['skip_draft', undefined, true]]);
});

test('Hub settings get theirs, each Board default and overnight job by its name, and a new key in either file needs no code', async () => {
  await asActor(OWNER, () => update((file) => ({ ...file, pauseAt: 80, overnight: { triage: false }, brand_new: { a: 1 } })));
  await asActor(OWNER, () => update((file) => { file.brand_new.a = 2; return file; }));
  await asActor(OWNER, () => editJSON(path.join(site, 'board.json'), (cfg) => { cfg.brand_new = 'x'; }));
  assert.deepEqual(ofHub(), [['pauseAt', undefined, 80], ['overnight.triage', undefined, false], ['brand_new', undefined, { a: 1 }], ['brand_new', { a: 1 }, { a: 2 }]]);
  assert.deepEqual(ofBoard(), [['brand_new', undefined, 'x']]);
});

test("the code's own running state gets no line: the Tailscale pick, a board's home and a schedule firing", async () => {
  await update((file) => ({ ...file, tailscale: { cli: 'ts' } }));
  await editJSON(path.join(site, 'board.json'), (cfg) => { cfg.home = home; });
  await asActor(OWNER, () => addSchedule(site, 'tidy', { text: 'Tidy up', cadence: 'every 1h' }));
  assert.deepEqual((await fireSchedules(site, [])).lines.length, 1);
  assert.deepEqual(ofHub(), []);
  assert.deepEqual(ofBoard(), [['schedules.tidy', undefined, { id: 'tidy', text: 'Tidy up', cadence: 'every 1h' }]]);
});

test('a schedule and a rule, the hub\'s or a board\'s, are each their own line as they are added, changed and removed', async () => {
  await asActor(ORCHESTRATOR, async () => {
    await addSchedule(site, 'a', { text: 'One', cadence: 'every 1h' });
    await addSchedule(site, 'b', { text: 'Two', cadence: 'every 1h' });
    await setSchedule(site, 'a', { text: 'Uno', cadence: undefined });
    await removeSchedule(site, 'a');
    await removeSchedule(site, 'b');
  });
  const of = (id, text) => ({ id, text, cadence: 'every 1h' });
  assert.deepEqual(ofBoard(ORCHESTRATOR), [['schedules.a', undefined, of('a', 'One')], ['schedules.b', undefined, of('b', 'Two')],
    ['schedules.a', of('a', 'One'), of('a', 'Uno')], ['schedules.a', of('a', 'Uno'), undefined], ['schedules.b', of('b', 'Two'), undefined]]);

  await asActor(OWNER, () => writeHubRules(addRule([], { text: 'Hub rule' }).rules));
  assert.deepEqual(ofHub().map(([setting, old, now]) => [setting.replace(/\..*/, ''), old, now.text]), [['rules', undefined, 'Hub rule']]);
  fs.rmSync(path.join(site, 'data'), { recursive: true });
  await asActor(OWNER, async () => {
    const id = (await addRuleTo(site, { text: 'First', by: 'owner' })).lines[0].slice(3);
    await editRuleIn(site, id, { text: 'Second' });
    await removeRuleFrom(site, id, {});
  });
  assert.deepEqual(ofBoard().map(([, old, now]) => [old?.text, now?.text]), [[undefined, 'First'], ['First', 'Second'], ['Second', undefined]]);
});

test('a script is kept in full, saved, replaced and deleted, in a log only its user can read, and so is turning its copy off', async () => {
  // A day file an earlier version made, readable by others.
  fs.writeFileSync(path.join(site, 'data', `audit-${localDay(new Date())}.jsonl`), '', { mode: 0o644 });
  await asActor(OWNER, async () => {
    await writeScript(site, 'build', '#!/bin/sh\none\n');
    await writeScript(site, 'build', '#!/bin/sh\none\n');
    await writeScript(site, 'build', '#!/bin/sh\ntwo\n');
    await useKickflipCopy(site, 'build', false, ['build']);
    await deleteScript(site, 'build', ['build']);
  });
  assert.deepEqual(ofBoard(), [['script build', undefined, '#!/bin/sh\none\n'], ['script build', '#!/bin/sh\none\n', '#!/bin/sh\ntwo\n'],
    ['scripts.off', undefined, ['build']], ['script build', '#!/bin/sh\ntwo\n', undefined]]);
  assert.equal(fs.statSync(dayFilesOf(boardAudit(site))[0].file).mode & 0o777, 0o600);
});

test('the Run release script box is a line when it moves', async () => {
  const folder = path.join(home, 'repo');
  await asActor(OWNER, async () => {
    await writeScript(site, 'release', '#!/bin/sh\n');
    await setRunRelease(folder, site, false);
    await setRunRelease(folder, site, true);
    await setRunRelease(folder, site, true);
    await setRunRelease(folder, site, false);
  });
  assert.deepEqual(ofBoard(), [['script release', undefined, '#!/bin/sh\n'], ['permission runRelease', false, true], ['permission runRelease', true, false]]);
});

test("a board's description and look are its own lines, a page's the hub's, and the manifest's running state none", async () => {
  await asActor(OWNER, () => saveBoardDescription(site, 'Sells things'));
  await asActor(OWNER, async () => {
    const m = readManifest();
    m.sites.shop.restart_at = 5;
    m.sites.shop.color = '#fff';
    m.sites.learn.icon = 'book';
    m.sites.fresh = { dir: kf('fresh'), icon: 'star' };
    await writeManifest(m);
  });
  assert.deepEqual(ofBoard(), [['description', undefined, 'Sells things'], ['color', undefined, '#fff']]);
  assert.deepEqual(ofHub(), [['/learn icon', undefined, 'book']]);
});

test('Slack and the reviewer list are settings of the hub', async () => {
  await asActor(OWNER, async () => {
    await setSlackOn(true);
    await setPREmoji('merged', 'tada');
    const { entry } = await addReviewer({ name: 'Ada', github: 'ada' });
    await editReviewer(entry.id, { name: 'Ada L' });
    await removeReviewer(entry.id);
  });
  assert.deepEqual(ofHub().map(([setting, old, now]) => [setting.replace(/^(reviewers)\..*/, '$1'), old?.name ?? old, now?.name ?? now]),
    [['slack.on', undefined, true], ['slack.pr_emoji.merged', undefined, 'tada'], ['reviewers', undefined, 'Ada'], ['reviewers', 'Ada', 'Ada L'], ['reviewers', 'Ada L', undefined]]);
});

test("a key is set, replaced or removed, with its workspace, and its value is nowhere in the log", async () => {
  asActor(OWNER, () => {
    writeSecret('linear', { key: 'lin_api_one', workspace: 'Acme', saved_at: '1' });
    // Linear refusing the key, and answering it again, is the code's own mark.
    writeSecret('linear', { key: 'lin_api_one', workspace: 'Acme', saved_at: '1', refused_at: '2' });
    writeSecret('linear', { key: 'lin_api_two', workspace: 'Acme', saved_at: '3' });
    writeSecret('linear', null);
    publicKey();
    publicKey();
  });
  const said = readSettingLines(hubAudit());
  assert.deepEqual(said.map((e) => [e.setting, e.change, e.workspace]), [['linear key', 'set', 'Acme'], ['linear key', 'replaced', 'Acme'], ['linear key', 'removed', 'Acme'], ['push key', 'set', undefined]]);
  const text = fs.readFileSync(dayFilesOf(hubAudit())[0].file, 'utf8');
  assert.doesNotMatch(text, /lin_api/);
  assert.ok(!text.includes(JSON.parse(fs.readFileSync(kf('push', 'vapid.json'), 'utf8')).d));
});

test('a Board default is one line of the hub\'s naming the boards that take it, whose own files get none', async () => {
  await asActor(OWNER, () => saveBoardDefault('auto_merge', 'on'));
  await asActor(OWNER, () => saveBoardDefault('pull_issues', 'all', { from: 'now' }));
  await asActor(OWNER, () => saveBoardDefault('auto_merge', 'on'));
  assert.deepEqual(readSettingLines(hubAudit()).map(({ at, call, actor, ...e }) => e), [
    { setting: 'boardDefaults.auto_merge', new: true, boards: ['/shop'] },
    { setting: 'boardDefaults.pull_issues', new: 'all', boards: ['/shop'], from: 'now' },
  ]);
  assert.ok(JSON.parse(fs.readFileSync(path.join(site, 'board.json'), 'utf8')).pull_issues_since, 'the mark is made');
  assert.deepEqual(ofBoard(), []);
});

test('the sweep keeps a setting line past 30 days and drops its neighbours, and a day with none goes whole', async () => {
  const log = hubAudit();
  const now = new Date();
  const ago = (days) => new Date(now.getTime() - days * 86400_000);
  const call = (reason, days) => audit(log, { call: 'triage', result: 'sent', reason, inputs: {} }, { now: ago(days) });
  call('old', 31);
  const [{ file }] = dayFilesOf(log);
  const line = JSON.stringify({ at: ago(31).toISOString(), call: SETTING, setting: 'pauseAt', old: 80, new: 90, actor: OWNER });
  fs.appendFileSync(file, `${line}\n{"cut short\n`);
  call('older', 40);
  call('new', 1);
  const keep = (e) => e.call === SETTING;
  assert.deepEqual(await sweepDays(log, 30, now, { keep }), [`audit-${localDay(ago(40))}.jsonl`]);
  assert.equal(fs.readFileSync(file, 'utf8'), `${line}\n`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(await sweepDays(log, 30, now, { keep }), [], 'a second sweep leaves it');
  assert.deepEqual(readSettingLines(log).map((e) => e.new), [90], 'read back past 30 days');
  assert.equal(dayFilesOf(log).length, 2);
});

test('kickflip audit --settings prints when, who, the setting and old → new, and who a kickflip command acts as', async () => {
  const run = (args, env = {}) => execFileSync(process.execPath, [KICKFLIP, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR, ...env } });
  assert.equal(run(['audit', '--settings']), 'No setting has changed since setting changes were first recorded.\n');
  run(['usage-gate', 'pause-at', '80']);
  run(['usage-gate', 'pause-at', '90'], { CLAUDECODE: '1' });
  await asActor(HUB, () => setBoardDefault('auto_close', 'on', home, { boards: ['/a', '/b'] }));
  asActor(OWNER, () => writeSecret('linear', { key: 'k', workspace: 'Acme' }));
  audit(hubAudit(), { call: 'usage-pause', result: 'paused', reason: 'x', inputs: {} });
  const printed = run(['audit', '--settings']).trimEnd().split('\n').map((l) => l.replace(/^\S+ /, ''));
  assert.deepEqual(printed, [
    'setting by owner: pauseAt: unset → 80',
    'setting by orchestrator: pauseAt: 80 → 90',
    'setting by hub: boardDefaults.auto_close: unset → true (boards: /a, /b)',
    'setting by owner: linear key: set (workspace: Acme)',
  ]);
  assert.match(run(['audit']), /setting by owner: pauseAt: unset → 80\n[^]*usage-pause: paused\. x/);
  assert.throws(() => run(['audit', 'x']), /audit does not take x/);
  assert.deepEqual([kickflipActor({}), kickflipActor({ CLAUDECODE: '1' })], [OWNER, ORCHESTRATOR]);
  assert.deepEqual(settingLines([]).length, 1);
});
