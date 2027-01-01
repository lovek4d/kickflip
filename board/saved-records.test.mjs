// [The device saves only what changed](../docs/adr/2026-12-31-1640-the-device-saves-only-what-changed.md)
// BoardUI's saveBoard, boardCopy and syncCopy (public/ui-snapshot.js) over IndexedDB in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { keyRange, memoryIndexedDB } from './memory-idb.mjs';
import { freshSync, patchSince, stamp } from './sync.mjs';

const KEY = 'https://mac.ts.net/shop/';
const plain = (v) => JSON.parse(JSON.stringify(v));
const line = (text) => ({ ts: '2026-12-31T10:00:00.000Z', who: 'claude', text });
const card = (key, title = key) => ({ key, lane: 'todo', title });

// A page's scripts over the device's storage idb. fetch answers it, by default as out of reach.
function pageOn(idb, fetch = /** @returns {Promise<any>} */ async (_url) => { throw new TypeError('Failed to fetch'); }) {
  const context = vm.createContext({ indexedDB: idb, IDBKeyRange: keyRange, URL, location: { href: KEY, hostname: 'mac.ts.net', host: 'mac.ts.net' }, navigator: { onLine: true }, fetch, AbortController,
    setTimeout: () => 0, clearTimeout: () => {} });
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-enums.js', 'ui-patch.js', 'ui-try.js', 'draft-box.js', 'app-sends.js', 'draft-record.js', 'device-store.js', 'draft-sends.js', 'ui-snapshot.js', 'ui-live-logs.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  return context.BoardUI;
}

// A server's board, which moves on by a change number at each set(), and the answers a page's syncCopy asks it for.
function server() {
  let sync = freshSync(1000);
  let now;
  let at = 0;
  const set = (items, threads, notes = {}) => {
    const kept = { threads: new Map(Object.entries(threads)), notes: new Map(items.map((i) => [i.key, notes[i.key] ?? null])), prototypes: new Map() };
    const stamped = stamp(sync, { generatedAt: `2026-12-31T10:00:${String(at++).padStart(2, '0')}.000Z`, title: 'Shop', items, owner: [], ownerTopics: [] }, kept);
    sync = stamped.sync;
    now = { ...stamped, kept };
  };
  const answer = (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/api/sync')) return searchParams.get('cards') === 'open' ? { threads: Object.fromEntries(now.kept.threads), notes: Object.fromEntries([...now.kept.notes].filter(([, n]) => n)), questions: {} } : { threads: {}, notes: {}, questions: {} };
    return { ...(searchParams.has('since') ? patchSince(now.sync, now.board, Number(searchParams.get('since')), now.kept) : now.board), onHost: true };
  };
  return { set, get: async (url) => plain(answer(url)) };
}

const three = () => [card('w/A'), card('w/B'), card('w/C')];
const said = () => ({ 'w/A': [line('a')], 'w/B': [line('b')], 'w/C': [line('c')] });
// A device that holds the copy of a board of three tasks, whose server is at.
async function savedDevice(options = {}) {
  const idb = memoryIndexedDB(options);
  const ui = pageOn(idb);
  const at = server();
  at.set(three(), said(), { 'w/A': '# A', 'w/B': '# B' });
  await ui.syncCopy(KEY, '1', at.get);
  const wrote = async (fn) => { idb.written.length = 0; await fn(); return idb.written.map((k) => k.slice(KEY.length)).sort(); };
  const read = async () => plain(await ui.boardCopy(KEY));
  return { idb, ui, at, wrote, read, sync: () => ui.syncCopy(KEY, '1', at.get) };
}
const HEAD = ['', '#board/generatedAt', '#board/version'];
// A page's copy of a board at version, whose card w/A reads title.
const copyAt = (ui, version, title, { owes = [], shape = '1' } = {}) => ui.copyOf({ version, title: 'Shop', items: [card('w/A', title)], owner: [], ownerTopics: [] }, ui.keptMaps({ threads: { 'w/A': [line(title)] } }), { shape, savedAt: '2026-12-31T10:00:00.000Z', owes });

test("a new line writes its thread's record and no other thread, note or card", async () => {
  const d = await savedDevice();
  assert.deepEqual(await d.wrote(async () => {
    d.at.set(three(), { ...said(), 'w/B': [line('b'), line('b2')] }, { 'w/A': '# A', 'w/B': '# B' });
    await d.sync();
  }), [...HEAD, '#threads/w/B']);
  assert.deepEqual((await d.read()).threads['w/B'].map((m) => m.text), ['b', 'b2']);
  assert.deepEqual(await d.wrote(async () => {
    d.at.set([card('w/A'), card('w/B'), card('w/C', 'Renamed')], { ...said(), 'w/B': [line('b'), line('b2')] }, { 'w/A': '# A, edited', 'w/B': '# B' });
    await d.sync();
  }), [...HEAD, '#items/w/C', '#notes/w/A']);
});

test('a copy patched many times, with tasks added, deleted, moved and given another key, reads the same as one saved whole', async () => {
  const d = await savedDevice();
  const steps = [
    [[card('w/C'), card('w/A')], { 'w/A': [line('a')], 'w/C': [line('c')] }, { 'w/A': '# A' }],
    [[card('w/C'), card('w/Z', 'w/A')], { 'w/Z': [line('a')], 'w/C': [line('c'), line('c2')] }, { 'w/Z': '# A' }],
    [[card('w/N'), card('w/C'), card('w/Z', 'w/A')], { 'w/N': [], 'w/Z': [line('a')], 'w/C': [line('other')] }, {}],
  ];
  for (const step of steps) {
    d.at.set(...step);
    await d.sync();
    const whole = memoryIndexedDB();
    await pageOn(whole).syncCopy(KEY, '1', d.at.get);
    const { save: _, ...patched } = plain(d.idb.rows.get(KEY));
    const { save: __, ...fresh } = plain(whole.rows.get(KEY));
    assert.deepEqual(patched, fresh);
    assert.deepEqual([...d.idb.records.keys()].sort(), [...whole.records.keys()].sort(), 'a task that left keeps no record');
  }
});

test('a page with no shape number saves its first copy, and the first archived task opened', async () => {
  const ui = pageOn(memoryIndexedDB());
  await ui.saveBoard(KEY, { ...copyAt(ui, 5, 'a5'), shape: undefined }, null);
  assert.equal((await ui.boardCopy(KEY)).board.version, 5);
  assert.equal(await ui.openedThreads.read(KEY, undefined, 'w/Z'), null);
  await ui.openedThreads.save(KEY, undefined, card('w/Z'), [line('z')]);
  assert.equal((await ui.openedThreads.read(KEY, undefined, 'w/Z')).msgs[0].text, 'z');
});

test('a save cut off halfway, as on a full phone, leaves the copy before it whole, and the next save writes all it missed', async () => {
  // How many more records the device has room for.
  let room = Infinity;
  const d = await savedDevice({ full: () => room-- <= 0 });
  const before = await d.read();
  const copy = await d.ui.boardCopy(KEY);
  const next = d.ui.copyOf({ ...copy.board, version: copy.board.version + 1, items: [card('w/A', 'New'), copy.board.items[1]] }, d.ui.keptMaps({ ...copy, threads: { ...copy.threads, 'w/A': [line('new')] } }), { shape: '1', savedAt: copy.savedAt });
  room = 2;
  await assert.rejects(d.ui.saveBoard(KEY, next, copy.held));
  assert.deepEqual(await d.read(), before);
  room = Infinity;
  await d.ui.saveBoard(KEY, next, copy.held);
  const after = await d.read();
  assert.deepEqual([after.board.version, after.board.items.map((i) => i.title), after.threads['w/A'][0].text, 'w/C' in after.threads], [before.board.version + 1, ['New', 'w/B'], 'new', false]);
});

test('two tabs never leave a mix: one saves over the other only when newer, and then whole', async () => {
  const idb = memoryIndexedDB();
  const [a, b] = [pageOn(idb), pageOn(idb)];
  const stored = async () => { const { board, threads, shape } = plain(await a.boardCopy(KEY)); return [shape, board.version, board.items[0].title, threads['w/A'][0].text]; };
  let first = await a.saveBoard(KEY, copyAt(a, 5, 'a5'), null);
  const second = await b.saveBoard(KEY, copyAt(b, 7, 'b7'), null);
  first = await a.saveBoard(KEY, copyAt(a, 6, 'a6'), first.held);
  assert.deepEqual([first.version, await stored()], [7, ['1', 7, 'b7', 'b7']], 'the tab behind leaves the newer copy, and hears its number');
  idb.written.length = 0;
  assert.equal((await a.saveBoard(KEY, copyAt(a, 7, 'a7'), first.held)).version, 7);
  assert.deepEqual(idb.written, [], 'one as new, with nothing owed, is left');
  first = await a.saveBoard(KEY, copyAt(a, 8, 'a8'), first.held);
  assert.deepEqual(await stored(), ['1', 8, 'a8', 'a8']);
  await b.saveBoard(KEY, copyAt(b, 9, 'b9', { owes: ['done'] }), second.held);
  await a.saveBoard(KEY, copyAt(a, 9, 'a9'), first.held);
  assert.deepEqual(await stored(), ['1', 9, 'a9', 'a9'], 'one as new that owes a part gives way to the full one');
  await a.saveBoard(KEY, copyAt(a, 2, 'next', { shape: '2' }), null);
  assert.deepEqual(await stored(), ['2', 2, 'next', 'next'], 'a copy of another shape counts for nothing');
});

// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
test("a new step or line writes its own log's record with its place, a log read again that gained nothing none, and a closed task's all go", async () => {
  let room = Infinity;
  const idb = memoryIndexedDB({ full: () => room-- <= 0 });
  const ui = pageOn(idb);
  const run = { notes: null, told: [], logs: 1, live: true };
  const steps = (from, to) => Array.from({ length: to - from }, (_, i) => ({ id: `0:${from + i}:0`, text: 'x'.repeat(200) }));
  const board = { version: 5, title: 'Shop', owner: [], ownerTopics: [], main: null, items: [{ ...card('w/A'), lane: 'progress', kind: 'work', try: { script: true, changes: true, state: 'running', since: 'b1' } }, card('w/B')] };
  let kept = ui.keptMaps({ threads: { 'w/A': [{ script: { log: 's.log', state: 'running' } }], 'w/B': [] }, runs: { 'w/A': { r1: run, r2: run } } });
  let held = null;
  let now = 1;
  // One read of the board's logs, each answer the one given, then a save. → the records written
  const reads = async ({ r1 = {}, r2 = {}, build = {}, script = {} }) => {
    const [asks] = ui.logAsks(board, kept);
    const output = { text: '', start: 0, line: 0, size: 0 };
    ui.takeLogs(kept, asks, { runs: [r1, r2].map((r) => ({ at: '0:9', steps: [], whole: false, logs: 1, live: true, ...r })), builds: [{ ...output, started: 5, ...build }], scripts: [{ ...output, ...script }] }, { now: now++ });
    idb.written.length = 0;
    ({ held } = await ui.saveBoard(KEY, ui.copyOf(board, kept, { shape: '1', savedAt: '2026-12-31T10:00:00.000Z' }), held));
    return idb.written.map((k) => k.slice(KEY.length)).filter(Boolean).sort();
  };
  const first = await reads({ r1: { steps: steps(0, 199), whole: true }, r2: { steps: steps(0, 9), whole: true }, build: { text: 'one\n', line: 4, size: 4 } });
  assert.deepEqual(first.filter((k) => k.includes('w/A#')), ['#activity/w/A#r1', '#activity/w/A#r2', '#outputs/w/A#build', '#outputs/w/A#s.log']);

  const [build, script] = [{ start: 4, line: 4, size: 4 }, {}];
  assert.deepEqual(await reads({ r1: { at: '0:20', steps: steps(199, 200) }, build, script }), ['#activity/w/A#r1']);
  assert.deepEqual(await reads({ r1: { at: '0:30' }, r2: { at: '0:30' }, build, script }), [], 'read again, with nothing gained but what no page shows');
  assert.deepEqual(await reads({ r1: { at: '0:30' }, build: { text: 'two\n', start: 4, line: 8, size: 8 }, script }), ['#outputs/w/A#build']);
  assert.deepEqual(await reads({ r2: { at: '0:40', live: false }, build: { start: 8, line: 8, size: 8 }, script }), ['#activity/w/A#r2'], 'one that ended');

  // The page opened again has every log as it was saved, each with the place its own steps or lines reach.
  const whole = plain(await ui.boardCopy(KEY));
  assert.deepEqual([whole.activity['w/A'].r1.steps.length, whole.activity['w/A'].r1.at, whole.activity['w/A'].r2.live], [200, '0:20', false]);
  assert.deepEqual([whole.outputs['w/A'].build.text, whole.outputs['w/A'].build.line, whole.outputs['w/A'].scripts['s.log'].text], ['one\ntwo\n', 8, '']);

  // A save the device has no room for keeps both the steps and the place from before, so the next read asks from there.
  room = 0;
  await assert.rejects(reads({ r1: { at: '0:50', steps: steps(200, 201) }, build: { start: 8, line: 8, size: 8 }, script }));
  room = Infinity;
  const copy = await ui.boardCopy(KEY);
  assert.deepEqual(plain(copy).activity, whole.activity);
  kept = ui.keptMaps(copy);
  held = copy.held;
  assert.deepEqual(plain(ui.logAsks(board, kept))[0].map((ask) => ask.held)[0], ['w/A', 'r1', '0:20']);

  board.items[0] = { ...board.items[0], lane: 'done' };
  await ui.saveBoard(KEY, ui.copyOf(board, kept, { shape: '1', savedAt: '2026-12-31T10:00:00.000Z' }), held);
  assert.deepEqual([...idb.records.keys()].filter((k) => k.includes('w/A#')), []);
});

test("the copies an earlier version kept as one record each go with their store, and the side pages' answers stay", async () => {
  const idb = memoryIndexedDB();
  idb.stores.set('boards', new Map([[KEY, { shape: '0', board: { version: 5, items: [] } }]]));
  idb.stores.set('pages', new Map([['/_hub/api/hub', { savedAt: '2026-12-31T10:00:00.000Z', body: {} }]]));
  const ui = pageOn(idb);
  assert.equal(await ui.boardCopy(KEY), null);
  assert.deepEqual([[...idb.stores.keys()].sort(), idb.pages.size], [['mine', 'pages', 'records'], 1]);
});

// [What you change goes straight into the device's copy](../docs/adr/2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)
const quiet = async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate); };
test('a send the board answered is kept until the copy that shows it is saved, so a page that ends between the two sends it again', async () => {
  const d = await savedDevice();
  let owed = 0;
  d.ui.device.handsOff('shop', () => { owed++; });
  d.ui.device.saveList('outbox', 'shop', [{ sendId: 's1', text: 'Hello' }]);
  d.ui.device.saveList('outbox', 'shop', []);
  const kept = async () => { const back = pageOn(d.idb); await quiet(); return plain(back.device.list('outbox', 'shop').map((m) => m.sendId)); };
  assert.deepEqual([plain(d.ui.device.list('outbox', 'shop')), owed, await kept()], [[], 1, ['s1']]);
  const answered = d.ui.device.answered('shop');
  await d.ui.saveBoard(KEY, copyAt(d.ui, 2000, 'with it'), null, answered);
  d.ui.device.forget(answered);
  assert.deepEqual([await kept(), plain(d.ui.device.answered('shop'))], [[], []]);
});

test("the copy holds none of the board's drafts, which a catch-up puts with the device's", async () => {
  const d = await savedDevice();
  const at = '2026-12-31T10:00:00.000Z';
  const whole = d.at.get;
  await d.ui.syncCopy(KEY, '2', async (url) => ({ ...await whole(url), ...(url.endsWith('api/board') ? { drafts: { ask: { text: 'from the Mac', files: [], at, times: { text: at } } } } : {}) }));
  assert.equal([...d.idb.records.keys()].some((k) => k.endsWith('#board/drafts')), false);
  const back = pageOn(d.idb);
  await quiet();
  assert.equal(back.draftSends.of('https://mac.ts.net/shop', 'ask').text, 'from the Mac');
});

test('what was typed and sent on a board since renamed goes to the name it has now', async () => {
  const d = await savedDevice();
  const { device, draftSends } = d.ui;
  const time = '2026-12-31T10:00:00.000Z';
  device.saveList('outbox', 'shop', [{ sendId: 's1', ts: time, text: 'Hello' }]);
  draftSends.put('https://mac.ts.net/shop', { id: 'ask', text: 'half typed', files: [], times: { text: time } });
  await quiet();
  // The hub answers the old name's address with the new one's page.
  const back = pageOn(d.idb, async (url) => ({ ok: false, status: 503, redirected: url.includes('/shop/'), url: url.replace('/shop/', '/skate/'), json: async () => ({}) }));
  await quiet();
  const routes = new Set(['skate']);
  await back.followRenames(routes);
  await back.dropGone(routes);
  await quiet();
  const after = pageOn(d.idb);
  await quiet();
  assert.deepEqual([plain(after.device.list('outbox', 'skate')).map((m) => m.text), after.draftSends.of('https://mac.ts.net/skate', 'ask').text, plain(after.device.routes())], [['Hello'], 'half typed', ['skate']]);
});

test("a closed board's records all go, and another board's stay", async () => {
  const d = await savedDevice();
  const other = 'https://mac.ts.net/other/';
  await d.ui.saveBoard(other, copyAt(d.ui, 5, 'kept'), null);
  await d.ui.dropGone(new Set(['other']));
  assert.deepEqual([[...d.idb.rows.keys()], [...d.idb.records.keys()].every((k) => k.startsWith(other))], [[other], true]);
});
