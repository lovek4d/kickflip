// A command given no name: the fzf picker in a terminal, else the names it could take
// (../docs/adr/2026-12-25-0445-a-command-given-no-name-offers-a-pick.md).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

const CLI = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));
const SERVER = fileURLToPath(new URL('../board/server.mjs', import.meta.url));
// Both ends a terminal, as far as the CLI can tell.
const TERMINAL = 'data:text/javascript,process.stdin.isTTY=true;process.stdout.isTTY=true';
const homes = [];
after(() => { for (const home of homes) fs.rmSync(home, { recursive: true, force: true }); });

const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); };
const lines = (text) => text.trimEnd().split('\n');

// A HOME with the boards shop and ops and the page learn, and a stand-in fzf, which logs what it was given and picks
// the line FZF_PICK counts from 1; 0 is Escape, and `broken` a failure to run.
function host() {
  const home = tempDir('kickflip-pick-');
  homes.push(home);
  const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
  const board = (route, title) => {
    const dir = web('sites', route);
    write(path.join(dir, 'board.json'), { title, items: 'data/cards.json' });
    write(path.join(dir, 'data', 'cards.json'), { items: [] });
    return { dir, port: 1, cmd: [process.execPath, SERVER, dir], title };
  };
  write(web('manifest.json'), { version: 1, sites: { shop: board('shop', 'The Shop'), ops: board('ops', 'Ops'), learn: { dir: home, title: 'Learn' } } });
  const bin = path.join(home, 'bin');
  write(path.join(bin, 'fzf'), `#!/bin/sh
echo "$@" > "${home}/fzf.args"
cat > "${home}/fzf.input"
[ "$FZF_PICK" = 0 ] && exit 130
[ "$FZF_PICK" = broken ] && exit 2
sed -n "\${FZF_PICK}p" "${home}/fzf.input"
`);
  fs.chmodSync(path.join(bin, 'fzf'), 0o755);
  const read = (name) => { try { return fs.readFileSync(path.join(home, name), 'utf8'); } catch { return null; } };
  const run = (args, /** @type {{terminal?: boolean, fzf?: boolean, pick?: number | string, port?: number}} */ { terminal = true, fzf = true, pick = 1, port = 1 } = {}) => new Promise((resolve) => {
    fs.rmSync(path.join(home, 'fzf.args'), { force: true });
    const child = spawn(process.execPath, [...(terminal ? ['--import', TERMINAL] : []), CLI, ...args], {
      cwd: home, env: { ...process.env, HOME: home, PATH: fzf ? `${bin}:/usr/bin:/bin` :path.join(home, 'none'), FZF_PICK: String(pick), KICKFLIP_HUB_PORT: String(port) },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  return {
    home, web, run,
    manifest: () => JSON.parse(fs.readFileSync(web('manifest.json'), 'utf8')),
    ran: () => read('fzf.args'),
    // Split alone: a row's empty last cells are trailing tabs.
    offered: () => (read('fzf.input') ?? '').split('\n').map((l) => l.split('\t').slice(1).map((cell) => cell.trim())),
  };
}

const listedOnly = (r, usage, names) => {
  assert.equal(r.status, 2, r.stderr);
  assert.ok(r.stderr.includes(`kickflip ${usage}`), r.stderr);
  assert.deepEqual(lines(r.stderr).slice(1, 1 + names.length), names, r.stderr);
};

test('outside a terminal a command given no name lists what it could take, and never starts fzf', async () => {
  const h = host();
  for (const [args, usage, names] of [[['attach'], 'attach <board>', ['shop', 'ops']], [['export'], 'export <board>', ['shop', 'ops']], [['leave'], 'leave <page>', ['learn']], [['set', '--icon', 'book'], 'set <route>', ['shop', 'ops', 'learn']]]) {
    const r = await h.run(args, { terminal: false });
    listedOnly(r, usage, names);
    assert.doesNotMatch(r.stderr, /brew/, 'fzf is installed');
    assert.equal(h.ran(), null, `${args[0]} started fzf`);
  }
});

test('with no fzf it also says how to get the picker', async () => {
  const r = await host().run(['attach'], { fzf: false });
  listedOnly(r, 'attach <board>', ['shop', 'ops']);
  assert.match(r.stderr, /brew install fzf/);
});

test('an fzf that fails to run falls back to the list', async () => {
  const r = await host().run(['leave'], { pick: 'broken' });
  listedOnly(r, 'leave <page>', ['learn']);
});

test('set picks among pages and boards, by name while the hub is down', async () => {
  const h = host();
  const r = await h.run(['set', '--icon', 'book'], { pick: 3 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(h.manifest().sites.learn.icon, 'book');
  assert.deepEqual(h.offered(), [['The Shop', '', ''], ['Ops', '', ''], ['Learn', '', '']]);
  assert.match(h.ran(), /--nth 1\b/, 'typing filters on the name');
});

test('a row shows what the board\'s orchestrator is doing and how many tasks wait on the owner', async () => {
  const h = host();
  // needs.json is what the real hub answers a CLI with no sign-in; the sidebar's own data it refuses.
  const hub = http.createServer((req, res) => {
    res.writeHead(req.url === '/_hub/needs.json' ? 200 : 401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ total: 2, sites: { shop: { count: 2, building: true, orchestrator: 'listening' }, ops: { count: 0, orchestrator: 'listening' }, learn: null } }));
  });
  await new Promise((resolve) => hub.listen(0, '127.0.0.1', () => resolve(undefined)));
  try {
    const { port } = /** @type {import('node:net').AddressInfo} */ (hub.address());
    await h.run(['set', '--color', '#fff'], { pick: 0, port });
  } finally { hub.close(); }
  assert.deepEqual(h.offered(), [['The Shop', 'working', '2 action needed'], ['Ops', 'idle', ''], ['Learn', '', '']]);
});

test('Escape does nothing, says so and exits 0', async () => {
  const h = host();
  const before = h.manifest();
  const r = await h.run(['leave'], { pick: 0 });
  assert.deepEqual([r.status, r.stdout.trim()], [0, 'Nothing was done.'], r.stderr);
  assert.deepEqual(h.manifest(), before);
});

test('a name given never starts fzf, and set still needs what to change before it offers a pick', async () => {
  const h = host();
  assert.equal((await h.run(['set', 'ops', '--icon', 'book'])).status, 0);
  assert.equal(h.ran(), null);
  const r = await h.run(['set']);
  assert.match(r.stderr, /set needs --icon or --color/);
  assert.equal(h.ran(), null);
});

test('leave offers pages only', async () => {
  const h = host();
  const r = await h.run(['leave']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(h.offered().map((row) => row[0]), ['Learn']);
  assert.deepEqual(Object.keys(h.manifest().sites), ['shop', 'ops']);
  const none = await h.run(['leave']);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /there is no page to leave/);
});

test('logs offers only the sites with a log, and says when none has one', async () => {
  const h = host();
  const none = await h.run(['logs']);
  assert.deepEqual([none.status, h.ran()], [2, null]);
  assert.match(none.stderr, /no site has a log yet/);
  write(h.web('logs', 'ops.log'), 'ops is up\n');
  const r = await h.run(['logs']);
  assert.equal(r.stdout.trim(), 'ops is up', r.stderr);
  assert.deepEqual(h.offered().map((row) => row[0]), ['Ops']);
});

test('export offers the open boards, and --hub offers none', async () => {
  const h = host();
  const r = await h.run(['export'], { pick: 2 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(h.home, 'kickflip-ops.tgz')));
  assert.deepEqual(h.offered().map((row) => row[0]), ['The Shop', 'Ops']);
  await h.run(['export', '--hub']);
  assert.equal(h.ran(), null);
});

test('attach opens the picked board', async () => {
  const h = host();
  // Neither board has a folder recorded, so the start fails, naming the board attach took up, before any Claude runs.
  const r = await h.run(['attach'], { pick: 2 });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /\/ops's orchestrator didn't start: \/ops has no folder recorded/);
  assert.deepEqual(h.offered().map((row) => row[0]), ['The Shop', 'Ops']);
});
