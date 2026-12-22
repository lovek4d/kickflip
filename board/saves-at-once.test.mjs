// Two changes to one shared file at once both stay
// ([Every change to a shared file is an edit](../docs/adr/2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md)).
// Each test holds the file's lock until every writer is waiting at it, so each has made any read it makes outside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boardFiles } from '../hub/board-site.mjs';
import { migrateTriage } from '../hub/overnight.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { atOnce } from '../shared/test-helpers.mjs';
import { at, home, onHome, question, read, site, wave, write } from './board-fixture.mjs';
import { fileAsk, relateAsk, unfoldAsk } from './asks.mjs';
import { archiveCards, askLinksFile } from './cards.mjs';
import { editOwner, editRecord } from './edit-item.mjs';
import { editJSON, replaceJSON } from './files.mjs';
import { addCall } from './judgment-calls.mjs';
import { markActedOn, readActedOn } from './marks.mjs';
import { readPermissions, setPermission } from './permissions.mjs';
import { recordSession } from './runs.mjs';
import { ackPing, finishHandshake, saveBoardSettings, setupOf } from './settings.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

const TS = '2026-12-22T10:00:00.000Z';
const events = (...list) => write(site('orch', 'data', 'events.jsonl'), list.map((e) => JSON.stringify({ ts: TS, data: {}, ...e }) + '\n').join(''));
const ask = (id) => ({ id, kind: 'ask', data: { text: `Ask ${id}` } });
const fold = (id) => () => relateAsk(site('orch'), id, 'w/A1', `Folded ${id}`, [], false);
const links = () => read(askLinksFile(site('orch'))).links;

test('two asks folded into a task at once are both linked to it', async (t) => {
  onHome(t);
  events(ask('e1'), ask('e2'));
  await atOnce(askLinksFile(site('orch')), [fold('e1'), fold('e2')]);
  assert.deepEqual(links(), { e1: 'w/A1', e2: 'w/A1' });
});

test('an ask folded as another is taken out leaves each as asked', async (t) => {
  onHome(t);
  events(ask('e1'), ask('e2'));
  await fold('e1')();
  await atOnce(askLinksFile(site('orch')), [fold('e2'), () => unfoldAsk(site('orch'), 'e1')]);
  assert.deepEqual(links(), { e2: 'w/A1' });
});

test('an ask folded as a Done task is archived is linked, and so is the ask the task came from', async (t) => {
  onHome(t);
  events(ask('e1'), ask('e2'));
  write(at('waves', 'w', 'wave.json'), { ...wave(), items: [...wave().items, { id: 'D1', title: 'feat: old', lane: 'done', from_ask: 'e2' }] });
  await atOnce(askLinksFile(site('orch')), [fold('e1'), () => archiveCards(site('orch'), [{ key: 'w/D1', closed_at: TS }])]);
  assert.deepEqual(links(), { e1: 'w/A1', e2: 'w/D1' });
});

test("a board's first ask starts its item file", async (t) => {
  onHome(t);
  fs.rmSync(site('audit', 'data', 'items.json'));
  write(site('audit', 'data', 'events.jsonl'), JSON.stringify({ ts: TS, ...ask('e1') }) + '\n');
  await fileAsk(site('audit'), 'e1');
  assert.deepEqual(read(site('audit', 'data', 'items.json')).items.map((it) => it.from_ask), ['e1']);
});

test('two commands ending at once both mark the task they acted on', async (t) => {
  onHome(t);
  await atOnce(site('orch', 'data', 'acted-on.json'), ['w/A1', 'w/ENG-1'].map((key) => () => markActedOn(site('orch'), [key])));
  assert.deepEqual(Object.keys(await readActedOn(site('orch'))).sort(), ['w/A1', 'w/ENG-1']);
});

const handshake = () => site('orch', 'data', 'handshake.json');
const ping = (id) => ({ id, at: TS, session: 's1' });

test('an answer to a ping never lands on the newer ping sent beside it', async (t) => {
  onHome(t);
  events({ id: 'p1', kind: 'ping' }, { id: 'p2', kind: 'ping' });
  write(handshake(), { ping: ping('p1'), ack: null });
  await atOnce(handshake(), [() => replaceJSON(handshake(), { ping: ping('p2'), ack: null }), () => ackPing(site('orch'), 'p1').catch((e) => assert.match(e.message, /older ping/))]);
  assert.deepEqual(read(handshake()), { ping: ping('p2'), ack: null });
});

test("an answer to a ping and the checklist's end at once both stay", async (t) => {
  onHome(t);
  events({ id: 'p1', kind: 'ping' });
  write(handshake(), { hello: ping('p1'), ack: { id: 'p1', at: TS } });
  await atOnce(handshake(), [() => ackPing(site('orch'), 'p1'), () => finishHandshake(site('orch'))]);
  const kept = read(handshake());
  assert.deepEqual([kept.ping.id, kept.ack.id, 'hello' in kept], ['p1', 'p1', false]);
  assert.ok(kept.done_at);
});

test('a ping sent while the checklist closes for the one before it keeps the checklist open', async (t) => {
  onHome(t);
  write(handshake(), { ping: ping('p1'), ack: { id: 'p1', at: TS } });
  const links = [{ link: 'github', ok: true }];
  const [steps] = await atOnce(handshake(), [() => setupOf(site('orch'), links)], () => write(handshake(), { ping: ping('p2'), ack: null }));
  assert.deepEqual(steps, { events: false, github: true });
  assert.deepEqual(read(handshake()), { ping: ping('p2'), ack: null });
  await atOnce(handshake(), [() => finishHandshake(site('orch'))]);
  assert.deepEqual(read(handshake()), { ping: ping('p2'), ack: null });
});

test("a run's first session and its first judgment call at once both stay on its new record", async (t) => {
  onHome(t);
  const file = at('waves', 'w', 'agents', 'A1.json');
  await atOnce(file, [() => recordSession(site('orch'), 'w/A1', 's1', process.pid, 'main', 'a.log'), () => addCall(file, { at: TS, text: 'Kept' })]);
  assert.deepEqual([read(file).session.id, read(file).calls], ['s1', [{ at: TS, text: 'Kept' }]]);
});

test('two session permissions switched on at once are both on', async (t) => {
  onHome(t);
  const folder = path.join(home, 'repo');
  await atOnce(path.join(folder, '.claude', 'settings.local.json'), ['draftPr', 'approvePr'].map((id) => () => setPermission(folder, site('orch'), id, true)));
  const on = await readPermissions(folder, site('orch'));
  assert.deepEqual([on.draftPr, on.approvePr], [true, true]);
});

test("two edits of a board's first questions at once both stay", async (t) => {
  onHome(t);
  const file = site('audit', 'data', 'owner.json');
  await atOnce(file, ['q1', 'q2'].map((id) => () => editOwner(site('audit'), (owner) => { owner.items.push(question(id)); })));
  assert.deepEqual(read(file).items.map((q) => q.id).sort(), ['q1', 'q2']);
  assert.deepEqual(read(file).topics, []);
});

const cfg = () => site('orch', 'board.json');

test("a setting saved as another process changes the board's rules reads and keeps both", async (t) => {
  onHome(t);
  write(cfg(), { ...read(cfg()), auto_merge: false });
  const [saved] = await atOnce(cfg(), [() => saveBoardSettings(site('orch'), { auto_merge: true })], () => write(cfg(), { ...read(cfg()), auto_merge: true, rules: [{ id: 'r1', text: 'Keep' }] }));
  assert.deepEqual(saved.changed, [], 'the other process had turned it on already');
  assert.deepEqual([read(cfg()).auto_merge, read(cfg()).rules], [true, [{ id: 'r1', text: 'Keep' }]]);
});

test('a join of a board and the move of its auto_triage each keep a setting saved meanwhile', async (t) => {
  onHome(t);
  const kept = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = kept; });
  const pausing = () => write(cfg(), { ...read(cfg()), paused_until: 'forever' });
  await atOnce(cfg(), [() => boardFiles(site('orch'), { title: 'Joined', repo: home, ref: 'HEAD' })], pausing);
  assert.deepEqual([read(cfg()).title, read(cfg()).paused_until], ['Joined', 'forever']);
  write(cfg(), { ...read(cfg()), auto_triage: true, paused_until: undefined });
  await atOnce(cfg(), [() => migrateTriage([{ dir: site('orch') }])], pausing);
  assert.deepEqual(['auto_triage' in read(cfg()), read(cfg()).paused_until], [false, 'forever']);
});

test('a join of a board whose board.json does not parse stops, and leaves it as it was', async (t) => {
  onHome(t);
  write(cfg(), '{ broken');
  await assert.rejects(boardFiles(site('orch'), { title: 'Joined', repo: home, ref: 'HEAD' }), /board\.json doesn't parse/);
  assert.equal(fs.readFileSync(cfg(), 'utf8'), '{ broken');
});

// The processes contend for the item file's lock with no deadline: load decides how long each waits, not whether it
// fails. A waiter tries again at once rather than every 100 ms.
test('many processes running item set on different cards lose none', async () => {
  const own = tempDir('board-');
  const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');
  const file = path.join(own, '.claude', 'waves', 'w', 'wave.json');
  const ids = Array.from({ length: 12 }, (_, n) => `C${n}`);
  write(file, { title: 'W', items: ids.map((id) => ({ id, title: id })) });
  try {
    const codes = await Promise.all(ids.map((id) => new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, 'item', 'set', `w/${id}`, '--next', `next ${id}`], { env: { ...process.env, HOME: own, KICKFLIP_HUB_PORT: '1', KICKFLIP_LOCK_TIMEOUT_MS: 'Infinity', KICKFLIP_LOCK_RETRY_MS: '0' } });
      child.on('close', resolve);
    })));
    assert.deepEqual(codes, ids.map(() => 0));
    assert.deepEqual(read(file).items.map((i) => i.next), ids.map((id) => `next ${id}`));
  } finally { fs.rmSync(own, { recursive: true, force: true }); }
});

test("a run's record is edited as it is under the lock", async (t) => {
  onHome(t);
  const file = at('waves', 'w', 'agents', 'A1.json');
  write(file, { started: TS });
  const seen = await atOnce(file, [
    () => editJSON(file, (record) => { record.done = TS; }),
    () => editRecord(file, (record) => { record.summary = 'Built.'; return record.started; }),
  ]);
  assert.equal(seen[1], TS);
  assert.deepEqual(read(file), { started: TS, done: TS, summary: 'Built.' });
});
