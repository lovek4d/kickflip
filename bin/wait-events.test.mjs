import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { until, ownSession, stallingPs, untilTestEnds } from '../shared/test-helpers.mjs';
import { watch as watchInProcess, confirmed, logChanges } from './wait-events.mjs';
import { sessionGone as sessionGoneFor } from '../hub/live.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { tellOnWrite } from '../board/files.mjs';
import { codeOf } from '../shared/code-stamp.mjs';
import { localDay } from '../shared/retention.mjs';

const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); };

// A watcher in this process on a clock the test turns: each step ends one of its sleeps and returns once it reaches the
// next, or exits. It reads the home from HOME, so the test points that at its own for its length, and its session
// never dies unless the test says so. It hears no file change unless the test passes hear, so only its sleeps' ends
// make it look, as in a folder that can't be watched.
/** @param {import('node:test').TestContext} t @param {string} home @param {{ pid?: number, session?: string, gone?: () => any, links?: () => any[], entry?: string, again?: (hash: string) => Promise<void>, hear?: (files: string[], heard: () => void) => (() => void) }} [options] */
function inProcess(t, home, { pid, session = 's1', gone = () => false, links = () => [], entry, again, hear } = {}) {
  const savedHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = savedHome; });
  const lines = [];
  let release = null;
  let reached = null;
  let finished = false;
  const sleep = () => new Promise((resolve) => { release = resolve; reached?.(); });
  const done = watchInProcess({ route: 'shop', session, sleep, sessionGone: () => gone(), ...(entry && { entry }), ...(again && { again }), ...(hear && { hear }), log: (line) => lines.push(line), pid, links }).then((code) => { finished = true; reached?.(); return code; });
  const arrival = () => (release || finished ? Promise.resolve() : new Promise((resolve) => { reached = resolve; }));
  const step = async () => {
    await arrival();
    if (finished) return;
    const wake = release;
    release = null;
    wake();
    await new Promise((resolve) => { reached = resolve; if (release || finished) resolve(); });
  };
  return {
    done,
    out: () => lines.join('\n') + (lines.length ? '\n' : ''),
    finished: () => finished,
    pass: async (n = 1) => { for (let i = 0; i < n; i++) await step(); },
    run: async () => { while (!finished) await step(); return done; },
  };
}

test('paused watchers hold hub work through owner wakes and restarts, and report it after reset', { timeout: 120000 }, async (t) => {
  const home = tempDir('paused-watch-');
  const dir = path.join(home, 'site');
  const state = path.join(home, '.claude', 'kickflip');
  const events = path.join(dir, 'data', 'events.jsonl');
  const cursor = path.join(dir, 'data', '.watch-cursor-s1.json');
  const reset = new Date(Date.now() + 3600_000).toISOString();
  const usage = (resets_at) => ({ claude: { at: new Date().toISOString(), five_hour: { used_percentage: 91, resets_at } } });
  write(path.join(state, 'manifest.json'), { sites: { shop: { dir, watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
  write(path.join(dir, 'board.json'), { title: 'Shop', rules: [{ id: 'b1', text: 'Board rule' }] });
  write(path.join(state, 'settings.json'), { rules: [{ id: 'h1', text: 'Hub rule' }] });
  write(path.join(state, 'usage.json'), usage(reset));
  write(path.join(dir, 'data', 'orchestrator-waits.json'), { waits: [
    { key: 'w/A1', ref: 'A1', title: 'One', kind: 'calls', since: '2026-11-04T10:00:00.000Z', picked: null, next: "Verify the builder's judgment calls" },
    { key: 'w/A2', ref: 'A2', title: 'Two', kind: 'answer', since: '2026-11-04T10:05:00.000Z', picked: '2026-11-04T10:06:00.000Z', next: "Act on the owner's answer", bumpedAt: '2026-11-04T09:00:00.000Z' },
  ] });
  write(cursor, { 'data/events.jsonl': 0 });
  // Not the session's first watcher, which would wake at once on the open waits.
  write(path.join(dir, 'data', '.waits-shown-s1.json'), {});
  write(events, '');
  const add = (kind, data) => fs.appendFileSync(events, JSON.stringify({ id: kind, kind, ts: new Date().toISOString(), data }) + '\n');
  for (const kind of ['suite-passed', 'overnight-triage', 'card-unblocked', 'release-failed']) add(kind);
  const first = inProcess(t, home, { pid: 900001 });
  await first.pass();
  assert.equal(first.finished(), false);
  assert.equal(first.out(), '');
  add('item-message', { key: 'w/A1' });
  add('item-message', { key: 'w/A1', text: 'Use the blue', intent: 'build' });
  // docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md: a re-wake wakes a paused session too.
  add('orchestrator-waits', { opened: [{ key: 'w/A3', ref: 'A3', title: 'Three', kind: 'intake', since: new Date().toISOString(), picked: null }, { key: 'w/A3', ref: 'A3', title: 'Three', kind: 'reply', since: new Date().toISOString(), picked: null }], again: [{ key: 'w/A1', ref: 'A1', kind: 'calls', since: new Date(Date.now() - 2 * 3600_000 - 30_000).toISOString(), next: "Verify the builder's judgment calls" }] });
  add('builder-ask', { key: 'w/A1', ask: 'ask1', agent: 'main', text: 'Stay orange?' });
  assert.equal(await first.run(), 0);
  const out = { stdout: first.out() };
  // docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md: the owner's words
  // arrive as a signal naming the card; inbox read hands them over.
  assert.match(out.stdout, /^new reply on A1: inbox read w\/A1$/m);
  assert.match(out.stdout, /^Start asked on A1: inbox read w\/A1$/m);
  assert.doesNotMatch(out.stdout, /"kind":"item-message"|Use the blue/);
  // A builder's ask wakes the session while usage is paused: the builder is mid-build.
  assert.match(out.stdout, /^event data\/events.jsonl .*"kind":"builder-ask".*\nask1 from A1's builder: Stay orange\? \(builder answer it, or builder defer it\)$/m);
  // The record of the waits prints as its plain line alone, a new task's ask left to its waits line.
  assert.doesNotMatch(out.stdout, /"kind":"orchestrator-waits"/);
  assert.match(out.stdout, /^waiting on you now: A3, A3 "Three" · still waiting on you: A1 calls for 2h \u00b7 a wait that is wrong \(owed by a done task, already answered, impossible to clear\) is a board bug: file a fix task naming it, never skip it$/m);
  assert.doesNotMatch(out.stdout, /"kind":"(suite-passed|overnight-triage|card-unblocked|release-failed)"/);
  // Every wake walks the cards idle on the orchestrator, lanes top-down, after the events and before the rules.
  assert.match(out.stdout, /Stay orange\? \(builder answer it, or builder defer it\)\nwaits calls A1 w\/A1 since 2026-11-04T10:00:00.000Z: Verify the builder's judgment calls\nwaits answer A2 w\/A2 bumped since 2026-11-04T10:05:00.000Z, picked up 2026-11-04T10:06:00.000Z: Act on the owner's answer\nrule hub /);
  assert.match(out.stdout, new RegExp(`rule hub Hub rule[^]*rule board Board rule[^]*setting auto-merge off[^]*\\nquiet [^\\n]*AskUserQuestion[^]*usage paused ${reset} five_hour 91%`));
  // A task is named by its key (T-96): a bare #N reads as a PR or issue.
  assert.match(out.stdout, /^quiet .*name tasks by key \(T-96\); a bare #N names a PR or issue,/m);
  const saved = JSON.parse(fs.readFileSync(cursor, 'utf8'));
  assert.equal(saved['data/events.jsonl'], 8);
  assert.equal(saved.$usageHeld['data/events.jsonl'].length, 4);
  const second = inProcess(t, home, { pid: 900002 });
  await second.pass();
  assert.equal(second.finished(), false);
  write(path.join(state, 'usage.json'), usage(new Date(Date.now() - 1000).toISOString()));
  assert.equal(await second.run(), 0);
  const resumed = { stdout: second.out() };
  for (const kind of ['suite-passed', 'overnight-triage', 'card-unblocked', 'release-failed']) assert.ok(resumed.stdout.includes(`"kind":"${kind}"`));
  assert.doesNotMatch(resumed.stdout, /item-message|usage paused/);
  assert.equal(JSON.parse(fs.readFileSync(cursor, 'utf8')).$usageHeld, undefined);
});

// docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
test("Pause hub holds a board's hub work as a usage pause does and names itself, until it is lifted", { timeout: 60000 }, async (t) => {
  const home = tempDir('hub-pause-watch-');
  const dir = path.join(home, 'site');
  const state = path.join(home, '.claude', 'kickflip');
  const events = path.join(dir, 'data', 'events.jsonl');
  const until = new Date(Date.now() + 3600_000).toISOString();
  write(path.join(state, 'manifest.json'), { sites: { shop: { dir, watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  write(path.join(state, 'settings.json'), { paused_until: until });
  write(path.join(dir, 'data', '.watch-cursor-s1.json'), { 'data/events.jsonl': 0 });
  write(events, JSON.stringify({ id: 'g', kind: 'suite-passed', ts: new Date().toISOString() }) + '\n');
  const first = inProcess(t, home, { pid: 900001 });
  await first.pass(2);
  assert.equal(first.finished(), false, 'the held suite-passed wakes nothing');
  fs.appendFileSync(events, JSON.stringify({ id: 'm', kind: 'item-message', ts: new Date().toISOString(), data: { key: 'w/A1' } }) + '\n');
  assert.equal(await first.run(), 0);
  const out = first.out();
  assert.match(out, /^new reply on A1: inbox read w\/A1$/m);
  assert.doesNotMatch(out, /"kind":"suite-passed"/);
  assert.match(out, new RegExp(`\\nusage paused ${until} manual hub\\npaused: the board starts the work a pause stopped once it lifts, so start no build, lander or helper by hand\\n`));
  const second = inProcess(t, home, { pid: 900002 });
  await second.pass(2);
  assert.equal(second.finished(), false);
  write(path.join(state, 'settings.json'), {});
  assert.equal(await second.run(), 0);
  const resumed = second.out();
  assert.match(resumed, /"kind":"suite-passed"/);
  assert.doesNotMatch(resumed, /usage paused|held: /);
});

// docs/adr/2026-12-04-2330-what-only-the-skill-carried-moves-into-its-moments-words.md: a link line says whose fix it is,
// and the lines that end the watcher say not to relaunch it.
test('a link line says to fix what is yours and tell the owner the rest; a handover and a removed route say not to relaunch', async (t) => {
  const { home, dir } = shop(t);
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  const w = inProcess(t, home, { pid: 900001, links: () => ['link reviewers Ann has no Slack link'] });
  fs.appendFileSync(path.join(dir, 'data', 'events.jsonl'), JSON.stringify({ id: 'w2', kind: 'board-ask', ts: new Date().toISOString(), data: { from: { route: 'other' }, text: 'Which port?' } }) + '\n');
  assert.equal(await w.run(), 0);
  assert.match(w.out(), /^link reviewers Ann has no Slack link: fix it now if it is yours \(a missing reviewer link, a stopped watcher\), else tell the owner$/m);
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir, watch: ['data/events.jsonl'], owner: { session: 's2' } } } });
  const handed = inProcess(t, home, { pid: 900002 });
  assert.equal(await handed.run(), 0);
  assert.match(handed.out(), /^handed-over \{"session":"s2"\}: another session owns the route now, so stop and don't relaunch the watcher$/m);
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: {} });
  const removed = inProcess(t, home, { pid: 900003 });
  assert.equal(await removed.run(), 0);
  assert.equal(removed.out(), "site-removed: the route left the hub, so stop and don't relaunch the watcher\n");
});

test("a wake on a board with nothing saved says PRs are on in its own clone of a GitHub repo, and off on the owner's folder or with no GitHub repo", async (t) => {
  for (const { word, ...repo } of [{ github: 'o/shop', word: 'on' }, { github: 'o/shop', local: true, word: 'off' }, { word: 'off' }]) {
    const { home, dir, add } = shop(t);
    write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir, ...repo, cmd: ['node', 'board/server.mjs'], watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
    write(path.join(dir, 'board.json'), { title: 'Shop' });
    add('board-ask');
    const watcher = inProcess(t, home, { pid: 900001 });
    assert.equal(await watcher.run(), 0);
    assert.match(watcher.out(), new RegExp(`^setting prs ${word}$`, 'm'));
  }
});

const WATCHER = new URL('./wait-events.mjs', import.meta.url).pathname;
const running = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The skill is installed as a symlink (~/.claude/skills/kickflip), so argv[1] is the link and import.meta.url the file.
test('the watcher starts when launched through a symlink to the skill', (t) => {
  const link = path.join(tempDir('linked-skill-'), 'kickflip');
  fs.symlinkSync(fileURLToPath(new URL('..', import.meta.url)), link);
  const r = spawnSync(process.execPath, [path.join(link, 'bin', 'wait-events.mjs')], { encoding: 'utf8' });
  assert.equal(r.stderr, 'usage: wait-events.mjs <route> <session-id>\n');
  assert.equal(r.status, 2);
});

// A home with one board `shop` owned by session s1, its events file and cursor at 0.
function shop(t) {
  const home = tempDir('orphan-watch-');
  const dir = path.join(home, 'site');
  const pids = [];
  t.after(() => { for (const pid of pids) if (running(pid)) process.kill(pid, 'SIGKILL'); });
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir, watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
  write(path.join(dir, 'data', 'events.jsonl'), '');
  write(path.join(dir, 'data', '.watch-cursor-s1.json'), { 'data/events.jsonl': 0 });
  const add = (kind) => fs.appendFileSync(path.join(dir, 'data', 'events.jsonl'), JSON.stringify({ id: kind, kind, ts: new Date().toISOString() }) + '\n');
  const watcherRecord = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'data', 'watcher.json'), 'utf8')); } catch { return null; } };
  const env = { ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1' };
  // A process whose command line reads like a watcher's, which only sleeps.
  const lookalike = (...args) => {
    const c = spawn(process.execPath, ['-e', untilTestEnds(), 'wait-events.mjs', ...args], { stdio: 'ignore' });
    pids.push(c.pid);
    return c;
  };
  const watch = (watcher = WATCHER) => {
    const child = spawn(process.execPath, [watcher, 'shop', 's1'], { env });
    pids.push(child.pid);
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    const done = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, stdout })));
    return { child, done };
  };
  return { home, dir, pids, env, add, watcherRecord, lookalike, watch };
}

test("a watcher whose session dies exits without taking the next event, so the resumed session's watcher gets it", async (t) => {
  const { home, dir, add, watcherRecord } = shop(t);
  let died = false;
  // The shell's parent and the session as the watcher saw them at start; the session dying changes the parent.
  const gone = () => sessionGoneFor('s1', [100, 200], { ppid: 100, parent: () => (died ? 1 : 200), live: () => new Set(['s1']) });
  const orphan = inProcess(t, home, { pid: 900001, gone });
  await orphan.pass(2);
  assert.equal(orphan.finished(), false, 'the watcher waits while its session runs');
  assert.ok(watcherRecord().checks >= 1);
  died = true;
  add('ask');
  assert.equal(await orphan.run(), 0);
  assert.equal(orphan.out(), '');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'data', '.watch-cursor-s1.json'), 'utf8')), { 'data/events.jsonl': 0 });
  assert.ok(watcherRecord().exited_at, 'the board reads the watcher as exited');
  assert.equal(watcherRecord().woke_at, undefined, 'a watcher that gave up woke on no event');
  const resumed = inProcess(t, home, { pid: 900002 });
  assert.equal(await resumed.run(), 0);
  assert.match(resumed.out(), /^event data\/events.jsonl .*"kind":"ask"/);
  assert.ok(watcherRecord().woke_at <= watcherRecord().exited_at, 'a wake on an event records woke_at before its exit');
});

// [A watcher starts again by itself when its own code changes](../docs/adr/2027-01-01-2215-a-watcher-starts-again-by-itself-when-its-own-code-changes.md)
test('a watcher whose code changed goes on as the new code in the same process, printing nothing and missing no event, and exits saying so when the new code does not load', async (t) => {
  const { home, dir, add, watcherRecord, watch } = shop(t);
  ownSession(home, 's1');
  // A copy of the watcher's own code, which the test may change.
  const root = tempDir('watcher-copy-');
  for (const folder of ['bin', 'board', 'board/public', 'hub', 'shared', 'tickets']) {
    const from = fileURLToPath(new URL(`../${folder}`, import.meta.url));
    fs.mkdirSync(path.join(root, folder), { recursive: true });
    for (const name of fs.readdirSync(from)) if (/(?<!\.test)\.m?js$/.test(name)) fs.copyFileSync(path.join(from, name), path.join(root, folder, name));
  }
  const copy = path.join(root, 'bin', 'wait-events.mjs');
  const module = path.join(root, 'shared', 'file-mark.mjs');
  const ran = path.join(root, 'ran');
  const waiting = async () => {
    const w = watch(copy);
    let errors = '';
    w.child.stderr.on('data', (d) => { errors += d; });
    /** @type {PromiseWithResolvers<string>} */
    const { promise: waits, resolve } = Promise.withResolvers();
    const look = () => { const record = watcherRecord(); if (record?.pid === w.child.pid && record.checks >= 1) resolve('waits'); };
    const records = fs.watch(path.join(dir, 'data'), look);
    look();
    const state = await Promise.race([waits, w.done.then(() => 'ended')]);
    records.close();
    assert.equal(state, 'waits', `the watcher ended before it waited: ${errors}`);
    return w;
  };
  const w = await waiting();
  const { since } = watcherRecord();
  fs.appendFileSync(module, `\nfs.writeFileSync(${JSON.stringify(ran)}, String(process.pid));\n`);
  add('ask');
  const { code, stdout } = await w.done;
  assert.equal(code, 0);
  assert.match(stdout, /^event data\/events.jsonl .*"kind":"ask"/, 'nothing printed before the event written as the code changed');
  assert.equal(fs.readFileSync(ran, 'utf8'), String(w.child.pid), 'the new code ran in the watcher it took over');
  assert.deepEqual([watcherRecord().pid, watcherRecord().since], [w.child.pid, since], 'the board saw one watcher');
  const next = await waiting();
  fs.appendFileSync(module, '\nexport const = ;\n');
  add('board-ask');
  const broken = await next.done;
  assert.deepEqual([broken.code, broken.stdout], [0, "watcher-updated: kickflip's code changed and the watcher couldn't start again on it; relaunch the watcher\n"]);
  assert.equal(typeof watcherRecord().exited_at, 'string');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'data', '.watch-cursor-s1.json'), 'utf8'))['data/events.jsonl'], 1, 'its event is left for the next watcher');
});

test("a watcher sees its code or a module it imports change once it settles, and leaves other files and its events alone", async (t) => {
  const { home, dir, add, watcherRecord } = shop(t);
  const code = tempDir('watcher-code-');
  write(path.join(code, 'watcher.mjs'), "import { a } from './lib/a.mjs';\nexport { b } from './b.mjs';\n");
  write(path.join(code, 'lib', 'a.mjs'), "import './deep.mjs';\nexport const a = 1;\n");
  write(path.join(code, 'lib', 'deep.mjs'), 'export const deep = 1;\n');
  write(path.join(code, 'b.mjs'), 'export const b = 1;\n');
  write(path.join(code, 'unrelated.mjs'), 'export const unrelated = 1;\n');
  const entry = path.join(code, 'watcher.mjs');
  const again = [];
  const w = inProcess(t, home, { pid: 900010, entry, again: async (hash) => { again.push(hash); } });
  await w.pass(2);
  write(path.join(code, 'unrelated.mjs'), 'export const unrelated = 2;\n');
  write(path.join(code, 'lib', 'deep.mjs'), 'export const deep = 1;\n');
  await w.pass(2);
  assert.equal(w.finished(), false, 'a file the watcher does not import, or one rewritten the same, leaves it running');
  add('ask');
  for (const n of [2, 3]) {
    write(path.join(code, 'lib', 'deep.mjs'), `export const deep = ${n};\n`);
    await w.pass();
    assert.deepEqual([w.finished(), again], [false, []], 'code still being written');
  }
  assert.equal(await w.run(), 0);
  assert.deepEqual(again, [codeOf(entry).hash]);
  assert.match(w.out(), /^watcher-updated: [^\n]*\n$/);
  assert.ok(watcherRecord().exited_at, 'the board reads the watcher as exited');
  assert.equal(watcherRecord().woke_at, undefined);
  const next = inProcess(t, home, { pid: 900011, entry });
  write(path.join(code, 'watcher.mjs'), "export { b } from './b.mjs';\n// edited\n");
  assert.equal(await next.run(), 0);
  assert.match(next.out(), /^watcher-updated/, 'the entry file itself counts');
});

// docs/adr/2026-12-26-0945-noticing-new-code-or-lines-reads-only-what-moved.md
test('an idle watcher reads its logs again only when one moves, and still sees a lifted pause and a closed session', async (t) => {
  const { home, dir } = shop(t);
  const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
  write(settings, { paused_until: new Date(Date.now() + 3600_000).toISOString() });
  const dayLog = (date, kind) => {
    const name = `events-${localDay(date)}.jsonl`;
    write(path.join(dir, 'data', name), JSON.stringify({ id: kind, kind, ts: new Date().toISOString() }) + '\n');
    return name;
  };
  fs.rmSync(path.join(dir, 'data', 'events.jsonl'));
  dayLog(new Date(Date.now() - 86400_000), 'suite-passed');
  let closed = false;
  const w = inProcess(t, home, { pid: 900001, gone: () => closed });
  await w.pass(2);
  const reads = [];
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    if (/(events|waits-history)[^/]*\.jsonl$/.test(String(file))) reads.push(path.basename(String(file)));
    return read(file, ...rest);
  });
  await w.pass(3);
  assert.deepEqual(reads, [], 'nothing moved');
  const today = dayLog(new Date(), 'card-unblocked');
  await w.pass();
  assert.ok(reads.includes(today), 'a new day file is read');
  // The cursor this pass may move to the new day, which leaves the older files out of the next read.
  await w.pass();
  reads.length = 0;
  await w.pass(2);
  assert.deepEqual(reads, []);
  closed = true;
  await w.pass(2);
  assert.equal(w.finished(), true, 'a closed session ends it with no log moved');
  assert.equal(w.out(), '');
  const next = inProcess(t, home, { pid: 900002 });
  await next.pass(2);
  assert.equal(next.finished(), false);
  write(settings, {});
  assert.equal(await next.run(), 0);
  assert.match(next.out(), /"kind":"suite-passed"/, 'a lifted pause wakes it with no log moved');
  assert.match(next.out(), /"kind":"card-unblocked"/);
});

test('a log that could not be read is read again on the next pass, though no log moved', async (t) => {
  const { home, add } = shop(t);
  const w = inProcess(t, home, { pid: 900001 });
  await w.pass(2);
  const read = fs.readFileSync;
  let fails = 1;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    if (fails && String(file).endsWith('events.jsonl')) { fails -= 1; throw Object.assign(new Error('too many open files'), { code: 'EMFILE' }); }
    return read(file, ...rest);
  });
  add('ask');
  await w.pass();
  assert.equal(w.finished(), false);
  await w.pass();
  assert.equal(w.finished(), true);
  assert.match(w.out(), /"kind":"ask"/);
});

// docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md
test("a session's first watcher starts from the hub's start mark, so the lines written while the board had no session wake it", async (t) => {
  const { home, dir, add } = shop(t);
  fs.rmSync(path.join(dir, 'data', '.watch-cursor-s1.json'));
  add('ask');
  write(path.join(dir, 'data', '.watch-start.json'), { 'data/events.jsonl': 0 });
  const first = inProcess(t, home, { pid: 900001 });
  assert.equal(await first.run(), 0);
  assert.match(first.out(), /^event data\/events.jsonl .*"kind":"ask"/);
  assert.equal(fs.existsSync(path.join(dir, 'data', '.watch-start.json')), false, 'the mark is taken once');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'data', '.watch-cursor-s1.json'), 'utf8')), { 'data/events.jsonl': 1 });

  // A watcher that has a cursor of its own leaves a mark alone.
  write(path.join(dir, 'data', '.watch-start.json'), { 'data/events.jsonl': 0 });
  const again = inProcess(t, home, { pid: 900002 });
  await again.pass(2);
  assert.equal(again.out(), '');
  assert.equal(fs.existsSync(path.join(dir, 'data', '.watch-start.json')), true);
  add('ask');
  assert.equal(await again.run(), 0);
});

test("a watcher keeps waiting while ps can't answer whether its session runs, and takes the next event", async (t) => {
  const { home, add } = shop(t);
  // ps gives no answer for the parent (undefined) or the live sessions (null) until the test lets it.
  let answering = false;
  const gone = () => sessionGoneFor('s1', [100, 200], { ppid: 100, parent: () => (answering ? 200 : undefined), live: () => (answering ? new Set(['s1']) : null) });
  const w = inProcess(t, home, { pid: 900001, gone });
  await w.pass(4);
  assert.equal(w.finished(), false, 'the watcher still waits');
  assert.equal(w.out(), '');
  answering = true;
  add('ask');
  assert.equal(await w.run(), 0);
  assert.match(w.out(), /^event data\/events.jsonl .*"kind":"ask"/);
});

test('a new watcher for the same session stops the one watcher.json records, and no other process', async (t) => {
  const { home, add, watcherRecord, lookalike, watch } = shop(t);
  ownSession(home, 's1');
  const record = (pid, extra = {}) => write(path.join(home, 'site', 'data', 'watcher.json'), { pid, since: new Date().toISOString(), ...extra });
  const other = lookalike('shop', 's2');
  record(other.pid);
  const first = watch();
  await until(() => watcherRecord()?.pid === first.child.pid, 'the first watcher started');
  // The next watchers run in this process: only the first, a real process, has something to stop.
  const second = inProcess(t, home, { pid: 900002 });
  const stopped = await first.done;
  assert.equal(stopped.signal, 'SIGTERM');
  assert.equal(stopped.stdout, '');
  await second.pass();
  assert.equal(watcherRecord().pid, 900002);
  assert.equal(watcherRecord().exited_at, undefined);
  add('ask');
  assert.equal(await second.run(), 0);
  assert.equal(typeof watcherRecord().exited_at, 'string');
  // A watcher that exited on an event recorded exited_at; its pid, even if something like it runs there now, is left alone.
  const exited = lookalike('shop', 's1');
  record(exited.pid, { exited_at: new Date().toISOString() });
  const third = inProcess(t, home, { pid: 900003 });
  await third.pass();
  assert.equal(watcherRecord().pid, 900003);
  assert.ok(running(other.pid) && running(exited.pid), "another session's watcher and an exited watcher's pid are left alone");
  add('ask');
  assert.equal(await third.run(), 0);
  assert.match(third.out(), /^event data\/events.jsonl .*"kind":"ask"/);
});

test('a watcher stopped by SIGTERM leaves its exit time in watcher.json, and ends by the signal', async (t) => {
  const { home, watcherRecord, watch } = shop(t);
  ownSession(home, 's1');
  const w = watch();
  // watch() takes SIGTERM before it writes its pid, so the pid alone says the signal is handled; no pass need run.
  await until(() => watcherRecord()?.pid === w.child.pid, 'the watcher started');
  w.child.kill('SIGTERM');
  assert.equal((await w.done).signal, 'SIGTERM');
  assert.equal(typeof watcherRecord().exited_at, 'string');
  assert.equal(watcherRecord().pid, w.child.pid);
});

test('record-only events and pings do not wake the session: a ping is acked at once, and the held lines print on the next wake ahead of the new events', async (t) => {
  const { home, dir } = shop(t);
  const events = path.join(dir, 'data', 'events.jsonl');
  const cursor = path.join(dir, 'data', '.watch-cursor-s1.json');
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  const w = inProcess(t, home, { pid: 900001 });
  const line = (id, kind, data) => fs.appendFileSync(events, JSON.stringify({ id, kind, ts: new Date().toISOString(), data }) + '\n');
  for (const kind of ['main-pulled', 'settings', 'reviewers-removed', 'reviewers-added', 'repo-changed']) line(kind, kind, {});
  line('p1', 'ping', { title: 'Shop' });
  await w.pass();
  assert.equal(JSON.parse(fs.readFileSync(cursor, 'utf8'))['data/events.jsonl'], 6, 'held lines moved the cursor');
  assert.equal(w.finished(), false);
  assert.equal(w.out(), '');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'handshake.json'), 'utf8')).ack.id, 'p1');
  // docs/adr/2026-11-06-1100-only-typed-thread-messages-wake-the-orchestrator.md: a button tap changes the card or starts
  // an agent in the board server, so it wakes nobody; text typed with Grill, Prototype or Visual goes to that agent.
  line('b1', 'card-hold', { key: 'w/A1', hold: true });
  line('b2', 'card-hold', { key: 'w/A1', hold: false });
  line('b3', 'card-done', { key: 'w/A3' });
  line('b4', 'card-unbump', { key: 'w/A1' });
  line('b5', 'card-unblocked', { key: 'w/A4' });
  line('b6', 'grill-more', { key: 'w/A1', text: 'Ask about the footer' });
  line('b7', 'prototype-request', { key: 'w/A1' });
  line('b8', 'visual-request', { key: 'w/A1', text: 'Draw it' });
  await w.pass();
  assert.equal(JSON.parse(fs.readFileSync(cursor, 'utf8'))['data/events.jsonl'], 14, 'tap lines moved the cursor');
  assert.equal(w.finished(), false);
  assert.equal(w.out(), '');
  line('w1', 'item-message', { key: 'w/A1', text: 'Wake' });
  line('w2', 'board-ask', { from: { route: 'other' }, text: 'Which port?' });
  assert.equal(await w.run(), 0);
  const lines = w.out().split('\n');
  const at = (kind) => lines.findIndex((l) => l.includes(`"kind":"${kind}"`));
  assert.ok(at('main-pulled') >= 0 && at('main-pulled') < at('settings') && at('settings') < at('reviewers-removed') && at('reviewers-removed') < at('reviewers-added') && at('reviewers-added') < at('repo-changed') && at('repo-changed') < at('ping') && at('ping') < at('card-hold'));
  assert.ok(lines.includes('ping p1 from the hub answered'));
  assert.equal(JSON.parse(fs.readFileSync(cursor, 'utf8')).$quietHeld, undefined);
  // docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md: the event
  // printed in full is stamped delivered at the wake; the record-only lines aren't, nor is the owner's message, which is
  // only signalled and turns thinking at its inbox read
  // (docs/adr/2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md). The board's first stamp is the watcher's start, so the message reads waiting until it is read.
  const delivered = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'delivered.json'), 'utf8'));
  assert.deepEqual(Object.keys(delivered.events), ['w2']);
  assert.ok(delivered.since < delivered.events.w2);
  assert.ok(lines.findIndex((l) => l.includes('"id":"b8"')) < lines.indexOf('new reply on A1: inbox read w/A1'), 'the taps print ahead of the message');
  assert.doesNotMatch(w.out(), /"id":"w1"|Wake/);
});

// docs/adr/2026-11-07-0115-the-orchestrator-sorts-new-tasks-itself.md
test('on a board a new task wakes the session with its signal and reads waiting until it is read', async (t) => {
  const { home, dir } = shop(t);
  const events = path.join(dir, 'data', 'events.jsonl');
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  const w = inProcess(t, home, { pid: 900001 });
  await w.pass();
  fs.appendFileSync(events, JSON.stringify({ id: 'a1', kind: 'ask', ts: new Date().toISOString(), data: { text: 'New task' } }) + '\n');
  assert.equal(await w.run(), 0);
  const stdout = w.out();
  assert.ok(stdout.split('\n').includes('new ask on task a1: inbox read'), stdout);
  assert.doesNotMatch(stdout, /New task/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'delivered.json'), 'utf8')).events ?? {}, {});
});

// docs/adr/2026-11-10-1056-the-owners-words-reach-the-orchestrator-after-its-next-tool-call.md
test('a wake signals a message read mid-task again, tagged already read', async (t) => {
  const { home, dir, add } = shop(t);
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  fs.appendFileSync(path.join(dir, 'data', 'events.jsonl'), JSON.stringify({ id: 'm1', kind: 'item-message', ts: new Date().toISOString(), data: { key: 'w/A1', text: 'Blue' } }) + '\n');
  add('ask');
  write(path.join(dir, 'data', 'delivered.json'), { since: '2026-11-01T00:00:00.000Z', events: { m1: new Date().toISOString() } });
  const w = inProcess(t, home, { pid: 900001 });
  assert.equal(await w.run(), 0);
  const stdout = w.out();
  assert.match(stdout, /^already read: new reply on A1: inbox read w\/A1\nnew ask on task ask: inbox read$/m);
});

test('a wait prints in full once, then a repeat collapses into one still-waiting line naming every key until its line changes', async (t) => {
  const home = tempDir('collapse-waits-');
  const dir = path.join(home, 'site');
  const events = path.join(dir, 'data', 'events.jsonl');
  const waitsFile = path.join(dir, 'data', 'orchestrator-waits.json');
  const wait = (kind, ref, extra = {}) => ({ key: `w/${ref}`, ref, title: ref, kind, since: '2026-11-04T10:00:00.000Z', picked: null, next: 'Act', ...extra });
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir, watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  write(waitsFile, { waits: [wait('calls', 'T-373'), wait('calls', 'T-368'), wait('staging', 'T-245')] });
  write(path.join(dir, 'data', '.watch-cursor-s1.json'), { 'data/events.jsonl': 0 });
  write(events, '');
  const wake = async (n) => {
    fs.appendFileSync(events, JSON.stringify({ id: `e${n}`, kind: 'item-message', ts: new Date().toISOString() }) + '\n');
    const w = inProcess(t, home, { pid: 900100 + n });
    await w.run();
    return w.out().split('\n').filter((l) => l.startsWith('waits'));
  };
  const first = await wake(1);
  assert.equal(first.length, 3);
  assert.ok(first.every((l) => !l.startsWith('waits still')));
  const again = ' (their next steps again: board.mjs --site shop waits)';
  assert.deepEqual(await wake(2), [`waits still waiting: calls T-373, T-368 · staging T-245${again}`]);
  // A pick-up changes one wait's line, and a new wait is new; the others stay collapsed.
  write(waitsFile, { waits: [wait('calls', 'T-373', { picked: '2026-11-04T11:00:00.000Z' }), wait('calls', 'T-368'), wait('staging', 'T-245'), wait('answer', 'T-9')] });
  assert.deepEqual(await wake(3), [
    'waits calls T-373 w/T-373 since 2026-11-04T10:00:00.000Z, picked up 2026-11-04T11:00:00.000Z: Act',
    'waits answer T-9 w/T-9 since 2026-11-04T10:00:00.000Z: Act',
    `waits still waiting: calls T-368 · staging T-245${again}`,
  ]);
});

// docs/adr/2026-12-04-1409-a-waits-next-step-can-be-read-again.md
test('board waits prints every open wait in full again, or the named tasks\' alone, and leaves the watcher\'s repeats collapsed', async (t) => {
  const home = tempDir('reprint-waits-');
  const dir = path.join(home, '.claude', 'kickflip', 'sites', 'shop');
  const events = path.join(dir, 'data', 'events.jsonl');
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir, watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  write(path.join(dir, 'data', 'orchestrator-waits.json'), { waits: [
    { key: 'w/T-1', ref: '#7', title: 'Fix it\nAlso prototype', kind: 'intake', since: '2026-11-04T10:00:00.000Z', picked: null, next: 'Triage it.' },
    { key: 'w/T-2', ref: 'T-2', title: 'Two', kind: 'calls', since: '2026-11-04T10:05:00.000Z', picked: '2026-11-04T10:06:00.000Z', next: 'Verify the calls', bumpedAt: '2026-11-04T09:00:00.000Z' },
    { key: 'w/T-2', ref: 'T-2', title: 'Two', kind: 'reply', since: '2026-11-04T10:07:00.000Z', picked: null, next: 'Answer it' },
  ] });
  write(path.join(dir, 'data', '.watch-cursor-s1.json'), { 'data/events.jsonl': 0 });
  write(events, '');
  const wake = async (n) => {
    fs.appendFileSync(events, JSON.stringify({ id: `e${n}`, kind: 'item-message', ts: new Date().toISOString() }) + '\n');
    const w = inProcess(t, home, { pid: 900300 + n });
    await w.run();
    return w.out().split('\n').filter((l) => l.startsWith('waits'));
  };
  const board = (...args) => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('../board/bin/board.mjs', import.meta.url)), '--site', 'shop', ...args], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
    return { code: r.status, lines: r.stdout.split('\n').filter(Boolean), err: r.stderr };
  };
  const full = await wake(1);
  assert.equal(full.length, 3);
  assert.deepEqual(board('waits'), { code: 0, lines: full, err: '' });
  // A task is named by its key or its ref, and every wait it has prints.
  assert.deepEqual(board('waits', 'w/T-2').lines, full.slice(1));
  assert.deepEqual(board('waits', '#7').lines, full.slice(0, 1));
  assert.deepEqual(board('waits', '#7', 'T-2').lines, full);
  assert.deepEqual(board('waits', 'w/T-9').lines, ['no wait on you for w/T-9']);
  assert.match((await wake(2)).join('\n'), /^waits still waiting: intake #7 · calls T-2 · reply T-2 /);
  write(path.join(dir, 'data', 'orchestrator-waits.json'), { waits: [] });
  assert.deepEqual(board('waits').lines, ['nothing waits on you']);
});

test('an intake wait line carries its whole text on the one line ahead of the next step, line breaks as " | "', async (t) => {
  const home = tempDir('intake-text-');
  const dir = path.join(home, 'site');
  const events = path.join(dir, 'data', 'events.jsonl');
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir, watch: ['data/events.jsonl'], owner: { session: 's1' } } } });
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  write(path.join(dir, 'data', 'orchestrator-waits.json'), { waits: [{ key: 'w/T-1', ref: 'T-1', title: 'Fix it\nAlso prototype', kind: 'intake', since: '2026-11-04T10:00:00.000Z', picked: null, next: 'Act.' }] });
  write(path.join(dir, 'data', '.watch-cursor-s1.json'), { 'data/events.jsonl': 0 });
  write(events, JSON.stringify({ id: 'e1', kind: 'item-message', ts: new Date().toISOString() }) + '\n');
  const w = inProcess(t, home, { pid: 900200 });
  await w.run();
  assert.deepEqual(w.out().split('\n').filter((l) => l.startsWith('waits')), ['waits intake T-1 w/T-1 since 2026-11-04T10:00:00.000Z: The ask, whole: Fix it | Also prototype. Next: Act.']);
});

test('a session reads gone only on a second gone reading in a row, and a reading in between resets it', async () => {
  const readings = ['torn read', null, 'torn read', 'torn read', null];
  const gone = confirmed(() => readings.shift());
  assert.deepEqual([await gone(), await gone(), await gone(), await gone(), await gone()], [null, null, null, 'torn read', null]);
});

test('a watcher whose session reads gone once, then alive, keeps running; two readings in a row end it and are recorded', async (t) => {
  const { home, watcherRecord } = shop(t);
  const readings = ['one bad read', null, 'one bad read', 'one bad read'];
  const w = inProcess(t, home, { pid: 900001, gone: confirmed(() => (readings.length ? readings.shift() : 'stays gone')) });
  assert.equal(await w.run(), 0);
  assert.equal(readings.length, 0, 'the first bad read did not end it');
  assert.equal(watcherRecord().gone_by, 'one bad read');
  assert.equal(w.out(), '');
});

// docs/adr/2026-12-08-0300-a-boards-event-log-and-waits-records-are-day-files.md
test("a board's watcher reads a day's file to its end, then the next day's, and wakes on the waits records' own day files", async (t) => {
  const { home, dir } = shop(t);
  fs.rmSync(path.join(dir, 'data', 'events.jsonl'));
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  const day = (base, d) => path.join(dir, 'data', `${base}-2026-12-0${d}.jsonl`);
  const add = (file, e) => fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), data: {}, ...e }) + '\n');
  const cursor = path.join(dir, 'data', '.watch-cursor-s1.json');
  // History in the waits records before this watcher's cursor named them never wakes it.
  add(day('waits-history', 6), { id: 'w0', kind: 'orchestrator-waits', data: { opened: [{ key: 'w/A0' }] } });
  add(day('events', 6), { id: 'e0', kind: 'suite-passed' });
  write(cursor, { 'data/events.jsonl': { day: '2026-12-06', line: 1 } });
  const w = inProcess(t, home, { pid: 900001 });
  await w.pass();
  assert.deepEqual(JSON.parse(fs.readFileSync(cursor, 'utf8')), { 'data/events.jsonl': { day: '2026-12-06', line: 1 }, 'data/waits-history.jsonl': { day: '2026-12-06', line: 1 } });
  // A line written to the old day's file across midnight is read before the new day's.
  add(day('events', 7), { id: 'e2', kind: 'suite-passed', data: { prs: [] } });
  add(day('events', 6), { id: 'e1', kind: 'suite-passed' });
  add(day('waits-history', 7), { id: 'w1', kind: 'orchestrator-waits', data: { opened: [{ key: 'w/A1' }] } });
  assert.equal(await w.run(), 0);
  const events = w.out().split('\n').filter((l) => l.startsWith('event ')).map((l) => [l.split(' ')[1], JSON.parse(l.slice(l.indexOf('{'))).id]);
  assert.deepEqual(events, [['data/events.jsonl', 'e1'], ['data/events.jsonl', 'e2']]);
  // The waits' record, read last, prints as its plain line alone.
  assert.match(w.out(), /"id":"e2"[^]*\nwaiting on you now: w\/A1\n/);
  assert.deepEqual(JSON.parse(fs.readFileSync(cursor, 'utf8')), { 'data/events.jsonl': { day: '2026-12-07', line: 1 }, 'data/waits-history.jsonl': { day: '2026-12-07', line: 1 } });
});

// docs/adr/2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md
test('a line written wakes the watcher at once, whoever wrote it, with no sleep ending', async (t) => {
  for (const kind of ['item-message', 'owner-answer', 'suite-passed']) {
    const { home, add } = shop(t);
    let fire;
    let closed = false;
    const w = inProcess(t, home, { pid: 900001, hear: (_, heard) => { fire = heard; return () => { closed = true; }; } });
    await w.pass();
    assert.equal(w.finished(), false);
    add(kind);
    fire();
    assert.equal(await w.done, 0);
    assert.match(w.out(), new RegExp(`"kind":"${kind}"`));
    assert.equal(closed, true, 'it stops listening as it exits');
  }
});

test('a line written during a look starts another look, so none is missed', async (t) => {
  const { home, add } = shop(t);
  let fire;
  let looks = 0;
  const w = inProcess(t, home, { pid: 900001, hear: (_, heard) => { fire = heard; return () => {}; }, gone: () => { looks += 1; if (looks === 1) fire(); return false; } });
  await w.pass();
  assert.equal(looks, 2, 'the second look needed no sleep to end');
  add('ask');
  assert.equal(await w.run(), 0);
});

test('half a line written wakes nobody and moves no cursor, and the rest of it wakes the watcher once with the whole line', async (t) => {
  for (const [log, e, said] of /** @type {[string, any, (line: string) => string][]} */ ([
    ['events.jsonl', { id: 'g1', kind: 'suite-passed', ts: '2026-12-22T10:00:00.000Z', data: { prs: [] } }, (line) => `event data/events.jsonl ${line}`],
    ['waits-history.jsonl', { id: 'w1', kind: 'orchestrator-waits', ts: '2026-12-22T10:00:00.000Z', data: { opened: [{ key: 'w/A1', kind: 'calls', since: '2026-12-22T10:00:00.000Z' }], again: [] } }, () => 'waiting on you now: w/A1'],
  ])) {
    const { home, dir } = shop(t);
    write(path.join(dir, 'board.json'), { title: 'Shop' });
    write(path.join(dir, 'data', 'waits-history.jsonl'), '');
    const cursor = path.join(dir, 'data', '.watch-cursor-s1.json');
    const start = { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 };
    write(cursor, start);
    const file = path.join(dir, 'data', log);
    const line = JSON.stringify(e);
    // Cut inside the data, where the kind can already be read.
    const half = line.length - 10;
    fs.appendFileSync(file, line.slice(0, half));
    const w = inProcess(t, home, { pid: 900001 });
    await w.pass(2);
    assert.deepEqual([w.finished(), w.out(), JSON.parse(fs.readFileSync(cursor, 'utf8'))], [false, '', start], log);
    fs.appendFileSync(file, `${line.slice(half)}\n`);
    assert.equal(await w.run(), 0);
    assert.equal(w.out().split('\n')[0], said(line));
    const next = inProcess(t, home, { pid: 900002 });
    await next.pass(2);
    assert.equal(next.finished(), false, 'the line wakes once');
  }
});

test("only the watched logs' own files are heard: neither the watcher's record nor its cursor, and a folder that can't be watched is no error", async (t) => {
  const dir = tempDir('hear-logs-');
  const names = [];
  const logs = ['events-2026-12-22.jsonl', 'waits-history-2026-12-22.jsonl'];
  const close = logChanges([path.join(dir, 'events.jsonl'), path.join(dir, 'waits-history.jsonl')], (name) => names.push(name));
  t.after(close);
  assert.deepEqual(names, [undefined], 'it starts with a look, for what is already written');
  // macOS may never report a write made as listening starts, so it writes again until both logs are heard. Awaiting each
  // write lets the reports in; the count of rounds ends a run that never hears one.
  for (let round = 0; round < 10000 && !logs.every((name) => names.includes(name)); round++) {
    for (const name of ['watcher.json', '.watch-cursor-s1.json', ...logs]) await fs.promises.writeFile(path.join(dir, name), '{}\n');
  }
  for (const name of logs) assert.ok(names.includes(name), `${name} is heard`);
  assert.deepEqual([...new Set(names.slice(1))].sort(), logs);
  logChanges([path.join(dir, 'gone', 'events.jsonl')], () => {})();
});

test("one send makes one wake: its wait's own record wakes nobody, before or after a relaunch, and any other wait does", async (t) => {
  const { home, dir } = shop(t);
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  const cursor = path.join(dir, 'data', '.watch-cursor-s1.json');
  write(cursor, { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 });
  const line = (log, e) => fs.appendFileSync(path.join(dir, 'data', log), JSON.stringify(e) + '\n');
  const wait = (/** @type {string} */ kind, /** @type {string} */ since, /** @type {any[]} */ again = []) => line('waits-history.jsonl', { id: `w-${since}-${kind}`, kind: 'orchestrator-waits', ts: since, data: { opened: [{ key: 'w/A1', ref: 'A1', title: 'One', kind, since, picked: null }], again } });
  const sends = [
    { kind: 'item-message', waitKind: 'reply', data: { key: 'w/A1', text: 'Blue' } },
    { kind: 'owner-answer', waitKind: 'answer', data: { id: 'q1', choice: 'a' } },
    { kind: 'ask', waitKind: 'intake', data: { text: 'New' } },
    { kind: 'builder-ask', waitKind: 'ask', data: { key: 'w/A1', ask: 'ask1', text: 'Which?' } },
  ];
  let n = 0;
  for (const { kind, waitKind, data } of sends) {
    const ts = `2026-12-22T10:00:0${n++}.000Z`;
    // The server stamps a builder's ask a moment after the thread line its wait begins at, which it carries.
    line('events.jsonl', kind === 'builder-ask' ? { id: `e${n}`, kind, ts: ts.replace('.000', '.040'), data: { ...data, at: ts } } : { id: `e${n}`, kind, ts, data });
    const woken = inProcess(t, home, { pid: 900000 + n });
    assert.equal(await woken.run(), 0, kind);
    wait(waitKind, ts);
    const next = inProcess(t, home, { pid: 900100 + n });
    await next.pass(2);
    assert.equal(next.finished(), false, `${kind}'s wait wakes nobody again`);
    assert.equal(JSON.parse(fs.readFileSync(cursor, 'utf8'))['data/waits-history.jsonl'], n, 'and is read');
  }
  // The same moment on another kind of wait, one no event told of, and a reminder each wake.
  const reminder = { key: 'w/A1', ref: 'A1', kind: 'reply', since: '2026-12-22T10:00:00.000Z', next: 'Reply' };
  for (const { kind, since, again } of [{ kind: 'unasked', since: '2026-12-22T10:00:01.000Z' }, { kind: 'calls', since: '2026-12-22T10:01:00.000Z' }, { kind: 'reply', since: reminder.since, again: [reminder] }]) {
    wait(kind, since, again);
    const w = inProcess(t, home, { pid: 900200 });
    await w.pass();
    assert.equal(w.finished(), true, kind);
    assert.match(w.out(), /^(waiting on you now: A1 "One"|still waiting on you: A1 reply for )/m);
  }
  // A wait its builder's ask opened while the build was paused is news again once it is owed.
  line('waits-history.jsonl', { id: 'owed', kind: 'orchestrator-waits', ts: '2026-12-22T11:00:00.000Z', data: { opened: [{ key: 'w/A1', kind: 'ask', since: '2026-12-22T10:00:03.000Z', owed: '2026-12-22T11:00:00.000Z' }], again: [] } });
  const owed = inProcess(t, home, { pid: 900300 });
  await owed.pass();
  assert.equal(owed.finished(), true);
  assert.match(owed.out(), /waiting on you now: w\/A1/);
});

test('a waits-history record prints nothing at the next wake', async (t) => {
  const { home, dir } = shop(t);
  write(path.join(dir, 'board.json'), { title: 'Shop' });
  write(path.join(dir, 'data', '.watch-cursor-s1.json'), { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 });
  fs.appendFileSync(path.join(dir, 'data', 'waits-history.jsonl'), JSON.stringify({ id: 'h1', kind: 'waits-history', ts: '2026-12-22T10:00:00.000Z', data: { opened: [{ key: 'w/A1', kind: 'checking', owed: null }], cleared: [] } }) + '\n');
  const quiet = inProcess(t, home, { pid: 900001 });
  await quiet.pass(2);
  assert.equal(quiet.finished(), false);
  fs.appendFileSync(path.join(dir, 'data', 'events.jsonl'), JSON.stringify({ id: 'g1', kind: 'suite-passed', ts: '2026-12-22T10:00:01.000Z', data: { prs: [] } }) + '\n');
  assert.equal(await quiet.run(), 0);
  assert.match(quiet.out(), /"kind":"suite-passed"/);
  assert.doesNotMatch(quiet.out(), /waits-history (received|on)|"kind":"waits-history"/);
});

test("a wake lists the messages on the orchestrator's topic first and says to read them before anything else", async (t) => {
  const { home, dir } = shop(t);
  write(path.join(dir, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 'w' });
  write(path.join(dir, 'data', 'items.json'), { items: [{ id: 'A1', title: 'One', lane: 'progress' }, { id: 'A2', title: 'Two', lane: 'progress' }] });
  write(path.join(dir, 'data', 'topic.json'), { key: 'w/A2', since: '2026-12-22T09:00:00.000Z', kept: true });
  write(path.join(dir, 'data', 'delivered.json'), { since: '2026-11-01T00:00:00.000Z', events: {} });
  for (const [id, key] of [['m1', 'w/A1'], ['m2', 'w/A2']]) fs.appendFileSync(path.join(dir, 'data', 'events.jsonl'), JSON.stringify({ id, kind: 'item-message', ts: new Date().toISOString(), data: { key, text: 'Blue' } }) + '\n');
  const w = inProcess(t, home, { pid: 900001 });
  assert.equal(await w.run(), 0);
  assert.deepEqual(w.out().split('\n').slice(0, 3), ['new reply on A2: inbox read w/A2', 'new reply on A1: inbox read w/A1',
    'read first: run board.mjs --site shop inbox read now, with reading this output and before anything else']);
});

test("a watcher's start tells its board server, so the turn's end reaches the page at once", async (t) => {
  const { home, dir } = shop(t);
  const told = [];
  t.after(tellOnWrite(dir, (file) => told.push(file)));
  const w = inProcess(t, home, { pid: 900007 });
  await w.pass();
  const watcherFile = path.join(dir, 'data', 'watcher.json');
  assert.ok(told.includes(watcherFile), `told: ${told.join(', ')}`);
  assert.equal(JSON.parse(fs.readFileSync(watcherFile, 'utf8')).pid, 900007);
});

// docs/adr/2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md
test("a watcher's start carries the last wake, through a relaunch that never woke", async (t) => {
  const { home, dir } = shop(t);
  const watcherFile = path.join(dir, 'data', 'watcher.json');
  const lastWake = () => JSON.parse(fs.readFileSync(watcherFile, 'utf8')).last_wake;
  write(watcherFile, { pid: 900001, since: '2026-12-23T09:00:00.000Z', woke_at: '2026-12-23T10:00:00.000Z', exited_at: '2026-12-23T10:00:01.000Z' });
  for (const pid of [900008, 900009]) {
    await inProcess(t, home, { pid }).pass();
    assert.equal(lastWake(), '2026-12-23T10:00:00.000Z', String(pid));
  }
});
