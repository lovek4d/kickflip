// The fixture sets HOME and PATH as it loads, so it comes first; its home is real, as the clone home under it needs
// (repoPath refuses a clone home whose ancestors go through a symlink).
import { home, web, bin, inProcessHub } from './hub-fixture.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readAudit } from '../shared/audit.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reposDir } from '../shared/repos.mjs';
import * as tailnet from '../shared/fake-tailnet.mjs';
import { startFakeDevice } from './fake-device.mjs';
import { fakeGh, prView, writePR, writeUser, queried } from '../shared/fake-gh.mjs';
import { eventLog, freePorts, signInFetches, stallingPs, untilTestEnds } from '../shared/test-helpers.mjs';

const HUB_DIR = path.dirname(fileURLToPath(import.meta.url));
// The board servers the hub starts are their own processes, which check the owner's sign-in.
const signedInCookie = await signInFetches(home);
const SKILL = path.join(HUB_DIR, '..');
// Until the hub listens, a push's needs lookup goes to port 1, which refuses at once, never to the host's hub.
process.env.KICKFLIP_HUB_PORT = '1';
// ps is the stand-in for the whole file, here and in the hub and board servers it spawns: each live record's process
// started at START, so a loaded Mac's slow ps can't leave a session's liveness unknown.
const START = 'Thu Nov  5 00:00:00 2026';
const ps = stallingPs(home, { lstart: START, ppid: process.pid });
process.env.PATH = `${ps.bin}:${process.env.PATH}`;
const { listBoards, linksOf, oldestUnheard, hubCode, boardCode, hubCodeFile, listenState, sessionBusy, checkListening, withManifestLock, saveJSON } = await import('./boards.mjs');

const claude = (...p) => path.join(home, '.claude', ...p);
const site = (route, ...p) => claude('kickflip', 'sites', route, ...p);
const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); };
const writeManifestFile = (m) => withManifestLock(() => saveJSON(claude('kickflip', 'manifest.json'), m));
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const events = (route, kind) => eventLog(site(route)).filter((e) => e.kind === kind);
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const sleeper = () => spawn(process.execPath, ['-e', untilTestEnds(), 'wait-events.mjs'], { stdio: 'ignore' });
const liveSession = (sessionId) => {
  const c = spawn(process.execPath, ['-e', untilTestEnds()], { stdio: 'ignore' });
  write(claude('sessions', `${c.pid}.json`), { pid: c.pid, sessionId, cwd: home, procStart: START, kind: 'bg' });
  return c;
};

// Ports for the board servers the hub starts, which listen on the port their manifest entry names. The sites that
// never listen (plain, stubborn, late) and the board the test never starts (nap) take port 1, refused at once.
const [orchPort, shopPort, closePort, freshPort, auditPort, ...namedPorts] = await freePorts(6);
const plainPort = 1;
const napPort = 1;
// Every board server the hub starts loads this preload (NODE_OPTIONS reaches it through the hub's env), which tells
// the test its route once the server listens: up(route) resolves on the next such word not yet taken.
const ups = new Map();
const upsOf = (route) => { if (!ups.has(route)) ups.set(route, { unclaimed: 0, waiters: [] }); return ups.get(route); };
const upServer = http.createServer((req, res) => {
  const q = upsOf(new URL(req.url, 'http://up').searchParams.get('route'));
  const waiter = q.waiters.shift();
  if (waiter) waiter(); else q.unclaimed++;
  res.end();
});
await new Promise((resolve) => upServer.listen(0, '127.0.0.1', resolve));
const upURL = `http://127.0.0.1:${upServer.address().port}/up`;
const up = (route) => {
  const q = upsOf(route);
  if (q.unclaimed) { q.unclaimed--; return Promise.resolve(); }
  return new Promise((resolve) => q.waiters.push(resolve));
};
const preload = path.join(home, 'listening.mjs');
fs.writeFileSync(preload, `import net from 'node:net';
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (process.env.KICKFLIP_ROUTE) this.once('listening', () => fetch(${JSON.stringify(upURL)} + '?route=' + process.env.KICKFLIP_ROUTE).catch(() => {}));
  return listen.apply(this, args);
};
`);
process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--import=${pathToFileURL(preload).href}`].filter(Boolean).join(' ');
let hub, port, base;
// The hub's clock runs ahead of the host's by ahead ms: a test moves it past a cache's life.
const clock = { ahead: 0 };
// Starts what the manifest names and resolves once each route's server listens and the hub has found it up; a server
// that exits first fails it with its log.
async function serving(...routes) {
  await hub.reconcile();
  await Promise.all(routes.map((route) => Promise.race([up(route), hub.logged(new RegExp(`^${route} exited`)).then((line) => {
    throw new Error(`${line}\n${fs.readFileSync(claude('kickflip', 'logs', `${route}.log`), 'utf8')}`);
  })])));
  await hub.reconcile();
}
const boardCmd = (route) => [process.execPath, path.join(SKILL, 'board', 'server.mjs'), site(route)];
const NOW_SINCE = ago(60);

write(claude('waves', 'w1', 'wave.json'), { repo: 'o/r', items: [
  { id: 'A1', prs: [{ number: 11 }], gh_since: '2026-10-20T00:00:00Z' }, { id: 'A2', lane: 'review', prs: [{ number: 12, merged_at: '2026-10-21T00:00:00Z' }] }, { id: 'A3' }, { id: 'A4', lane: 'done', prs: [{ number: 13 }] },
] });
fs.mkdirSync(claude('waves', 'notes'), { recursive: true });
// Orch picks Ann and Bea, who have Slack, and Cy, who has only a GitHub login and so gets no PR link.
write(claude('kickflip', 'reviewers.json'), { reviewers: [{ id: 'rann', name: 'Ann', slack_user: 'U1', dm: 'D1', github: 'ann' },
  { id: 'rbea', name: 'Bea', slack_user: 'U2', github: '' }, { id: 'rcy', name: 'Cy', slack_user: '', github: 'cy' }] });
write(site('orch', 'board.json'), { title: 'Orch', items: 'waves', reviewer_picks: ['rann', 'rbea', 'rcy'] });
write(site('shop', 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'shop' });
write(site('shop', 'data', 'items.json'), { repo: 'o/r', items: [{ id: 'S1', prs: [{ number: 722 }] }, { id: 'S2', prs: [{ number: 11 }] }] });
write(site('bare', 'board.json'), { items: 'data/items.json' });
write(site('bare', 'data', 'items.json'), { items: [{ id: 'B1', prs: [{ number: 5 }] }] });
await writeManifestFile({ version: 1, sites: {
  orch: { dir: site('orch'), port: orchPort, cmd: boardCmd('orch'), watch: ['data/events.jsonl'], owner: { session: 's-orch', since: NOW_SINCE } },
  shop: { dir: site('shop'), port: shopPort, cmd: boardCmd('shop'), watch: ['data/events.jsonl'], owner: { session: 's-shop', since: NOW_SINCE } },
  plain: { dir: site('plain'), port: plainPort, cmd: ['/bin/sleep', '600'] },
} });

test('the registry lists every board site, over the waves or its own file, with the open PRs on its cards and its reviewers', () => {
  const boards = listBoards();
  assert.deepEqual(boards.map((b) => [b.route, b.kind, b.title]), [['orch', 'waves', 'Orch'], ['shop', 'file', 'Shop']]);
  const [orch, shop] = boards;
  assert.deepEqual(orch.files.map((w) => w.slug), ['w1']);
  // A2 was reopened by a message with its PR recorded merged: it has none to poll.
  assert.deepEqual(orch.prs, [{ file: 'w1', id: 'A1', pr: 11, repo: 'o/r', since: '2026-10-20T00:00:00Z' }]);
  assert.deepEqual([orch.reviewers, orch.reviewerLogins], [['Ann', 'Bea'], { ann: 'Ann', cy: 'Cy' }]);
  assert.deepEqual(shop.prs.map((p) => [p.file, p.id, p.pr, p.repo]), [['shop', 'S1', 722, 'o/r'], ['shop', 'S2', 11, 'o/r']]);
  assert.deepEqual(shop.reviewers, []);
  const bare = listBoards({ sites: { bare: { dir: site('bare'), port: 1, cmd: boardCmd('bare') } } });
  assert.deepEqual(bare.map((b) => [b.title, b.files.map((w) => w.slug), b.prs]), [['bare', ['items'], []]]);
  assert.deepEqual(listBoards({}), []);
});

test("an event for a board that is down is appended directly, and one a board took without answering in time is not written twice", async () => {
  const { appendEvent } = await import('./boards.mjs');
  const dir = fs.mkdtempSync(path.join(home, 'append-'));
  const lines = () => eventLog(dir);
  const [downPort] = await freePorts(1);
  const id = await appendEvent({ dir, port: downPort }, 'ping', { title: 'Down' });
  assert.deepEqual(lines().map((e) => [e.id, e.kind, e.data]), [[id, 'ping', { title: 'Down' }]]);
  // Port 1 is one fetch refuses to connect to at all, so it is as unreachable as a refused one.
  await appendEvent({ dir, port: 1 }, 'ping', { title: 'Bad port' });
  assert.deepEqual(lines().map((e) => e.data.title), ['Down', 'Bad port']);
  // A board that reads the request and never answers may well have written the line: the hub can't tell, so it says so.
  // The slow board's taking the request fires the time limit, as if its 30 s were over.
  const limit = new AbortController();
  const slow = http.createServer(() => limit.abort(new DOMException('The operation timed out.', 'TimeoutError')));
  await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(appendEvent({ dir, port: slow.address().port, route: 'slow' }, 'ping', { title: 'Slow' }, { signal: limit.signal }),
      /^Error: \/slow didn't answer within 30 s, so it may already have the ping event$/);
    assert.equal(lines().length, 2);
  } finally { slow.closeAllConnections(); slow.close(); }
  // A board that wrote the line and then failed its answer, or dropped the connection, has the event already: the hub
  // says what the board answered and writes nothing. It asks for no board in the answer, only the event's id.
  const asked = [];
  const failing = http.createServer((req, res) => {
    asked.push(req.url);
    req.resume();
    req.on('end', () => {
      if (asked.length === 1) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'board build failed' })); }
      else if (asked.length === 2) req.socket.destroy();
      else { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'e-taken' })); }
    });
  });
  await new Promise((resolve) => failing.listen(0, '127.0.0.1', resolve));
  try {
    const board = { dir, port: failing.address().port, route: 'failing' };
    await assert.rejects(appendEvent(board, 'ping', { title: 'Failing' }), /^Error: \/failing answered 500 \(board build failed\), so it may already have the ping event$/);
    await assert.rejects(appendEvent(board, 'ping', { title: 'Failing' }), /^Error: \/failing dropped the ping event's request \(.+\), so it may already have it$/);
    assert.equal(await appendEvent(board, 'ping', { title: 'Failing' }), 'e-taken');
    assert.equal(lines().length, 2);
    assert.deepEqual(asked, Array(3).fill('/_claude/events?board=0'));
  } finally { failing.closeAllConnections(); failing.close(); }
});

// docs/adr/2026-12-18-1500-a-board-refuses-an-event-meant-for-another-board.md
test("an event for a board whose port another board's server holds lands in its own log, and the hub names the holder", async (t) => {
  const { appendEvent } = await import('./boards.mjs');
  // A folder named past 255, which a header carries only encoded.
  const dir = fs.mkdtempSync(path.join(home, '山田-'));
  const holderDir = fs.mkdtempSync(path.join(home, 'holder-'));
  const seen = [];
  const holder = http.createServer((req, res) => {
    seen.push(decodeURIComponent(String(req.headers['x-kickflip-board'])));
    req.resume();
    res.writeHead(421, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Other board', board: holderDir }));
  });
  await new Promise((resolve) => holder.listen(0, '127.0.0.1', () => resolve(undefined)));
  const logged = [];
  t.mock.method(console, 'error', (...a) => logged.push(a.join(' ')));
  try {
    const { port } = /** @type {import('node:net').AddressInfo} */ (holder.address());
    const id = await appendEvent({ dir, port, route: 'mine' }, 'ping', { title: 'Mine' });
    // fetch asks again once on a 421, which a board that wrote nothing answers the same.
    assert.deepEqual([...new Set(seen)], [dir]);
    assert.deepEqual(eventLog(dir).map((e) => [e.id, e.kind, e.data]), [[id, 'ping', { title: 'Mine' }]]);
    assert.deepEqual(eventLog(holderDir), []);
    assert.match(logged.join('\n'), new RegExp(`/mine's port ${port} is held by the board at ${holderDir}, so the ping event went to its own log`));
  } finally { holder.closeAllConnections(); holder.close(); }
});

test('linksOf names each hub link that reaches a board and each that does not', () => {
  const orch = listBoards().find((b) => b.route === 'orch');
  const github = { lastCheck: { at: 'T', boards: ['orch'] }, prs: { 'o/r#11': { at: 'T', state: 'OPEN', isDraft: false } } };
  const ok = { github, settings: { nightly: '02:00' }, wakes: {}, listen: 'listening', faults: {} };
  const posted = (links) => write(path.join(orch.dir, 'data', 'pr-slack.json'), { 'o/r#11': { links } });
  posted({ Ann: { ts: '1.1', channel: 'D1' }, Bea: { ts: '1.2', channel: 'D2' } });
  const state = (ctx) => Object.fromEntries(linksOf(orch, ctx).map((l) => [l.link, l.ok]));
  assert.deepEqual(linksOf(orch, ok).map((l) => l.link), ['github', 'events', 'wakes', 'slack']);
  assert.deepEqual(state(ok), { github: true, events: true, wakes: true, slack: true });
  const broken = (ctx) => Object.entries(state({ ...ok, ...ctx })).filter(([, v]) => !v).map(([k]) => k);
  assert.deepEqual(broken({ github: {} }), ['github']);
  assert.deepEqual(broken({ github: { ...github, prs: { 'o/r#11': { ...github.prs['o/r#11'], at: 'older' } } } }), ['github']);
  assert.deepEqual(broken({ github: { ...github, lastCheck: { at: 'T', boards: [] } } }), ['github']);
  assert.deepEqual(broken({ listen: 'deaf' }), ['events']);
  assert.deepEqual(broken({ listen: 'asleep' }), []);
  assert.deepEqual(broken({ wakes: { last: { due: ['08:00'], failed: ['orch'] } } }), ['wakes']);
  const wakesDetail = (ctx) => linksOf(orch, { ...ok, ...ctx }).find((l) => l.link === 'wakes').detail;
  assert.equal(wakesDetail({}), 'Daily at 02:00, the nightly time.');
  assert.equal(wakesDetail({ wakeOn: false }), 'Off: Daily wake is off in Overnight work.');
  assert.deepEqual(broken({ wakeOn: false, wakes: { last: { due: ['08:00'], failed: ['orch'] } } }), []);
  assert.deepEqual(linksOf(orch, { ...ok, fetches: { orch: { at: 'T', ok: true } } }).map((l) => l.link), ['github', 'repo-fetch', 'events', 'wakes', 'slack']);
  assert.deepEqual(broken({ fetches: { orch: { at: 'T', ok: false, error: 'fatal: unable to access origin', hint: 'run git fetch' } } }), ['repo-fetch']);
  posted({ Ann: { ts: '1.1', channel: 'D1' } });
  const slack = linksOf(orch, ok)[3];
  assert.deepEqual([slack.ok, slack.detail], [false, '#11 has no link for Bea.']);
  assert.equal(linksOf(orch, { ...ok, github: { ...github, prs: { 'o/r#11': { at: 'T', state: 'OPEN', isDraft: true } } } })[3].ok, true);
  fs.rmSync(path.join(orch.dir, 'data', 'pr-slack.json'));
});

// [A card adds extra reviewers from the hub's list](../docs/adr/2026-12-18-1245-a-card-adds-extra-reviewers-from-the-hubs-list.md)
test("an unfinished card's extra reviewers join its board's login map, and its PR alone lacks their link", () => {
  write(site('extra', 'board.json'), { items: 'data/items.json' });
  write(site('extra', 'data', 'items.json'), { repo: 'o/r', items: [{ id: 'E1', prs: [{ number: 722 }], extra_reviewers: ['rann', 'rcy'] }, { id: 'E2', prs: [{ number: 11 }] },
    { id: 'E3', lane: 'done', extra_reviewers: ['rbea'] }] });
  const [extra] = listBoards({ sites: { extra: { dir: site('extra'), port: 1, cmd: boardCmd('extra') } } });
  assert.deepEqual([extra.reviewers, extra.reviewerLogins], [[], { ann: 'Ann', cy: 'Cy' }]);
  const open = { at: 'T', state: 'OPEN', isDraft: false };
  const github = { prs: { 'o/r#722': open, 'o/r#11': open }, lastCheck: { at: 'T', boards: ['extra'] } };
  const slack = linksOf(extra, { github, settings: { nightly: '02:00' }, wakes: {}, listen: 'listening', faults: {} }).find((l) => l.link === 'slack');
  assert.deepEqual([slack.ok, slack.detail], [false, '#722 has no link for Ann.']);
});

test('a broken link reads settling until it has stayed broken past its grace period, then broken', () => {
  const orch = listBoards().find((b) => b.route === 'orch');
  const settings = { nightly: '02:00' };
  const now = new Date(2026, 9, 29, 12, 0).getTime();
  const ago = (min) => new Date(now - min * 60_000).toISOString();
  const fetches = { orch: { at: ago(1), ok: false, error: 'remote: Repository not found.', hint: 'run gh auth setup-git' } };
  const faulty = { github: {}, fetches, settings, wakes: {}, listen: 'deaf', topics: {}, now };
  const states = (faults, at = now) => Object.fromEntries(linksOf(orch, { ...faulty, faults, now: at }).filter((l) => !l.ok).map((l) => [l.link, l.state]));
  assert.deepEqual(states({}), { github: 'settling', 'repo-fetch': 'settling', events: 'settling' });
  assert.deepEqual(states({ github: ago(24), 'repo-fetch': ago(24), events: ago(1.9) }), { github: 'settling', 'repo-fetch': 'settling', events: 'settling' });
  assert.deepEqual(states({ github: ago(26), 'repo-fetch': ago(26), events: ago(2.1) }), { github: 'broken', 'repo-fetch': 'broken', events: 'broken' });
  assert.equal(linksOf(orch, { ...faulty, faults: { github: ago(26) } })[0].since, ago(26));
});

test('the hub code hash covers hub.mjs and what it imports through the skill, and nothing else', () => {
  const root = fs.mkdtempSync(path.join(home, 'code-'));
  write(path.join(root, 'hub', 'hub.mjs'), "import fs from 'node:fs';\nimport { a } from './a.mjs';\n");
  write(path.join(root, 'hub', 'a.mjs'), "export { b as a } from '../shared/b.mjs';\n");
  write(path.join(root, 'shared', 'b.mjs'), 'export const b = 1;\n');
  write(path.join(root, 'hub', 'unused.mjs'), 'export const c = 1;\n');
  const first = hubCode(path.join(root, 'hub', 'hub.mjs'));
  assert.deepEqual(first.files, ['hub/a.mjs', 'hub/hub.mjs', 'shared/b.mjs']);
  write(path.join(root, 'hub', 'unused.mjs'), 'export const c = 2;\n');
  assert.equal(hubCode(path.join(root, 'hub', 'hub.mjs')).hash, first.hash);
  write(path.join(root, 'shared', 'b.mjs'), 'export const b = 2;\n');
  assert.notEqual(hubCode(path.join(root, 'hub', 'hub.mjs')).hash, first.hash);
  assert.ok(['hub/boards.mjs', 'hub/github.mjs', 'hub/push.mjs', 'hub/schedule.mjs'].every((f) => hubCode().files.includes(f)));
});

test("a board server's code hash covers its board/server.mjs entry, found in its cmd from its folder, and what it imports", () => {
  const root = fs.mkdtempSync(path.join(home, 'board-code-'));
  write(path.join(root, 'board', 'server.mjs'), "import './store.mjs';\n");
  write(path.join(root, 'board', 'store.mjs'), "export { b } from '../shared/b.mjs';\n");
  write(path.join(root, 'shared', 'b.mjs'), 'export const b = 1;\n');
  const absolute = { dir: root, cmd: [process.execPath, path.join(root, 'board', 'server.mjs'), root] };
  const relative = { dir: root, cmd: ['node', 'board/server.mjs', '.'] };
  const first = boardCode(absolute);
  assert.equal(boardCode(relative), first);
  write(path.join(root, 'shared', 'b.mjs'), 'export const b = 2;\n');
  assert.notEqual(boardCode(absolute), first);
});

test("oldestUnheard finds the oldest line past the owner's watcher cursor, or past when the session took the site without one", () => {
  const dir = fs.mkdtempSync(path.join(home, 'unheard-'));
  const board = { dir, owner: { session: 's1', since: '2026-10-24T10:00:00Z' }, watch: ['data/events.jsonl'], filter: null };
  const line = (id, ts, kind = 'ask') => JSON.stringify({ id, ts, kind });
  write(path.join(dir, 'data', 'events.jsonl'), [line('a', '2026-10-24T09:00:00Z'), line('b', '2026-10-24T11:00:00Z'), line('c', '2026-10-24T12:00:00Z', 'rules')].join('\n') + '\n');
  assert.equal(oldestUnheard(board), '2026-10-24T11:00:00Z');
  write(path.join(dir, 'data', '.watch-cursor-s1.json'), { 'data/events.jsonl': 2 });
  assert.equal(oldestUnheard(board), '2026-10-24T12:00:00Z');
  assert.equal(oldestUnheard({ ...board, filter: '"kind":"ask"' }), null);
  write(path.join(dir, 'data', '.watch-cursor-s1.json'), { 'data/events.jsonl': 3 });
  assert.equal(oldestUnheard(board), null);
  assert.equal(oldestUnheard({ ...board, owner: null }), null);
});

let device, orchWatcher, orchSession;
// The file's one hub serves every test; after() closes it.
const hubClosers = [];
const poll = async () => (await fetch(`${base}/_hub/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
const api = async (route) => (await fetch(`${base}/${route}/api/board`)).json();
const linkState = (links) => Object.fromEntries(links.map((l) => [l.link, l.ok]));
const pushes = () => device.received.map(({ title, url, tag }) => ({ title, url, tag }));
const cli = (script, args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, HOME: home, KICKFLIP_HUB_PORT: String(port) } });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});

before(async () => {
  fakeGh(home);
  writeUser(home, { login: 'owner' });
  device = await startFakeDevice();
  write(claude('kickflip', 'push', 'subs.json'), [device.subscription]);
  write(claude('kickflip', 'settings.json'), { nightly: '00:00', notifications: { on: true, weekends_off: false } });
  writePR(home, 11, prView());
  writePR(home, 722, prView());
  write(path.join(home, 'bin', 'git'), `#!/bin/sh
for a in "$@"; do
  if [ "$a" = fetch ]; then
    [ -e "$HOME/git-fetch-fails" ] || exit 0
    echo 'remote: Repository not found.' >&2
    echo "fatal: repository 'https://github.com/o/r.git/' not found" >&2
    exit 128
  fi
done
exit 1
`);
  write(path.join(home, 'bin', 'codex'), '#!/bin/sh\nexit 1\n');
  for (const bin of ['gh', 'git', 'codex']) fs.chmodSync(path.join(home, 'bin', bin), 0o755);
  // Past DEAF_AFTER, so a board not listening is pushed, but short of ORCHESTRATOR_PUSH_AFTER, so the New task's intake wait isn't.
  for (const route of ['orch', 'shop']) write(site(route, 'data', 'events.jsonl'), JSON.stringify({ id: `e-${route}`, ts: ago(20), kind: 'ask', data: {} }) + '\n');
  write(site('shop', 'data', '.watch-cursor-s-shop.json'), { 'data/events.jsonl': 0 });
  orchWatcher = sleeper();
  orchSession = liveSession('s-orch');
  write(site('orch', 'data', 'watcher.json'), { pid: orchWatcher.pid, since: ago(1) });

  // killAfter 0: the last test's close() kills a site that ignores SIGTERM at once rather than after the 5 s grace.
  hub = await inProcessHub({ after: (close) => hubClosers.push(close) }, { now: () => Date.now() + clock.ahead, killAfter: 0 });
  ({ port, base } = hub);
  process.env.KICKFLIP_HUB_PORT = String(port);
  await serving('orch', 'shop');
});

// close() returns once every site the hub started has exited; the fixture removes the home as the process exits.
after(async () => {
  orchWatcher?.kill();
  orchSession?.kill();
  for (const close of hubClosers) await close();
  await device?.close();
  await new Promise((resolve) => upServer.close(resolve));
});

test('hub writes refuse cross-site requests before handling forms, JSON or deletes', async () => {
  const settings = claude('kickflip', 'settings.json');
  const before = fs.readFileSync(settings, 'utf8');
  // Each guard once here; hub/cross-site.test.mjs checks every header case.
  for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://other.example' }]) {
    const r = await fetch(`${base}/_hub/settings/codex`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: 'value=auto',
    });
    assert.equal(r.status, 403, JSON.stringify(headers));
    assert.match(r.headers.get('content-type'), /^text\/plain/);
    assert.equal(fs.readFileSync(settings, 'utf8'), before);
  }
  for (const p of ['/_hub/settings/rules', '/_hub/prompts', '/_hub/prompts/missing/answer', '/_hub/poll', '/_hub/push/subscribe', '/_hub/push/unsubscribe']) {
    const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{' });
    assert.equal(r.status, 403, p);
    assert.match(r.headers.get('content-type'), /^text\/plain/);
  }
  assert.equal((await fetch(`${base}/_hub/new-board/missing`, { method: 'DELETE', headers: { origin: 'https://other.example' } })).status, 403);
  assert.equal((await fetch(`${base}/_hub/api/settings`, { headers: { origin: 'https://other.example' } })).status, 200);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);
});

test('closing a board through the hub requires JSON, same-origin access and its exact name, retains its folder and stops its server after answering, and a delete then removes it', async () => {
  const file = claude('kickflip', 'manifest.json');
  const original = read(file);
  const route = 'close-me';
  const dir = site(route);
  write(site(route, 'board.json'), { title: 'Close Me', items: 'data/items.json', slug: route });
  write(site(route, 'data', 'items.json'), { repo: 'o/r', items: [{ id: 'C1', prs: [{ number: 99 }] }] });
  write(site(route, 'data', 'agents', 'C1.json'), { label: 'Builder', started: new Date().toISOString() });
  const entry = { dir, port: closePort, cmd: boardCmd(route), owner: { session: 's-close', repo: home } };
  await writeManifestFile({ ...original, sites: { ...original.sites, [route]: entry } });
  const headers = { 'content-type': 'application/json', origin: base, 'sec-fetch-site': 'same-origin' };
  const post = (path, body, h = headers) => fetch(base + path, { method: 'POST', headers: h, body: JSON.stringify(body) });
  try {
    await serving(route);
    assert.equal((await fetch(`${base}/${route}/_claude/health`)).ok, true);
    const pid = Number(fs.readFileSync(claude('kickflip', 'run', `${route}.pid`), 'utf8'));
    const body = { route, name: 'Close Me' };
    const before = read(file);
    for (const h of [{ ...headers, origin: 'https://other.example' }, { ...headers, 'sec-fetch-site': 'cross-site' }, { 'content-type': 'text/plain' }]) {
      assert.equal((await post('/_hub/close-board', body, h)).status, 403);
      assert.equal((await post('/_hub/reopen-board', { route }, h)).status, 403);
      assert.equal((await post('/_hub/delete-board', { route }, h)).status, 403);
      assert.deepEqual(read(file), before);
    }
    assert.equal((await post('/_hub/close-board', { route, name: 'close me' })).status, 400);
    const preview = await (await fetch(`${base}/_hub/close-board/${route}`)).json();
    assert.deepEqual([preview.title, preview.prs[0].pr, preview.builders.length], ['Close Me', 99, 1]);
    const response = await post('/_hub/close-board', body);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { route, filesKept: dir, buildersClosed: 1, kept: [], next: '/_hub/' });
    assert.equal(read(file).sites[route], undefined);
    assert.deepEqual(read(file).closed[route].site, entry);
    const settings = await (await fetch(`${base}/_hub/api/settings`)).json();
    assert.equal(settings.closed.find((b) => b.route === route).title, 'Close Me');
    const sidebar = await (await fetch(`${base}/_hub/sidebar.json`)).json();
    assert.equal(sidebar.sites.some((b) => b.route === route), false);
    // The next pass finds the route gone from the manifest and stops its server.
    await hub.reconcile();
    await hub.logged(new RegExp(`^${route} exited`));
    assert.equal(fs.existsSync(claude('kickflip', 'run', `${route}.pid`)), false);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert.ok(fs.existsSync(site(route, 'data', 'items.json')));
    // Reopen starts no session: the hub's start flow starts one once a wait needs it.
    const reopened = await post('/_hub/reopen-board', { route });
    assert.equal(reopened.status, 200);
    assert.deepEqual(await reopened.json(), { route, session: 's-close' });
    assert.deepEqual(read(file).sites[route], entry);
    assert.equal(read(file).closed?.[route], undefined);
    assert.equal((await post('/_hub/close-board', body)).status, 200);
    assert.deepEqual(read(file).closed[route].site, entry);
    const deleted = await post('/_hub/delete-board', { route });
    assert.equal(deleted.status, 200);
    assert.equal(read(file).closed?.[route], undefined);
    assert.equal(fs.existsSync(dir), false);
    assert.equal((await post('/_hub/delete-board', { route })).status, 404);
  } finally { await writeManifestFile(original); }
});

// docs/adr/2026-11-13-0026-the-busy-hub-row-opens-whats-loading-the-host.md
test("the hub serves what's loading this Mac, and its Stop takes JSON and refuses a process that doesn't look orphaned", async () => {
  const data = await (await fetch(`${base}/_hub/machine.json`)).json();
  assert.equal(data.cores, os.cpus().length);
  assert.equal(typeof data.load, 'number');
  assert.ok(Array.isArray(data.samples));
  assert.ok(data.groups === null || Array.isArray(data.groups));
  const stop = (body, headers = { 'content-type': 'application/json' }) => fetch(`${base}/_hub/machine/stop`, { method: 'POST', headers, body: JSON.stringify(body) });
  const child = sleeper();
  try {
    assert.equal((await stop({ pid: child.pid }, { 'content-type': 'text/plain' })).status, 403);
    const refused = await stop({ pid: child.pid });
    assert.ok([409, 503].includes(refused.status), String(refused.status));
    assert.equal(child.exitCode, null, 'the process still runs');
  } finally { child.kill(); }
});

test('the proxy preserves browser origin, fetch metadata and the external host for board writes', async () => {
  const post = (headers) => new Promise((resolve, reject) => {
    const req = http.request(`${base}/orch/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: signedInCookie, ...headers } }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    });
    req.on('error', reject);
    req.end(JSON.stringify({ kind: 'proxy-guard' }));
  });
  // A status other than the one expected says who answered: the hub's own 404 reads "No site at /orch", and the
  // process listening on orch's port names a server that isn't orch's, such as another suite's that took the port.
  const expect = async (status, headers) => {
    const r = await post(headers);
    if (r.status === status) return;
    let listener;
    try {
      const pid = execFileSync('lsof', ['-nP', `-iTCP:${orchPort}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).trim().split('\n')[0];
      listener = `pid ${pid}: ${execFileSync('/bin/ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' }).trim()}`;
    } catch (e) { listener = `unknown (${e.message.split('\n')[0]})`; }
    assert.fail(`${JSON.stringify(headers)}: ${r.status}, not ${status}, ${r.type}: ${r.body.slice(0, 200)}\non orch's port ${orchPort}, ${listener}`);
  };
  const host = 'mac.ts.net';
  // The tailnet is on and this Mac's tailnet node is named host, so the gate admits that Host and no other.
  const settings = path.join(web, 'settings.json');
  const settingsBefore = fs.existsSync(settings) ? fs.readFileSync(settings, 'utf8') : null;
  write(settings, { ...(settingsBefore && JSON.parse(settingsBefore)), tailnet: true });
  tailnet.setNode({ login: 'owner@github', addresses: ['100.81.98.101'], name: host });
  try {
  for (const headers of [
    { host, origin: `https://${host}` },
    { 'x-forwarded-host': host, origin: `https://${host}` },
    { host, origin: `https://${host}`, 'sec-fetch-site': 'same-origin' },
    {},
  ]) await expect(200, headers);
  const before = events('orch', 'proxy-guard').length;
  for (const headers of [
    { host, origin: 'https://other.example' },
    { 'x-forwarded-host': host, origin: base },
    { host, origin: `https://${host}`, 'sec-fetch-site': 'same-site' },
  ]) await expect(403, headers);
  assert.equal(events('orch', 'proxy-guard').length, before);
  } finally {
    tailnet.setNode(undefined);
    if (settingsBefore === null) fs.rmSync(settings, { force: true }); else write(settings, settingsBefore);
  }
});

test('one check polls each open PR on either board once, writes both checked.json, and pushes once for the board not listening', async () => {
  const r = await poll();
  assert.deepEqual([r.watched, r.failed, r.changes], [2, [], []]);
  assert.deepEqual([...r.checked].sort(), ['orch', 'shop']);
  assert.deepEqual(queried(home).map((prs) => prs.sort()), [[], ['o/r#11', 'o/r#722']]);
  const state = read(claude('kickflip', 'github-state.json'));
  assert.deepEqual([state.prs['o/r#11'].at, state.prs['o/r#722'].at], [r.at, r.at]);
  assert.deepEqual([...state.lastCheck.boards].sort(), ['orch', 'shop']);
  for (const route of ['orch', 'shop']) assert.equal(read(site(route, 'data', 'checked.json')).every, 5);
  assert.deepEqual(r.deaf.pushed, ['shop']);
  assert.deepEqual(pushes(), [{ title: "Shop isn't listening", url: '/shop/', tag: 'deaf-shop' }]);
});

test("a GitHub change goes to every board showing that PR, and pushes alone never wake sessions to build", async () => {
  writePR(home, 11, prView({ reviewDecision: 'APPROVED' }));
  writePR(home, 722, prView({ failing: ['build'] }));
  const r = await poll();
  assert.deepEqual(r.changes.map((c) => [c.pr, c.changes]).sort(), [[11, ['review']], [722, ['ci']]]);
  assert.deepEqual(events('orch', 'github-change').map((e) => e.data.prs), [[{ file: 'w1', id: 'A1', pr: 11, repo: 'o/r', changes: ['review'] }]]);
  assert.deepEqual(events('shop', 'github-change').map((e) => e.data.prs), [[
    { file: 'shop', id: 'S1', pr: 722, repo: 'o/r', changes: ['ci'] }, { file: 'shop', id: 'S2', pr: 11, repo: 'o/r', changes: ['review'] },
  ]]);
  assert.deepEqual(r.deaf.pushed, [], 'one push per outage');
  assert.equal(device.received.length, 1);

  write(site('shop', 'data', 'items.json'), { repo: 'o/r', items: [{ id: 'S1', prs: [{ number: 722 }] }, { id: 'S2', prs: [{ number: 11 }], install: { url: 'itms-services://x', sha: 'ABC' } }] });
  writePR(home, 11, prView({ reviewDecision: 'APPROVED', head: 'def', pending: 2 }));
  writePR(home, 722, prView({ failing: ['build'], head: 'fed', pending: 2 }));
  const pushed = await poll();
  assert.deepEqual(pushed.changes, []);
  assert.equal(events('orch', 'github-change').length, 1);
  assert.equal(events('shop', 'github-change').length, 1);
  assert.equal(read(claude('kickflip', 'github-state.json')).prs['o/r#722'].head, 'fed');
  assert.deepEqual((await poll()).changes, [], 'a quiet poll does not repeat the head event');

  write(site('shop', 'data', 'items.json'), { repo: 'o/r', items: [{ id: 'S1', prs: [{ number: 722 }] },
    { id: 'S2', prs: [{ number: 11 }], install: { url: 'itms-services://x', sha: 'new' } }, { id: 'S3', prs: [{ number: 11 }] },
    { id: 'S4', prs: [{ number: 11 }], install: { url: 'https://m/app.apk' } },
  ] });
  writePR(home, 11, prView({ reviewDecision: 'APPROVED', head: 'new', pending: 2 }));
  await poll();
  assert.equal(events('shop', 'github-change').length, 1);
});

test('a device that lost its subscription is dropped from the hub, and Integrations counts the devices left', async () => {
  const subs = claude('kickflip', 'push', 'subs.json');
  const before = read(subs);
  const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const notifications = async () => (await (await fetch(`${base}/_hub/api/hub`)).json()).integrations.find((i) => i.id === 'notifications').detail;
  const { count, id } = await post('/_hub/push/subscribe', { endpoint: 'https://push.example/gone', keys: { p256dh: 'p', auth: 'a' } });
  assert.equal(count, 2);
  assert.equal(await notifications(), 'Pushes on · 2 devices');
  const listed = (await (await fetch(`${base}/_hub/api/hub`)).json()).integrations.find((i) => i.id === 'notifications').devices;
  assert.ok(listed.some((d) => d.id === id));
  assert.ok(!JSON.stringify(listed).includes('push.example'));
  assert.deepEqual(await post('/_hub/push/forget', { id }), { count: 1 });
  assert.deepEqual(await post('/_hub/push/forget', { id }), { count: 1 });
  assert.deepEqual(read(subs), before);
  await post('/_hub/push/subscribe', { endpoint: 'https://push.example/gone', keys: { p256dh: 'p', auth: 'a' } });
  assert.deepEqual(await post('/_hub/push/unsubscribe', { endpoint: 'https://push.example/gone' }), { count: 1 });
  assert.deepEqual(await post('/_hub/push/unsubscribe', { endpoint: 'https://push.example/gone' }), { count: 1 });
  assert.deepEqual(read(subs), before);
  assert.equal(await notifications(), 'Pushes on · 1 device');
});

test('a hub rules save reaches both boards', async () => {
  const r = await (await fetch(`${base}/_hub/settings/rules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rules: [{ text: 'Be brief' }], base: [] }) })).json();
  assert.deepEqual(r.events.map((e) => e.route).sort(), ['orch', 'shop']);
  for (const route of ['orch', 'shop']) assert.deepEqual(events(route, 'rules').map((e) => e.data.added), [['Be brief']]);
});

test("each board serves its hub links, and the slack link passes once every reviewer has the PR's link", async () => {
  const orch = await api('orch');
  assert.deepEqual(linkState(orch.links), { github: true, events: true, wakes: true, slack: false });
  assert.equal(orch.links[3].state, 'settling');
  assert.match(orch.links[3].detail, /#11 has no link for Ann, Bea/);
  assert.equal(orch.setup, null);
  const shop = await api('shop');
  assert.deepEqual(linkState(shop.links), { github: true, events: false, wakes: true, slack: true });
  const sub = Object.fromEntries((await (await fetch(`${base}/_hub/sidebar.json`)).json()).sites.map((x) => [x.route, x.sub]));
  assert.deepEqual(sub.shop.status, { shape: 'dot', colour: 'red', word: 'not listening' });
  assert.notEqual(sub.orch?.status?.word, 'not listening');
  write(site('orch', 'data', 'pr-slack.json'), { 'o/r#11': { links: { Ann: { ts: '1.1', channel: 'D1' }, Bea: { ts: '1.2', channel: 'D2' } } } });
  assert.equal(linkState((await api('orch')).links).slack, true);
});

test("sidebar and Hub page serve usage, the shell keeps it inside Hub, and Codex share is Off until Codex is logged in, then Auto or the choice made earlier", async () => {
  const settingsFile = claude('kickflip', 'settings.json');
  const settings = read(settingsFile);
  const usageFile = claude('kickflip', 'usage.json');
  const codexDir = path.join(home, '.codex');
  const now = Date.now();
  const at = new Date(now).toISOString();
  const resets = new Date(now + 3600_000).toISOString();
  const get = async (url) => (await fetch(base + url)).json();
  const codex = async () => {
    const [sidebar, hub] = [await get('/_hub/sidebar.json'), await get('/_hub/api/hub')];
    assert.deepEqual(hub.usage, sidebar.usage);
    return [sidebar.usage.codex, hub.codex.usable, hub.codex.tag, hub.codex.share];
  };
  const NO_READING = { at: null, five_hour: null, seven_day: null };
  try {
    assert.deepEqual((await get('/_hub/sidebar.json')).usage, { claude: null, codex: null });
    assert.deepEqual(await codex(), [null, false, 'not logged in', 'off']);
    write(usageFile, { claude: { at, five_hour: { used_percentage: 42, resets_at: resets } } });
    const expected = { claude: { at, five_hour: { used_percentage: 42, resets_at: resets, state: 'live', tone: 'ok' }, seven_day: null }, codex: null };
    assert.deepEqual((await get('/_hub/sidebar.json')).usage, expected);
    assert.deepEqual((await get('/_hub/api/hub')).usage, expected);
    const shell = await (await fetch(base + '/_hub/')).text();
    assert.match(shell, /<a class="sb-row on sb-hub-usage" href="\/_hub\/"[^>]*>[^]*?<span class="sb-usage">[^]*?Claude[^]*?42%[^]*?<\/a>/);
    write(path.join(codexDir, 'auth.json'), {});
    assert.deepEqual(await codex(), [NO_READING, true, null, 'auto']);
    write(settingsFile, { ...settings, codexShare: 'off' });
    assert.deepEqual(await codex(), [null, true, null, 'off']);
    write(settingsFile, { ...settings, codexShare: 'always' });
    assert.deepEqual(await codex(), [NO_READING, true, null, 'always']);
    fs.unlinkSync(path.join(codexDir, 'auth.json'));
    assert.deepEqual(await codex(), [null, false, 'not logged in', 'off']);
    write(path.join(codexDir, 'auth.json'), {});
    assert.deepEqual(await codex(), [NO_READING, true, null, 'always']);
  } finally {
    write(settingsFile, settings);
    fs.rmSync(usageFile, { force: true });
    fs.rmSync(codexDir, { recursive: true, force: true });
  }
});

test('while the hub runs older code than its files, it reads healthy and the Restart hub button is the only sign', async () => {
  const running = read(hubCodeFile());
  assert.equal(running.hash, hubCode().hash);
  const sidebar = async () => (await fetch(`${base}/_hub/sidebar.json`)).json();
  const page = async () => (await fetch(`${base}/_hub/api/hub`)).json();
  const before = (await sidebar()).hub;
  write(hubCodeFile(), { ...running, hash: 'older' });
  try {
    for (const route of ['orch', 'shop']) {
      assert.equal((await api(route)).links.some((l) => l.link === 'hub'), false);    }
    const side = await sidebar();
    assert.equal('newHub' in side, false);
    assert.equal((await page()).hub.restart, true);
    assert.deepEqual(side.hub, before);
    assert.ok(side.sites.every((s) => !/older code|restart/i.test(JSON.stringify(s.sub))));
    const hub = await page();
    assert.equal(hub.hub.detail, side.hub.detail);
    assert.ok(hub.groups.flatMap((g) => g.sites).every((x) => x.lines.every((l) => l.link !== 'hub')));
  } finally { write(hubCodeFile(), running); }
  assert.equal((await page()).hub.restart, false);
});

test("a board whose repo fetch fails gets a Repo fetch link that settles, reads degraded on Health and shows on the watcher after its grace, and clears on the next fetch", async () => {
  const manifestFile = claude('kickflip', 'manifest.json');
  const manifest = read(manifestFile);
  const faultsFile = claude('kickflip', 'link-faults.json');
  const failing = path.join(home, 'git-fetch-fails');
  const cursor = site('shop', 'data', '.watch-cursor-s-shop.json');
  const watcherFile = site('shop', 'data', 'watcher.json');
  const kept = [cursor, watcherFile].map((f) => [f, fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null]);
  const repo = path.join(home, 'shop-repo');
  fs.mkdirSync(repo, { recursive: true });
  const detail = "remote: Repository not found. git's github.com login can't see o/r; run gh auth setup-git.";
  const repoFetch = async () => { try { return (await api('shop')).links.find((l) => l.link === 'repo-fetch'); } catch { return undefined; } };
  const hubPage = async () => (await fetch(`${base}/_hub/api/hub`)).json();
  const shopLines = async () => (await hubPage()).groups.flatMap((g) => g.sites).find((s) => s.route === 'shop').lines;
  write(failing, '');
  await writeManifestFile({ ...manifest, sites: { ...manifest.sites, shop: { ...manifest.sites.shop, github: 'o/r', owner: { ...manifest.sites.shop.owner, repo } } } });
  try {
    await poll();
    const settling = await repoFetch();
    assert.deepEqual([settling.ok, settling.state, settling.detail], [false, 'settling', detail]);
    write(faultsFile, { ...read(faultsFile), shop: { ...read(faultsFile).shop, 'repo-fetch': ago(200) } });
    assert.equal((await repoFetch()).state, 'broken');
    // Health builds a board's links again once its copy is NEEDS_TTL (20 s) old.
    clock.ahead += 20_000;
    assert.ok((await shopLines()).some((l) => l.link === 'repo-fetch' && l.detail === detail), 'Health lists the broken fetch');
    const health = (await (await fetch(`${base}/_hub/sidebar.json`)).json()).hub;
    assert.notEqual(health.word, 'healthy');
    assert.match(health.detail, /^\d+ of \d+ sites up · \d+ links? failing/);
    write(cursor, { 'data/events.jsonl': 0 });
    // The watcher runs in this process on a sleep that returns at once, its session alive, so it wakes on its first pass.
    const { watch } = await import('../bin/wait-events.mjs');
    const watched = [];
    assert.equal(await watch({ route: 'shop', session: 's-shop', sleep: async () => {}, sessionGone: () => null, log: (line) => watched.push(line), pid: 900001 }), 0);
    assert.ok(watched.includes(`link repo-fetch ${detail}: fix it now if it is yours (a missing reviewer link, a stopped watcher), else tell the owner`), watched.join('\n'));
    fs.rmSync(failing);
    await poll();
    const cleared = await repoFetch();
    assert.deepEqual([cleared.ok, cleared.state], [true, 'ok'], 'the next good fetch clears the link');
    assert.equal(read(faultsFile).shop?.['repo-fetch'], undefined);
    clock.ahead += 20_000;
    assert.ok((await shopLines()).every((l) => l.link !== 'repo-fetch'), 'Health drops the fetch line');
  } finally {
    fs.rmSync(failing, { force: true });
    await writeManifestFile(manifest);
    for (const [f, text] of kept) { if (text === null) fs.rmSync(f, { force: true }); else write(f, text); }
  }
});

test("the daily wake reaches both boards", async () => {
  // The hub's tick sends the wake as this does.
  const { sendWakes } = await import('./github.mjs');
  await sendWakes({ settings: read(claude('kickflip', 'settings.json')), manifest: read(claude('kickflip', 'manifest.json')) });
  for (const route of ['orch', 'shop']) assert.deepEqual(events(route, 'check-github').map((e) => e.data), [{ reason: 'morning' }]);
  assert.deepEqual([...read(claude('kickflip', 'wake-state.json')).last.routes].sort(), ['orch', 'shop']);
});

test('listening again ends the outage, a watcher whose session is not running does not, and the next one pushes again', async () => {
  const w = sleeper();
  write(site('shop', 'data', 'watcher.json'), { pid: w.pid, since: ago(0) });
  try {
    assert.deepEqual((await poll()).deaf.pushed, []);
    assert.ok(read(claude('kickflip', 'deaf-state.json')).shop);
    const s = liveSession('s-shop');
    try {
      // While ps gives the hub no answer (a null running), which sessions run is unknown, and the outage stays until a
      // check can tell.
      assert.deepEqual((await checkListening({ manifest: read(claude('kickflip', 'manifest.json')), running: null })).pushed, []);
      assert.ok(read(claude('kickflip', 'deaf-state.json')).shop, 'a check ps gave no answer for keeps the outage');
      assert.deepEqual((await poll()).deaf.pushed, []);
    } finally { s.kill(); }
  } finally { w.kill(); }
  assert.deepEqual(read(claude('kickflip', 'deaf-state.json')), {});
  write(site('shop', 'data', 'watcher.json'), { pid: w.pid, since: ago(20), exited_at: ago(10) });
  assert.deepEqual((await poll()).deaf.pushed, ['shop']);
  assert.equal(device.received.filter((p) => p.tag === 'deaf-shop').length, 2);
});

test("the sidebar reads a board's listening fresh: a watcher starting or exiting shows on the very next read, with its events link", async () => {
  const sub = async () => (await (await fetch(`${base}/_hub/sidebar.json`)).json()).sites.find((x) => x.route === 'shop').sub?.status?.word ?? '';
  const watcherFile = site('shop', 'data', 'watcher.json');
  const kept = fs.existsSync(watcherFile) ? fs.readFileSync(watcherFile, 'utf8') : null;
  const w = sleeper();
  const s = liveSession('s-shop');
  try {
    write(watcherFile, { pid: w.pid, since: ago(20), exited_at: ago(10) });
    assert.match(await sub(), /not listening/);
    write(watcherFile, { pid: w.pid, since: ago(0) });
    assert.doesNotMatch(await sub(), /not listening/);
    assert.equal(linkState((await api('shop')).links).events, true);
    write(watcherFile, { pid: w.pid, since: ago(20), exited_at: ago(10) });
    assert.match(await sub(), /not listening/);
  } finally {
    w.kill();
    s.kill();
    if (kept === null) fs.rmSync(watcherFile, { force: true }); else write(watcherFile, kept);
  }
});

// docs/adr/2026-11-14-1400-a-busy-session-reads-as-listening-after-its-watcher-exits.md
test("a board whose watcher exited reads listening while its session is busy since the exit, for at most 20 minutes, and not listening once idle past 2 minutes", async () => {
  const w = sleeper();
  const s = liveSession('s-shop');
  const watcherFile = site('shop', 'data', 'watcher.json');
  const kept = fs.existsSync(watcherFile) ? fs.readFileSync(watcherFile, 'utf8') : null;
  try {
    const board = listBoards(read(claude('kickflip', 'manifest.json'))).find((b) => b.route === 'shop');
    const NOW = Date.parse('2026-11-14T12:00:00Z');
    const minutesBefore = (min) => NOW - min * 60_000;
    const state = (exitedMin, record) => {
      write(watcherFile, { pid: w.pid, since: new Date(minutesBefore(60)).toISOString(), exited_at: new Date(minutesBefore(exitedMin)).toISOString() });
      return listenState(board, { now: NOW, wakes: {}, records: () => (record ? [{ sessionId: 's-shop', ...record }] : []) });
    };
    const busy = (sinceMin) => ({ status: 'busy', statusUpdatedAt: minutesBefore(sinceMin) });
    const idle = { status: 'idle', statusUpdatedAt: NOW };
    assert.equal(state(5, busy(4)), 'listening', 'busy since after the exit');
    assert.equal(state(5, idle), 'deaf', 'idle after 2 minutes');
    assert.equal(state(1, idle), 'listening', 'idle within the 2-minute grace');
    assert.equal(state(21, busy(20)), 'deaf', 'busy, but past 20 minutes');
    assert.equal(state(19, busy(18)), 'listening');
    assert.equal(state(5, busy(6)), 'deaf', 'a busy record older than the exit gives no credit');
    assert.equal(state(5, null), 'deaf', 'no record');
  } finally {
    w.kill();
    s.kill();
    if (kept === null) fs.rmSync(watcherFile, { force: true }); else write(watcherFile, kept);
  }
});

test('a board whose stopped session the hub can start is asleep, then starting once the hub started it, and pushes nothing; one it cannot wake is deaf and pushes once', async () => {
  write(site('nap', 'board.json'), { title: 'Nap', items: 'data/items.json' });
  write(site('nap', 'data', 'events.jsonl'), JSON.stringify({ id: 'e-nap', ts: ago(30), kind: 'ask', data: {} }) + '\n');
  const owner = { session: 's-nap', since: NOW_SINCE, repo: home };
  const manifest = (o = owner) => ({ sites: { nap: { dir: site('nap'), port: napPort, cmd: boardCmd('nap'), watch: ['data/events.jsonl'], owner: o } } });
  const [nap] = listBoards(manifest());
  const napPushes = () => pushes().filter((p) => p.tag === 'deaf-nap');
  // The sessions running, as live.mjs liveSessions reads them: none, or s-nap's.
  const none = new Map();
  const napRuns = new Map([['s-nap', { sessionId: 's-nap', cwd: home }]]);
  assert.equal(listenState(nap, { running: none, wakes: {} }), 'asleep');
  assert.deepEqual((await checkListening({ manifest: manifest(), running: none, wakes: {} })).pushed, []);
  assert.equal(listenState(listBoards(manifest({ ...owner, repo: undefined }))[0], { running: none, wakes: {} }), 'deaf');
  assert.equal(listenState(listBoards(manifest({ repo: home }))[0], { running: none, wakes: {} }), 'asleep', 'a folder with no session yet waits on the start flow');
  const resumed = { nap: { down_since: ago(1), started_at: ago(1) } };
  // docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md: a running session on a board that
  // never had a watcher is its orchestrator booting, through the hub's restart of it too, and pushes nothing.
  assert.equal(listenState(nap, { running: napRuns, wakes: {} }), 'starting');
  assert.equal(listenState(nap, { running: napRuns, wakes: resumed }), 'starting');
  assert.deepEqual((await checkListening({ manifest: manifest(), running: napRuns, wakes: {} })).pushed, []);
  assert.equal(linksOf(nap, { faults: {}, listen: 'starting' }).find((l) => l.link === 'events').ok, true, 'its events reach the orchestrator once it joins');
  write(site('nap', 'data', 'watcher.json'), { pid: 1, exited_at: ago(60) });
  assert.equal(listenState(nap, { running: napRuns, wakes: {} }), 'deaf');
  assert.equal(listenState(nap, { running: napRuns, wakes: resumed }), 'starting');
  assert.equal(listenState(nap, { running: none, wakes: resumed }), 'starting');
  // The resume records are passed in rather than written to resume-state.json, which the hub's session check rewrites
  // for the boards in its manifest, nap not among them.
  const heard = (wakes) => linksOf(nap, { faults: {}, listen: listenState(nap, { running: none, wakes }) }).find((l) => l.link === 'events').ok;
  assert.deepEqual([heard(resumed), (await checkListening({ manifest: manifest(), running: none, wakes: resumed })).pushed], [true, []]);
  assert.equal(listenState(nap, { running: none, wakes: { nap: { ...resumed.nap, pushed_at: ago(0) } } }), 'deaf');
  assert.deepEqual((await checkListening({ manifest: manifest(), running: napRuns, wakes: { nap: { ...resumed.nap, restarted: true, pushed_at: ago(0) } } })).pushed, [],
    'an outage whose restart already pushed that it failed pushes nothing more');
  const failed = { nap: { down_since: ago(1), started_at: ago(1), error: 'claude --resume failed' } };
  assert.equal(listenState(nap, { running: none, wakes: failed }), 'deaf');
  assert.equal(heard(failed), false);
  assert.deepEqual((await checkListening({ manifest: manifest(), running: none, wakes: failed })).pushed, ['nap']);
  assert.deepEqual(napPushes(), [{ title: "Nap isn't listening", url: '/nap/', tag: 'deaf-nap' }]);
  assert.equal(linksOf(nap, { faults: {}, listen: listenState(nap, { running: none }) }).find((l) => l.link === 'events').ok, true);
});

test("the handshake sends a ping without a push; the board shows its checklist until the session's watcher answers the ping", async () => {
  const before = device.received.length;
  const r = await cli(path.join(SKILL, 'bin', 'kickflip.mjs'), ['handshake', 'shop']);
  assert.equal(r.status, 0, r.stderr);
  const { ping } = JSON.parse(r.stdout);
  assert.deepEqual(events('shop', 'ping').map((e) => [e.id, e.data.title]), [[ping, 'Shop']]);
  // The hub's clock may push at any moment, so only a push the ping could cause counts: the one for an event waiting
  // on Shop (checkListening), or one naming the ping.
  const forPing = (p) => p.tag === 'deaf-shop' || JSON.stringify(p).includes(ping);
  assert.deepEqual(device.received.slice(before).filter(forPing), []);
  // It does match the push the hub sent for the event waiting on Shop as this file began.
  assert.ok(device.received.slice(0, before).some(forPing));
  assert.deepEqual((await api('shop')).setup, { events: false, github: true });
  const { ackPing } = await import('../board/store.mjs');
  await assert.rejects(ackPing(site('shop'), 'e-shop'), /no ping event "e-shop"/);
  await ackPing(site('shop'), ping);
  assert.equal((await api('shop')).setup, null);
  assert.ok(read(site('shop', 'data', 'handshake.json')).done_at);
  assert.equal((await cli(path.join(SKILL, 'bin', 'kickflip.mjs'), ['handshake', 'plain'])).status, 2);
});

test("joining a board polls at once, so the new board's GitHub link passes without waiting for the next slot, and records when it joined, which a later join keeps and the sidebar serves", async () => {
  const before = Date.now();
  const r = await cli(path.join(SKILL, 'bin', 'kickflip.mjs'), ['join', '--name', 'Fresh', '--session', 's-fresh', '--template', 'board', '--port', String(freshPort)]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).poll, 'reached this board');
  assert.ok(read(claude('kickflip', 'github-state.json')).lastCheck.boards.includes('fresh'));
  const { created } = read(claude('kickflip', 'manifest.json')).sites.fresh;
  assert.ok(Date.parse(created) >= before - 1000 && Date.parse(created) <= Date.now(), created);
  assert.equal((await cli(path.join(SKILL, 'bin', 'kickflip.mjs'), ['join', '--name', 'fresh', '--session', 's-fresh'])).status, 0);
  assert.equal(read(claude('kickflip', 'manifest.json')).sites.fresh.created, created);
  const sites = (await (await fetch(`${base}/_hub/sidebar.json?fresh=1`)).json()).sites;
  assert.deepEqual(sites.map((s) => [s.route, s.created]), [['fresh', created], ['orch', null], ['plain', null], ['shop', null]]);
});

// docs/adr/2026-11-18-0600-new-starts-a-board-or-a-teach-course.md
test('New course refuses over HTTP before any session starts, and a course page under pages reads its lesson count in the sidebar', async () => {
  const manifestFile = claude('kickflip', 'manifest.json');
  const original = read(manifestFile);
  const sameOrigin = { 'content-type': 'application/json', origin: base, 'sec-fetch-site': 'same-origin' };
  const post = (input, headers = sameOrigin) => fetch(`${base}/_hub/new-course`, { method: 'POST', headers, body: JSON.stringify(input) });
  try {
    assert.equal((await post({ name: 'Rust', learn: 'Borrowing' }, { ...sameOrigin, 'content-type': 'text/plain' })).status, 403);
    for (const input of [{ name: '', learn: 'x' }, { name: 'Rust' }, { name: 'Rust', learn: 'x', branch: 'main' }, { name: 'Rust', learn: 'x', github: 'a/b', folder: '~/x' }, null]) {
      const refused = await post(input);
      assert.equal(refused.status, 400, JSON.stringify(input));
      assert.match(refused.headers.get('content-type'), /^text\/plain/);
    }
    const taken = await post({ name: 'Orch', learn: 'Borrowing' });
    assert.equal(taken.status, 409);
    assert.match(await taken.text(), /That name is taken/);
    assert.equal(read(manifestFile).starting?.orch, undefined);
    const dir = claude('kickflip', 'pages', 'rust');
    for (const f of ['0001-moves.html', '0002-borrows.html']) write(path.join(dir, 'lessons', f), '<h1>Lesson</h1>');
    await writeManifestFile({ ...original, sites: { ...original.sites, rust: { dir, title: 'Rust', owner: { session: 's-teach' } } } });
    const row = (await (await fetch(`${base}/_hub/sidebar.json?fresh=1`)).json()).sites.find((s) => s.route === 'rust');
    // Its session isn't running, so the row reads asleep, which a tap asks to resume (new-course.mjs resumeCourse).
    assert.deepEqual([row.board, row.listen, row.sub], [false, 'asleep', { status: { shape: 'dot', colour: 'grey', word: 'asleep' }, stale: false, chips: null }]);
  } finally { await writeManifestFile(original); }
});

test("New board validates through HTTP, reports a failed clone with Retry and Dismiss, and a session that joins its route makes it a board", async () => {
  const manifestFile = claude('kickflip', 'manifest.json');
  const original = read(manifestFile);
  const canonicalHome = fs.realpathSync(home);
  const repo = path.join(reposDir(), 'int180-http-test/project');
  const sameOrigin = { 'content-type': 'application/json', origin: base, 'sec-fetch-site': 'same-origin' };
  const post = (input, headers = sameOrigin) => fetch(`${base}/_hub/new-board`, { method: 'POST', headers, body: JSON.stringify(input) });
  const sidebar = async () => (await fetch(`${base}/_hub/sidebar.json`)).json();
  const request = { name: 'Backend audit', github: 'int180-http-test/project', branch: 'main', purpose: 'Review backend changes' };
  const before = events('orch', 'ask').length;
  try {
    const manifest = structuredClone(original);
    for (const s of Object.values(manifest.sites)) delete s.owner?.repo;
    manifest.sites.orch.owner.repo = canonicalHome;
    manifest.sites.shop.owner.repo = repo;
    manifest.sites.plain.owner = { repo: '/not-a-board' };
    manifest.starting = { reserved: { session: 's-reserved', since: ago(1), repo } };
    await writeManifestFile(manifest);
    const sidebarData = await sidebar();
    assert.equal(sidebarData.home, canonicalHome);
    assert.equal(sidebarData.repos, undefined);
    const { recent, ...listed } = await (await fetch(`${base}/_hub/repos`)).json();
    assert.deepEqual(listed, { signedIn: false, repos: [] });
    assert.deepEqual(Object.keys(recent), ['remotes', 'folders'], 'the answer carries the recent remotes and folders (folders.mjs recentSources)');
    const missingRepo = await fetch(`${base}/_hub/repo?github=outside/missing`);
    assert.equal(missingRepo.status, 404);
    assert.deepEqual(await missingRepo.json(), { error: "Not found, or you don't have access." });
    for (const input of [
      { ...request, extra: true }, { ...request, name: '' }, { ...request, name: '   ' }, { ...request, name: 'n'.repeat(61) },
      { ...request, name: null }, { ...request, name: '!!!' }, { ...request, name: 'ORCH' }, { ...request, name: 'Reserved' },
      { ...request, github: '../escape' }, { ...request, github: 'o/../../escape' }, { ...request, github: '/tmp' },
      { ...request, branch: '-main' }, { ...request, branch: 'a..b' }, { ...request, branch: 'bad branch' },
      { ...request, purpose: 'p'.repeat(241) }, { ...request, purpose: null }, { ...request, purpose: '' }, { ...request, purpose: ' ' }, [], null,
    ]) {
      const response = await post(input);
      assert.equal(response.status, 400, JSON.stringify(input));
      assert.match(response.headers.get('content-type'), /^text\/plain/);
      assert.equal((await response.text()).split('\n').length, 1);
    }
    const invalidJSON = await fetch(`${base}/_hub/new-board`, { method: 'POST', headers: sameOrigin, body: '{' });
    assert.equal(invalidJSON.status, 400);
    for (const headers of [
      { ...sameOrigin, 'sec-fetch-site': 'cross-site' },
      { 'content-type': 'application/json', origin: 'https://evil.example' },
      { ...sameOrigin, 'content-type': 'text/plain' },
    ]) {
      const refused = await post(request, headers);
      assert.equal(refused.status, 403, JSON.stringify(headers));
      assert.match(refused.headers.get('content-type'), /^text\/plain/);
    }
    for (const headers of [{ ...sameOrigin, origin: 'https://evil.example' }, { ...sameOrigin, 'content-type': 'text/plain' }]) {
      const refused = await fetch(`${base}/_hub/board-repo/orch`, { method: 'POST', headers, body: JSON.stringify({ branch: 'main' }) });
      assert.equal(refused.status, 403);
    }
    assert.equal(read(manifestFile).starting['backend-audit'], undefined);
    assert.equal(events('orch', 'ask').length, before);
    const response = await post(request);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { route: 'backend-audit' });
    // The start runs past the answer; settled() waits out its clone.
    await hub.settled();
    const pending = (await sidebar()).starting.find((s) => s.route === 'backend-audit');
    assert.deepEqual(pending, { route: 'backend-audit', title: request.name, repo, step: 'cloning', stepAt: pending.askedAt, branch: 'main', tickets: null, askedAt: read(manifestFile).starting['backend-audit'].asked_at, failed: true, error: 'git clone failed' });
    assert.equal(events('orch', 'ask').length, before);
    assert.equal((await sidebar()).sites.some((s) => s.route === pending.route), false);
    assert.equal((await post(request)).status, 400);
    const retry = (route, headers = sameOrigin) => fetch(`${base}/_hub/new-board/${route}/retry`, { method: 'POST', headers, body: '{}' });
    for (const headers of [{ ...sameOrigin, 'content-type': 'text/plain' }, { ...sameOrigin, origin: 'https://evil.example' }]) {
      assert.equal((await retry(pending.route, headers)).status, 403);
    }
    assert.equal(read(manifestFile).starting['backend-audit'].error, 'git clone failed');
    const missing = await retry('missing');
    assert.equal(missing.status, 400);
    assert.match(missing.headers.get('content-type'), /^text\/plain/);
    const retried = await retry(pending.route);
    assert.equal(retried.status, 200);
    assert.deepEqual(await retried.json(), { route: 'backend-audit' });
    await hub.settled();
    const again = (await sidebar()).starting.find((s) => s.route === 'backend-audit');
    assert.notEqual(again.askedAt, pending.askedAt, 'the retry fails again with a new asked time');
    const retriedAt = read(manifestFile).starting['backend-audit'].asked_at;
    assert.deepEqual(again, { ...pending, askedAt: retriedAt, stepAt: retriedAt });
    assert.equal(read(manifestFile).starting['backend-audit'].purpose, request.purpose);
    const dismiss = (route) => fetch(`${base}/_hub/new-board/${route}`, { method: 'DELETE' });
    const join = await cli(path.join(SKILL, 'bin', 'kickflip.mjs'), ['join', '--name', request.name, '--session', 's-backend', '--template', 'board', '--repo', repo, '--port', String(auditPort)]);
    assert.equal(join.status, 0, join.stderr);
    const joined = await sidebar();
    assert.deepEqual(joined.starting.filter((s) => s.route === pending.route), [], 'a joined board is a board, not a Starting row');
    assert.equal(joined.sites.some((s) => s.route === pending.route), true);
    const timed = read(manifestFile);
    timed.starting.reserved.since = ago(16);
    await writeManifestFile(timed);
    assert.equal((await sidebar()).starting.find((s) => s.route === 'reserved').failed, true);
    assert.equal((await dismiss('reserved')).status, 200);
    assert.equal((await sidebar()).starting.some((s) => s.route === 'reserved'), false);
    const boundary = await post({ ...request, name: 'N'.repeat(60), purpose: 'p'.repeat(240) },
      { 'content-type': 'application/json; charset=utf-8', origin: 'https://mac.example.ts.net', 'x-forwarded-host': 'mac.example.ts.net' });
    assert.equal(boundary.status, 200);
    assert.deepEqual(await boundary.json(), { route: 'n'.repeat(41) });
    const race = await Promise.all([post({ ...request, name: 'One race' }), post({ ...request, name: 'One race' })]);
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 400]);
    assert.ok(read(manifestFile).starting['one-race']);
    assert.equal(events('orch', 'ask').length, before);
    await hub.settled();
    assert.equal(Object.values(read(manifestFile).starting || {}).some((r) => r.github && !r.error && !r.session), false, 'every clone records an error or session');
  } finally { await writeManifestFile(original); fs.rmSync(path.join(reposDir(), 'int180-http-test'), { recursive: true, force: true }); }
});

test("a board session's permission prompt pushes to the hub page, counts in that board's needs and the badge, and Always allow reaches its hook as a rule for the session", async () => {
  const input = { session_id: 's-orch', cwd: home, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run tests' } };
  const hook = new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(HUB_DIR, 'permission-hook.mjs')], { env: { ...process.env, KICKFLIP_HUB_PORT: String(port) } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', (status) => resolve({ status, out }));
    child.stdin.end(JSON.stringify(input));
  });
  const needs = async (route) => (await fetch(`${base}/${route}/_claude/needs`)).json();
  // The hub logs the prompt once it holds it, then pushes it; settled() waits out the push.
  await hub.logged(/^prompt [\w-]+: \/orch Bash/);
  await hub.settled();
  assert.deepEqual((await needs('orch')).items.find((x) => x.kind === 'Prompt'), { kind: 'Prompt', text: 'Bash: npm test', url: '' });
  assert.match((await needs('orch')).summary, /^1 prompt/);
  assert.equal((await needs('shop')).items.some((x) => x.kind === 'Prompt'), false);
  const { prompt } = (await api('orch')).needs[0];
  assert.deepEqual([prompt.tool, prompt.detail, prompt.rule], ['Bash', 'npm test', 'Bash(npm test)']);
  const waiting = await (await fetch(`${base}/_hub/needs.json?fresh=1`)).json();
  assert.equal(waiting.total, waiting.sites.orch.count + waiting.sites.shop.count);
  assert.ok(waiting.sites.orch.count >= 1);
  assert.deepEqual(pushes().find((x) => x.tag === `prompt-${prompt.id}`), { title: 'Orch wants to run npm test', url: '/orch/', tag: `prompt-${prompt.id}` });

  const r = await fetch(`${base}/_hub/prompts/${prompt.id}/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice: 'always' }) });
  assert.equal(r.status, 200);
  const { status, out } = await hook;
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(out).hookSpecificOutput.decision, { behavior: 'allow', updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'session' }] });
  assert.equal((await needs('orch')).items.some((x) => x.kind === 'Prompt'), false);
});

// docs/adr/2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md
test("a board session's denial goes on the card it named as a red line and a record, one naming no card in the board's audit log, and no switch notes it", async () => {
  const manifestFile = claude('kickflip', 'manifest.json');
  const original = read(manifestFile);
  const folder = path.join(home, 'perm-shop');
  const refusals = site('shop', 'data', 'permission-refusals.json');
  const shopThread = site('shop', 'data', 'threads', 'shop__S1.jsonl');
  const shopAudit = site('shop', 'data', 'audit.jsonl');
  write(path.join(folder, '.claude', 'settings.local.json'), { permissions: { allow: ['Bash(.kickflip/release *)', 'Bash(git push origin main)'] } });
  const changed = read(manifestFile);
  changed.sites.shop.owner = { ...changed.sites.shop.owner, repo: folder };
  const denied = (tool_name, tool_input, session = 's-shop') => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(HUB_DIR, 'permission-denied-hook.mjs')], { env: { ...process.env, KICKFLIP_HUB_PORT: String(port) } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('close', (status) => resolve({ status, out }));
    child.stdin.end(JSON.stringify({ session_id: session, cwd: folder, hook_event_name: 'PermissionDenied', tool_name, tool_input, reason: 'auto mode' }));
  });
  const jsonLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const since = new Date().toISOString();
  const denials = () => jsonLines(shopThread).filter((m) => m.line === 'tool-denied');
  const logged = () => readAudit(shopAudit).filter((e) => e.call === 'permission-denied' && e.at >= since);
  const recorded = () => jsonLines(shopThread).filter((m) => m.kind === 'audit' && m.call === 'permission-denied' && m.ts >= since);
  try {
    await writeManifestFile(changed);
    assert.deepEqual(await denied('mcp__kickflip__item_set', { key: 'shop/S1', done: true }, 's-nobody'), { status: 0, out: '' });
    assert.deepEqual([denials(), logged(), recorded()], [[], [], []], "a session that owns no board's denial goes nowhere");
    assert.deepEqual(await denied('Bash', { command: '.kickflip/release ship 0.9.0 abc' }), { status: 0, out: '' });
    assert.equal(fs.existsSync(refusals), false, 'a switch notes no refusal');
    assert.deepEqual(await denied('mcp__kickflip__item_set', { key: 'shop/S1', done: true }), { status: 0, out: '' });
    assert.deepEqual(denials().map((m) => [m.text, m.detail]), [['Auto mode denied action', 'item set shop/S1 --done\n\nauto mode']]);
    assert.deepEqual(logged().map((e) => [e.key ?? null, e.inputs.tool]), [[null, 'Bash']]);
    assert.deepEqual(recorded().map((m) => m.inputs.tool), ['mcp__kickflip__item_set']);
    assert.equal((await fetch(`${base}/_hub/permission-denied`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"hook_event_name":"PreToolUse"}' })).status, 400);
  } finally {
    await writeManifestFile(original);
    fs.rmSync(refusals, { force: true });
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('object property names work as page routes and as new boards through HTTP and the CLI', async () => {
  const manifestFile = claude('kickflip', 'manifest.json');
  const original = read(manifestFile);
  const pageRoutes = ['constructor', 'tostring', 'hasownproperty', 'valueof'];
  // One new board runs end to end; sessions.test.mjs's route lookups test covers each property name in-process.
  const routes = ['hasownproperty'];
  const names = ['hasOwnProperty'];
  const sessions = ['hasOwnProperty'];
  const repo = fs.realpathSync(home);
  const get = async (url) => {
    const response = await fetch(base + url);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  try {
    const pages = structuredClone(original);
    for (const route of pageRoutes) pages.sites[route] = { ...pages.sites.plain, title: route };
    await writeManifestFile(pages);
    assert.equal((await get('/_hub/sidebar.json')).sites.filter((s) => pageRoutes.includes(s.route)).length, 4);
    const pageRows = (await get('/_hub/api/hub')).groups.flatMap((g) => g.sites).filter((s) => pageRoutes.includes(s.route));
    assert.equal(pageRows.length, 4);
    assert.ok(pageRows.every((s) => s.word && Array.isArray(s.remembered) && s.remembered.length === 0));
    await writeManifestFile(original);
    for (const [i, route] of routes.entries()) {
      const response = await fetch(`${base}/_hub/new-board`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: names[i], github: 'int180-http-test/project', branch: 'main', purpose: 'Review changes' }) });
      assert.equal(response.status, 200, await response.clone().text());
      assert.deepEqual(await response.json(), { route });
      const pending = (await get('/_hub/sidebar.json')).starting.find((s) => s.route === route);
      assert.equal(pending.title, names[i]);
      const joined = await cli(path.join(SKILL, 'bin', 'kickflip.mjs'), ['join', '--name', names[i], '--session', sessions[i], '--template', 'board', '--repo', repo, '--port', String(namedPorts[i])]);
      assert.equal(joined.status, 0, joined.stderr);
      write(site(route, 'board.json'), { title: names[i], slug: route, items: 'data/items.json' });
      write(site(route, 'data', 'items.json'), { items: [{ id: 'constructor', title: 'Review', lane: 'todo', phase: 'discussing' }] });
      await serving(route);
      assert.equal((await fetch(`${base}/${route}/_claude/health`)).ok, true);
      const side = await get('/_hub/sidebar.json?fresh=1');
      assert.deepEqual(side.starting.filter((s) => s.route === route), []);
      assert.equal(side.sites.some((s) => s.route === route), true);
      const data = await get(`/${route}/api/board`);
      assert.equal(data.items.find((it) => it.key === `${route}/constructor`).title, 'Review');
      assert.deepEqual(data.items.find((it) => it.key === `${route}/constructor`).agents, []);
      assert.equal((await get(`/${route}/api/thread?key=${route}%2Fconstructor`)).length, 0);
    }
    const checked = await poll();
    assert.ok(routes.every((route) => checked.checked.includes(route)));
    const downSince = () => {
      try { const state = read(claude('kickflip', 'resume-state.json')); return routes.filter((route) => Object.hasOwn(state, route) && Number.isFinite(Date.parse(state[route].down_since))); } catch { return []; }
    };
    // The hub's session check, as its tick runs it, with a wait on each board and a start that can't run claude here.
    const { checkSessions } = await import('./sessions.mjs');
    const result = await checkSessions({ waits: () => [{ kind: 'reply', owed: new Date().toISOString() }], start: async () => { throw new Error('no claude here'); }, push: () => {} });
    assert.deepEqual(result.failed.filter((line) => routes.some((route) => line.startsWith(`${route}:`))),
      routes.map((route) => `${route}: could not start its orchestrator (no claude here)`));
    assert.deepEqual(downSince(), routes);
    const rows = (await get('/_hub/api/hub')).groups.flatMap((g) => g.sites);
    for (const route of routes) assert.deepEqual(rows.find((s) => s.route === route).remembered, []);
  } finally { await writeManifestFile(original); fs.rmSync(path.join(reposDir(), 'int180-http-test'), { recursive: true, force: true }); }
});

const getJSON = async (url) => (await fetch(base + url)).json();

test('a no-JS nightly time edit saves and redirects to Hub with Overnight work open; a bad time is refused', async () => {
  const file = claude('kickflip', 'settings.json');
  const original = fs.readFileSync(file);
  const post = (body) => fetch(`${base}/_hub/settings/nightly`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' });
  try {
    const r = await post('at=23%3A30');
    assert.equal(r.status, 303);
    assert.equal(r.headers.get('location'), '/_hub/#nightly');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).nightly, '23:30');
    const nightly = (await getJSON('/_hub/api/settings')).nightly;
    assert.deepEqual([nightly.at, nightly.hint], ['23:30', "checks every minute while you're here, every 5 when away"]);
    assert.equal((await post('at=25%3A00')).status, 400);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).nightly, '23:30');
    // The review digest time saves on its own route, beside the nightly time.
    const digest = await fetch(`${base}/_hub/settings/digest`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'at=10%3A15', redirect: 'manual' });
    assert.equal(digest.headers.get('location'), '/_hub/#nightly');
    assert.deepEqual([JSON.parse(fs.readFileSync(file, 'utf8')).digest, (await getJSON('/_hub/api/settings')).nightly.digest.at], ['10:15', '10:15']);
  } finally { fs.writeFileSync(file, original); }
});

test("a page's presence beat makes the owner present, which the sidebar and the hub page read", async () => {
  const r = await fetch(`${base}/_hub/presence`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 204);
  assert.equal((await getJSON('/_hub/sidebar.json')).away, false);
});

// [One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)
test("a board page's beat names its board, which the hub then reads as seen, and no other", async () => {
  const r = await fetch(`${base}/_hub/presence`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route: 'shop' }) });
  assert.equal(r.status, 204);
  assert.deepEqual(await getJSON('/_hub/seen.json?route=shop'), { seen: true });
  assert.deepEqual(await getJSON('/_hub/seen.json?route=learn'), { seen: false });
});

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
test("a board page can't ask the hub to wake its orchestrator: only a wait starts one", async () => {
  const r = await fetch(`${base}/_hub/wake`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route: 'shop' }) });
  assert.notEqual(r.status, 200);
});

test('stopping the hub stops every site it started, one that ignores SIGTERM and one that joined just before, and starts none', async () => {
  const node = (route, script) => [process.execPath, '-e', script, site(route)];
  const manifest = read(claude('kickflip', 'manifest.json'));
  // The stubborn site tells the test once it ignores SIGTERM.
  manifest.sites.stubborn = { dir: home, port: 1, cmd: node('stubborn', `process.on('SIGTERM', () => {}); console.log('ready'); fetch(${JSON.stringify(upURL)} + '?route=stubborn'); ${untilTestEnds()}`) };
  await writeManifestFile(manifest);
  await serving('stubborn');
  assert.match(fs.readFileSync(claude('kickflip', 'logs', 'stubborn.log'), 'utf8'), /ready/);
  manifest.sites.late = { dir: home, port: 1, cmd: node('late', untilTestEnds()) };
  await writeManifestFile(manifest);
  const run = claude('kickflip', 'run');
  const pidFiles = () => fs.readdirSync(run).filter((f) => f.endsWith('.pid'));
  const pids = pidFiles().map((f) => Number(fs.readFileSync(path.join(run, f), 'utf8')));
  assert.ok(['orch', 'shop', 'stubborn'].every((route) => pidFiles().includes(`${route}.pid`)), pidFiles().join(', '));
  const stubborn = Number(fs.readFileSync(path.join(run, 'stubborn.pid'), 'utf8'));
  // close() resolves once every site it started has exited, the stubborn one by SIGKILL once its grace (killAfter) is over.
  await hub.close();
  try {
    assert.ok(hub.lines.includes(`pid ${stubborn} ignored SIGTERM; killing it`), hub.lines.join('\n'));
    assert.equal(hub.lines.some((l) => l.startsWith('started late')), false);
    assert.deepEqual(pidFiles(), []);
    for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `pid ${pid} still runs`);
  } finally { for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch {} } }
});

test("sessionBusy reads the owner session's record: busy is true, idle, another session's or none is false", () => {
  const board = { owner: { session: 's-shop' } };
  const records = (...rs) => () => rs;
  assert.equal(sessionBusy(board, { records: records({ sessionId: 's-shop', status: 'busy' }) }), true);
  assert.equal(sessionBusy(board, { records: records({ sessionId: 's-shop', status: 'idle' }) }), false);
  assert.equal(sessionBusy(board, { records: records({ sessionId: 's-other', status: 'busy' }) }), false);
  assert.equal(sessionBusy(board, { records: records() }), false);
});
