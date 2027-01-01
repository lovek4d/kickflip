import { home, web, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { atOnce, eventLogText, freePorts } from '../shared/test-helpers.mjs';
import { NAME_RULE, currentRoute, nameProblem, routeTaken } from './routes.mjs';
import { deleteClosedBoard } from './close-board.mjs';
import { renameBoard, renameCheck } from './rename-board.mjs';
import { answerBoardAsk } from '../board/peer-asks.mjs';
import { blockerList } from '../board/cards.mjs';
import { siteDir } from '../board/files.mjs';

const HUB_DIR = path.dirname(fileURLToPath(import.meta.url));
const boardServer = path.join(HUB_DIR, '..', 'board', 'server.mjs');
const id = '12345678-1234-1234-1234-123456789abc';
const site = (route) => path.join(web, 'sites', route);
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const manifest = () => read(path.join(web, 'manifest.json'));
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

function board(route, { port = 4321, args = [], items = [], title = route, ...extra } = {}) {
  write(path.join(site(route), 'board.json'), { title, items: 'data/cards.json' });
  write(path.join(site(route), 'data', 'cards.json'), { items });
  return { dir: site(route), port, title, cmd: [process.execPath, ...args, boardServer, site(route)], ...extra };
}
function reset() {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
}
const save = (sites, extra = {}) => write(path.join(web, 'manifest.json'), { version: 1, sites, ...extra });
// The hub's hooks, for a board that runs no server or tries.
const hooks = { live: () => new Map(), whileTriesStopped: async (dir, fn) => fn(), whileStopped: async (route, fn) => fn(), serverUp: async () => true };

// A stand-in session's process: it holds a socket to the test's server on port, and ends as that closes.
const sessionCode = (port) => `require('node:net').connect(${port}, '127.0.0.1').on('close', () => process.exit()).on('error', () => {}).resume()`;

// A claude that starts a process for a resumed session, as the hub's resume expects, and logs its arguments.
function fakeClaude(port) {
  const file = path.join(home, 'bin', 'claude');
  const sessions = path.join(home, '.claude', 'sessions');
  write(file, `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const sessions = ${JSON.stringify(sessions)};
fs.appendFileSync(${JSON.stringify(path.join(home, 'calls.jsonl'))}, JSON.stringify(argv) + '\\n');
if (argv[0] === 'stop') {
  for (const f of fs.readdirSync(sessions)) {
    const r = JSON.parse(fs.readFileSync(path.join(sessions, f), 'utf8'));
    if (r.jobId === argv[1]) { try { process.kill(r.pid); } catch {} fs.unlinkSync(path.join(sessions, f)); }
  }
} else if (argv[0] === 'agents') console.log(JSON.stringify([{ sessionId: ${JSON.stringify(id)}, kind: 'background' }]));
else if (argv[0] === '--resume') {
  const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(sessionCode(port))}], { detached: true, stdio: 'ignore' });
  c.unref();
  fs.writeFileSync(path.join(sessions, c.pid + '.json'), JSON.stringify({ pid: c.pid, sessionId: argv[1], jobId: argv[1].slice(0, 8), kind: 'bg' }));
  console.log('backgrounded · ' + argv[1].slice(0, 8) + ' · Shop');
}
`);
  fs.chmodSync(file, 0o755);
  return file;
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
test('a rename moves a running board to its new route, stopping its session for the start flow to start under the new one, and the old one leads there', async (t) => {
  reset();
  const [shopPort, otherPort] = await freePorts(2);
  const repo = path.join(home, 'repo');
  execFileSync('git', ['init', '--quiet', '-b', 'main', repo]);
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'start');
  const tree = path.join(web, 'worktrees', 'shop', 'T-1');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'b1', tree);
  const mainTree = (route) => path.join(web, 'try', `${route}-main-a`);
  git(repo, 'worktree', 'add', '--quiet', '--detach', mainTree('shop'));
  const copy = (route) => path.join(web, 'try', `${route}-tasks`, 'cards__T-1');
  git(repo, 'worktree', 'add', '--quiet', '--detach', copy('shop'));
  // A rename keeps the board's base worktree, by its folder and branch.
  const base = { path: path.join(web, 'bases', 'shop'), branch: 'kickflip/base/shop', copy: repo };
  git(repo, 'worktree', 'add', '--quiet', '-b', base.branch, base.path);
  const claude = process.env.KICKFLIP_CLAUDE;
  const sockets = new Set();
  const holder = net.createServer((socket) => { sockets.add(socket); socket.on('error', () => {}); });
  await new Promise((resolve) => holder.listen(0, '127.0.0.1', resolve));
  const { port } = holder.address();
  process.env.KICKFLIP_CLAUDE = fakeClaude(port);
  const sleeper = spawn(process.execPath, ['-e', sessionCode(port)], { stdio: 'ignore' });
  t.after(() => {
    process.env.KICKFLIP_CLAUDE = claude;
    sleeper.kill();
    for (const socket of sockets) socket.destroy();
    holder.close();
    for (const f of fs.readdirSync(path.join(home, '.claude', 'sessions'))) {
      try { process.kill(read(path.join(home, '.claude', 'sessions', f)).pid); } catch {}
    }
  });
  write(path.join(home, '.claude', 'sessions', `${sleeper.pid}.json`), { pid: sleeper.pid, sessionId: id, jobId: id.slice(0, 8), kind: 'bg' });
  const signal = await serverSignals(t);
  save({
    shop: board('shop', { port: shopPort, args: signal.args, title: 'The Shop', items: [{ id: 'T-1', title: 'A', lane: 'done' }], base, owner: { session: id, repo, label: 'Shop' } }),
    other: board('other', { port: otherPort, args: signal.args, title: 'Other', items: [{ id: 'T-9', title: 'B', deps: ['shop:cards/T-1', 'w/x'], deps_ended: { 'shop:cards/T-1': { how: 'done' } } }] }),
  });
  write(path.join(site('shop'), 'data', 'agents', 'T-1.json'), { state: 'done', worktree: { path: tree, branch: 'b1', repo } });
  write(path.join(web, 'fresh-state.json'), { shop: { session: 's' }, other: { session: 'o' } });
  write(path.join(web, 'push', 'queue.json'), { items: [{ url: '/shop/#x', body: 'see /shop/' }] });
  write(path.join(web, 'suite-state.json'), { last: { runs: [{ route: 'shop', href: '/shop/#c' }] } });
  write(path.join(web, 'land.turn'), { last: site('shop') });
  write(path.join(web, 'resume-state.json'), { shop: { down_since: new Date().toISOString(), error: 'old', lost_at: new Date().toISOString() } });

  const hub = await inProcessHub(t, { backoff: () => 0 });
  await signal.up();
  await signal.up();
  await hub.reconcile();
  const rename = (body, headers = {}) => fetch(`${hub.base}/_hub/rename-board`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await rename({ route: 'shop', to: 'store' }, { 'x-forwarded-for': '100.70.1.4' })).status, 403);
  assert.equal((await rename({ route: 'shop', to: 'other' })).status, 409);

  const r = await rename({ route: 'shop', to: 'store', title: 'kickflip' });
  assert.deepEqual([r.status, await r.json()], [200, { route: 'store', title: 'kickflip', left: [] }]);
  const sites = manifest().sites;
  assert.deepEqual(Object.keys(sites), ['store', 'other']);
  assert.deepEqual([sites.store.dir, sites.store.cmd.at(-1), sites.store.title, sites.store.owner.session], [site('store'), site('store'), 'kickflip', id]);
  assert.deepEqual([sites.store.base, git(base.path, 'symbolic-ref', '--short', 'HEAD')], [base, base.branch]);
  assert.equal(read(path.join(site('store'), 'board.json')).title, 'kickflip');
  const moved = path.join(web, 'worktrees', 'store', 'T-1');
  assert.equal(git(moved, 'rev-parse', '--abbrev-ref', 'HEAD'), 'b1');
  assert.ok(git(repo, 'worktree', 'list', '--porcelain').includes(`worktree ${moved}\n`));
  assert.ok(git(repo, 'worktree', 'list', '--porcelain').includes(`worktree ${mainTree('store')}\n`), 'Main’s build worktree moved with it');
  assert.ok(git(repo, 'worktree', 'list', '--porcelain').includes(`worktree ${copy('store')}\n`), 'a task’s copy moved with it');
  assert.equal(fs.existsSync(mainTree('shop')), false);
  assert.equal(read(path.join(site('store'), 'data', 'agents', 'T-1.json')).worktree.path, moved);
  assert.deepEqual(read(path.join(site('other'), 'data', 'cards.json')).items[0].deps, ['store:cards/T-1', 'w/x']);
  assert.deepEqual(Object.keys(read(path.join(site('other'), 'data', 'cards.json')).items[0].deps_ended), ['store:cards/T-1']);
  assert.deepEqual(Object.keys(read(path.join(web, 'fresh-state.json'))), ['store', 'other']);
  assert.deepEqual(read(path.join(web, 'push', 'queue.json')).items, [{ url: '/store/#x', body: 'see /shop/' }]);
  assert.deepEqual(read(path.join(web, 'suite-state.json')).last.runs, [{ route: 'store', href: '/store/#c' }]);
  assert.equal(read(path.join(web, 'land.turn')).last, site('store'));
  const made = fs.readFileSync(path.join(home, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(made.map((a) => a[0]), ['stop'], 'its session stopped, and nothing resumed');
  assert.deepEqual(read(path.join(web, 'resume-state.json')), {}, 'its outage ended under both routes');

  assert.ok((await fetch(`${hub.base}/store/_claude/health`)).ok);
  const old = await fetch(`${hub.base}/shop/api/board?x=1`, { redirect: 'manual' });
  assert.deepEqual([old.status, old.headers.get('location')], [307, '/store/api/board?x=1']);
  const post = await fetch(`${hub.base}/shop/api/reply`, { method: 'POST', redirect: 'manual', body: '{}' });
  assert.deepEqual([post.status, post.headers.get('location')], [307, '/store/api/reply']);
  assert.equal((await fetch(`${hub.base}/shop`, { redirect: 'manual' })).headers.get('location'), '/store/');
  assert.equal((await fetch(`${hub.base}/nothing/`, { redirect: 'manual' })).status, 404);

  assert.equal(await siteDir('shop'), site('store'));
  assert.equal(fs.realpathSync(site('shop')), fs.realpathSync(site('store')));
  write(path.join(site('other'), 'data', 'events.jsonl'), JSON.stringify({ id: 'q1', ts: new Date().toISOString(), kind: 'board-ask', data: { text: 'Why?', from: { route: 'shop', title: 'The Shop' } } }) + '\n');
  assert.equal((await answerBoardAsk(site('other'), 'q1', 'Because')).route, 'shop');
  assert.match(eventLogText(site('store')), /"board-answer".*Because/);
  const cli = (...args) => promisify(execFile)(process.execPath, [path.join(HUB_DIR, '..', 'bin', 'kickflip.mjs'), ...args], { env: { ...process.env, KICKFLIP_HUB_PORT: String(hub.port) } });
  assert.equal((await rename({ route: 'store', to: 'store', title: 'Store' })).status, 200);
  assert.equal(manifest().sites.store.title, 'Store');
  const taken = await rename({ route: 'store', to: 'other' });
  assert.equal(taken.status, 409);
  assert.match(await taken.text(), /\/other is taken; pick another name\./);
  // Board Settings' Rename sheet asks the hub about each typed name before the tap.
  const check = async (name) => (await fetch(`${hub.base}/_hub/rename-board/store?name=${encodeURIComponent(name)}`)).json();
  assert.deepEqual(await check('Shop'), { title: 'Store', name: 'Shop', to: 'shop', problem: null, refused: null });
  assert.deepEqual(await check('Other'), { title: 'Store', name: 'Other', to: 'other', problem: '/other is taken; pick another name.', refused: null });
  assert.equal((await fetch(`${hub.base}/_hub/rename-board/nothing?name=x`)).status, 404);
  assert.match((await cli('board', 'Shop')).stdout, /kickflip attach store$/m, 'kickflip board follows the rename');
  assert.deepEqual((await blockerList(site('other'), 'cards', 'shop:cards/T-1')).list, ['store:cards/T-1']);
});

test('a rename waits for builders and lands, changing nothing, and refuses a shared session, a taken route and a folder in the way', async () => {
  reset();
  const owner = { session: id, repo: home };
  save({ shop: board('shop', { items: [{ id: 'T-1', title: 'A' }] }), a: board('a', { owner }), b: board('b', { owner }) });
  write(path.join(site('shop'), 'data', 'agents', 'T-1.json'), { started: new Date().toISOString() });
  const before = fs.readFileSync(path.join(web, 'manifest.json'), 'utf8');
  await assert.rejects(renameBoard('shop', 'store', hooks), { status: 409, message: 'shop can’t be renamed now: a builder is open.' });
  fs.rmSync(path.join(site('shop'), 'data', 'agents'), { recursive: true });
  write(path.join(web, 'land.queue', `1-${Date.now()}-${process.pid}`), { card: 'T-1' });
  await assert.rejects(renameBoard('shop', 'store', hooks), { status: 409, message: 'shop can’t be renamed now: a merge is queued or running.' });
  fs.rmSync(path.join(web, 'land.queue'), { recursive: true });
  await assert.rejects(renameBoard('a', 'store', hooks), { status: 409, message: 'This session is also recorded by b (/b); rename refused.' });
  await assert.rejects(renameBoard('shop', 'a', hooks), { status: 409, message: '/a is taken; pick another name.' });
  await assert.rejects(renameBoard('shop', 'No Way', hooks), { status: 400 });
  await assert.rejects(renameBoard('none', 'store', hooks), { status: 404 });
  write(path.join(web, 'worktrees', 'shop', 'x'), 'y');
  write(path.join(web, 'worktrees', 'store', 'x'), 'y');
  await assert.rejects(renameBoard('shop', 'store', hooks), { status: 409, message: `${path.join(web, 'worktrees', 'store')} already exists; rename refused.` });
  assert.equal(fs.readFileSync(path.join(web, 'manifest.json'), 'utf8'), before);
  assert.ok(fs.lstatSync(site('shop')).isDirectory());
});

test('a builder opened while the server stopped refuses the rename, with nothing moved', async () => {
  reset();
  save({ shop: board('shop', { items: [{ id: 'T-1', title: 'A' }] }) });
  const whileStopped = async (route, fn) => {
    write(path.join(site('shop'), 'data', 'agents', 'T-1.json'), { started: new Date().toISOString() });
    return fn();
  };
  await assert.rejects(renameBoard('shop', 'store', { ...hooks, whileStopped }), { message: /a builder is open/ });
  assert.deepEqual([Object.keys(manifest().sites), fs.existsSync(site('store'))], [['shop'], false]);
});

// [The old way of saving is gone](../docs/adr/2026-12-22-1502-the-old-way-of-saving-is-gone.md)
test('a rename edits each file as it is under its lock, and names and leaves one that does not parse', async () => {
  reset();
  save({ shop: board('shop'), other: board('other', { items: [{ id: 'T-9', title: 'B', deps: ['shop:cards/T-1'] }] }) });
  const data = (route, name) => path.join(site(route), 'data', name);
  write(data('shop', 'broken.json'), '{ broken');
  write(data('shop', 'list.json'), [{ file: data('shop', 'x.md') }]);
  write(data('shop', 'keyed.json'), { [data('shop', 'a.md')]: 1, last: data('shop', 'b.md') });
  const cards = data('other', 'cards.json');
  const [{ left }] = await atOnce(cards, [() => renameBoard('shop', 'store', hooks)], () => {
    const now = read(cards);
    write(cards, { ...now, items: [...now.items, { id: 'T-10', title: 'C' }] });
  });
  assert.equal(left.length, 1);
  assert.match(left[0], /broken\.json doesn't parse, so it is left as it is/);
  assert.equal(fs.readFileSync(data('store', 'broken.json'), 'utf8'), '{ broken');
  assert.deepEqual(read(data('store', 'list.json')), [{ file: data('store', 'x.md') }]);
  assert.deepEqual(Object.entries(read(data('store', 'keyed.json'))), [[data('store', 'a.md'), 1], ['last', data('store', 'b.md')]]);
  assert.deepEqual(read(cards).items, [{ id: 'T-9', title: 'B', deps: ['store:cards/T-1'] }, { id: 'T-10', title: 'C' }]);
});

test('a rename to the route the board has changes its title alone', async () => {
  reset();
  save({ shop: board('shop', { title: 'Shop' }) });
  assert.deepEqual(await renameBoard('shop', 'shop', { title: ' The  Shop ', ...hooks }), { route: 'shop', title: 'The Shop' });
  assert.deepEqual([manifest().sites.shop.title, read(path.join(site('shop'), 'board.json')).title], ['The Shop', 'The Shop']);
  await assert.rejects(renameBoard('shop', 'shop', hooks), { status: 400 });
  write(path.join(site('shop'), 'board.json'), '{ broken');
  await assert.rejects(renameBoard('shop', 'shop', { title: 'New', ...hooks }), /board\.json doesn't parse/);
  assert.equal(fs.readFileSync(path.join(site('shop'), 'board.json'), 'utf8'), '{ broken');
});

test('earlier names follow a second rename, a board takes back a name it had, and deleting it frees them', async () => {
  reset();
  save({ a: board('a') });
  await renameBoard('a', 'b', hooks);
  await renameBoard('b', 'c', hooks);
  assert.deepEqual([currentRoute('a'), currentRoute('b'), currentRoute('c'), currentRoute('d')], ['c', 'c', 'c', 'd']);
  assert.ok(routeTaken(manifest(), 'a') && !routeTaken(manifest(), 'd'));
  await renameBoard('c', 'a', hooks);
  assert.deepEqual([currentRoute('a'), currentRoute('b'), currentRoute('c')], ['a', 'a', 'a']);
  assert.ok(fs.lstatSync(site('a')).isDirectory());
  const { sites } = manifest();
  save({}, { closed: { a: { site: sites.a, title: 'a' } } });
  await deleteClosedBoard('a');
  assert.deepEqual(fs.readdirSync(path.join(web, 'sites')), []);
});

test('a board name is join\'s: letters, digits and spaces, its route free, though a board keeps the names it had', async () => {
  reset();
  save({ a: board('a'), learn: board('learn') });
  const m = () => manifest();
  assert.deepEqual(['', '   ', '!!!', 'Hub & Co!', '-'].map((n) => nameProblem(n, m())), Array(5).fill(NAME_RULE));
  assert.equal(nameProblem('Learn', m()), '/learn is taken; pick another name.');
  assert.equal(nameProblem('Skate Park', m()), null);
  assert.equal(nameProblem('A', m()), '/a is taken; pick another name.');
  assert.equal(nameProblem('A', m(), 'a'), null, 'its own route');
  await renameBoard('a', 'b', hooks);
  assert.equal(nameProblem('A', m()), '/a is taken; pick another name.');
  assert.equal(nameProblem('A', m(), 'b'), null, 'a name it had before');
  assert.equal(nameProblem('A', m(), 'learn'), '/a is taken; pick another name.');
});

test('the rename check answers a typed name with its route and what stops it now, in the hub\'s words', async () => {
  reset();
  save({ shop: board('shop', { title: 'The Shop', items: [{ id: 'T-1', title: 'A' }] }), learn: board('learn') });
  assert.deepEqual(await renameCheck('shop'), { title: 'The Shop', name: 'The Shop', to: 'shop', problem: null, refused: null }, 'no name is its own title, which stays at its route though it hyphenates elsewhere');
  assert.deepEqual(await renameCheck('shop', ' Skate   Park '), { title: 'The Shop', name: 'Skate Park', to: 'skate-park', problem: null, refused: null });
  assert.deepEqual(await renameCheck('shop', 'SHOP'), { title: 'The Shop', name: 'SHOP', to: 'shop', problem: null, refused: null });
  assert.equal((await renameCheck('shop', 'Learn')).problem, '/learn is taken; pick another name.');
  assert.equal((await renameCheck('shop', 'Hub & Co!')).problem, NAME_RULE);
  write(path.join(site('shop'), 'data', 'agents', 'T-1.json'), { started: new Date().toISOString() });
  assert.deepEqual(await renameCheck('shop', 'Skate Park'), { title: 'The Shop', name: 'Skate Park', to: 'skate-park', problem: null, refused: 'The Shop can’t be renamed now: a builder is open.' });
  assert.deepEqual([(await renameCheck('shop', 'shop')).refused, (await renameCheck('shop', 'Learn')).refused], [null, null], 'a title alone is never held, nor a name refused already');
  await assert.rejects(renameCheck('none', 'x'), { status: 404 });
});
