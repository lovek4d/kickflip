import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { fakeGh } from '../shared/fake-gh.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { nodeBin } from './install.mjs';
import { zipFiles, unzipFiles } from './zip.mjs';
import { RETIRED } from '../board/migrations.mjs';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = fs.realpathSync(tempDir('export-'));
const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const kf = (home, ...p) => path.join(home, '.claude', 'kickflip', ...p);
const boardCmd = (dir) => [process.execPath, path.join(SKILL, 'board', 'server.mjs'), dir];
const cli = (home, args, env = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(SKILL, 'bin', 'kickflip.mjs'), ...args], {
    cwd: home, env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1', ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdin.end();
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});
const json = (r) => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
// Every file under dir, relative, with its bytes.
const tree = (dir) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => { const f = path.join(e.parentPath, e.name); return [path.relative(dir, f), fs.readFileSync(f, 'utf8')]; })
  .sort(([a], [b]) => a.localeCompare(b)));
const listed = (file) => execFileSync('unzip', ['-Z1', file], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }).trim().split('\n').filter((l) => !l.endsWith('/')).sort();

test('a zip written here lists in unzip and reads back byte for byte, an empty file and a UTF-8 name included', () => {
  const files = [
    { name: 'a/b.json', data: Buffer.from('{"x":1}\n'.repeat(500)) },
    { name: 'empty.txt', data: Buffer.alloc(0) },
    { name: 'é/ü.bin', data: Buffer.from([0, 255, 1, 254, 2]) },
  ];
  const file = path.join(root, 'round.zip');
  fs.writeFileSync(file, zipFiles(files));
  assert.deepEqual(listed(file), ['a/b.json', 'empty.txt', 'é/ü.bin']);
  assert.deepEqual(unzipFiles(fs.readFileSync(file)).map((f) => [f.name, f.data.toString('hex')]), files.map((f) => [f.name, f.data.toString('hex')]));
  assert.throws(() => unzipFiles(Buffer.from('not a zip')), /not a zip/);
});

test('a zip naming a path outside where it unpacks is refused', () => {
  for (const name of ['../evil', '/abs', 'a/../../evil', 'a\\b']) {
    assert.throws(() => unzipFiles(zipFiles([{ name, data: Buffer.from('x') }])), /unsafe path/, name);
  }
});

// A hub of two boards, a page and the files that must never leave it.
function fixtureHub(home) {
  const boards = {};
  for (const route of ['alpha', 'beta']) {
    const dir = kf(home, 'sites', route);
    boards[route] = dir;
    write(path.join(dir, 'board.json'), { title: route, items: 'data/items.json' });
    write(path.join(dir, 'data', 'items.json'), { items: [{ id: 'T-1', title: 'One' }] });
    write(path.join(dir, 'data', 'threads', `${route}__T-1.jsonl`), '{"text":"hi"}\n');
    write(path.join(dir, 'data', 'agents', 'T-1.json'), { label: 'Builder', started: '2026-12-01T00:00:00Z' });
    write(path.join(dir, 'data', 'done-archive.json'), { cards: [{ key: 'items/T-0' }] });
    write(path.join(dir, 'data', 'done-archive-count.json'), { count: 1 });
    write(path.join(dir, 'data', 'events-2026-12-08.jsonl'), '{"e":1}\n');
    // A saved script's line holds its text, which the zip leaves out as it does the script.
    write(path.join(dir, 'data', 'audit-2026-12-08.jsonl'), '{"a":1}\n{"call":"setting","setting":"script build","new":"TOKEN=typed-in"}\n{"call":"setting","setting":"prs","new":true}\n');
    write(path.join(dir, 'data', 't-1-notes.md'), '# One\n');
    write(path.join(dir, 'drafts', 'd.md'), 'draft');
    write(path.join(dir, 'public', 'visuals', 'T-1', 'page.html'), '<p>x</p>');
    // Not the board's own: this host's watcher, a lock, a write in flight, a script beside the board, a link out.
    write(path.join(dir, 'data', '.watch-cursor-s-1.json'), { n: 1 });
    write(path.join(dir, 'data', '.watch-start.json'), { n: 1 });
    write(path.join(dir, 'data', 'watcher.json'), { pid: 1 });
    write(path.join(dir, 'data', 'launches', 'w%2FT-1~main'), { owner: 1, pid: 1 });
    write(path.join(dir, 'data', 'unstopped-agents.json'), { agents: [{ pid: 1, at: '2026-12-01T00:00:00Z' }] });
    write(path.join(dir, 'data', 'items.json.lock', 'pid'), '1');
    write(path.join(dir, 'data', 'items.json.abc.tmp'), '{');
    write(path.join(dir, 'usage-tap.mjs'), '//');
    fs.symlinkSync(kf(home, 'secrets.json'), path.join(dir, 'public', 'leak.json'));
  }
  const owner = (s) => ({ session: s, label: `${s} label`, since: '2026-12-01T00:00:00Z', repo: path.join(home, 'repo') });
  write(kf(home, 'manifest.json'), {
    migrated: ['m1'],
    sites: {
      alpha: { dir: boards.alpha, port: 4501, cmd: boardCmd(boards.alpha), title: 'Alpha', github: 'o/alpha', branch: 'main', watch: ['data/events.jsonl'], created: '2026-11-01T00:00:00Z', owner: owner('s-a'), restart_at: 1, updated: 'u' },
      beta: { dir: boards.beta, port: 4502, cmd: boardCmd(boards.beta), title: 'Beta', github: 'o/beta', created: '2026-11-02T00:00:00Z', owner: owner('s-b') },
      learn: { dir: path.join(home, 'learn'), port: 4503, title: 'Learn' },
    },
  });
  write(kf(home, 'settings.json'), { rules: [{ id: 'r1', text: 'Rule' }], codexShare: 'off', tailnet: true, tailscale: { node: 'n1' }, keep_awake: true });
  write(kf(home, 'integrations.json'), { slack: { ready: true } });
  for (const f of ['owner-sign-in.json', 'secrets.json', 'usage.json', 'slack.json', 'push/vapid.json', 'push/subs.json', 'logs/x.log', 'worktrees/alpha/T-1/f', 'repos/o/alpha/f', 'try/x', 'land.queue', 'manifest.json.lock/pid']) write(kf(home, f), 'secret');
  return boards;
}

const BOARD_FILES = ['board.json', 'data/agents/T-1.json', 'data/items.json', 'data/t-1-notes.md', 'drafts/d.md', 'public/visuals/T-1/page.html'];
const DAY_AND_ARCHIVE = ['data/audit-2026-12-08.jsonl', 'data/done-archive-count.json', 'data/done-archive.json', 'data/events-2026-12-08.jsonl'];
const zipped = (route, files) => files.map((f) => `kickflip-hub/sites/${route}/${f}`);
const threadOf = (route) => `data/threads/${route}__T-1.jsonl`;

test('export --hub zips the manifest, settings, integrations and each board\'s own files, never a secret, a lock or another host file, and --lean leaves out the Done archive and day logs', async () => {
  const home = path.join(root, 'old-mac');
  fixtureHub(home);
  const file = path.join(root, 'hub.zip');
  const { next, ...made } = json(await cli(home, ['export', '--hub', '--out', file]));
  // Nothing is named where nothing stays behind.
  assert.deepEqual(made, { file, boards: ['alpha', 'beta'], lean: false, only_here: [], scripts_left: [] });
  assert.match(next, /^Close \/alpha, \/beta in Board Settings on this machine, then import/);
  const whole = ['alpha', 'beta'].flatMap((r) => zipped(r, [...BOARD_FILES, ...DAY_AND_ARCHIVE, threadOf(r)]));
  assert.deepEqual(listed(file), [...whole, ...['README.md', 'hub.json', 'integrations.json', 'manifest.json', 'settings.json', 'times.json'].map((f) => `kickflip-hub/${f}`)].sort());

  const inZip = Object.fromEntries(unzipFiles(fs.readFileSync(file)).map((f) => [f.name, f.data.toString('utf8')]));
  assert.deepEqual(JSON.parse(inZip['kickflip-hub/manifest.json']), {
    sites: {
      alpha: { title: 'Alpha', created: '2026-11-01T00:00:00Z', watch: ['data/events.jsonl'], github: 'o/alpha', branch: 'main' },
      beta: { title: 'Beta', created: '2026-11-02T00:00:00Z', github: 'o/beta' },
    },
  });
  assert.ok(!Object.values(inZip).some((text) => text === 'secret'));
  assert.equal(inZip['kickflip-hub/sites/alpha/data/audit-2026-12-08.jsonl'], '{"a":1}\n{"call":"setting","setting":"prs","new":true}\n');

  const again = await cli(home, ['export', '--hub', '--out', file]);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already exists/);

  const lean = path.join(root, 'lean.zip');
  const leanMade = json(await cli(home, ['export', '--hub', '--lean', '--out', lean]));
  assert.deepEqual([leanMade.file, leanMade.lean], [lean, true]);
  assert.deepEqual(listed(lean).filter((f) => f.includes('/sites/')), ['alpha', 'beta'].flatMap((r) => zipped(r, [...BOARD_FILES, threadOf(r)])).sort());
});

test('export --hub waits on a board\'s tickets lock, so no card is moving while its board is read', async () => {
  const home = path.join(root, 'locked-mac');
  const boards = fixtureHub(home);
  write(path.join(boards.beta, 'tickets.lock', 'pid'), String(process.pid));
  const file = path.join(root, 'locked.zip');
  const r = await cli(home, ['export', '--hub', '--out', file], { KICKFLIP_LOCK_TIMEOUT_MS: '200', KICKFLIP_LOCK_RETRY_MS: '20' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /tickets is locked/);
  assert.equal(fs.existsSync(file), false);
});

test('import of a hub zip adds each board with this host\'s folder and port, the settings but this host\'s tailnet, and refuses a second time whole', async () => {
  const home = path.join(root, 'from-mac');
  const boards = fixtureHub(home);
  const file = path.join(root, 'moving.zip');
  json(await cli(home, ['export', '--hub', '--out', file]));

  const other = path.join(root, 'new-mac');
  const mine = kf(other, 'sites', 'mine');
  write(kf(other, 'manifest.json'), { sites: { mine: { dir: mine, port: 4600, cmd: boardCmd(mine) } } });
  // What a new host's init wrote, which the hub moving in holds none of: it takes this host's place.
  write(kf(other, 'settings.json'), { tailnet: false, tailscale: { node: 'n2' }, pauseAt: 70, buildersNormalPriority: true, testsNormalPriority: true, boardDefaults: { pull_issues: 'assigned' } });
  const { next, ...imported } = json(await cli(other, ['import', file]));
  assert.match(next, /^Before you run a join line, close \/alpha, \/beta in Board Settings on the old machine/);
  const m = read(kf(other, 'manifest.json'));
  assert.deepEqual(imported, {
    boards: ['alpha', 'beta'].map((route) => ({
      route, dir: kf(other, 'sites', route), port: m.sites[route].port,
      join: `kickflip join --name ${m.sites[route].title}`,
    })),
    settings: ['rules', 'codexShare', 'keep_awake'],
    integrations: true,
  });
  for (const route of ['alpha', 'beta']) {
    const dir = kf(other, 'sites', route);
    const before = { ...tree(boards[route]), 'data/audit-2026-12-08.jsonl': '{"a":1}\n{"call":"setting","setting":"prs","new":true}\n' };
    assert.deepEqual(tree(dir), Object.fromEntries([...BOARD_FILES, ...DAY_AND_ARCHIVE, threadOf(route)].sort().map((f) => [f, before[f]])));
    assert.deepEqual(m.sites[route].cmd, [nodeBin(), path.join(SKILL, 'board', 'server.mjs'), dir]);
    assert.equal(m.sites[route].owner, undefined);
  }
  assert.equal(m.sites.alpha.github, 'o/alpha');
  assert.equal(new Set([4600, m.sites.alpha.port, m.sites.beta.port]).size, 3);
  assert.deepEqual(read(kf(other, 'settings.json')), { tailnet: false, tailscale: { node: 'n2' }, pauseAt: 70, rules: [{ id: 'r1', text: 'Rule' }], codexShare: 'off', keep_awake: true });
  assert.deepEqual(read(kf(other, 'integrations.json')), { slack: { ready: true } });

  fs.rmSync(kf(other, 'sites', 'beta'), { recursive: true });
  const before = fs.readFileSync(kf(other, 'manifest.json'), 'utf8');
  const again = await cli(other, ['import', file]);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /\/alpha already exists on this host/);
  assert.equal(fs.readFileSync(kf(other, 'manifest.json'), 'utf8'), before);
  assert.equal(fs.existsSync(kf(other, 'sites', 'beta')), false);
});

// [A reply's time is stored, not its file's date](../docs/adr/2026-12-29-1417-a-replys-time-is-stored-not-its-files-date.md)
test('a moved board shows each reply at its own time, whether it was stored or only its file’s, by a board export and a hub export', async () => {
  const { withReply } = await import('../board/snapshot.mjs');
  const home = path.join(root, 'replies-mac');
  const { alpha } = fixtureHub(home);
  write(path.join(alpha, 'data', 'agents', 'T-1.json'), { label: 'Builder', started: '2026-12-01T00:00:00Z', done: '2026-12-01T01:00:00Z' });
  write(path.join(alpha, 'data', 'reply-times.json'), { times: { 'e1.md': '2026-12-01T10:00:00.000Z' } });
  for (const [name, at] of [['e1.md', '2026-12-20T10:00:00.000Z'], ['e2.md', '2026-12-02T10:00:00.123Z'], ['e2~2.md', '2026-12-03T10:00:00.000Z']]) {
    write(path.join(alpha, 'data', 'replies', name), name);
    fs.utimesSync(path.join(alpha, 'data', 'replies', name), new Date(at), new Date(at));
  }
  const timesIn = async (dir) => (await Promise.all(['e1', 'e2'].map((id) => withReply(dir, { id })))).flatMap((e) => e.replies.map((r) => r.at));
  const own = ['2026-12-01T10:00:00.000Z', '2026-12-02T10:00:00.123Z', '2026-12-03T10:00:00.000Z'];
  assert.deepEqual(await timesIn(alpha), own);
  for (const [to, what, file] of [['replies-hub', '--hub', 'replies.zip'], ['replies-board', 'alpha', 'replies.tgz']]) {
    json(await cli(home, ['export', what, '--out', path.join(root, file)]));
    fs.mkdirSync(path.join(root, to));
    json(await cli(path.join(root, to), ['import', path.join(root, file)]));
    const dir = kf(path.join(root, to), 'sites', 'alpha');
    assert.deepEqual(await timesIn(dir), own, to);
  }
});

// What the board at argv 1 answers, from a server of its own at a fixed clock: its board, its archived tasks, each thread
// the board has, and when each of its scripts was saved.
const ANSWERS = `
  const [dir, skill] = process.argv.slice(1);
  const { startServer } = await import(skill + '/board/server.mjs');
  const { kickflipScripts, scriptTimes } = await import(skill + '/board/build-script.mjs');
  const board = await startServer({ site: dir, now: () => new Date('2026-12-20T12:00:00.000Z'), signedIn: () => true, changeQuiet: 0, signalGap: 0 });
  await board.settled();
  const get = async (p) => (await fetch('http://127.0.0.1:' + board.server.address().port + p)).json();
  // links is the host's connections, each since the server started.
  const { version, generatedAt, links, ...shown } = await get('/api/board');
  const done = await get('/api/done');
  const keys = [...shown.items, ...done.cards].map((c) => c.key);
  const threads = {};
  for (const key of keys) threads[key] = await get('/api/thread?key=' + encodeURIComponent(key));
  const scripts = await scriptTimes(dir, kickflipScripts(dir).filter((s) => s.text).map((s) => s.name));
  (await import('node:fs')).writeFileSync('answers.json', JSON.stringify({ shown, done, threads, scripts }));
  process.exit(0);
`;
async function answersOf(home, dir) {
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', ANSWERS, dir, SKILL], {
    cwd: home, env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1', KICKFLIP_CLAUDE: 'true', KICKFLIP_CODEX: 'true', PATH: `${fakeGh(path.join(home, 'gh-fixtures'))}:${process.env.PATH}` },
  });
  return read(path.join(home, 'answers.json'));
}

// [An export carries each file's time, and the import sets it](../docs/adr/2026-12-30-2200-an-export-carries-each-files-time.md)
test('a board with replies, asks, scripts, runs and archived tasks answers the same once moved, in another time zone too, with every file at its own time', async () => {
  const home = path.join(root, 'full-mac');
  const dir = kf(home, 'sites', 'full');
  const data = (...p) => path.join(dir, 'data', ...p);
  const at = (day, minute) => `2026-12-${String(day).padStart(2, '0')}T10:${String(minute).padStart(2, '0')}:00.000Z`;
  const lines = (all) => all.map((l) => `${JSON.stringify(l)}\n`).join('');
  const go_ahead = { by: 'tap', at: at(1, 0) };
  write(path.join(dir, 'board.json'), { title: 'Full', items: 'data/items.json', slug: 'w' });
  write(data('items.json'), { items: [
    { id: 'T-1', title: 'feat: one', lane: 'todo', phase: 'discussing', created: at(1, 0), lane_at: at(1, 0), summary: 'One', plan: 't-1-notes.md' },
    { id: 'T-2', title: 'fix: two', lane: 'done', created: at(2, 0), lane_at: at(5, 0), closed_at: at(5, 0), go_ahead, from_ask: 'ask2', summary: 'Two', plan: 't-2-notes.md' },
  ] });
  write(data('t-1-notes.md'), '# One\n');
  write(data('t-2-notes.md'), '# Two\n');
  write(data('owner.json'), { items: [] });
  write(data('events.jsonl'), lines([
    { id: 'ask2', ts: at(2, 0), kind: 'ask', data: { text: 'Fix two' } },
    { id: 'msg1', ts: at(3, 0), kind: 'item-message', data: { key: 'w/T-1', text: 'Is it done?' } },
    { id: 'msg2', ts: at(4, 0), kind: 'item-message', data: { key: 'w/T-1', text: 'And now?' } },
    { id: 'msg0', ts: at(1, 5), kind: 'item-message', data: { key: 'w/T-0', text: 'Old question' } },
  ]));
  write(data('threads', 'w__T-1.jsonl'), lines([{ ts: at(3, 2), who: 'claude', text: 'Between the replies' }, { ts: at(4, 30), who: 'claude', text: 'Last' }]));
  write(data('threads', 'w__T-2.jsonl'), lines([{ ts: at(4, 0), who: 'claude', text: 'Built' }]));
  write(data('threads', 'w__T-0.jsonl'), lines([{ ts: at(1, 7), who: 'claude', text: 'After the old reply' }]));
  write(data('agents', 'T-2.json'), { label: 'Builder', kind: 'claude', model: 'opus', started: at(4, 0), done: at(4, 40), session: { log: 'full-T-2.log' },
    runs: [{ log: 'full-T-2.log', role: 'builder', kind: 'claude', model: 'opus', started: at(4, 0), ended: at(4, 41), ms: 60000, cost: 1, tokens: null, end: 'finished' }] });
  write(data('done-archive.json'), { cards: [{ key: 'w/T-0', file: 'w', archived_at: at(3, 0), closed_at: at(1, 9), item: { id: 'T-0', title: 'feat: old', lane: 'done', created: at(1, 0), closed_at: at(1, 9), go_ahead }, questions: [] }] });
  // One reply has its time stored, and the others have only their files' dates, between the threads' own lines.
  write(data('reply-times.json'), { times: { 'msg1.md': at(3, 1) } });
  const replies = { 'ask2.md': at(2, 1), 'msg1.md': at(6, 0), 'msg1~2.md': at(3, 3), 'msg2.md': at(4, 1), 'msg0.md': at(1, 6) };
  for (const name of Object.keys(replies)) write(data('replies', name), `Reply ${name}`);
  // One script's time is stored, and the other was written by hand.
  write(path.join(dir, 'scripts', 'saved.json'), { saved: { build: at(7, 0) } });
  for (const name of ['build', 'test']) { write(path.join(dir, 'scripts', name), '#!/bin/sh\n'); fs.chmodSync(path.join(dir, 'scripts', name), 0o700); }
  write(data('try', 'w__T-1.log'), 'built\n');
  write(path.join(dir, 'public', 'visuals', 'T-1', 'page.html'), '<p>x</p>');
  write(kf(home, 'manifest.json'), { sites: { full: { dir, port: 4501, cmd: boardCmd(dir), title: 'Full', created: at(1, 0) } } });
  // Each file a time of its own, odd seconds and fractions of one included, which a zip's own dates can't hold.
  const filesOf = (from) => Object.keys(tree(from)).filter((f) => !f.endsWith('.DS_Store'));
  for (const [i, f] of filesOf(dir).entries()) {
    const when = Date.parse(replies[path.basename(f)] ?? at(8, 0)) / 1000 + (replies[path.basename(f)] ? 0 : i * 61 + 0.123456);
    fs.utimesSync(path.join(dir, f), when, when);
  }

  const before = await answersOf(home, dir);
  assert.deepEqual(before.threads['w/T-1'].flatMap((m) => [[m.ts, m.text], ...(m.replies || []).map((r) => [r.at, r.md])]), [
    [at(3, 0), 'Is it done?'], [at(3, 1), 'Reply msg1.md'], [at(3, 3), 'Reply msg1~2.md'], [at(3, 2), 'Between the replies'],
    [at(4, 0), 'And now?'], [at(4, 1), 'Reply msg2.md'], [at(4, 30), 'Last'],
  ]);
  assert.deepEqual(Object.keys(before.threads).sort(), ['w/T-0', 'w/T-1', 'w/T-2']);
  assert.equal(before.scripts.build, at(7, 0));
  const written = Object.fromEntries(filesOf(dir).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs]));

  // The hub's zip carries no script, and only the reply times are written as it is made.
  for (const [to, what, file] of [['full-hub', '--hub', 'full.zip'], ['full-board', 'full', 'full.tgz']]) {
    const other = path.join(root, to);
    fs.mkdirSync(other);
    json(await cli(home, ['export', what, '--out', path.join(root, file)], { TZ: 'America/Los_Angeles' }));
    json(await cli(other, ['import', path.join(root, file)], { TZ: 'Asia/Kolkata' }));
    const moved = kf(other, 'sites', 'full');
    const kept = filesOf(moved);
    assert.deepEqual(kept, Object.keys(written).filter((f) => what === 'full' || !f.startsWith('scripts/')), to);
    for (const f of kept) assert.ok(Math.abs(fs.statSync(path.join(moved, f)).mtimeMs - written[f]) < 0.01, `${to}: ${f}`);
    const after = await answersOf(other, moved);
    assert.deepEqual(after.threads, before.threads, to);
    assert.deepEqual(after, { ...before, scripts: what === 'full' ? before.scripts : {} }, to);
  }
});

test('an export with no file times, as an older kickflip wrote, imports with the import’s own', async () => {
  const home = path.join(root, 'untimed-mac');
  fixtureHub(home);
  const file = path.join(root, 'timed.zip');
  json(await cli(home, ['export', '--hub', '--out', file]));
  const older = path.join(root, 'untimed.zip');
  fs.writeFileSync(older, zipFiles(unzipFiles(fs.readFileSync(file)).filter((f) => f.name !== 'kickflip-hub/times.json')));
  const other = path.join(root, 'untimed-new');
  fs.mkdirSync(other);
  const from = Date.now() - 1000;
  json(await cli(other, ['import', older]));
  assert.ok(fs.statSync(kf(other, 'sites', 'alpha', 'data', 't-1-notes.md')).mtimeMs >= from);
});

const readmeOf = (file) => (file.endsWith('.zip')
  ? unzipFiles(fs.readFileSync(file)).find((f) => f.name === 'kickflip-hub/README.md').data.toString('utf8')
  : execFileSync('tar', ['-xzOf', file, 'kickflip-board/README.md'], { encoding: 'utf8' }));
const bothExports = async (home, name) => Promise.all([['--hub', `${name}.zip`], ['alpha', `${name}.tgz`]].map(async ([what, out]) => {
  const file = path.join(root, out);
  const made = json(await cli(home, ['export', what, '--out', file]));
  return { what, made, readme: readmeOf(file) };
}));
// Board export refuses while a builder is open.
const closeRuns = (boards) => { for (const dir of Object.values(boards)) write(path.join(dir, 'data', 'agents', 'T-1.json'), { label: 'Builder', started: '2026-12-01T00:00:00Z', done: '2026-12-01T01:00:00Z' }); };

// [An export closes the old boards first and names what stays behind](../docs/adr/2026-12-31-1203-an-export-closes-the-old-boards-first-and-names-what-stays-behind.md)
test('both READMEs close the boards on the old machine before anything runs them on the new one, and say Reopen brings one back', async () => {
  const home = path.join(root, 'order-mac');
  closeRuns(fixtureHub(home));
  for (const { what, made, readme } of await bothExports(home, 'order')) {
    const at = (text) => { const i = readme.indexOf(text); assert.ok(i >= 0, `${what} says ${text}: ${readme}`); return i; };
    assert.ok(at('## On the old machine') < at('Close '), what);
    assert.ok(at('Close ') < at('## On the new machine'), what);
    assert.ok(at('## On the new machine') < at('kickflip import '), what);
    assert.ok(at('kickflip import ') < at('`join` line'), what);
    assert.match(readme, /Reopen/);
    assert.doesNotMatch(readme, /answers? there|Only on the old machine|Scripts left/);
    assert.match(made.next, /in Board Settings on this machine, then import/);
  }
});

// One that goes while the folder is copied would fail the export.
test('a board export carries no lock or write in flight, as a hub export does', async () => {
  const home = path.join(root, 'held-mac');
  const boards = fixtureHub(home);
  closeRuns(boards);
  write(path.join(boards.alpha, 'tickets.lock', 'pid'), String(process.pid));
  const file = path.join(root, 'held.tgz');
  json(await cli(home, ['export', 'alpha', '--out', file]));
  const carried = execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).split('\n');
  assert.deepEqual(carried.filter((f) => /\.(lock|tmp)\b/.test(f)), []);
});

test('both exports name the branches not pushed, the uncommitted work and the scripts that stay behind, never a script’s text', async () => {
  const home = path.join(root, 'left-mac');
  const boards = fixtureHub(home);
  closeRuns(boards);
  const env = { ...process.env, HOME: home, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
  const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const commit = (dir, name) => { write(path.join(dir, name), name); git(dir, 'add', name); git(dir, 'commit', '-qm', name); };
  const clone = (from, to) => execFileSync('git', ['clone', '-q', from, to], { env, stdio: 'pipe' });

  const repo = path.join(home, 'repo');
  const origin = path.join(home, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env });
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { env });
  commit(repo, 'one');
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'checkout', '-qb', 'pushed');
  commit(repo, 'two');
  git(repo, 'push', '-q', 'origin', 'pushed');
  git(repo, 'checkout', '-q', 'main');
  commit(repo, 'landed');
  const tree = kf(home, 'worktrees', 'alpha', 'T-2');
  git(repo, 'worktree', 'add', '-q', '-b', 'task-2', tree, 'main');
  commit(tree, 'built');
  write(path.join(tree, 'half'), 'half');
  const loose = kf(home, 'worktrees', 'alpha', 'T-3');
  git(repo, 'worktree', 'add', '-q', '--detach', loose, 'main');
  commit(loose, 'loose');
  // Main's build worktrees are the hub's to make again.
  const main = kf(home, 'try', 'alpha-main');
  git(repo, 'worktree', 'add', '-q', '--detach', main, 'main');
  write(path.join(main, 'out'), 'built');
  // A build from another clone, which only its record names.
  const other = path.join(home, 'other');
  clone(origin, other);
  git(other, 'checkout', '-qb', 'side');
  commit(other, 'side');
  write(path.join(boards.alpha, 'data', 'agents', 'T-4.json'), { label: 'Builder', started: '2026-12-01T00:00:00Z', done: '2026-12-01T01:00:00Z', worktree: { repo: other, path: path.join(home, 'gone'), branch: 'side' } });

  const scripts = kf(home, 'repos', '.scripts', 'o', 'alpha');
  for (const name of ['build', 'test']) write(path.join(scripts, name), '#!/bin/sh\nTOKEN=typed-in-script\n');
  write(path.join(scripts, 'saved.json'), { saved: {} });

  const work = (who) => [
    `${who}: branch main in ${repo} has 1 commit not pushed`,
    `${who}: branch task-2 in ${repo} has 1 commit not pushed`,
    `${who}: ${tree} has 1 changed file not committed`,
    `${who}: ${loose} has 1 commit on no branch`,
  ];
  const side = `/alpha: branch side in ${other} has 1 commit not pushed`;
  for (const { what, made, readme } of await bothExports(home, 'left')) {
    // Both boards work in the one repo.
    const who = what === '--hub' ? '/alpha, /beta' : '/alpha';
    assert.deepEqual([...made.only_here].sort(), [...work(who), side].sort(), what);
    assert.deepEqual(made.scripts_left, [`/alpha: build, test in ${scripts}`], what);
    for (const line of [...made.only_here, ...made.scripts_left]) assert.ok(readme.includes(`- ${line}\n`), `${what}: ${line}`);
    assert.ok(readme.indexOf('## Only on the old machine') < readme.indexOf('## On the new machine'), what);
    // A close keeps what holds work, so the step says only that the export doesn't carry it.
    assert.match(readme, /1\. Commit and push, or copy, what’s listed under Only on the old machine: the export carries none of it\.\n/);
    assert.doesNotMatch(readme, /removes/);
    assert.match(readme, /## Scripts left on the old machine[\s\S]*Board Settings[\s\S]*\.kickflip\//);
    assert.doesNotMatch(`${readme}${JSON.stringify(made)}`, /typed-in-script/);
    assert.match(made.next, /^Commit and push, or copy, what only_here lists, then close \/alpha/);
  }

  // A board with no repo keeps its scripts in its own folder: a board export carries them, and a hub export doesn't.
  const manifest = read(kf(home, 'manifest.json'));
  delete manifest.sites.alpha.github;
  delete manifest.sites.alpha.owner.repo;
  write(kf(home, 'manifest.json'), manifest);
  write(path.join(boards.alpha, 'scripts', 'release'), '#!/bin/sh\n');
  write(path.join(boards.alpha, 'data', 'agents', 'T-4.json'), { label: 'Builder', started: '2026-12-01T00:00:00Z', done: '2026-12-01T01:00:00Z' });
  const [hub, one] = await bothExports(home, 'own-scripts');
  assert.deepEqual(hub.made.scripts_left, [`/alpha: release in ${path.join(boards.alpha, 'scripts')}`]);
  assert.deepEqual(one.made.scripts_left, []);
});

// docs/adr/2026-12-10-2030-a-ledger-without-the-retired-migrations-is-refused.md
test('an export from before 0.34.0, of a board or a hub, is refused with what to do and places nothing, and one 0.34.0 wrote keeps its Draft PR', async () => {
  const files = (route, migrated) => ({ 'board.json': { title: route, items: 'data/items.json', prs: true }, 'data/items.json': { items: [] }, 'data/migrated.json': { migrated } });
  const entry = { github: 'o/r', local: true };
  const older = RETIRED.board.filter((id) => id !== 'drop-hub-flag');
  const refused = (route) => new RegExp(`/${route} was exported by a kickflip too old for this one to read, so nothing was imported\\. Install 0\\.34\\.0, npm i -g @lovek4d/kickflip@0\\.34\\.0, import it there and start the board once, then update kickflip again`);
  const hubZip = (name, boards) => {
    const named = {
      'hub.json': { kickflip_hub_export: 1 }, 'manifest.json': { sites: Object.fromEntries(Object.keys(boards).map((route) => [route, { title: route, ...entry }])) },
      ...Object.fromEntries(Object.entries(boards).flatMap(([route, migrated]) => Object.entries(files(route, migrated)).map(([f, v]) => [`sites/${route}/${f}`, v]))),
    };
    const zip = path.join(root, name);
    fs.writeFileSync(zip, zipFiles(Object.entries(named).map(([n, v]) => ({ name: `kickflip-hub/${n}`, data: Buffer.from(JSON.stringify(v)) }))));
    return zip;
  };
  const boardTgz = (route, migrated) => {
    const stage = path.join(root, 'older-stage', route);
    write(path.join(stage, 'kickflip-board', 'export.json'), { kickflip_export: 1, route, entry: { title: route, ...entry } });
    for (const [f, v] of Object.entries(files(route, migrated))) write(path.join(stage, 'kickflip-board', 'site', f), v);
    const tgz = path.join(root, `older-${route}.tgz`);
    execFileSync('tar', ['-czf', tgz, '-C', stage, 'kickflip-board'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    return tgz;
  };
  const home = path.join(root, 'older');
  fs.mkdirSync(home);
  for (const file of [hubZip('older.zip', { now: RETIRED.board, then: older }), boardTgz('then', older)]) {
    const r = await cli(home, ['import', file]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, refused('then'));
    assert.deepEqual(['now', 'then'].filter((route) => fs.existsSync(kf(home, 'sites', route))), []);
    assert.ok(!fs.existsSync(kf(home, 'manifest.json')) || !Object.keys(read(kf(home, 'manifest.json')).sites ?? {}).length);
  }
  json(await cli(home, ['import', hubZip('now.zip', { hubbed: RETIRED.board })]));
  json(await cli(home, ['import', boardTgz('alone', RETIRED.board)]));
  for (const route of ['hubbed', 'alone']) assert.equal(read(kf(home, 'sites', route, 'board.json')).prs, true, route);
});

// docs/adr/2026-12-31-2300-a-claim-names-a-program-not-just-a-number.md
test("no export carries the files naming this host's processes, and an import drops them from one an older kickflip wrote", async () => {
  const home = path.join(root, 'claims-mac');
  const boards = fixtureHub(home);
  const file = path.join(root, 'claims.tgz');
  // A board export refuses while a builder is open.
  fs.rmSync(path.join(boards.alpha, 'data', 'agents'), { recursive: true });
  json(await cli(home, ['export', 'alpha', '--out', file]));
  assert.doesNotMatch(execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }), /data\/(launches|unstopped-agents\.json)/);
  assert.ok(fs.existsSync(path.join(boards.alpha, 'data', 'launches', 'w%2FT-1~main')), 'this host keeps its own');

  const stage = fs.mkdtempSync(path.join(root, 'older-claims-'));
  const staged = path.join(stage, 'kickflip-board', 'site');
  write(path.join(stage, 'kickflip-board', 'export.json'), { kickflip_export: 1, route: 'gamma', entry: {} });
  write(path.join(staged, 'data', 'items.json'), { items: [] });
  write(path.join(staged, 'data', 'launches', 'w%2FT-1~main'), { owner: 1, pid: 1 });
  write(path.join(staged, 'data', 'unstopped-agents.json'), { agents: [] });
  const older = path.join(root, 'older-claims.tgz');
  execFileSync('tar', ['-czf', older, '-C', stage, 'kickflip-board'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  const other = path.join(root, 'claims-new-mac');
  fs.mkdirSync(other);
  json(await cli(other, ['import', older]));
  assert.deepEqual(Object.keys(tree(kf(other, 'sites', 'gamma'))), ['data/items.json']);
});
