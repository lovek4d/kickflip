// docs/adr/2026-12-25-0242-the-standing-words-print-once-while-a-context-lasts.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { watch } from './wait-events.mjs';
import { QUIET } from './standing-words.mjs';
import { STAGING_STEP } from '../board/staging-next.mjs';
import { callsStep } from '../board/builder-message-next.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); };
const hook = fileURLToPath(new URL('../hooks-plugin/hooks/codex-share-auto.mjs', import.meta.url));
const cli = fileURLToPath(new URL('../board/bin/board.mjs', import.meta.url));

const SETTINGS = ['setting auto-merge off', 'setting auto-close off', 'setting auto-start off', 'setting pull-issues off', 'setting linear-mirror off', 'setting skip-draft off', 'setting prs off'];
const HOLD = 'rules, settings and quiet line you were told still hold (whole again: board.mjs --site shop standing)';
const HELD = `standing: the ${HOLD}`;
const OTHERS_HELD = `standing: the other ${HOLD}`;
const AT = '2026-12-24T10:00:00.000Z';
const wait = (kind, ref, extra = {}) => ({ key: `w/${ref}`, ref, title: `Title ${ref}`, kind, since: AT, picked: null, next: 'Act', ...extra });

// A board session s1 orchestrates, whose watcher wakes on each event given it.
function shop(t) {
  const home = tempDir('standing-words-');
  const savedHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = savedHome; });
  const dir = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  const data = (name) => path.join(dir, 'data', name);
  const state = (name) => path.join(home, '.claude', 'kickflip', name);
  const hubRules = (...texts) => write(state('settings.json'), { rules: texts.map((text, i) => ({ id: `h${i}`, text })) });
  const board = (cfg = {}) => write(path.join(dir, 'board.json'), { title: 'Shop', rules: [{ id: 'b1', text: 'Board rule' }], ...cfg });
  write(state('manifest.json'), { sites: { shop: { dir, port: 1, cmd: [process.execPath, '/skill/board/server.mjs', dir], watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
  hubRules('Hub rule');
  board();
  write(data('events.jsonl'), '');
  for (const session of ['s1', 's2']) write(data(`.watch-cursor-${session}.json`), { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 });
  let n = 0;
  return {
    home, data, hubRules, board,
    waits: (...waits) => write(data('orchestrator-waits.json'), { waits }),
    // The lines of a wake on event e, a bump of a card by default.
    wake: async (e = {}, { log = 'events.jsonl', session = 's1' } = {}) => {
      n += 1;
      fs.appendFileSync(data(log), `${JSON.stringify({ id: `e${n}`, ts: new Date().toISOString(), kind: 'card-bump', data: { key: 'w/A1' }, ...e })}\n`);
      const lines = [];
      const code = await watch({ route: 'shop', session, sleep: async () => {}, sessionGone: () => null, log: (line) => lines.push(line), pid: 900000 + n, links: () => [] });
      assert.equal(code, 0);
      return lines;
    },
    // The SessionStart and UserPromptSubmit hook, run as Claude Code runs it.
    hook: (input) => {
      const r = spawnSync(process.execPath, [hook], { input: JSON.stringify({ session_id: 's1', ...input }), env: { ...process.env, HOME: home }, encoding: 'utf8' });
      assert.deepEqual([r.status, r.stderr], [0, '']);
      return r.stdout.split('\n').filter(Boolean);
    },
  };
}
const standing = (lines) => lines.filter((l) => /^(rule|setting|quiet|standing:|no longer:) ?/.test(l));
const WHOLE = ['rule hub Hub rule', 'rule board Board rule', ...SETTINGS, QUIET];

test("the standing words print on a session's first wake, then one line stands for them, and another session is told its own", async (t) => {
  const s = shop(t);
  assert.deepEqual(standing(await s.wake()), WHOLE);
  assert.deepEqual(standing(await s.wake()), [HELD]);
  assert.deepEqual(standing(await s.wake()), [HELD]);
  // A watcher of a session that doesn't own the board exits before it prints, so the owner changes too.
  const manifest = path.join(s.home, '.claude', 'kickflip', 'manifest.json');
  fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('"session":"s1"', '"session":"s2"'));
  assert.deepEqual(standing(await s.wake({}, { session: 's2' })), WHOLE);
});

test('a changed rule or setting prints alone, and one that is gone prints as no longer standing', async (t) => {
  const s = shop(t);
  await s.wake();
  s.board({ auto_merge: true });
  assert.deepEqual(standing(await s.wake()), ['setting auto-merge on', OTHERS_HELD], 'a new value replaces the old');
  s.hubRules('Hub rule', 'Second');
  assert.deepEqual(standing(await s.wake()), ['rule hub Second', OTHERS_HELD]);
  s.hubRules('Hub rule, reworded', 'Second');
  assert.deepEqual(standing(await s.wake()), ['rule hub Hub rule, reworded', 'no longer: rule hub Hub rule', OTHERS_HELD]);
  s.board({ auto_merge: true, rules: [] });
  assert.deepEqual(standing(await s.wake()), ['no longer: rule board Board rule', OTHERS_HELD]);
  assert.deepEqual(standing(await s.wake()), [HELD]);
});

// [Each rule says which agents it's for](../docs/adr/2026-12-31-2045-each-rule-says-which-agents-its-for.md)
test("the session is told its own rules alone, and one moved to other agents prints as no longer standing", async (t) => {
  const s = shop(t);
  const rule = (id, to) => ({ id, text: `Rule ${id}`, for: to });
  s.board({ rules: [rule('b1', ['orchestrator']), rule('b2', ['builders']), rule('b3', ['orchestrator', 'planners'])] });
  assert.deepEqual(standing(await s.wake()), ['rule hub Hub rule', 'rule board Rule b1', 'rule board Rule b3', ...SETTINGS, QUIET]);
  s.board({ rules: [rule('b1', ['builders']), rule('b2', ['builders']), rule('b3', ['orchestrator', 'planners'])] });
  assert.deepEqual(standing(await s.wake()), ['no longer: rule board Rule b1', OTHERS_HELD]);
});

test('a compaction, told by the SessionStart hook, brings every word back whole on the next wake, once', async (t) => {
  const s = shop(t);
  s.waits(wait('staging', 'T-1', STAGING_STEP), wait('answer', 'T-2'));
  const first = await s.wake();
  assert.deepEqual(standing(first), WHOLE);
  assert.ok(first.some((l) => l.endsWith(STAGING_STEP.next)));
  assert.deepEqual(standing(await s.wake()), [HELD]);
  for (const source of ['startup', 'resume']) s.hook({ hook_event_name: 'SessionStart', source });
  s.hook({ hook_event_name: 'SessionStart', source: 'compact', session_id: 's9' });
  assert.deepEqual(standing(await s.wake()), [HELD], 'no other start, and no other session, loses this one its words');

  const said = s.hook({ hook_event_name: 'SessionStart', source: 'compact' });
  assert.match(said.at(-1), /^Your context was compacted: \/shop's rules, settings and next steps print whole again on its next wake; board\.mjs --site shop standing prints/);
  const after = await s.wake();
  assert.deepEqual(standing(after), WHOLE);
  assert.ok(after.some((l) => l.endsWith(STAGING_STEP.next)), 'the long next step too');
  assert.ok(after.includes(`waits answer T-2 w/T-2 since ${AT}: Act`), 'and each open wait');
  assert.deepEqual(standing(await s.wake()), [HELD]);
});

test("what the session was told is unknown when its file can't be read, so every word prints; a rules file that can't be read drops no rule", async (t) => {
  const s = shop(t);
  await s.wake();
  fs.writeFileSync(s.data('.waits-shown-s1.json'), '{"at":');
  assert.deepEqual(standing(await s.wake()), WHOLE);
  const settings = path.join(s.home, '.claude', 'kickflip', 'settings.json');
  fs.rmSync(settings);
  fs.mkdirSync(settings);
  const lines = await s.wake();
  assert.ok(lines.some((l) => l.startsWith('standing words not checked (')), lines.join('\n'));
  assert.deepEqual(standing(lines), [], 'and says no rule is gone');
  fs.rmdirSync(settings);
  s.hubRules('Hub rule');
  assert.deepEqual(standing(await s.wake()), [HELD]);
});

test("a kind's long next step prints whole once, then its lead and the command that prints it, until its words change", async (t) => {
  const s = shop(t);
  const calls = (ref, next) => wait('calls', ref, callsStep(`w/${ref}`, next));
  const waitsOf = (lines) => lines.filter((l) => l.startsWith('waits'));
  s.waits(wait('staging', 'T-1', STAGING_STEP), calls('T-2'), calls('T-3', "Answer the builder's questions"));
  const at = `since ${AT}`;
  assert.deepEqual(waitsOf(await s.wake()), [
    `waits staging T-1 w/T-1 ${at}: ${STAGING_STEP.next}`,
    `waits calls T-2 w/T-2 ${at}: ${callsStep('w/T-2').next}`,
    `waits calls T-3 w/T-3 ${at}: Answer the builder's questions (how, whole: board.mjs --site shop waits w/T-3)`,
  ]);
  s.waits(wait('staging', 'T-4', STAGING_STEP), calls('T-5'));
  assert.deepEqual(waitsOf(await s.wake()), [
    `waits staging T-4 w/T-4 ${at}: Judge the staged task against the whole board (how, whole: board.mjs --site shop waits w/T-4)`,
    `waits calls T-5 w/T-5 ${at}: Verify the builder's judgment calls (how, whole: board.mjs --site shop waits w/T-5)`,
  ]);
  const whole = spawnSync(process.execPath, [cli, '--site', 'shop', 'waits', 'w/T-4'], { env: { ...process.env, HOME: s.home }, encoding: 'utf8' });
  assert.equal(whole.stdout, `waits staging T-4 w/T-4 ${at}: ${STAGING_STEP.next}\n`);
  s.waits(wait('staging', 'T-6', { ...STAGING_STEP, next: `${STAGING_STEP.next}; and one thing more` }));
  assert.match(waitsOf(await s.wake())[0], /and one thing more$/, 'reworded, it prints whole again');
});

test('board standing prints the standing words whole', (t) => {
  const s = shop(t);
  const r = spawnSync(process.execPath, [cli, '--site', 'shop', 'standing'], { env: { ...process.env, HOME: s.home }, encoding: 'utf8' });
  assert.deepEqual([r.status, r.stderr, r.stdout.split('\n').filter(Boolean)], [0, '', WHOLE]);
});

test('an event says only what came in over the wait it opened, and all of it with no such wait under it', async (t) => {
  const s = shop(t);
  const answer = { kind: 'owner-answer', ts: AT, data: { id: 'q1', choice: 'a' } };
  assert.ok((await s.wake(answer)).includes('answer received to question q1: act on it on its task'));
  s.waits(wait('answer', 'A1', { next: "Act on the owner's answer" }));
  const lines = await s.wake(answer);
  assert.ok(lines.includes('answer received to question q1'), lines.join('\n'));
  assert.ok(lines.includes(`waits answer A1 w/A1 since ${AT}: Act on the owner's answer`));
  const asked = { kind: 'ask', ts: AT, data: { text: 'Fix it', asked: { by: 'builder', key: 'w/A1', ref: 'A1' } } };
  s.waits(wait('intake', 'A2', { next: 'Triage it' }));
  assert.ok((await s.wake(asked)).some((l) => /^new task e\d+, asked by .* received as [^:]*$/.test(l)));
  // One that runs a skill says more than its wait does.
  assert.ok((await s.wake({ ...asked, data: { ...asked.data, skill: 'simplify' } })).some((l) => l.includes('which the owner filed with /simplify: the board runs that skill')));
  const opened = await s.wake({ kind: 'orchestrator-waits', data: { opened: [wait('calls', 'A1')], again: [] } }, { log: 'waits-history.jsonl' });
  assert.equal(opened[0], 'waiting on you now: A1 "Title A1"');
});

test("an orchestrator hears the Codex line as its context starts and when the setting changes; any other session on every prompt", (t) => {
  const s = shop(t);
  const prompt = (more = {}) => s.hook({ hook_event_name: 'UserPromptSubmit', ...more });
  const said = (lines) => lines.filter((l) => l.startsWith("The hub's Codex setting is ")).length;
  assert.equal(said(prompt()), 1, 'a session that joined as orchestrator after it started');
  assert.equal(said(prompt()), 0);
  for (const source of ['startup', 'resume', 'compact']) {
    assert.equal(said(s.hook({ hook_event_name: 'SessionStart', source })), 1, source);
    assert.equal(said(prompt()), 0);
  }
  fs.writeFileSync(s.data('.codex-told-s1'), 'The line of another setting');
  assert.equal(said(prompt()), 1, 'it changed');
  assert.equal(said(prompt()), 0);
  for (let i = 0; i < 2; i++) assert.equal(said(prompt({ session_id: 's9' })), 1);
});
