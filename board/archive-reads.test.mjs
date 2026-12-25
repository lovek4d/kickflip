// [A read finds an archived task where it lies](../docs/adr/2026-12-25-1610-a-read-finds-an-archived-task-where-it-lies.md)
// What leaves a finished task in the Done archive, what brings it back, and what keeps it reading Done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, board, boardWorktree, commit, itemOf, launched, lines, onHome, onOrch, read, record, scratchRepo, site, threadOf, wave, write } from './board-fixture.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { declared } from './commands.mjs';
import { inCause } from './cause.mjs';
import { boardPass } from './board-pass.mjs';
import { answerMcp } from './mcp.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { appendMessage, archiveCards, parentKey, readArchive, readRecords } from './cards.mjs';
import { builtCards } from './snapshot.mjs';

const CLOSED = '2026-11-14T03:49:46.000Z';
const LATE = '2026-11-14T03:51:31.000Z';
const orch = () => site('orch');
const waveFile = () => at('waves', 'w', 'wave.json');
const archiveFile = () => site('orch', 'data', 'done-archive.json');
const lane = async (key = 'w/A1') => (await builtCards(orch())).get(key)?.lane;

// A1 finished and in the archive, with notes, a thread, a PR and a builder's call; ENG-1 is open.
async function archived(more = {}) {
  const w = wave();
  delete w.items[0].next;
  Object.assign(w.items[0], { lane: 'done', phase: 'closed', closed_at: CLOSED, plan: 'a1-notes.md', prs: [{ number: 7, repo: 'o/r', merged_at: CLOSED }], ...more });
  delete w.items[1].parent;
  write(waveFile(), w);
  write(at('waves', 'w', 'a1-notes.md'), '# One\n\nThe old notes.\n');
  write(at('waves', 'w', 'agents', 'A1.json'), { label: 'Builder', kind: 'claude', started: CLOSED, done: CLOSED, calls: [{ at: CLOSED, text: 'Kept the old name' }] });
  write(site('orch', 'data', 'threads', 'w__A1.jsonl'), `${JSON.stringify({ ts: CLOSED, who: 'claude', text: 'Landed.' })}\n`);
  assert.deepEqual(await archiveCards(orch(), [{ key: 'w/A1', closed_at: CLOSED }]), ['w/A1']);
}
const files = () => [waveFile(), archiveFile(), site('orch', 'data', 'threads', 'w__A1.jsonl')].map((f) => fs.readFileSync(f, 'utf8'));

test('every command that only reads a task leaves an archived one, its item file and its thread as they were', async (t) => {
  onHome(t);
  await archived();
  const before = files();
  const reads = declared().filter(([, c]) => c.read && c.args?.[0]?.name === 'key').map(([name]) => name);
  for (const name of ['item thread', 'builder calls', 'builder asks', 'agent wait', 'audit', 'pr']) assert.ok(reads.includes(name), name);
  const said = {};
  for (const name of reads) {
    const r = await onOrch(...name.split(' '), 'w/A1', ...(name === 'agent wait' ? ['--name', 'helper'] : []));
    said[name] = r.out + r.err;
    assert.deepEqual(files(), before, `${name} moved or changed the archived task`);
  }
  assert.match(said['item thread'], /Landed\./);
  assert.match(said['builder calls'], /1\. Kept the old name/);
  assert.match(said['agent wait'], /w\/A1 has no helper named helper/);
});

test("the page's reads and an agent's resources read an archived task where it lies", async (t) => {
  onHome(t);
  await archived();
  const { base, settled } = await startBoard(t, { site: orch() });
  await settled();
  const before = files();
  const get = async (path) => (await fetch(`${base}${path}`)).json();
  const key = encodeURIComponent('w/A1');
  assert.match((await get(`/api/notes?item=${key}`)).markdown, /The old notes/);
  assert.equal((await get(`/api/thread?key=${key}`)).some((m) => m.text === 'Landed.'), true);
  await get(`/api/run?key=${key}&run=${encodeURIComponent(CLOSED)}`);
  assert.equal((await get(`/api/done?key=${key}`)).cards.length, 1);
  const resource = async (part) => (await answerMcp({ site: orch(), route: 'orch', role: 'orchestrator', actor: { role: 'orchestrator' } },
    { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: `kickflip://orch/w/A1${part}` } })).result.contents[0].text;
  assert.equal(JSON.parse(await resource('')).lane, 'done');
  assert.match(await resource('/thread'), /Landed\./);
  assert.match(await resource('/notes'), /The old notes/);
  await settled();
  assert.deepEqual(files(), before);
});

test('folding in its notes and checking the tasks above a new Parent leave an archived task in the archive, and a link to it brings it back', async (t) => {
  onHome(t);
  await archived();
  const r = await onOrch('item', 'notes', 'w/ENG-1', '--from', 'w/A1');
  assert.equal(r.code, 0, r.err);
  const w = read(waveFile());
  w.items.push({ id: 'C1', title: 'feat: child', lane: 'todo', phase: 'discussing', parent: 'w/A1' });
  write(waveFile(), w);
  assert.equal(await parentKey(orch(), 'w', 'w/ENG-1', 'w/C1'), 'w/C1');
  assert.deepEqual((await readArchive(orch())).map((a) => a.key), ['w/A1']);
  assert.equal((await onOrch('item', 'set', 'w/ENG-1', '--relate', 'w/A1')).code, 0);
  assert.deepEqual(await readArchive(orch()), []);
});

test('a read of a task on neither the board nor the archive is refused', async (t) => {
  onHome(t);
  await archived();
  for (const words of [['item', 'thread'], ['builder', 'calls'], ['pr']]) assert.match((await onOrch(...words, 'w/A9')).err, /item file "w" has no item "A9"/);
});

test('what brings a task back is recorded on it, with who, each time, and it stays Done', async (t) => {
  onHome(t);
  await archived();
  assert.equal((await board('thread', 'w/A1', '--site', 'orch', '--text', 'One more word.')).code, 0);
  assert.equal(await lane(), 'done');
  const restores = async () => (await readRecords(orch(), 'w/A1')).filter((m) => m.call === 'archive-restore');
  assert.deepEqual((await restores()).map((m) => [m.result, m.reason, m.actor.role]), [['back on the board', 'Brought by thread.', 'orchestrator']]);
  assert.match((await onOrch('audit', 'w/A1')).out, /archive-restore by orchestrator: back on the board\. Brought by thread\./);

  const again = async (run) => {
    await archiveCards(orch(), [{ key: 'w/A1', closed_at: CLOSED }]);
    await run();
    return (await restores()).at(-1).reason;
  };
  const post = () => appendMessage(orch(), 'w/A1', { text: 'Again.' });
  assert.equal(await again(() => inCause('POST /api/x', post)), 'Brought by POST /api/x.');
  assert.equal(await again(boardPass('Lane settle', post)), 'Brought by Lane settle.');
  assert.equal(await again(post), 'Brought by nothing that names itself.');
  assert.equal(await again(post), 'Brought by nothing that names itself.');
  assert.equal((await restores()).length, 5, 'one like the last is recorded too');
});

test('a builder that hands back a call after its task closed leaves it Done with no Next, and the thread says so', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(boardWorktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Found nothing to do')).code, 0);
  for (const by of ['land', 'tap']) {
    const w = read(waveFile());
    Object.assign(w.items[0], { lane: 'done', phase: 'closed', closed_at: new Date().toISOString(), closed: { by, at: new Date().toISOString() } });
    delete w.items[0].next;
    write(waveFile(), w);
    const r = await onOrch('builder', 'done', 'w/A1', '--summary', 'Nothing to do.', '--text', 'Looked.');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /handed back after the task closed/);
    assert.deepEqual([itemOf().next, itemOf().land, typeof record().done], [undefined, undefined, 'string']);
    assert.equal(await lane(), 'done');
    assert.deepEqual((await builtCards(orch())).get('w/A1').waits ?? [], []);
    assert.equal(threadOf().at(-1).line, 'late-hand-back');
    assert.match((await onOrch('builder', 'calls', 'w/A1')).out, /1\. Found nothing to do/);
    const { done, handed_back, ...open } = record();
    write(at('waves', 'w', 'agents', 'A1.json'), open);
  }
});

test('the migration drops a Next set after the close from an archived task, which stays Done when a reply brings it back', async (t) => {
  onHome(t);
  await archived({ next: "Verify the builder's judgment calls", next_at: LATE, next_on_questions: true });
  const list = MIGRATIONS.filter((m) => m.id === 'drop-late-nexts');
  const log = [];
  assert.deepEqual(await runMigrations('board', { site: orch(), list, log: (l) => log.push(l) }), ['drop-late-nexts']);
  assert.deepEqual(log, ['done-archive.json: dropped the Next set after the close of A1']);
  const [{ item }] = await readArchive(orch());
  assert.deepEqual([item.next, item.next_at, item.next_on_questions, item.closed_at], [undefined, undefined, undefined, CLOSED]);
  await appendMessage(orch(), 'w/A1', { text: 'A reply.' });
  assert.equal(await lane(), 'done');
  assert.equal(lines(site('orch', 'data', 'threads', 'w__A1.jsonl')).at(-1).text, 'A reply.');
  assert.deepEqual(await list[0].run({ site: orch() }), [], 'with no archive it does nothing');
});
