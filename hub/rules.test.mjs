import { home as hubHome, web as hubWeb, bin as hubBin, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { eventLog, freePorts } from '../shared/test-helpers.mjs';
import { ruleText, rulesOf, addRule, editRule, removeRule, applyRules, changed, ruleLines, RULE_MAX, RuleError } from './rules.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const HUB_DIR = path.dirname(fileURLToPath(import.meta.url));
const NOW = new Date('2026-10-24T12:00:00Z');
const saved = [
  { id: 'r1', text: 'Screenshots in every PR', by: 'owner', at: '2026-10-20T00:00:00Z' },
  { id: 'r2', text: 'Ask before touching main', by: 'claude', at: '2026-10-21T00:00:00Z' },
];

test('a rule is one line of text, at most RULE_MAX characters', () => {
  assert.equal(ruleText('  Keep\n it   short '), 'Keep it short');
  assert.throws(() => ruleText(' \n '), RuleError);
  assert.throws(() => ruleText(undefined), RuleError);
  assert.throws(() => ruleText('x'.repeat(RULE_MAX + 1)), /at most/);
  assert.equal(ruleText('x'.repeat(RULE_MAX)).length, RULE_MAX);
});

test('rulesOf skips hand-edited entries without an id or text', () => {
  assert.deepEqual(rulesOf({ rules: [saved[0], { text: 'no id' }, { id: 'r9', text: ' ' }, null] }), [saved[0]]);
  assert.deepEqual(rulesOf({}), []);
  assert.deepEqual(rulesOf(null), []);
});

test('add, edit and remove change one rule each, keep who added it, and refuse an unknown id or author', () => {
  const { rules, rule } = addRule(saved, { text: 'Codified', by: 'claude' }, NOW);
  assert.deepEqual(rules.slice(0, 2), saved);
  assert.deepEqual({ ...rule, id: undefined }, { id: undefined, text: 'Codified', by: 'claude', at: NOW.toISOString() });
  assert.match(rule.id, /^r[\w]+$/);
  assert.equal(addRule([], { text: 'Mine' }).rule.by, 'owner');
  assert.throws(() => addRule(saved, { text: 'x', by: 'bob' }), /--by takes owner or claude/);

  const edited = editRule(saved, 'r2', 'Ask first', NOW);
  assert.deepEqual(edited.rules[1], { id: 'r2', text: 'Ask first', by: 'claude', at: NOW.toISOString() });
  assert.throws(() => editRule(saved, 'r9', 'x'), /no rule "r9"/);
  assert.throws(() => editRule(saved, '../x', 'x'), /rule id/);

  assert.deepEqual(removeRule(saved, 'r1').rules, [saved[1]]);
  assert.throws(() => removeRule(saved, 'r9'), /no rule "r9"/);
});

test("a Settings save keeps unchanged rules, rewords edited ones, adds new ones as the owner's, and names each change", () => {
  const { rules, changes } = applyRules(saved, [{ id: 'r2', text: 'Ask before   touching main' }, { text: 'New one' }], ['r1', 'r2'], NOW);
  assert.deepEqual(rules[0], saved[1]);
  assert.deepEqual({ ...rules[1], id: 'x' }, { id: 'x', text: 'New one', by: 'owner', at: NOW.toISOString() });
  assert.deepEqual(changes, { added: ['New one'], edited: [], removed: ['Screenshots in every PR'] });
  assert.equal(changed(changes), true);

  const reworded = applyRules(saved, [{ id: 'r1', text: 'Screenshots in each PR' }, { id: 'r2', text: saved[1].text }], ['r1', 'r2'], NOW);
  assert.deepEqual(reworded.rules[0], { ...saved[0], text: 'Screenshots in each PR', at: NOW.toISOString() });
  assert.deepEqual(reworded.changes.edited, [{ from: 'Screenshots in every PR', to: 'Screenshots in each PR' }]);

  const same = applyRules(saved, saved.map(({ id, text }) => ({ id, text })), ['r1', 'r2']);
  assert.deepEqual(same.rules, saved);
  assert.equal(changed(same.changes), false);
});

test('a Settings save keeps a rule added elsewhere after the page loaded, and refuses a malformed list', () => {
  const { rules, changes } = applyRules(saved, [{ id: 'r1', text: saved[0].text }], ['r1'], NOW);
  assert.deepEqual(rules, saved);
  assert.equal(changed(changes), false);
  for (const bad of [null, 'x', [{ text: '' }], [{ id: 'r1', text: 'x', by: 'claude' }], [{ id: 'bad id', text: 'x' }]]) assert.throws(() => applyRules(saved, bad, []), RuleError, JSON.stringify(bad));
  assert.throws(() => applyRules(saved, [], [1]), /base/);
});

// [What you start or change with no signal is sent once you're back](../docs/adr/2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
test('a save from an old copy keeps another device’s edit of a rule the owner left alone, and doesn’t bring back one it removed', () => {
  const edited = [{ ...saved[0], text: 'Reworded elsewhere' }];
  const { rules, changes } = applyRules(edited, [{ id: 'r1' }, { id: 'r2' }, { id: 'rnew', text: 'Added here' }], ['r1', 'r2', 'rnew'], NOW);
  assert.deepEqual(rules.map((r) => [r.id, r.text]), [['r1', 'Reworded elsewhere'], ['rnew', 'Added here']]);
  assert.deepEqual(changes, { added: ['Added here'], edited: [], removed: [] });
  assert.throws(() => applyRules(saved, [{}], []), RuleError);
});

test('the watcher lines put the hub rules first, each on one line', () => {
  assert.deepEqual(ruleLines([{ id: 'h', text: 'Hub\nrule' }], saved), ['hub Hub rule', 'board Screenshots in every PR', 'board Ask before touching main']);
  assert.deepEqual(ruleLines([], []), []);
});

function inHome(home, code) {
  const script = `const rules = await import(${JSON.stringify(path.join(HUB_DIR, 'rules.mjs'))}); ${code}`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
}

test('writing the hub rules keeps every other key of settings.json, and a settings.json that does not parse is refused', () => {
  const home = tempDir('rules-');
  try {
    const file = path.join(home, '.claude', 'kickflip', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const other = { quiet: { start: '22:00', end: '08:00', hold: true }, notifications: { on: true }, other_key: 'kept' };
    fs.writeFileSync(file, JSON.stringify(other));
    assert.equal(inHome(home, `rules.writeHubRules(${JSON.stringify(saved)});`).status, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ...other, rules: saved });
    const r = inHome(home, 'console.log(JSON.stringify(rules.readHubRules()));');
    assert.deepEqual(JSON.parse(r.stdout), saved);
    fs.writeFileSync(file, '{ broken');
    assert.match(inHome(home, 'rules.writeHubRules([]);').stderr, /not valid JSON/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{ broken');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('a hub rule removed takes the draft of its edit with it, and no other draft', () => {
  const home = tempDir('rules-');
  const file = path.join(home, '.claude', 'kickflip', 'data', 'drafts.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const draft = { text: '', files: [], fields: { text: 'half' }, at: '2026-10-20T00:00:00.000Z', times: {} };
  const ids = ['form:rule:r1', 'form:rule:r2', 'form:rule-add', 'form:new-board'];
  fs.writeFileSync(file, JSON.stringify({ drafts: Object.fromEntries(ids.map((id) => [id, draft])) }));
  assert.equal(inHome(home, `await rules.writeHubRules(${JSON.stringify([saved[1]].map((r) => ({ ...r, id: 'r2' })))});`).status, 0);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).drafts), ['form:rule:r2', 'form:rule-add', 'form:new-board']);
});

test('codex-share prints the setting in effect, refuses a change while Codex is not installed or logged in, and sets values preserving the other hub settings', () => {
  const home = tempDir('codex-share-');
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const env = { ...process.env, HOME: home, PATH: bin };
  const cli = (...args) => spawnSync(process.execPath, [path.join(HUB_DIR, '..', 'bin', 'kickflip.mjs'), 'codex-share', ...args], { env, encoding: 'utf8' });
  const file = path.join(home, '.claude', 'kickflip', 'settings.json');
  const auth = path.join(home, '.codex', 'auth.json');
  try {
    // codex-share is for the hub's page, so help leaves it out: its words are bin/kickflip.mjs's header.
    const header = fs.readFileSync(path.join(HUB_DIR, '..', 'bin', 'kickflip.mjs'), 'utf8').split('\n').slice(1);
    const help = { stdout: header.slice(0, header.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n') };
    assert.match(help.stdout, /prints the Codex setting in effect for every board; with a value, saves it and prints it\./);
    assert.match(help.stdout, /on \(also when unset\): Codex builds; while Codex is past the pause line or out of usage, Claude builders\n\s+take over until it resets\./);
    assert.match(help.stdout, /off: Claude builds\. While Codex isn't installed or logged in, the setting reads off and a change is refused\./);
    assert.equal(cli().stdout, 'off\n');
    const notInstalled = cli('on');
    assert.deepEqual([notInstalled.status, notInstalled.stdout, notInstalled.stderr], [1, '', `kickflip: Codex isn't installed on the host. Run ${process.platform === 'darwin' ? 'brew install --cask codex' : 'npm i -g @openai/codex'}, then choose again.\n`]);
    fs.writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    assert.equal(cli().stdout, 'off\n');
    const loggedOut = cli('on');
    assert.deepEqual([loggedOut.status, loggedOut.stdout, loggedOut.stderr], [1, '', "kickflip: Codex isn't logged in on the host. Run codex login, then choose again.\n"]);
    assert.equal(fs.existsSync(file), false);
    fs.mkdirSync(path.dirname(auth));
    fs.writeFileSync(auth, '{}');
    assert.equal(cli().stdout, 'on\n');
    const first = cli('on');
    assert.deepEqual([first.status, first.stdout, first.stderr], [0, 'on\n', '']);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { codexShare: 'on' });
    const other = { quiet: { start: '23:59', end: '00:00', hold: false }, notifications: { on: false }, rules: saved, other_key: { keep: true } };
    fs.writeFileSync(file, JSON.stringify(other));
    assert.deepEqual([cli().status, cli().stdout], [0, 'on\n']);
    for (const value of ['off', 'on']) {
      const r = cli(value);
      assert.deepEqual([r.status, r.stdout, r.stderr], [0, `${value}\n`, '']);
      assert.equal(cli().stdout, `${value}\n`);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ...other, codexShare: value });
    }
    const before = fs.readFileSync(file, 'utf8');
    for (const args of [['auto'], ['always'], [''], ['On'], ['toString']]) {
      const r = cli(...args);
      assert.deepEqual([r.status, r.stdout, r.stderr], [2, '', 'kickflip: codex-share takes off or on\n']);
      assert.equal(fs.readFileSync(file, 'utf8'), before);
    }
    const extra = cli('on', 'off');
    assert.deepEqual([extra.status, extra.stdout, extra.stderr.split('\n')[0]], [2, '', 'kickflip: codex-share does not take off']);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    const flagged = cli('on', '--json');
    assert.deepEqual([flagged.status, flagged.stdout, flagged.stderr.split('\n')[0]], [2, '', 'kickflip: codex-share does not take --json']);
    const asked = cli('on', '--help');
    assert.deepEqual([asked.status, asked.stderr, asked.stdout.split('\n')[0]], [0, '', '  kickflip codex-share [off|on]']);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    fs.unlinkSync(auth);
    assert.equal(cli().stdout, 'off\n');
    fs.writeFileSync(auth, '{}');
    assert.equal(cli().stdout, 'on\n');
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("hub Settings edits the hub rules, and a save that changes them sends every board a rules event", async (t) => {
  const home = hubHome;
  const web = hubWeb;
  const bin = hubBin;
  fs.rmSync(web, { recursive: true, force: true });
  fs.rmSync(path.join(bin, 'codex'), { force: true });
  const [sitePort] = await freePorts(1);
  const siteDir = path.join(web, 'sites', 'orch');
  const signal = await serverSignals(t);
  write(path.join(siteDir, 'board.json'), { title: 'Orch', items: 'waves' });
  fs.mkdirSync(path.join(siteDir, 'data'), { recursive: true });
  write(path.join(web, 'settings.json'), { nightly: '23:59', notifications: { on: true }, other_key: 'kept' });
  write(path.join(web, 'manifest.json'), { version: 1, sites: {
    orch: { dir: siteDir, port: sitePort, cmd: [process.execPath, ...signal.args, path.join(HUB_DIR, '..', 'board', 'server.mjs'), siteDir] },
  } });
  const hub = await inProcessHub(t);
  const base = hub.base;
  {
    await signal.up();
    await hub.reconcile();
    assert.ok((await fetch(`${base}/orch/_claude/health`)).ok, 'Orch server is healthy');
    const page = await (await fetch(`${base}/_hub/settings`)).text();
    assert.match(page, /<script src="\/_hub\/app\/bundle\.js\?v=[^"]+"><\/script>/);
    const hubRules = async () => (await (await fetch(`${base}/_hub/api/settings`)).json()).rules;
    assert.deepEqual(await hubRules(), []);

    const post = (body) => fetch(`${base}/_hub/settings/rules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const r = await post({ rules: [{ text: 'Screenshots </script> in every PR' }], base: [] });
    assert.equal(r.status, 200);
    const out = await r.json();
    assert.deepEqual([out.changed, out.events.map((e) => e.route), out.failed], [true, ['orch'], []]);
    const settings = JSON.parse(fs.readFileSync(path.join(web, 'settings.json'), 'utf8'));
    assert.equal(settings.other_key, 'kept');
    assert.equal(settings.nightly, '23:59');
    assert.deepEqual(settings.rules.map((x) => [x.text, x.by]), [['Screenshots </script> in every PR', 'owner']]);
    const events = eventLog(siteDir).filter((e) => e.kind === 'rules');
    assert.deepEqual(events.map((e) => e.data), [{ scope: 'hub', added: ['Screenshots </script> in every PR'], edited: [], removed: [] }]);
    assert.deepEqual((await hubRules()).map((x) => x.text), ['Screenshots </script> in every PR']);

    const again = await (await post({ rules: settings.rules.map(({ id, text }) => ({ id, text })), base: settings.rules.map((x) => x.id) })).json();
    assert.deepEqual([again.changed, again.events], [false, []]);
    const bad = await post({ rules: [{ text: ' ' }], base: [] });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /non-empty/);

    const getHub = async () => (await fetch(`${base}/_hub/api/hub`)).json();
    const codexNow = async () => { const { codex } = await getHub(); return [codex.usable, codex.tag, codex.share]; };
    const postCodex = (body, json = true) => fetch(`${base}/_hub/settings/codex`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(json ? { accept: 'application/json' } : {}) }, body, redirect: 'manual',
    });
    const file = path.join(web, 'settings.json');
    const before = JSON.parse(fs.readFileSync(file, 'utf8'));
    const notInstalled = `Codex isn't installed on the host. Run ${process.platform === 'darwin' ? 'brew install --cask codex' : 'npm i -g @openai/codex'}, then choose again.`;
    assert.deepEqual(await codexNow(), [false, 'not installed', 'off']);
    const refusedInstall = await postCodex('value=on');
    assert.deepEqual([refusedInstall.status, await refusedInstall.json()], [409, { error: notInstalled }]);
    const refusedForm = await postCodex('value=on', false);
    assert.deepEqual([refusedForm.status, await refusedForm.text()], [409, notInstalled]);
    fs.writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    assert.deepEqual(await codexNow(), [false, 'not installed', 'off']);
    const refusedLogin = await postCodex('value=on');
    assert.deepEqual([refusedLogin.status, await refusedLogin.json()], [409, { error: "Codex isn't logged in on the host. Run codex login, then choose again." }]);
    assert.deepEqual(await codexNow(), [false, 'not logged in', 'off']);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), before);
    fs.mkdirSync(path.join(home, '.codex'));
    fs.writeFileSync(path.join(home, '.codex', 'auth.json'), '{}');
    assert.deepEqual(await codexNow(), [true, null, 'on']);
    for (const value of ['off', 'on']) {
      const r = await postCodex(`value=${value}`);
      assert.equal(r.status, 200);
      const out = await r.json();
      assert.equal(out.codex.share, value);
      assert.equal(out.codex.choices.find((c) => c.on).value, value);
      assert.deepEqual(out.codex, (await getHub()).codex);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ...before, codexShare: value });
    }
    const unchanged = fs.readFileSync(file, 'utf8');
    for (const body of ['', 'value=', 'value=auto', 'value=always', 'value=On', 'value=toString']) {
      const r = await postCodex(body);
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), { error: 'codex-share takes off or on' });
      assert.equal(fs.readFileSync(file, 'utf8'), unchanged);
    }
    const redirect = await postCodex('value=on', false);
    assert.deepEqual([redirect.status, redirect.headers.get('location')], [303, '/_hub/']);
    const refused = await postCodex('value=bad', false);
    assert.equal(refused.status, 400);
    assert.equal(await refused.text(), 'codex-share takes off or on');
    await t.test('the Claude model route saves opus, auto or sonnet, refuses anything else and redirects forms', async () => {
      const postModel = (body, json = true) => fetch(`${base}/_hub/settings/claude-model`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(json ? { accept: 'application/json' } : {}) }, body, redirect: 'manual',
      });
      assert.equal((await getHub()).claude.model, 'auto');
      const settingsBefore = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const value of ['opus', 'sonnet', 'auto']) {
        const r = await postModel(`value=${value}`);
        assert.equal(r.status, 200);
        const out = await r.json();
        assert.equal(out.claude.model, value);
        assert.deepEqual(out.claude, (await getHub()).claude);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ...settingsBefore, claudeModel: value });
      }
      const bad = await postModel('value=haiku');
      assert.deepEqual([bad.status, await bad.json()], [400, { error: 'claude-model takes opus, auto or sonnet' }]);
      const badForm = await postModel('value=', false);
      assert.deepEqual([badForm.status, await badForm.text()], [400, 'claude-model takes opus, auto or sonnet']);
      const redirect = await postModel('value=opus', false);
      assert.deepEqual([redirect.status, redirect.headers.get('location')], [303, '/_hub/']);
    });
    await t.test('the Orchestrators route saves opus or sonnet, refuses anything else and redirects forms', async () => {
      const post = (body, json = true) => fetch(`${base}/_hub/settings/orchestrator-model`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(json ? { accept: 'application/json' } : {}) }, body, redirect: 'manual',
      });
      const on = (hub) => hub.boardDefaults.runs.orchestrators.model.value;
      assert.equal(on(await getHub()), 'opus');
      const settingsBefore = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const value of ['sonnet', 'opus']) {
        const r = await post(`value=${value}`);
        assert.equal(r.status, 200);
        assert.equal(on(await r.json()), value);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ...settingsBefore, orchestratorModel: value });
      }
      const bad = await post('value=auto');
      assert.deepEqual([bad.status, await bad.json()], [400, { error: 'orchestrator-model takes opus or sonnet' }]);
      const redirect = await post('value=opus', false);
      assert.deepEqual([redirect.status, redirect.headers.get('location')], [303, '/_hub/']);
    });
    // [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
    await t.test('the Agents route saves its model, each level route its level, default removing it, and each refuses anything else', async () => {
      const post = (name, value) => fetch(`${base}/_hub/settings/${name}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: `value=${value}` });
      const saved = () => { const { agentModel, thinking } = JSON.parse(fs.readFileSync(file, 'utf8')); return { agentModel, thinking }; };
      const agents = await (await post('agent-model', 'opus')).json();
      assert.equal(agents.boardDefaults.runs.agents.model.value, 'opus');
      const { runs } = (await getHub()).boardDefaults;
      for (const { action, value } of Object.values(runs).flatMap((r) => r.levels)) {
        assert.equal(value, 'default');
        const r = await post(action.replace('/_hub/settings/', ''), 'xhigh');
        assert.equal(r.status, 200, action);
      }
      assert.deepEqual(saved(), { agentModel: 'opus', thinking: Object.fromEntries(['builders', 'agents', 'orchestrators'].flatMap((r) => ['opus', 'sonnet'].map((m) => [`${r}.${m}`, 'xhigh']))) });
      const dropped = await (await post('agents-opus-thinking', 'default')).json();
      assert.deepEqual([dropped.boardDefaults.runs.agents.sub, saved().thinking['agents.opus']], ['Opus · default', undefined]);
      for (const [name, value, error] of [['agent-model', 'haiku', 'agent-model takes opus, auto or sonnet'], ['builders-opus-thinking', 'auto', 'builders-opus-thinking takes low, medium, high, xhigh, max or default']]) {
        const bad = await post(name, value);
        assert.deepEqual([bad.status, await bad.json()], [400, { error }]);
      }
      assert.equal((await post('builders-haiku-thinking', 'low')).status, 404);
    });
    // docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
    await t.test('each Board defaults Auto route saves on or off in boardDefaults and refuses anything else', async () => {
      const post = (key, body) => fetch(`${base}/_hub/settings/${key}`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body,
      });
      const on = (hub, name) => hub.boardDefaults.autonomous.find((v) => v.name === name).value;
      const { auto, autonomous } = (await getHub()).boardDefaults;
      assert.deepEqual(auto.map((v) => [v.label, v.value]), [['Pull in issues', 'off'], ['Mirror Linear issues', 'off']]);
      assert.deepEqual(autonomous.map((v) => [v.label, v.value]), [['Auto merge', 'off'], ['Close', 'off'], ['Auto start', 'off']]);
      const r = await post('auto-close', 'value=on');
      assert.equal(r.status, 200);
      assert.equal(on(await r.json(), 'auto_close'), 'on');
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).boardDefaults.auto_close, true);
      const bad = await post('auto-close', 'value=yes');
      assert.deepEqual([bad.status, await bad.json()], [400, { error: 'auto-close takes on or off' }]);
      assert.equal(on(await (await post('auto-close', 'value=off')).json(), 'auto_close'), 'off');
    });
    // docs/adr/2026-11-19-0602-one-hub-wide-build-cap-boards-take-turns.md
    // docs/adr/2026-11-19-0800-every-hub-limit-takes-the-same-turns.md
    // [How long a session can be and still resume is a hub setting](../docs/adr/2026-12-30-1905-how-long-a-session-can-be-and-still-resume-is-a-hub-setting.md)
    const count = { save: 3, again: 1, refuses: ['0', '100', '1.5'], takes: 'a whole number from 1 to 99' };
    for (const { route, key, start, save, again, refuses, takes } of [
      { route: 'tasks-in-progress', key: 'tasksInProgress', start: 5, ...count },
      { route: 'resume-up-to', key: 'resumeUpTo', start: 150, save: 160, again: 50, refuses: ['49', '501', '150.5'], takes: 'a whole number from 50 to 500' },
    ]) {
      await t.test(`the ${route} route saves ${takes}, refuses anything else and redirects forms`, async () => {
        const post = (body, json = true) => fetch(`${base}/_hub/settings/${route}`, {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(json ? { accept: 'application/json' } : {}) }, body, redirect: 'manual',
        });
        assert.equal((await getHub()).capacity[key], start);
        const settingsBefore = JSON.parse(fs.readFileSync(file, 'utf8'));
        const r = await post(`value=${save}`);
        assert.equal(r.status, 200);
        assert.equal((await r.json()).capacity[key], save);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { ...settingsBefore, [key]: save });
        for (const value of refuses) {
          const refused = await post(`value=${value}`);
          assert.deepEqual([refused.status, await refused.json()], [400, { error: `${route} takes ${takes}` }]);
        }
        const redirect = await post(`value=${again}`, false);
        assert.deepEqual([redirect.status, redirect.headers.get('location')], [303, '/_hub/']);
      });
    }
    // [Any number of builds can be up at once](../docs/adr/2026-12-30-2218-any-number-of-builds-can-be-up-at-once.md)
    await t.test('there is no number of builds to save, and the hub page answers none', async () => {
      const r = await fetch(`${base}/_hub/settings/serves`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: 'value=3' });
      assert.equal(r.status, 404);
      assert.deepEqual(Object.keys((await getHub()).capacity), ['tasksInProgress', 'resumeUpTo']);
    });
    // docs/adr/2026-12-04-1930-hub-settings-set-the-test-time-limit-and-test-script-priority.md
    await t.test('the Priority routes save background or normal, each refusing anything else', async () => {
      const post = (route, body) => fetch(`${base}/_hub/settings/${route}`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body,
      });
      const before = await getHub();
      assert.deepEqual([before.priority.builders.value, before.priority.testSuites.value], ['background', 'background']);
      for (const [route, key] of [['builders-normal-priority', 'builders'], ['tests-normal-priority', 'testSuites']]) {
        assert.equal((await (await post(route, 'value=normal')).json()).priority[key].value, 'normal');
        const bad = await post(route, 'value=yes');
        assert.deepEqual([bad.status, await bad.json()], [400, { error: `${route} takes background or normal` }]);
      }
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.deepEqual([saved.buildersNormalPriority, saved.testsNormalPriority], [true, true]);
      await post('builders-normal-priority', 'value=background');
      await post('tests-normal-priority', 'value=background');
    });
    await t.test('pause line routes save the gate, refuse bad values and redirect forms', async () => {
      const postGate = (name, body, json = true) => fetch(`${base}/_hub/settings/${name}`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(json ? { accept: 'application/json' } : {}) }, body, redirect: 'manual',
      });
      assert.equal((await getHub()).pause.pause_at, 90);
      const noPause = await postGate('keep-going', 'value=on');
      assert.deepEqual([noPause.status, await noPause.json()], [409, { error: 'Nothing is paused.' }]);
      const reset = new Date(Date.now() + 3600_000).toISOString();
      fs.writeFileSync(path.join(web, 'usage.json'), JSON.stringify({ claude: { at: new Date().toISOString(), five_hour: { used_percentage: 91, resets_at: reset } } }));
      for (const value of [1, 49, 90, 93, 95, 100]) {
        const r = await postGate('pause-at', `value=${value}`);
        assert.equal(r.status, 200);
        const out = await r.json();
        assert.equal(out.pause.pause_at, value);
        assert.equal(out.pause.state, value <= 90 ? 'paused' : 'normal');
        const sidebar = await (await fetch(`${base}/_hub/sidebar.json`)).json();
        assert.deepEqual(sidebar.pause, out.pause);
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).other_key, 'kept');
      }
      await postGate('pause-at', 'value=90');
      const go = await postGate('keep-going', 'value=on');
      assert.equal((await go.json()).pause.state, 'going');
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).keepGoing, { window: 'five_hour', until: reset });
      const twice = await postGate('keep-going', 'value=on');
      assert.equal(twice.status, 409);
      const stop = await postGate('keep-going', 'value=off');
      assert.equal((await stop.json()).pause.state, 'paused');
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).keepGoing, undefined);
      const unchanged = fs.readFileSync(file, 'utf8');
      for (const [name, body] of [['pause-at', ''], ['pause-at', 'value=92.5'], ['pause-at', 'value=90.0'], ['pause-at', 'value=0'], ['pause-at', 'value=101'], ['keep-going', 'value=yes'], ['keep-going', '']]) {
        const r = await postGate(name, body);
        assert.equal(r.status, 400);
        assert.ok((await r.json()).error);
        assert.equal(fs.readFileSync(file, 'utf8'), unchanged);
      }
      for (const [name, body] of [['keep-going', 'value=on'], ['keep-going', 'value=off'], ['pause-at', 'value=95']]) {
        const r = await postGate(name, body, false);
        assert.deepEqual([r.status, r.headers.get('location')], [303, '/_hub/']);
      }
      const stateFile = path.join(web, 'usage-gate-state.json');
      const resumed = () => eventLog(siteDir).filter((e) => e.kind === 'usage-resumed');
      const count = resumed().length;
      fs.writeFileSync(stateFile, JSON.stringify({ state: 'paused', window: 'five_hour' }));
      fs.writeFileSync(path.join(web, 'usage.json'), JSON.stringify({ claude: { at: new Date().toISOString(), five_hour: { used_percentage: 91, resets_at: new Date(Date.now() - 1000).toISOString() } } }));
      await postGate('pause-at', 'value=95');
      assert.equal(resumed().length, count + 1);
      assert.deepEqual(resumed().at(-1).data, { window: 'five_hour' });
      fs.writeFileSync(stateFile, JSON.stringify({ state: 'going', window: 'five_hour' }));
      await postGate('pause-at', 'value=90');
      assert.equal(resumed().length, count + 1);
      assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).state, 'normal');
    });
    // docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
    await t.test('Pause hub pauses every board until its end, and Resume wakes them', async () => {
      const post = (body, json = true) => fetch(`${base}/_hub/settings/hub-pause`, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(json ? { accept: 'application/json' } : {}) }, body, redirect: 'manual',
      });
      const resumed = () => eventLog(siteDir).filter((e) => e.kind === 'usage-resumed');
      const count = resumed().length;
      const paused = await post('pause=3h');
      assert.equal(paused.status, 200);
      const settings = await paused.json();
      assert.match(settings.pause.on.title, /^Paused until /);
      assert.equal(settings.pause.summary, settings.pause.on.title);
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).other_key, 'kept');
      const sidebar = await (await fetch(`${base}/_hub/sidebar.json`)).json();
      assert.deepEqual([sidebar.pause.state, sidebar.pause.manual], ['paused', 'hub']);
      const unchanged = fs.readFileSync(file, 'utf8');
      for (const body of ['pause=31d', '', 'pause=soon']) {
        const r = await post(body);
        assert.equal(r.status, 400);
        assert.ok((await r.json()).error);
        assert.equal(fs.readFileSync(file, 'utf8'), unchanged);
      }
      const forever = await (await post('pause=forever')).json();
      assert.deepEqual([forever.pause.on.title, forever.pause.summary], ['Paused until you resume', 'Paused · forever']);
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).paused_until, 'forever');
      const foreverSidebar = await (await fetch(`${base}/_hub/sidebar.json`)).json();
      assert.deepEqual([foreverSidebar.pause.state, foreverSidebar.pause.resets_at], ['paused', 'forever']);
      const resume = await post('pause=off');
      assert.equal((await resume.json()).pause.on, null);
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).paused_until, undefined);
      assert.deepEqual(resumed().slice(count).map((e) => e.data), [{ window: 'manual' }]);
      assert.deepEqual([(await post('pause=off', false)).headers.get('location')], ['/_hub/#pause']);
    });
    await t.test('push notifications turn off and on again, keeping the other settings', async () => {
      const notify = async (body) => {
        const r = await fetch(`${base}/_hub/settings/notifications`, {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(body),
        });
        assert.equal(r.status, 200);
        const { notifications, codexShare } = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(codexShare, 'on');
        return [(await r.json()).on.on, notifications, (await (await fetch(`${base}/_hub/sidebar.json`)).json()).notifications];
      };
      assert.deepEqual(await notify({}), [false, { on: false }, { state: 'off', text: 'Off' }]);
      assert.deepEqual((await notify({ value: 'on' })).slice(0, 2), [true, { on: true }]);
    });
  }
});
