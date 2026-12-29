import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';
import { nodeBin } from './install.mjs';
import { zipFiles, unzipFiles } from './zip.mjs';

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
  const made = json(await cli(home, ['export', '--hub', '--out', file]));
  assert.deepEqual(made, { file, boards: ['alpha', 'beta'], lean: false });
  const whole = ['alpha', 'beta'].flatMap((r) => zipped(r, [...BOARD_FILES, ...DAY_AND_ARCHIVE, threadOf(r)]));
  assert.deepEqual(listed(file), [...whole, ...['README.md', 'hub.json', 'integrations.json', 'manifest.json', 'settings.json'].map((f) => `kickflip-hub/${f}`)].sort());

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
  assert.deepEqual(json(await cli(home, ['export', '--hub', '--lean', '--out', lean])), { file: lean, boards: ['alpha', 'beta'], lean: true });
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
  const imported = json(await cli(other, ['import', file]));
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
    assert.ok(fs.statSync(path.join(dir, 'data', 'replies', 'e2.md')).mtime > new Date('2026-12-04'), 'the import wrote the file anew');
    assert.deepEqual(await timesIn(dir), own, to);
  }
});

// [Landing shows on every board on a Git repo](../docs/adr/2026-12-25-0602-landing-shows-on-every-board-on-a-git-repo.md)
test('an export an older kickflip wrote, of a board or a hub, lands as it did once imported, and one made since keeps the Draft PR picked', async () => {
  const local = { github: 'o/r', local: true };
  // Each board's exported entry, stored prs and whether its ledger has the Landing migration, with the prs import leaves.
  /** @type {Record<string, any[]>} */
  const boards = {
    'flag-clone': [{ hub: true, github: 'o/r' }, undefined, false, false],
    folder: [local, true, false, undefined],
    'flag-folder': [{ ...local, hub: true }, true, false, true],
    clone: [{ github: 'o/r' }, undefined, false, undefined],
    since: [local, true, true, true],
  };
  const files = (route) => {
    const [, prs, ran] = boards[route];
    return { 'board.json': { title: route, items: 'data/items.json', ...(prs === undefined ? {} : { prs }) }, 'data/items.json': { items: [] }, 'data/migrated.json': { migrated: ['reader', ...(ran ? ['drop-hub-flag'] : [])] } };
  };
  const landed = (home) => Object.fromEntries(Object.keys(boards).map((route) => {
    assert.ok(!('hub' in read(kf(home, 'manifest.json')).sites[route]), route);
    assert.ok(read(kf(home, 'sites', route, 'data', 'migrated.json')).migrated.includes('drop-hub-flag'), route);
    return [route, read(kf(home, 'sites', route, 'board.json')).prs];
  }));
  const expected = Object.fromEntries(Object.entries(boards).map(([route, [, , , after]]) => [route, after]));

  const zip = path.join(root, 'older.zip');
  const named = {
    'hub.json': { kickflip_hub_export: 1 }, 'manifest.json': { sites: Object.fromEntries(Object.entries(boards).map(([route, [entry]]) => [route, { title: route, ...entry }])) },
    ...Object.fromEntries(Object.keys(boards).flatMap((route) => Object.entries(files(route)).map(([f, v]) => [`sites/${route}/${f}`, v]))),
  };
  fs.writeFileSync(zip, zipFiles(Object.entries(named).map(([name, v]) => ({ name: `kickflip-hub/${name}`, data: Buffer.from(JSON.stringify(v)) }))));
  const whole = path.join(root, 'older-hub');
  fs.mkdirSync(whole);
  json(await cli(whole, ['import', zip]));
  assert.deepEqual(landed(whole), expected);
  // An older hub's Codex choice lands as On.
  const shared = path.join(root, 'older-codex.zip');
  const carried = { ...named, 'settings.json': { codexShare: 'always' } };
  fs.writeFileSync(shared, zipFiles(Object.entries(carried).map(([name, v]) => ({ name: `kickflip-hub/${name}`, data: Buffer.from(JSON.stringify(v)) }))));
  const moved = path.join(root, 'older-codex');
  fs.mkdirSync(moved);
  json(await cli(moved, ['import', shared]));
  assert.equal(read(kf(moved, 'settings.json')).codexShare, 'on');

  const single = path.join(root, 'older-boards');
  fs.mkdirSync(single);
  for (const route of Object.keys(boards)) {
    const stage = path.join(root, 'older-stage', route);
    write(path.join(stage, 'kickflip-board', 'export.json'), { kickflip_export: 1, route, entry: { title: route, ...boards[route][0] } });
    for (const [f, v] of Object.entries(files(route))) write(path.join(stage, 'kickflip-board', 'site', f), v);
    const tgz = path.join(root, `older-${route}.tgz`);
    execFileSync('tar', ['-czf', tgz, '-C', stage, 'kickflip-board'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    json(await cli(single, ['import', tgz]));
  }
  assert.deepEqual(landed(single), expected);
});
