// [Making a worktree never holds the board](../docs/adr/2026-12-22-1835-making-a-worktree-never-holds-the-board.md)
// What the board does while a start copies the project's packages into the task's worktree: it answers, a second start
// takes the first's build, and a start whose task or server stops meanwhile leaves nothing behind. Each test holds the
// copy before it runs (held-copy.mjs), then stops it or lets it go on, so nothing is timed. The same holds while a start
// asks gh for your GitHub name, each such test holding gh's answer.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { startBoard } from '../shared/start-board.mjs';
import { BoardError } from './checks.mjs';
import { pullOf } from './domain.mjs';
import { lockWaits } from '../hub/locks.mjs';
import { goOn, holdCopy } from './held-copy.mjs';
import { copies } from './node-modules-clone.mjs';
import { startBuilder, startTappedBuild } from './runs.mjs';
import { inStartTurn } from './start-turn.mjs';
import { stallCard, stopBuild } from './stop.mjs';
import { boardWorktree, worktreesDir } from './worktree.mjs';

process.env.KICKFLIP_HUB_PORT = '1';

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };

// A local board, shop, whose repo has packages installed, with task B1 in staging.
function shop() {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  const site = path.join(home, 'site');
  const repo = path.join(home, 'repo');
  write(path.join(repo, '.gitignore'), 'node_modules/\n');
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'base');
  write(path.join(repo, 'node_modules', 'dep', 'index.js'), 'export default 1;\n');
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], branch: 'main', local: true, owner: { repo } } } });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 't', github_login: 'Me' });
  write(path.join(site, 'data', 'owner.json'), { items: [] });
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'B1', title: 'feat: big project', lane: 'todo', phase: 'staging' }] });
  const tree = path.join(worktreesDir(), 'shop', 'B1');
  return {
    site, repo, tree,
    item: () => JSON.parse(fs.readFileSync(path.join(site, 'data', 'items.json'), 'utf8')).items[0],
    lines: () => fs.readFileSync(path.join(site, 'data', 'threads', 't__B1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
    left: () => ({ tree: fs.existsSync(tree), staging: fs.readdirSync(path.join(worktreesDir(), '.staging')), branches: git(repo, 'branch', '--format=%(refname:short)').split('\n'), listed: git(repo, 'worktree', 'list').split('\n').length, record: fs.existsSync(path.join(site, 'data', 'agents', 'B1.json')) }),
  };
}
const NOTHING = { tree: false, staging: [], branches: ['main'], listed: 1, record: false };

// The board server on shop b, its launches counted in runs.
async function served(t, b) {
  const runs = [];
  const launch = async ({ log, cwd }) => {
    if (board.fail) throw board.fail;
    write(log, `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' })}\n`);
    runs.push(cwd);
    return { pid: process.pid, sessionId: 's1', log };
  };
  const started = await startBoard(t, { site: b.site, launch });
  await started.settled();
  const send = (kind, body = {}) => fetch(`${started.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, key: 't/B1', ...body }) });
  const board = { ...started, runs, send, fail: /** @type {Error | null} */ (null) };
  return board;
}

test("the board answers while a start copies the project's packages, and the builder launches once they are there", async (t) => {
  const b = shop();
  // A grill that finished: with its record alone, a task In Progress would wait on the orchestrator as one nothing builds.
  write(path.join(b.site, 'data', 'agents', 'B1.json'), { label: 'Grill', kind: 'grill', started: '2026-12-01T10:00:00.000Z', done: '2026-12-01T11:00:00.000Z' });
  const board = await served(t, b);
  const copying = holdCopy(t);
  const tap = board.send('card-build');
  const cp = await copying;
  const { items } = await fetch(`${board.base}/api/board`).then((r) => r.json());
  const { storedLane, builder, waits } = items.find((i) => i.id === 'B1');
  assert.deepEqual([storedLane, Boolean(builder), waits.map((w) => w.kind)], ['progress', true, []], 'it reads starting');
  assert.deepEqual([fs.existsSync(b.tree), board.runs.length], [false, 0], 'the worktree is still being made');
  goOn(cp);
  assert.equal((await tap).status, 200);
  await board.settled();
  assert.ok(fs.existsSync(path.join(b.tree, 'node_modules', 'dep', 'index.js')));
  assert.deepEqual(board.runs.map((cwd) => fs.realpathSync(cwd)), [fs.realpathSync(b.tree)]);
});

test('a task closed while its worktree is made stays closed, with no builder and nothing left behind', async (t) => {
  const b = shop();
  const board = await served(t, b);
  const copying = holdCopy(t);
  const tap = board.send('card-build');
  const cp = await copying;
  assert.equal((await board.send('card-done')).status, 200);
  goOn(cp);
  await tap;
  await board.settled();
  assert.equal(b.item().lane, 'done');
  assert.deepEqual([b.left(), board.runs], [NOTHING, []]);
});

test('a task blocked while its worktree is made goes back to Todo, ready and blocked, with no builder and nothing left behind', async (t) => {
  const b = shop();
  const board = await served(t, b);
  const copying = holdCopy(t);
  const tap = board.send('card-build');
  const cp = await copying;
  assert.equal((await board.send('card-hold', { hold: true, for: '1h' })).status, 200);
  goOn(cp);
  await tap;
  await board.settled();
  const { lane, phase, held } = b.item();
  assert.deepEqual([lane, phase, held], ['todo', 'ready', true]);
  assert.match(b.lines().at(-1).text, /^Start held: .* was blocked by the owner while its worktree was being made$/);
  assert.deepEqual([b.left(), board.runs], [NOTHING, []]);
});

// [A stop ends a build at any point of its start](../docs/adr/2026-12-23-1614-a-stop-ends-a-build-at-any-point-of-its-start.md)
test('a build stopped or stalled while its worktree is made goes back to Todo with nothing left behind, and nothing starts it again', async (t) => {
  for (const [what, stop] of /** @type {[string, (site: string) => Promise<{lines: string[]}>][]} */ ([
    ['stop', (site) => stopBuild(site, 't/B1')],
    ['stall', (site) => stallCard(site, 't/B1', 'Its packages are broken')],
  ])) {
    const b = shop();
    const board = await served(t, b);
    const copying = holdCopy(t);
    // Ready, so only the refusal line keeps the pull from it after the stop.
    write(path.join(b.site, 'data', 'items.json'), { items: [{ ...b.item(), phase: 'ready' }] });
    const tap = board.send('card-build');
    const cp = await copying;
    const { lines: [said] } = await stop(b.site);
    assert.match(said, what === 'stop' ? /: build stopped by orchestrator before its builder ran$/ : /stalled: Its packages are broken$/);
    goOn(cp);
    await tap;
    await board.settled();
    const { lane, phase } = b.item();
    assert.deepEqual([lane, phase], ['todo', 'ready'], what);
    assert.equal(b.lines().filter((l) => l.line === 'build-refused').at(-1).text, "Couldn't start: the orchestrator stopped it before its builder ran");
    board.minute();
    await board.settled();
    assert.deepEqual([b.left(), board.runs, b.item().lane], [NOTHING, [], 'todo'], what);
    await board.close();
  }
});

// What a pull pass would take on each side of the write of every refusal line, so a task that reads ready before the
// line lands, or after it and before it moves, shows. → the keys the pass would take, a list per look
function pullsAtRefusals(t, base) {
  const append = fs.promises.appendFile;
  /** @type {string[][]} */
  const looks = [];
  const look = async () => looks.push(pullOf((await fetch(`${base}/api/board`).then((r) => r.json())).items).pullable);
  t.mock.method(fs.promises, 'appendFile', async (file, data, ...rest) => {
    const refusing = String(data).includes('"line":"build-refused"');
    if (refusing) await look();
    await append(file, data, ...rest);
    if (refusing) await look();
  });
  return looks;
}

for (const [what, start] of /** @type {[string, (t: import('node:test').TestContext, b: ReturnType<typeof shop>, board: Awaited<ReturnType<typeof served>>) => Promise<unknown>][]} */ ([
  ['was stopped while its worktree was made', async (t, b, board) => {
    const copying = holdCopy(t);
    const tap = board.send('card-build');
    const cp = await copying;
    await stopBuild(b.site, 't/B1');
    goOn(cp);
    await tap;
  }],
  ['was refused', (t, b) => startTappedBuild(b.site, 't/B1', () => Promise.reject(new BoardError('no room for a worktree')))],
  ['failed to launch its agent',(t, b, board) => { board.fail = new Error('no agent'); return board.send('card-build'); }],
])) {
  test(`the pull takes no task whose start ${what}, on either side of its refusal line`, async (t) => {
    const b = shop();
    const board = await served(t, b);
    // Ready once the server's first pass is over, so only the start below takes it.
    write(path.join(b.site, 'data', 'items.json'), { items: [{ ...b.item(), phase: 'ready' }] });
    const looks = pullsAtRefusals(t, board.base);
    await start(t, b, board);
    await board.settled();
    assert.deepEqual(looks, [[], []]);
    assert.deepEqual([b.item().lane, b.item().phase, board.runs], ['todo', 'ready', []]);
  });
}

test('a build restarted in place and stopped while its worktree is made goes to Todo too', async (t) => {
  const b = shop();
  write(path.join(b.site, 'data', 'items.json'), { items: [{ id: 'B1', title: 'feat: big project', lane: 'progress', phase: 'building' }] });
  const copying = holdCopy(t);
  const start = startBuilder(b.site, 't/B1', { kind: 'build', dispatch: 'hub', ownWorktree: (opts) => boardWorktree(b.site, 'B1', opts) });
  const cp = await copying;
  await stopBuild(b.site, 't/B1');
  goOn(cp);
  await assert.rejects(start, /the orchestrator stopped it before its builder ran/);
  assert.equal(b.item().lane, 'todo');
  assert.equal(b.lines().at(-1).line, 'build-refused');
  assert.deepEqual(b.left(), NOTHING);
});

test('a stop ends only the starts asked for before it', async () => {
  const b = shop();
  await assert.rejects(stopBuild(b.site, 't/B1'), /isn't running/);
  const started = await startTappedBuild(b.site, 't/B1', (opts) => boardWorktree(b.site, 'B1', opts));
  assert.equal(started && 'worktree' in started && started.worktree, b.tree);
});

test("a server stopped while a worktree is made, its copy stopped with it, leaves the task ready and nothing behind", async (t) => {
  const b = shop();
  const board = await served(t, b);
  const copying = holdCopy(t);
  const tap = board.send('card-build').catch(() => {});
  const cp = await copying;
  const closed = board.close();
  // The hub's signal goes to the server's whole process group, so the copy gets it too.
  cp.kill('SIGTERM');
  await closed;
  await tap;
  assert.deepEqual([b.item().lane, b.item().phase], ['todo', 'ready']);
  assert.match(b.lines().at(-1).text, /the board server was restarting/);
  assert.deepEqual([b.left(), board.runs], [NOTHING, []]);
});

test("a rework's build, which starts while its task is still in Done, keeps its worktree", async () => {
  const b = shop();
  write(path.join(b.site, 'data', 'items.json'), { items: [{ id: 'B1', title: 'feat: big project', lane: 'done', closed_at: '2026-12-01T10:00:00.000Z', reworks: 1 }] });
  const started = await startBuilder(b.site, 't/B1', { kind: 'build', dispatch: 'hub', worktree: (opts) => boardWorktree(b.site, 'B1', opts) });
  assert.equal(started.worktree, b.tree);
  assert.ok(fs.existsSync(b.tree));
});

test("two starts of one task at once make one worktree, which both name", async (t) => {
  const b = shop();
  let made = 0;
  const count = () => { made++; };
  copies.on('copy', count);
  t.after(() => copies.off('copy', count));
  const start = () => startTappedBuild(b.site, 't/B1', (opts) => boardWorktree(b.site, 'B1', opts));
  // The second is asked for once the first is copying, so after the first's turn began.
  const copying = holdCopy(t);
  const first = start();
  const cp = await copying;
  const waiting = once(lockWaits, 'wait');
  const second = start();
  await waiting;
  goOn(cp);
  const started = await Promise.all([first, second]);
  assert.equal(made, 1);
  assert.deepEqual(started.map((s) => 'worktree' in s && s.worktree), [b.tree, b.tree]);
  assert.ok(fs.existsSync(path.join(b.tree, 'node_modules', 'dep', 'index.js')));
  assert.equal(b.lines().filter((m) => m.line === 'worktree-remade').length, 0);
});

// Takes the board's github_login away and puts a gh first on PATH whose first call doesn't answer until release(); any
// later one answers at once, so a board that asks twice fails its count. → release, asked (a promise of the first call's
// pid) and calls (how many there were)
function slowGh(t, b) {
  write(path.join(b.site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 't' });
  const bin = fs.mkdtempSync(path.join(home, 'gh-'));
  const [calls, first, asks, answer] = ['calls', 'first', 'asks', 'answer'].map((name) => path.join(bin, name));
  execFileSync('mkfifo', [asks, answer]);
  write(path.join(bin, 'gh'), `#!/bin/sh\necho >> '${calls}'\nmkdir '${first}' 2>/dev/null || { echo Me; exit; }\necho $$ > '${asks}'\nread login < '${answer}'\necho "$login"\n`);
  fs.chmodSync(path.join(bin, 'gh'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  // Open both ways, so writing it never waits for a reader.
  const answering = fs.openSync(answer, 'r+');
  const release = () => fs.writeSync(answering, 'Me\n');
  t.after(() => { release(); fs.closeSync(answering); process.env.PATH = saved; });
  const asked = fs.promises.readFile(asks, 'utf8').then(Number);
  return { release, asked, calls: () => fs.readFileSync(calls, 'utf8').split('\n').length - 1 };
}

// Reads the board, and again at each of its change signals, until every task reads in progress. The signals are
// subscribed to before the first read, so no move falls between a read and the wait for the next.
async function inProgress(base) {
  const signals = (await fetch(`${base}/api/stream`)).body.getReader();
  for (;;) {
    const { items } = await fetch(`${base}/api/board`).then((r) => r.json());
    if (items.every((i) => i.storedLane === 'progress')) break;
    await signals.read();
  }
  await signals.cancel();
}

// The login, once found, is kept for the process, so the lookup that finds none runs first.
test('a server stopped while your GitHub name is looked up, the lookup stopped with it, leaves the task ready and nothing behind', async (t) => {
  const b = shop();
  const gh = slowGh(t, b);
  const board = await served(t, b);
  const tap = board.send('card-build').catch(() => {});
  const pid = await gh.asked;
  const closed = board.close();
  process.kill(pid, 'SIGTERM');
  await closed;
  await tap;
  assert.deepEqual([b.item().lane, b.item().phase], ['todo', 'ready']);
  assert.match(b.lines().at(-1).text, /the board server was restarting/);
  assert.deepEqual([fs.existsSync(b.tree), git(b.repo, 'branch', '--format=%(refname:short)'), board.runs], [false, 'main', []]);
});

test('the board answers while a start looks up your GitHub name, and two starts at once ask once', async (t) => {
  const b = shop();
  write(path.join(b.site, 'data', 'items.json'), { items: ['B1', 'B2'].map((id) => ({ id, title: 'feat: big project', lane: 'todo', phase: 'staging' })) });
  const gh = slowGh(t, b);
  const board = await served(t, b);
  const taps = [board.send('card-build'), board.send('card-build', { key: 't/B2' })];
  await gh.asked;
  // The board answers with the lookup still held, and the second start may move its task after the first reaches gh.
  await inProgress(board.base);
  assert.equal(board.runs.length, 0, 'both starts wait on the lookup');
  gh.release();
  assert.deepEqual((await Promise.all(taps)).map((r) => r.status), [200, 200]);
  await board.settled();
  assert.equal(gh.calls(), 1);
  assert.deepEqual(git(b.repo, 'branch', '--format=%(refname:short)').split('\n').sort(), ['main', 'me/shop/b1', 'me/shop/b2']);
});

// A launched agent's TMPDIR is its own run folder (shared/run-dir.mjs), so a start's turn can't be in the temp folder.
test('a start in a process with another TMPDIR sees this one under way and waits for it', async (t) => {
  const b = shop();
  const file = path.join(b.site, 'data', 'agents', 'B1.json');
  const tmp = path.join(home, 'run-tmp');
  fs.mkdirSync(tmp);
  /** @type {(value?: unknown) => void} */
  let release = () => {};
  const held = new Promise((resolve) => { release = resolve; });
  const mine = inStartTurn(file, () => held);
  t.after(() => release());
  const other = spawn(process.execPath, ['--input-type=module', '-e', `
    const { inStartTurn, startingRecord } = await import(${JSON.stringify(new URL('./start-turn.mjs', import.meta.url).href)});
    const { lockWaits } = await import(${JSON.stringify(new URL('../hub/locks.mjs', import.meta.url).href)});
    const file = ${JSON.stringify(file)};
    console.log(startingRecord(file) ? 'starting' : 'none');
    lockWaits.once('wait', () => console.log('waiting'));
    await inStartTurn(file, async () => console.log('ran'));
  `], { env: { ...process.env, TMPDIR: tmp }, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => other.kill('SIGKILL'));
  let out = '';
  other.stdout.on('data', (chunk) => { out += chunk; });
  const exited = once(other, 'exit');
  const said = async (word) => {
    while (!out.includes(word)) if (await Promise.race([once(other.stdout, 'data'), exited.then(() => 'exited')]) === 'exited') break;
    return out;
  };
  assert.deepEqual((await said('waiting')).trim().split('\n'), ['starting', 'waiting'], 'it reads this start under way, and waits');
  release();
  await mine;
  const [code] = await exited;
  assert.deepEqual([code, out.trim().split('\n').at(-1)], [0, 'ran'], 'it runs once this start is done');
  assert.equal(fs.existsSync(path.join(b.site, 'data', 'agents')), false, "neither start's turn is in the board's folders");
});
