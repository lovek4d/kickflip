import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LANDER, followLander, startLander } from './lander.mjs';

// [A land started from the CLI runs as a detached lander it follows](../docs/adr/2026-12-10-1530-a-land-started-from-the-cli-runs-as-a-detached-lander-it-follows.md)
// A land-starting command run from the CLI runs in a detached lander that the CLI follows: it prints where to follow the
// land, then the land's output as it comes, and exits as the land does. A caller killed mid-land leaves the land running
// to its end and its line; a lander killed while followed leaves a fault line.
const route = 'cliland';
const site = path.join(home, '.claude', 'kickflip', 'sites', route);
const thread = path.join(site, 'data', 'threads', 's__A1.jsonl');
const CLI = fileURLToPath(new URL('./bin/board.mjs', import.meta.url));
const argv = ['--site', route, 'builder', 'done', 's/A1', '--text', 'checked'];

function fresh() {
  fs.rmSync(site, { recursive: true, force: true });
  fs.mkdirSync(path.join(site, 'data', 'threads'), { recursive: true });
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 's' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ items: [{ id: 'A1', title: 'One', lane: 'doing', phase: 'building' }] }));
  fs.writeFileSync(path.join(site, 'data', 'owner.json'), '{"items":[]}');
  fs.writeFileSync(thread, '');
}

// A stand-in for the CLI's land. It prints "Landing: tests", then a held one blocks reading its fifo until end(how)
// writes to it: "land" writes its thread line, prints the landing and exits 0, "refuse" prints a refusal and exits 1,
// "kill" ends it on SIGKILL. One not held lands at once.
// One made signalled opens its done fifo for writing once it has written its line, and the test reads that to its end.
function lander(name, { held = false, signalled = false } = {}) {
  const dir = path.join(home, name);
  fs.mkdirSync(dir, { recursive: true });
  const fifo = path.join(dir, 'go');
  const done = path.join(dir, 'done');
  if (held) execFileSync('mkfifo', [fifo]);
  if (signalled) execFileSync('mkfifo', [done]);
  const script = path.join(dir, 'lander.mjs');
  fs.writeFileSync(script, `import fs from 'node:fs';
console.log('Landing: tests');
const how = ${held} ? fs.readFileSync(${JSON.stringify(fifo)}, 'utf8') : 'land';
if (how === 'kill') process.kill(process.pid, 'SIGKILL');
if (how === 'refuse') { console.error('tests failed in board/a.test.mjs'); process.exit(1); }
fs.appendFileSync(${JSON.stringify(thread)}, JSON.stringify({ line: 'landed' }) + '\\n');
fs.writeFileSync(${JSON.stringify(path.join(dir, 'landed'))}, JSON.stringify({ argv: process.argv.slice(2), lander: process.env.${LANDER} ?? null }));
console.log('#A1: landed and done');
if (${signalled}) fs.closeSync(fs.openSync(${JSON.stringify(done)}, 'w'));
`);
  return { cmd: [process.execPath, script], landed: path.join(dir, 'landed'), done, end: (how) => fs.writeFileSync(fifo, how) };
}

const lines = () => fs.readFileSync(thread, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((m) => m.line);
// The follower's out and err, and what each got.
function collector() {
  const got = { out: '', err: '' };
  const to = (name) => new Writable({ write(chunk, _, next) { got[name] += chunk; next(); } });
  return { out: to('out'), err: to('err'), got };
}

test('a followed land prints where to follow it, then its output, and exits as the land does', async () => {
  fresh();
  const quick = lander('quick');
  const { out, err, got } = collector();
  assert.equal(await followLander(site, 's/A1', argv, { cmd: quick.cmd, out, err, every: 10 }), 0);
  const [first, ...rest] = got.out.split('\n');
  assert.match(first, /^s\/A1 finishes in its own process, its output in (\S+\/\.claude\/kickflip\/logs\/lander-s__A1-\S+)\.log and \1\.err\.log: it outlives this call's timeout or terminal, but stopping the call with every process under it stops it too\. Follow it with tail -f \1\.log \1\.err\.log\.$/);
  assert.equal(got.err, '');
  assert.deepEqual(rest, ['Landing: tests', '#A1: landed and done', '']);
  assert.deepEqual(JSON.parse(fs.readFileSync(quick.landed, 'utf8')), { argv, lander: '1' }, 'the lander runs the CLI with its argv, marked to land inline');
  assert.deepEqual(lines(), ['landed']);

  const late = lander('late', { held: true });
  const refused = collector();
  const outcome = followLander(site, 's/A1', argv, { cmd: late.cmd, out: refused.out, err: refused.err, every: 10 });
  late.end('refuse');
  assert.equal(await outcome, 1);
  assert.match(refused.got.out, /\nLanding: tests\n$/);
  assert.equal(refused.got.err, 'tests failed in board/a.test.mjs\n', "the land's stderr comes out on the follower's");
  assert.deepEqual(lines(), ['landed'], "a refusal is the land's own to report");
});

test('a caller killed mid-land leaves the land running, and it finishes and writes its line', async () => {
  fresh();
  const slow = lander('slow', { held: true, signalled: true });
  const caller = path.join(home, 'caller.mjs');
  fs.writeFileSync(caller, `import { followLander } from ${JSON.stringify(new URL('./lander.mjs', import.meta.url).href)};
await followLander(${JSON.stringify(site)}, 's/A1', ${JSON.stringify(argv)}, { cmd: ${JSON.stringify(slow.cmd)}, every: 10 });
`);
  const child = spawn(process.execPath, [caller], { stdio: ['ignore', 'pipe', 'inherit'] });
  let seen = '';
  await new Promise((resolve) => child.stdout.on('data', (d) => { seen += d; if (seen.includes('Landing: tests')) resolve(seen); }));
  child.kill('SIGKILL');
  await new Promise((resolve) => child.once('exit', resolve));
  assert.ok(!fs.existsSync(slow.landed), 'the land was mid-way when its caller died');
  slow.end('land');
  assert.equal(await fs.promises.readFile(slow.done, 'utf8'), '', 'the land finished with its caller gone');
  assert.ok(fs.existsSync(slow.landed));
  assert.deepEqual(lines(), ['landed']);
});

// docs/adr/2026-12-20-1700-every-temp-folder-is-a-run-folder-the-hub-sweeps.md
test("a lander an agent starts runs with the host's temp dir, not the agent's, which goes with the agent", async () => {
  const file = path.join(home, 'lander-tmpdir');
  const cmd = [process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(file)}, String([process.env.TMPDIR, process.env.KICKFLIP_HOST_TMPDIR]))`];
  const { ended, hold } = startLander('s/A1', [], { cmd, env: { ...process.env, TMPDIR: '/agents', KICKFLIP_HOST_TMPDIR: '/hosts' } });
  hold();
  assert.deepEqual(await ended, { code: 0, signal: null });
  assert.equal(fs.readFileSync(file, 'utf8'), '/hosts,');
});

test('a lander killed while followed leaves a fault line and exits 1', async () => {
  fresh();
  const killed = lander('killed', { held: true });
  const { out, err, got } = collector();
  const outcome = followLander(site, 's/A1', argv, { cmd: killed.cmd, out, err, every: 10 });
  killed.end('kill');
  assert.equal(await outcome, 1);
  assert.match(got.out, /\nLanding: tests\n$/);
  assert.equal(got.err, 'stopped by SIGKILL\n');
  assert.deepEqual(lines(), ['land-failed']);
});

// A process whose only wait is on its lander stays open while it holds the lander, and lets go of it on release.
test("a held lander keeps its caller's process alive until it ends, and a released one doesn't", async () => {
  fresh();
  // A caller process that starts cmd as its lander, holds it (and releases it at once when release), and prints how it ended.
  const caller = (cmd, release) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
import { startLander } from ${JSON.stringify(new URL('./lander.mjs', import.meta.url).href)};
const { ended, hold } = startLander('s/A1', [], { cmd: ${JSON.stringify(cmd)} });
const release = hold();
${release ? 'release();' : ''}
console.log(JSON.stringify(await ended));
`], { env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    return new Promise((resolve) => child.once('close', () => resolve(out)));
  };
  const held = lander('held-by-caller', { held: true });
  const waiting = caller(held.cmd, false);
  held.end('land');
  assert.equal(await waiting, '{"code":0,"signal":null}\n', 'the caller waited for its lander to end');
  const released = lander('released-by-caller', { held: true });
  assert.equal(await caller(released.cmd, true), '', 'a released lander holds nothing open, so its caller ends first');
  released.end('land');
});

test('the CLI runs a land-starting command in a lander it follows, and every other command, and the lander, inline', () => {
  fresh();
  const env = { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1' };
  delete env[LANDER];
  const inline = spawnSync(process.execPath, [CLI, '--site', route, 'builder', 'done', 's/A1'], { env: { ...env, [LANDER]: '1' }, encoding: 'utf8' });
  assert.equal(inline.stdout, 'A1: builder done\n', 'the lander runs the land itself');
  fresh();
  const done = spawnSync(process.execPath, [CLI, '--site', route, 'builder', 'done', 's/A1'], { env, encoding: 'utf8' });
  assert.equal(done.status, inline.status, 'the follower exits as the land does');
  assert.match(done.stdout, /^s\/A1 finishes in its own process.+\nA1: builder done\n$/, "the CLI follows a lander and prints the land's own words");
  const refused = spawnSync(process.execPath, [CLI, '--site', route, 'builder', 'done', 's/B9'], { env, encoding: 'utf8' });
  const refusedInline = spawnSync(process.execPath, [CLI, '--site', route, 'builder', 'done', 's/B9'], { env: { ...env, [LANDER]: '1' }, encoding: 'utf8' });
  assert.deepEqual([refused.status, refused.stderr], [1, refusedInline.stderr], "a refusal's exit code and stderr come through");
  assert.notEqual(refused.stderr, '');
  const other = spawnSync(process.execPath, [CLI, '--site', route, 'item', 'thread', 's/A1'], { env, encoding: 'utf8' });
  assert.equal(other.status, 0, other.stderr);
  assert.doesNotMatch(other.stdout, /in its own process/);
});
