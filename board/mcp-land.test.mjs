import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HANDOFF_MS, inLander } from './mcp.mjs';
import { TOOLS, callOf } from './mcp-tools.mjs';

// A tool call that finishes a build (builder done, land, merge) runs its CLI as a detached lander: the call
// answers as the CLI does when it ends inside the hand-off, and past it says the run goes on, which a slow one then
// finishes on its own. A lander killed after the hand-off leaves a fault line on the task's thread; a refusal is the
// land's own to report.
const route = 'mcpland';
const site = path.join(home, '.claude', 'kickflip', 'sites', route);
const thread = path.join(site, 'data', 'threads', 's__A1.jsonl');
const board = { site, route, actor: { role: 'builder' } };

function fresh() {
  fs.rmSync(site, { recursive: true, force: true });
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 's' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'One', lane: 'doing', phase: 'building' }] }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  fs.writeFileSync(thread, '');
}

// A stand-in for the CLI. A held one blocks reading its fifo until end(how) writes to it: "land" prints the landing and
// writes landed, "refuse" prints a refusal and exits 1, "kill" ends it on SIGKILL. One not held lands at once. A held
// one still waiting when its test t ends, as after a failed check, is killed, so it holds the file open for nothing.
function lander(t, name, { held = false } = {}) {
  const dir = path.join(home, name);
  fs.mkdirSync(dir, { recursive: true });
  const fifo = path.join(dir, 'go');
  const script = path.join(dir, 'lander.mjs');
  if (held) {
    execFileSync('mkfifo', [fifo]);
    // Found by its script's path, which is this stand-in's alone. pkill exits 1 when it has already ended.
    t.after(() => {
      try { execFileSync('pkill', ['-KILL', '-f', script]); } catch (e) { if (e.status !== 1) throw e; }
    });
  }
  fs.writeFileSync(script, `import fs from 'node:fs';
const how = ${held} ? fs.readFileSync(${JSON.stringify(fifo)}, 'utf8') : 'land';
if (how === 'kill') process.kill(process.pid, 'SIGKILL');
if (how === 'refuse') { console.log('tests failed in board/a.test.mjs'); process.exit(1); }
console.log('#A1: landed and done');
fs.writeFileSync(${JSON.stringify(path.join(dir, 'landed'))}, process.argv.slice(2).join(' '));
`);
  return { cmd: [process.execPath, script], landed: path.join(dir, 'landed'), end: (how) => fs.writeFileSync(fifo, how) };
}

const now = () => Promise.resolve();
const never = () => new Promise(() => {});
const faults = () => fs.readFileSync(thread, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.line === 'land-failed');
const done = callOf('builder_done', { key: 's/A1', text: 'checked' });

test('a land that ends inside the hand-off answers as the CLI does, with no fault line', async (t) => {
  fresh();
  const quick = lander(t, 'quick');
  assert.deepEqual(await inLander(board, done, { cmd: quick.cmd, handoff: never }), { ok: true, text: '#A1: landed and done' });
  assert.equal(fs.readFileSync(quick.landed, 'utf8'), '--site mcpland builder done s/A1 --text checked');
  assert.deepEqual(faults(), []);
});

test('a land past the hand-off returns saying it runs on, finishes on its own, and a repeat call waits on it', async (t) => {
  fresh();
  const slow = lander(t, 'slow', { held: true });
  const first = await inLander(board, done, { cmd: slow.cmd, handoff: now });
  assert.equal(first.ok, true);
  assert.match(first.text, /^builder done s\/A1 runs on as its own process/);
  assert.match(first.text, /its outcome arrives as its usual event and thread line/);
  assert.ok(!fs.existsSync(slow.landed), 'the call returned before the land ended');
  const again = inLander(board, done, { cmd: slow.cmd, handoff: never });
  slow.end('land');
  assert.deepEqual(await again, { ok: true, text: '#A1: landed and done' }, 'the repeat call joins the running land rather than starting another');
  assert.ok(fs.existsSync(slow.landed));
  assert.deepEqual(faults(), []);
});

test("a lander killed past the hand-off leaves a fault line, and one refused past it leaves the refusal to the land's own lines", async (t) => {
  fresh();
  const killed = lander(t, 'killed', { held: true });
  assert.match((await inLander(board, done, { cmd: killed.cmd, handoff: now })).text, /runs on/);
  const waiting = inLander(board, done, { cmd: killed.cmd, handoff: never });
  killed.end('kill');
  assert.deepEqual(await waiting, { ok: false, text: 'stopped by SIGKILL' });
  assert.equal(faults().length, 1, 'a fault line for the killed land');
  assert.match(faults()[0].text, /^Not merged: /, 'the line reads as the fault it is');
  assert.match(faults()[0].detail, /^the land's process stopped \(SIGKILL\) before it finished; finish again to land it/);

  const late = lander(t, 'late', { held: true });
  assert.match((await inLander(board, done, { cmd: late.cmd, handoff: now })).text, /runs on/);
  const refused = inLander(board, done, { cmd: late.cmd, handoff: never });
  late.end('refuse');
  assert.deepEqual(await refused, { ok: false, text: 'tests failed in board/a.test.mjs' }, 'the call waiting on it gets the refusal');
  assert.equal(faults().length, 1, 'no second fault line beside the one the land writes itself');
});

const testRun = (dir, file = ['/tree/a.test.mjs']) => callOf('test', { dir, file });
// The log a handed-off answer names, which each run of a test has to itself.
const logOf = (answer) => /\(log (.+?)\)/.exec(answer.text)[1];

test('a finishing call whose run outlasts the hand-off answers inside the 60 seconds Claude waits for a call', async (t) => {
  fresh();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const slow = lander(t, 'cutoff', { held: true });
  let answer;
  const call = inLander(board, done, { cmd: slow.cmd }).then((a) => { answer = a; });
  t.mock.timers.tick(HANDOFF_MS);
  await call;
  assert.ok(HANDOFF_MS < 60_000, `the board answers at ${HANDOFF_MS} ms`);
  assert.match(answer.text, /runs on as its own process/);
  const again = inLander(board, done, { cmd: slow.cmd, handoff: never });
  slow.end('land');
  await again;
});

test('a test run past the hand-off says to call again, and the same call joins it while one with other files or tree starts its own', async (t) => {
  fresh();
  const slow = lander(t, 'slowtest', { held: true });
  const first = await inLander(board, testRun('/tree'), { cmd: slow.cmd, handoff: now });
  assert.equal(first.ok, true);
  assert.match(first.text, /^test runs on as its own process/);
  assert.match(first.text, /Call test again/);

  const files = lander(t, 'otherfiles');
  assert.deepEqual(await inLander(board, testRun('/tree', ['/tree/b.test.mjs']), { cmd: files.cmd, handoff: never }), { ok: true, text: '#A1: landed and done' });
  assert.equal(fs.readFileSync(files.landed, 'utf8'), '--site mcpland test --dir /tree --file /tree/b.test.mjs');
  const tree = lander(t, 'othertree');
  await inLander(board, testRun('/other'), { cmd: tree.cmd, handoff: never });
  assert.ok(fs.existsSync(tree.landed), 'another worktree starts its own run');

  const unused = lander(t, 'unused');
  const again = inLander(board, callOf('test', { file: ['/tree/a.test.mjs'], dir: '/tree' }), { cmd: unused.cmd, handoff: never });
  slow.end('land');
  const joined = await again;
  assert.equal(joined.ok, true);
  assert.match(joined.text, /^#A1: landed and done\n/);
  assert.match(joined.text, /changed files since/, 'it says the answer is from the earlier start');
  assert.ok(!fs.existsSync(unused.landed), 'the same call started no second run');
});

// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
test('a turn call runs its command past --, hands off as a test does, and needs the folder it runs in', async (t) => {
  fresh();
  const slow = lander(t, 'slowturn', { held: true });
  const turn = (command) => callOf('turn', { dir: '/tree', quiet: true, command });
  const first = await inLander(board, turn(['node', 'bench.mjs', '--fast']), { cmd: slow.cmd, handoff: now });
  assert.match(first.text, /^turn runs on as its own process .*Call turn again/);
  const other = lander(t, 'otherturn');
  await inLander(board, turn(['node', 'other.mjs', '--now']), { cmd: other.cmd, handoff: never });
  assert.equal(fs.readFileSync(other.landed, 'utf8'), '--site mcpland turn --dir /tree --quiet -- node other.mjs --now');
  const again = inLander(board, turn(['node', 'bench.mjs', '--fast']), { cmd: other.cmd, handoff: never });
  slow.end('land');
  assert.match((await again).text, /already going when you called/);
  assert.deepEqual((await inLander(board, callOf('turn', { command: ['node'] }))).ok, false);
});

test('a failing test run answers as the CLI does, and one killed past the hand-off leaves no fault line', async (t) => {
  fresh();
  const failing = lander(t, 'failing', { held: true });
  const call = inLander(board, testRun('/failing'), { cmd: failing.cmd, handoff: never });
  failing.end('refuse');
  assert.deepEqual(await call, { ok: false, text: 'tests failed in board/a.test.mjs' });

  const killed = lander(t, 'killedtest', { held: true });
  const first = await inLander(board, testRun('/killed'), { cmd: killed.cmd, handoff: now });
  assert.ok(fs.existsSync(logOf(first)));
  const waiting = inLander(board, testRun('/killed'), { cmd: killed.cmd, handoff: never });
  killed.end('kill');
  assert.equal((await waiting).ok, false);
  assert.deepEqual(faults(), [], 'a test run lands nothing');
});

test("agent wait as a tool gives up after 4 minutes by default, well inside the client's tool timeout", () => {
  assert.deepEqual(callOf('agent_wait', { key: 's/A1', name: 'h' }).flags, { name: ['h'], timeout: ['4'] });
  const given = 2;
  assert.deepEqual(callOf('agent_wait', { key: 's/A1', name: 'h', timeout: given }).flags, { name: ['h'], timeout: ['2'] }, 'a timeout the call gives stands');
  assert.match(JSON.stringify(TOOLS.agent_wait.input), /4 by default/);
});
