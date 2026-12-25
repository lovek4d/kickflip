// [A file that hasn't changed isn't read again](../docs/adr/2026-12-25-0045-a-file-that-hasnt-changed-isnt-read-again.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { sureRead } from '../shared/sure-read.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { readKept } from './files.mjs';
import { keepOwnerWaits } from './owner-waits.mjs';
import { itemNotes } from './questions.mjs';
import { cardNotesOf, outsideData, readSnapshot, withReply } from './snapshot.mjs';

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const EVENT = { id: 'e1', ts: '2026-12-24T10:00:00Z', kind: 'ask', data: { text: 'One' } };

// A board with one open card, its notes and builder record, and an event with a reply.
function boardSite(name) {
  const site = path.join(home, '.claude', 'kickflip', 'sites', name);
  const data = (...p) => path.join(site, 'data', ...p);
  write(path.join(site, 'board.json'), { title: name, items: 'data/items.json', slug: 'w' });
  write(data('items.json'), { items: [{ id: 'A1', title: 'feat: one', lane: 'todo', created: '2026-12-24T09:00:00Z', plan: 'a1-notes.md' }] });
  write(data('a1-notes.md'), '# One\n');
  write(data('agents', 'A1.json'), { kind: 'claude', started: '2026-12-24T10:00:00Z', done: '2026-12-24T11:00:00Z' });
  write(data('owner.json'), { items: [] });
  write(data('delivered.json'), { since: '2026-12-24T09:00:00Z', events: {} });
  write(data('events.jsonl'), `${JSON.stringify(EVENT)}\n`);
  write(data('replies', 'e1.md'), 'First');
  return { site, data };
}
// What a build of the board reads: its snapshot and its cards' notes.
async function readBoard(site, options) {
  const snapshot = await readSnapshot(site, await outsideData(site), options);
  return { snapshot, notes: await cardNotesOf(snapshot.files) };
}
// The files fn reads through node:fs/promises, by name.
async function readsOf(fn) {
  const names = [];
  const readFile = fsp.readFile;
  fsp.readFile = /** @type {any} */ ((file, ...rest) => { names.push(path.basename(String(file))); return readFile(file, ...rest); });
  try { await fn(); } finally { fsp.readFile = readFile; }
  return names;
}

test('readKept gives the same frozen value until its file is replaced, or rewritten in place to the same length', async () => {
  const file = path.join(tempDir('kept-'), 'a.json');
  write(file, { list: [{ n: 1 }] });
  const first = await readKept(file, null);
  assert.deepEqual(first, { list: [{ n: 1 }] });
  assert.equal(await readKept(file, null), first);
  assert.throws(() => { first.list[0].n = 2; }, TypeError);
  assert.throws(() => { first.list.push({ n: 2 }); }, TypeError);
  write(file, { list: [{ n: 3 }] });
  assert.deepEqual(await readKept(file, null), { list: [{ n: 3 }] });
  write(`${file}.tmp`, { list: [{ n: 4 }] });
  fs.renameSync(`${file}.tmp`, file);
  assert.deepEqual(await readKept(file, null), { list: [{ n: 4 }] });
});

test("readKept reads a file again whose content changed with its size and its modified date put back", async () => {
  const file = path.join(tempDir('kept-'), 'a.json');
  write(file, { n: 1 });
  fs.utimesSync(file, 1000, 1000);
  assert.deepEqual(await readKept(file, null), { n: 1 });
  write(file, { n: 2 });
  fs.utimesSync(file, 1000, 1000);
  assert.deepEqual(await readKept(file, null), { n: 2 });
});

test("readKept keeps nothing of a file that went, doesn't parse or can't be read, and work that must be sure stops", async () => {
  const file = path.join(tempDir('kept-'), 'a.json');
  assert.equal(await readKept(file, null), null);
  write(file, { n: 1 });
  await readKept(file, null);
  fs.chmodSync(file, 0o000);
  try {
    assert.equal(await readKept(file, null), null);
    await assert.rejects(sureRead('nothing is sent', () => readKept(file, null)), /a\.json can't be read, so nothing is sent/);
  } finally { fs.chmodSync(file, 0o644); }
  assert.deepEqual(await readKept(file, null), { n: 1 });
  write(file, '{"n":');
  assert.equal(await readKept(file, null), null);
  fs.rmSync(file);
  assert.equal(await readKept(file, null), null);
});

test("a second read of an unchanged board opens none of its cards' files, notes and replies again", async () => {
  const { site, data } = boardSite('unchanged');
  const first = await readBoard(site);
  assert.equal(first.notes['w/A1'], '# One\n');
  assert.equal(first.snapshot.events[0].reply.md, 'First');
  const KEPT = ['items.json', 'a1-notes.md', 'A1.json', 'e1.md', 'owner.json', 'delivered.json'];
  let again;
  assert.deepEqual((await readsOf(async () => { again = await readBoard(site); })).filter((n) => KEPT.includes(n)), []);
  assert.deepEqual([again.notes, again.snapshot.files, again.snapshot.events], [first.notes, first.snapshot.files, first.snapshot.events]);
  write(data('a1-notes.md'), '# Two\n');
  assert.deepEqual((await readsOf(async () => { again = await readBoard(site); })).filter((n) => KEPT.includes(n)), ['a1-notes.md']);
  assert.equal(again.notes['w/A1'], '# Two\n');
});

test("a reply reads as its file is now, with its own time, and one that can't be read is left out", async () => {
  const { site, data } = boardSite('replies');
  fs.utimesSync(data('replies', 'e1.md'), 1000, 1000);
  assert.deepEqual((await withReply(site, EVENT)).replies, [{ md: 'First', at: '1970-01-01T00:16:40.000Z' }]);
  write(data('replies', 'e1.md'), 'Edited');
  fs.utimesSync(data('replies', 'e1.md'), 2000, 2000);
  assert.deepEqual((await withReply(site, EVENT)).replies, [{ md: 'Edited', at: '1970-01-01T00:33:20.000Z' }]);
  write(data('replies', 'e1~2.json'), { a: 1 });
  const { reply } = await withReply(site, EVENT);
  assert.deepEqual(reply.json, { a: 1 });
  assert.equal((await withReply(site, EVENT)).reply, reply, 'an unchanged reply is the one read before');
  write(data('replies', 'e1~2.json'), '{');
  assert.equal((await withReply(site, EVENT)).reply.md, 'Edited');
});

test("a card's notes that went or can't be read fail as they did, whatever was read before", async () => {
  const { data } = boardSite('notes');
  const item = /** @type {any} */ ({ id: 'A1', plan: 'a1-notes.md' });
  assert.equal(await itemNotes(data(), item), '# One\n');
  fs.chmodSync(data('a1-notes.md'), 0o000);
  try { await assert.rejects(itemNotes(data(), item), { code: 'EACCES' }); } finally { fs.chmodSync(data('a1-notes.md'), 0o644); }
  fs.rmSync(data('a1-notes.md'));
  await assert.rejects(itemNotes(data(), item), /does not exist/);
});

test("a card's notes file read before and then made a link out of its folder is refused, and one in a folder of it reads", async () => {
  const { data } = boardSite('links');
  const item = /** @type {any} */ ({ id: 'A1', plan: 'a1-notes.md' });
  assert.equal(await itemNotes(data(), item), '# One\n');
  const secret = path.join(tempDir('out-'), 'secret.md');
  write(secret, 'Secret');
  fs.rmSync(data('a1-notes.md'));
  fs.symlinkSync(secret, data('a1-notes.md'));
  await assert.rejects(itemNotes(data(), item), /leaves the folder/);
  write(data('more', 'b.md'), 'More');
  assert.equal(await itemNotes(data(), /** @type {any} */ ({ id: 'A1', plan: 'more/b.md' })), 'More');
  fs.symlinkSync(path.dirname(secret), data('out'));
  await assert.rejects(itemNotes(data(), /** @type {any} */ ({ id: 'A1', plan: 'out/secret.md' })), /leaves the folder/);
});

test("reading the board with an archived card leaves the next read without it", async () => {
  const { site } = boardSite('archived');
  const entry = { key: 'w/A0', file: 'w', closed_at: '2026-12-20T10:00:00Z', item: { id: 'A0', title: 'feat: old', lane: 'done' }, questions: [] };
  const idsOf = ({ snapshot }) => snapshot.files[0].itemFile.items.map((it) => it.id);
  assert.deepEqual(idsOf(await readBoard(site)), ['A1']);
  assert.deepEqual(idsOf(await readBoard(site, { archived: [entry] })), ['A1', 'A0']);
  assert.deepEqual(idsOf(await readBoard(site)), ['A1']);
});

test("a card's wait on the owner is saved with its item file kept from the read before", async () => {
  const { site, data } = boardSite('waits');
  await readBoard(site);
  const at = '2026-12-24T12:00:00.000Z';
  await keepOwnerWaits(site, [{ key: 'w/A1', lane: 'todo', action: { kind: 'implement' }, ownerWait: null }], new Date(at));
  assert.deepEqual(JSON.parse(fs.readFileSync(data('items.json'), 'utf8')).items[0].owner_waits, [{ on: 'implement', from: at }]);
  assert.deepEqual((await readBoard(site)).snapshot.files[0].itemFile.items[0].owner_waits, [{ on: 'implement', from: at }]);
});
