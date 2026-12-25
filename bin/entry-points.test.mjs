// The skill's entry points as CLI commands: kickflip board, page and handoff, each over join or the router's queue.
import { home, placeBoard, web, write } from '../hub/hub-fixture.mjs';
import { eventLog } from '../shared/test-helpers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./kickflip.mjs', import.meta.url));
// No hub listens on port 1, so join reports it not running and runs no poll.
const cli = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: home, env: { ...process.env, KICKFLIP_HUB_PORT: '1' }, encoding: 'utf8' });
  return { ...r, json: () => JSON.parse(r.stdout) };
};
const ok = (r) => { assert.equal(r.status, 0, r.stderr); return r.json(); };
const manifest = () => JSON.parse(fs.readFileSync(path.join(web, 'manifest.json'), 'utf8'));

// [Only the hub starts a board's orchestrator](../docs/adr/2026-12-25-1300-only-the-hub-starts-a-boards-orchestrator.md)
test('kickflip board says how to open a board\'s orchestrator and send it work, and how to make one in a repo that has none, and changes nothing', async () => {
  await placeBoard('Shop front', { session: 's-shop' });
  ok(cli('page', 'notes-dir', '--dir', home));
  const m = manifest();
  write(path.join(web, 'manifest.json'), { ...m, closed: { attic: { site: m.sites['shop-front'] } } });
  const repo = path.join(home, 'boardless');
  fs.mkdirSync(repo);
  assert.equal(spawnSync('git', ['-C', repo, 'init', '--quiet']).status, 0);
  const before = manifest();
  const board = (args, /** @type {{cwd?: string, session?: string}} */ { cwd = home, session = '' } = {}) => spawnSync(process.execPath, [CLI, 'board', ...args], { cwd, env: { ...process.env, KICKFLIP_HUB_PORT: '1', CLAUDE_CODE_SESSION_ID: session }, encoding: 'utf8' });
  for (const name of ['shop-front', 'Shop front']) {
    const r = board([name], { session: 's-other' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Shop front \(\/shop-front\) has an orchestrator of its own/);
    assert.match(r.stdout, /kickflip attach shop-front$/m);
    assert.match(r.stdout, /\/kickflip handoff shop-front$/m);
  }
  assert.match(board(['shop-front'], { session: 's-shop' }).stdout, /^This session is the orchestrator of .*wait-events\.mjs shop-front s-shop$/m);
  assert.match(board([], { cwd: repo }).stdout, /has no board.*kickflip join --name "<Board name>"$/m);
  assert.match(board(['New shop'], { cwd: repo }).stdout, /^No board is named New shop\.\n.*kickflip join --name 'New shop'$/m);
  assert.match(board(['nowhere']).stdout, /Shop front \(\/shop-front\)/);
  for (const [args, said] of /** @type {[string[], RegExp][]} */ ([
    ...['--session', '--label'].map((flag) => [['shop-front', flag, 's-x'], new RegExp(`board takes no ${flag}: only the hub starts`)]),
    [['shop-front', '--force'], /board takes no --force/],
    [['notes-dir'], /\/notes-dir is a page/], [['attic'], /\/attic is closed/],
  ])) {
    const r = board(args, { session: 's-x' });
    assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '));
    assert.match(r.stderr, said);
  }
  assert.deepEqual(manifest(), before);
});

test('join takes no session onto a board, whatever its flags', () => {
  const before = manifest();
  for (const args of [['--name', 'shop-front'], ['--name', 'shop-front', '--force'], ['--name', 'shop-front', '--label', 'x', '--watch'], ['--name', 'Brand new', '--template', 'board'], ['--name', 'Brand new', '--cmd', JSON.stringify(before.sites['shop-front'].cmd)]]) {
    const r = cli('join', ...args, '--session', 's-x');
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /only the hub starts a board's orchestrator/);
  }
  assert.deepEqual(manifest(), before);
});

// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md
test('kickflip board --site <route> is the board CLI: it runs the command and keeps its exit code', async () => {
  await placeBoard('Cli shop');
  const r = cli('board', '--site', 'cli-shop', 'settings');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(typeof r.json().auto_merge, 'boolean');
  const usage = cli('board', '--site', 'cli-shop', 'item', 'split', 'cli-shop/T-1');
  assert.equal(usage.status, 1, 'item split with no slice is refused by the board');
  assert.match(usage.stderr, /--into/);
  const help = cli('board', '--site', 'cli-shop', '--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^usage: kickflip board --site <route> <command>/);
});

// docs/adr/2026-12-09-2100-the-board-cli-loads-only-what-its-command-runs.md
test('kickflip board --site loads only what its command runs, with the compile cache on: --help, waits and settings skip the render check, the store and kickflip\'s own commands', async () => {
  await placeBoard('Lean shop');
  // A preload that records every module the call loads, and the compile cache's folder, on stderr's last line.
  const record = "import module from 'node:module'; const loaded = [];"
    + 'module.registerHooks({ load(url, context, next) { loaded.push(url); return next(url, context); } });'
    + "process.on('exit', () => process.stderr.write('\\n' + JSON.stringify({ loaded, cache: module.getCompileCacheDir() ?? null })));";
  for (const words of [['--help'], ['waits'], ['settings'], ['slack', 'signature']]) {
    const r = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(record)}`, CLI, 'board', '--site', 'lean-shop', ...words], { cwd: home, env: { ...process.env, KICKFLIP_HUB_PORT: '1' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const { loaded, cache } = JSON.parse(r.stderr.trim().split('\n').at(-1));
    assert.ok(loaded.some((url) => url.endsWith('/board/commands.mjs')), `${words} runs the board CLI`);
    // [A board command loads the store only when it reads the cards](../docs/adr/2026-12-09-2316-a-board-command-loads-the-store-only-when-it-reads-the-cards.md):
    // the store's import cycle (cards, runs, questions, asks and the worktree) loads only for a command that uses it.
    for (const heavy of ['node:http', '/board/render-check.mjs', '/board/finish.mjs', '/board/slack-store.mjs', '/bin/kickflip-commands.mjs',
      '/board/store.mjs', '/board/cards.mjs', '/board/runs.mjs', '/board/worktree.mjs',
      '/board/land.mjs', '/board/test-runs.mjs']) {
      assert.ok(!loaded.some((url) => url === heavy || url.endsWith(heavy)), `${words} loads ${heavy}`);
    }
    assert.equal(typeof cache, 'string', `${words} runs with Node's compile cache`);
  }
});

test('kickflip board --site runs slack owed, which loads the hub\'s Slack sends when it runs', async () => {
  await placeBoard('Owed shop');
  const r = cli('board', '--site', 'owed-shop', 'slack', 'owed');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('kickflip page joins a plain page with --port or --dir, or a watched page with --session, and never a board', () => {
  const plain = ok(cli('page', 'learn', '--dir', home));
  assert.equal(plain.route, 'learn');
  assert.deepEqual([manifest().sites.learn.dir, manifest().sites.learn.owner], [home, undefined]);
  const watched = ok(cli('page', 'Scratch pad', '--session', 's-pad'));
  const site = manifest().sites['scratch-pad'];
  assert.deepEqual([watched.createdFromStarter, site.owner.session, site.watch], [true, 's-pad', ['data/events.jsonl']]);
  for (const args of [['page', 'nothing'], ['page', 'learn', '--dir', home, '--template', 'board'], ['page', '--dir', home]]) {
    assert.equal(cli(...args).status, 2, args.join(' '));
  }
  assert.match(cli('page', 'shop-front', '--session', 's-shop').stderr, /\/shop-front is a board/);
});

test("kickflip page with --session and --dir serves the folder's files with the session as owner, and lands a course's Starting record", () => {
  const dir = path.join(web, 'pages', 'rust-ownership');
  fs.mkdirSync(path.join(dir, 'lessons'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'lessons', '0001-moves.html'), '<h1>Moves</h1>');
  const m = manifest();
  m.starting = { 'rust-ownership': { kind: 'course', title: 'Rust ownership', session: 's-teach', asked_at: new Date().toISOString() } };
  write(path.join(web, 'manifest.json'), m);
  const r = ok(cli('page', 'Rust ownership', '--session', 's-teach', '--dir', dir, '--icon', 'book'));
  const site = manifest().sites['rust-ownership'];
  assert.deepEqual([r.createdFromStarter, site.dir, site.cmd, site.port, site.watch, site.owner.session, site.icon], [false, dir, undefined, undefined, undefined, 's-teach', 'book']);
  assert.ok(manifest().starting['rust-ownership'].joined_at);
  assert.deepEqual(fs.readdirSync(dir), ['lessons'], 'no starter is copied into the course');
  assert.equal(cli('page', 'Gone', '--session', 's-x', '--dir', path.join(web, 'nowhere')).status, 2);
});

test('kickflip handoff files the objective as a New ask on the named board, with a routed line naming the session', () => {
  write(path.join(web, 'sites', 'desk', 'board.json'), { title: 'Desk', items: 'data/items.json' });
  const m = manifest();
  m.sites.desk = { dir: path.join(web, 'sites', 'desk'), cmd: ['node', path.join(path.dirname(CLI), '..', 'board', 'server.mjs')], title: 'Desk' };
  write(path.join(web, 'manifest.json'), m);
  const r = cli('handoff', 'desk', '--text', 'Make checkout retry once', '--label', 'checkout fix');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(web, 'route-queue.json')), 'a named board skips the router');
  const [ask] = eventLog(path.join(web, 'sites', 'desk')).filter((e) => e.kind === 'ask');
  assert.equal(r.stdout.trim(), `handed to /desk/#selectedCard=${encodeURIComponent(`ask:${ask.id}`)}`);
  assert.deepEqual({ ...ask.data, routed: { ...ask.data.routed, at: 'x' } },
    { text: 'Make checkout retry once', routed: { reason: 'checkout fix named this board', via: 'handoff', by: 'checkout fix', at: 'x' } });
  const file = path.join(home, 'objective.md');
  fs.writeFileSync(file, 'From a file\n');
  const fromFile = cli('handoff', 'desk', '--file', file);
  assert.equal(fromFile.status, 0, fromFile.stderr);
  const last = eventLog(path.join(web, 'sites', 'desk')).at(-1);
  assert.deepEqual([last.data.text, last.data.routed.by], ['From a file', 'a session']);
  // docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md
  assert.equal(cli('handoff', 'desk', '--text', 'Settle it', '--request', 'grill').status, 0);
  assert.equal(eventLog(path.join(web, 'sites', 'desk')).at(-1).data.request, 'grill');
  const wrong = cli('handoff', 'desk', '--text', 'x', '--request', 'build');
  assert.deepEqual([wrong.status, /--request takes grill, prototype, visual, reader/.test(wrong.stderr)], [2, true]);
});

test('kickflip handoff with no board hands the objective to the running hub, which routes it at once', async (t) => {
  const posts = [];
  const hub = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { posts.push({ url: req.url, body: JSON.parse(body) }); res.writeHead(202, { 'content-type': 'application/json' }).end('{"queued":true}'); });
  });
  await new Promise((resolve) => hub.listen(0, '127.0.0.1', resolve));
  t.after(() => hub.close());
  const queueFile = path.join(web, 'route-queue.json');
  const before = fs.existsSync(queueFile) ? fs.readFileSync(queueFile, 'utf8') : null;
  const r = await new Promise((resolve) => execFile(process.execPath, [CLI, 'handoff', '--text', 'Route me now', '--label', 'quick idea', '--request', 'grill'],
    { cwd: home, env: { ...process.env, KICKFLIP_HUB_PORT: String(hub.address().port) } }, (error, stdout, stderr) => resolve({ error, stdout, stderr })));
  assert.equal(r.error, null, r.stderr);
  assert.deepEqual(posts, [{ url: '/_hub/route', body: { text: 'Route me now', handoff: 'quick idea', request: 'grill' } }]);
  assert.equal(fs.existsSync(queueFile) ? fs.readFileSync(queueFile, 'utf8') : null, before, 'the hub queued it, not the CLI');
  assert.match(r.stdout, /handed to the hub's router, which is filing it now/);
});

test('kickflip handoff with no board queues the objective for the hub\'s router when no hub answers', () => {
  const r = cli('handoff', '--text', 'Where does this go?', '--label', 'stray idea');
  assert.equal(r.status, 0, r.stderr);
  const [req] = JSON.parse(fs.readFileSync(path.join(web, 'route-queue.json'), 'utf8')).queue;
  assert.deepEqual([req.text, req.from, req.tries], ['Where does this go?', { via: 'handoff', by: 'stray idea' }, 0]);
  assert.match(r.stdout, /queued for the hub's router, which files it on the board it fits within 15 seconds/);
  assert.equal(cli('handoff', '--text', 'Settle it', '--request', 'grill').status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(web, 'route-queue.json'), 'utf8')).queue.at(-1).fields, { request: 'grill' });
});

test('kickflip handoff needs the objective and a board the manifest has', () => {
  assert.equal(cli('handoff', 'desk').status, 2);
  const r = cli('handoff', 'nowhere', '--text', 'x');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no board at \/nowhere; the boards are .*desk/);
});
