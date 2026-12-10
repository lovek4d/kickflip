import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { inLander } from './mcp.mjs';
import { TOOLS, callOf } from './mcp-tools.mjs';

// A land-starting tool call (builder done, builder verified, land, merge) runs its CLI as a detached lander: the call
// answers as the CLI does when it ends inside the hand-off, and past it says the land runs on, which a slow land then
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
// writes landed, "refuse" prints a refusal and exits 1, "kill" ends it on SIGKILL. One not held lands at once.
function lander(name, { held = false } = {}) {
  const dir = path.join(home, name);
  fs.mkdirSync(dir, { recursive: true });
  const fifo = path.join(dir, 'go');
  if (held) execFileSync('mkfifo', [fifo]);
  const script = path.join(dir, 'lander.mjs');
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

test('a land that ends inside the hand-off answers as the CLI does, with no fault line', async () => {
  fresh();
  const quick = lander('quick');
  assert.deepEqual(await inLander(board, done, { cmd: quick.cmd, handoff: never }), { ok: true, text: '#A1: landed and done' });
  assert.equal(fs.readFileSync(quick.landed, 'utf8'), '--site mcpland builder done s/A1 --text checked');
  assert.deepEqual(faults(), []);
});

test('a land past the hand-off returns saying it runs on, finishes on its own, and a repeat call waits on it', async () => {
  fresh();
  const slow = lander('slow', { held: true });
  const first = await inLander(board, done, { cmd: slow.cmd, handoff: now });
  assert.equal(first.ok, true);
  assert.match(first.text, /s\/A1's land runs on as its own process/);
  assert.match(first.text, /its outcome arrives as its usual event and thread line/);
  assert.ok(!fs.existsSync(slow.landed), 'the call returned before the land ended');
  const again = inLander(board, done, { cmd: slow.cmd, handoff: never });
  slow.end('land');
  assert.deepEqual(await again, { ok: true, text: '#A1: landed and done' }, 'the repeat call joins the running land rather than starting another');
  assert.ok(fs.existsSync(slow.landed));
  assert.deepEqual(faults(), []);
});

test("a lander killed past the hand-off leaves a fault line, and one refused past it leaves the refusal to the land's own lines", async () => {
  fresh();
  const killed = lander('killed', { held: true });
  assert.match((await inLander(board, done, { cmd: killed.cmd, handoff: now })).text, /runs on/);
  const waiting = inLander(board, done, { cmd: killed.cmd, handoff: never });
  killed.end('kill');
  assert.deepEqual(await waiting, { ok: false, text: 'stopped by SIGKILL' });
  assert.equal(faults().length, 1, 'a fault line for the killed land');
  assert.match(faults()[0].text, /^Not merged: /, 'the line reads as the fault it is');
  assert.match(faults()[0].detail, /^the land's process stopped \(SIGKILL\) before it finished; finish again to land it/);

  const late = lander('late', { held: true });
  assert.match((await inLander(board, done, { cmd: late.cmd, handoff: now })).text, /runs on/);
  const refused = inLander(board, done, { cmd: late.cmd, handoff: never });
  late.end('refuse');
  assert.deepEqual(await refused, { ok: false, text: 'tests failed in board/a.test.mjs' }, 'the call waiting on it gets the refusal');
  assert.equal(faults().length, 1, 'no second fault line beside the one the land writes itself');
});

test("agent wait as a tool gives up after 4 minutes by default, well inside the client's tool timeout", () => {
  assert.deepEqual(callOf('agent_wait', { key: 's/A1', name: 'h' }).flags, { name: ['h'], timeout: ['4'] });
  const given = 2;
  assert.deepEqual(callOf('agent_wait', { key: 's/A1', name: 'h', timeout: given }).flags, { name: ['h'], timeout: ['2'] }, 'a timeout the call gives stands');
  assert.match(JSON.stringify(TOOLS.agent_wait.input), /4 by default/);
});
