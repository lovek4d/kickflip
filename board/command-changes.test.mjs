// A setting a command changes records when (page-changes.mjs), under the name the page's change to it sends, so an older
// one still on its way from a page never undoes it.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';
import { boardTimes, hubTimes, pageChanges, savedSettings } from './page-changes.mjs';
import { addRuleTo, editRuleIn, pickReviewers, removeRuleFrom, saveBoardDescription, saveBoardRules, saveBoardSettings, setBoardSetting, tickReviewers } from './settings.mjs';
import { addSchedule, removeSchedule, setSchedule } from './schedules.mjs';
import { writeScript } from './build-script.mjs';
import { setCodexShare } from '../shared/hub-settings.mjs';
import { setKeepGoing, setPauseAt } from '../shared/usage-gate.mjs';
import { setNotifications } from '../hub/push.mjs';

let home;
let site;
const kf = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
// The clock stands at T0 until a test moves it.
const T0 = Date.parse('2026-12-26T12:00:00.000Z');
const at = (seconds) => new Date(T0 + seconds * 1000).toISOString();
afterEach(() => mock.timers.reset());
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: T0 });
  home = fs.realpathSync(tempDir('command-changes-'));
  process.env.HOME = home;
  site = kf('sites', 'shop');
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json' });
  write(path.join(site, 'data', 'items.json'), { title: 'Shop', items: [] });
  write(kf('manifest.json'), { sites: { shop: { dir: site, cmd: ['node', '/k/board/server.mjs', site], title: 'Shop' } } });
});

// A server over file whose every POST runs save(body), as a route does once the change is taken.
async function serve(t, file, save) {
  const changes = pageChanges(file);
  const server = http.createServer((req, res) => changes.take(req, res, async () => {
    let body = '';
    for await (const part of req) body += part;
    if (req.method === 'POST') await save(body);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  }));
  await new Promise((up) => server.listen(0, '127.0.0.1', () => up(null)));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/`;
  let sends = 0;
  const post = async (setting, made, body) => {
    const r = await fetch(url, { method: 'POST', body: JSON.stringify(body), headers: { 'x-kickflip-send': `s${sends++}`, 'x-kickflip-setting': encodeURIComponent(setting), 'x-kickflip-made': made } });
    return r.json();
  };
  const changedNow = async () => (await fetch(url)).headers.get('x-kickflip-changed');
  return { post, changedNow };
}

// Board Settings names its changes by the address it reached the board at.
const LANDING = 'https://mac.tail.ts.net/shop/api/settings prs';

test("a page's change made before a command's and arriving after it changes nothing, one made after it applies, even where the command changed no value", async (t) => {
  const { post } = await serve(t, boardTimes(site), (body) => saveBoardSettings(site, JSON.parse(body)));
  // Off already: the page's change to on never arrived.
  await setBoardSetting(site, 'skip-draft', 'off');
  assert.deepEqual(await post(LANDING, at(-60), { skip_draft: true }), { already: 'changed' });
  assert.notEqual(read(path.join(site, 'board.json')).skip_draft, true);
  mock.timers.tick(1000);
  assert.deepEqual(await post(LANDING, at(1), { skip_draft: true }), {});
  assert.equal(read(path.join(site, 'board.json')).skip_draft, true);
});

test("a page's own change is recorded at the time it was made, not the time it arrived", async (t) => {
  const { post } = await serve(t, boardTimes(site), (body) => saveBoardSettings(site, JSON.parse(body)));
  await post(LANDING, at(-60), { skip_draft: true });
  assert.equal(read(boardTimes(site)).made['api/settings prs'], at(-60));
  assert.deepEqual(await post(LANDING, at(-30), { skip_draft: false }), {});
  assert.equal(read(path.join(site, 'board.json')).skip_draft, false);
});

// [A change to a list goes by each entry's own time](../docs/adr/2026-12-31-1157-a-change-to-a-list-goes-by-each-entrys-own-time.md)
const RULES = 'https://phone.example/shop/api/rules';
const saveRules = (body) => { const { rules, base } = JSON.parse(body); return saveBoardRules(site, rules, base); };
const ruleTexts = () => read(path.join(site, 'board.json')).rules.map((r) => r.text);
const withRules = () => write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json',
  rules: ['One', 'Two', 'Three'].map((text, i) => ({ id: `r${i + 1}`, text, by: 'owner', at: at(-9000) })) });

test('a rule added with no signal joins a list another device changed since, and an edit or removal goes by the newest for its own rule', async (t) => {
  withRules();
  const { post } = await serve(t, boardTimes(site), saveRules);
  // The other device rewords One and removes Two at -60. This one, before that, reworded One and Two, removed Three and
  // added a rule, and is back in reach only now.
  await post(RULES, at(-60), { rules: [{ id: 'r1', text: 'One, reworded there' }, { id: 'r3' }], base: ['r1', 'r2', 'r3'] });
  assert.deepEqual(await post(RULES, at(-300), { rules: [{ id: 'r1', text: 'One, reworded here' }, { id: 'r2', text: 'Two, reworded here' }, { id: 'rnew', text: 'Added here' }], base: ['r1', 'r2', 'r3', 'rnew'] }), {});
  assert.deepEqual(ruleTexts(), ['One, reworded there', 'Added here']);
  // A removal older than the rule's last words leaves it.
  await post(RULES, at(-200), { rules: [{ id: 'rnew' }], base: ['r1', 'rnew'] });
  assert.deepEqual(ruleTexts().sort(), ['Added here', 'One, reworded there']);
});

test("a command's change to a rule or a reviewer keeps an older one from a page out, for that one alone", async (t) => {
  withRules();
  write(kf('reviewers.json'), { reviewers: ['Ann', 'Bob'].map((name) => ({ id: `r${name.toLowerCase()}`, name, slack_user: '', github: name })) });
  const { post } = await serve(t, boardTimes(site), (body) => { const { ticks } = JSON.parse(body); return ticks ? tickReviewers(site, ticks) : saveRules(body); });
  await editRuleIn(site, 'r1', { text: 'One, by command' });
  await removeRuleFrom(site, 'r2', {});
  await post(RULES, at(-60), { rules: [{ id: 'r1', text: 'One, on a page' }, { id: 'r2', text: 'Two, on a page' }], base: ['r1', 'r2', 'r3'] });
  assert.deepEqual(ruleTexts(), ['One, by command']);
  await pickReviewers(site, 'add', ['Ann']);
  await post('https://phone.example/shop/api/reviewers', at(-60), { ticks: { rann: false, rbob: true } });
  assert.deepEqual(read(path.join(site, 'board.json')).reviewer_picks, ['rann', 'rbob']);
});

test("a command's change made while an older one from a page is being taken stays the later of the two", async (t) => {
  let go = () => {};
  let started = () => {};
  const running = new Promise((resolve) => { started = () => resolve(null); });
  const { post } = await serve(t, boardTimes(site), () => new Promise((resolve) => { go = () => resolve(null); started(); }));
  const first = post('api/rules', at(-60), {});
  await running;
  await savedSettings(boardTimes(site), ['api/rules']);
  go();
  await first;
  assert.equal(read(boardTimes(site)).made['api/rules'], at(0));
});

test('a server already running tells the time of a command made after it started', async (t) => {
  const { changedNow } = await serve(t, boardTimes(site), async () => {});
  assert.equal(await changedNow(), null);
  await setBoardSetting(site, 'skip-draft', 'on');
  assert.equal(await changedNow(), at(0));
});

const names = (file) => Object.keys(read(file).made).sort();
const forget = (file) => fs.rmSync(file, { force: true });

test("each command that changes a board's setting records it under the name Board Settings sends", async () => {
  const file = boardTimes(site);
  const records = async (change, expected) => {
    forget(file);
    await change();
    assert.deepEqual(names(file), expected);
  };
  await records(() => setBoardSetting(site, 'pull-issues', 'default'), ['api/settings pull_issues']);
  await records(() => setBoardSetting(site, 'pull-issues-since', 'all'), ['api/settings pull_issues']);
  await records(() => setBoardSetting(site, 'build-target', 'default'), ['api/settings build_target']);
  await records(() => setBoardSetting(site, 'tickets', '{"source":"none"}'), ['api/settings tickets']);
  await records(() => pickReviewers(site, 'set', []), ['api/reviewers']);
  const rule = (await addRuleTo(site, { text: 'Ask first', by: 'owner' })).lines[0].slice(3);
  assert.ok(names(file).includes(`api/rules ${rule}`));
  await records(() => editRuleIn(site, rule, { text: 'Ask' }), ['api/rules', `api/rules ${rule}`]);
  await records(() => removeRuleFrom(site, rule, {}), ['api/rules', `api/rules ${rule}`]);
  await records(() => saveBoardDescription(site, 'Sells things', 'triage'), ['api/description']);
  await addSchedule(site, 'tidy', { text: 'Tidy up', cadence: 'every 1h' });
  await records(() => setSchedule(site, 'tidy', { text: 'Tidy', cadence: undefined }), ['api/schedules tidy']);
  await records(() => removeSchedule(site, 'tidy'), ['api/schedules tidy']);
  await records(() => writeScript(site, 'build', '#!/bin/sh\n'), ['api/scripts build delete', 'api/scripts build text']);
});

test("each command that changes a hub setting records it under the name Hub settings sends", async () => {
  const file = hubTimes(home);
  const records = async (change, expected) => {
    forget(file);
    await change();
    assert.deepEqual(names(file), expected);
  };
  await records(() => setPauseAt('80'), ['/_hub/settings/pause-at']);
  await records(() => setKeepGoing('off'), ['/_hub/settings/keep-going']);
  await records(() => setNotifications(false), ['/_hub/settings/notifications']);
  await records(() => setCodexShare('off', { usable: true, reason: '', words: '', fix: '' }), ['/_hub/settings/codex']);
  const rule = (await addRuleTo(site, { text: 'Ask first', hub: true, by: 'owner' })).lines[0].slice(3);
  await records(() => editRuleIn(site, rule, { text: 'Ask', hub: true }), ['/_hub/settings/rules', `/_hub/settings/rules ${rule}`]);
});

test("a command's change to a hub setting keeps an older one from a page out", async (t) => {
  const { post } = await serve(t, hubTimes(home), (body) => setPauseAt(JSON.parse(body).value));
  await setPauseAt('100');
  assert.deepEqual(await post('/_hub/settings/pause-at', at(-60), { value: 60 }), { already: 'changed' });
  assert.equal(read(kf('settings.json')).pauseAt, 100);
});
