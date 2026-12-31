// [The base branch's own build gives way to all other work](../docs/adr/2026-12-29-2115-the-base-branchs-own-build-gives-way-to-all-other-work.md)
// Main's build in the host's one line: stopped by other work unless the owner tapped it, and what their tap does to it.
import './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { commit, git, manager, manifest, oneServer, repo, setManager, setScript, signal, signals, site, start, state, tick, tryManager, write } from './try-fixture.mjs';
import { holdingTurn, runningNow, waitingNow } from '../board/turn-line.mjs';

const MAIN = '/orch main';
const main = () => state().main;
const log = () => fs.readFileSync(path.join(site, 'data/try/main.log'), 'utf8');
const gate = () => /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
const fresh = () => setManager(tryManager({ answers: async () => true, log() {} }));
const tapMain = () => start({ key: 'main', tap: true });
// The base branch's newest commit, whose build runs body.
function tip(body) {
  setScript(body, repo);
  const sha = commit(repo, 'tip');
  git(repo, 'update-ref', 'refs/remotes/origin/main', sha);
  return sha;
}
// A build that says name on socket and runs on until it is stopped.
const endless = (socket, name) => `${signal(socket, name)} setInterval(() => {}, 1000);`;
const server = (port) => `console.log('port ${port}'); setInterval(() => {}, 1000);`;
// name's work, joined to the line: has resolves once it holds the turn, waits once it waits for it.
/** @param {string} name @param {any} [ask] */
function work(name, ask) {
  const has = gate();
  const waits = gate();
  const over = gate();
  const done = holdingTurn(name, async () => { has.resolve(); await over.promise; }, { ...ask, onWait: () => waits.resolve() });
  return { has: has.promise, waits: waits.promise, release: () => { over.resolve(); return done; } };
}
const cards = async (entries) => (await entries).map((e) => e.card);
const waiting = () => manager.when('main', (entry) => entry.waits);

test('other work that joins stops an automatic build, which waits behind it with the old version up, then builds the newest commit', async () => {
  const said = await signals();
  fresh();
  const first = tip(server(32123));
  await tick();
  await manager.settled();
  assert.deepEqual([main().state, await runningNow()], ['ready', []]);
  tip(endless(said, 'second'));
  await tick();
  const building = await said.next();
  assert.deepEqual([main().state, main().newest], ['running', true]);
  const third = tip(server(32124));
  await tick();
  assert.deepEqual([main().state, main().newest], ['running', false], 'a newer commit alone stops nothing');
  const land = work('T-8');
  await land.has;
  await building.closed;
  await waiting();
  assert.deepEqual([await cards(runningNow()), await cards(waitingNow())], [['T-8'], [MAIN]]);
  assert.deepEqual([main().state, main().waits, main().newest, main().error, main().serving.sha], ['running', "next, after T-8's tests", true, undefined, first]);
  assert.equal(log(), '', 'giving way is no failure');
  await land.release();
  await manager.settled();
  assert.deepEqual([main().state, main().sha, main().waits, main().serving], ['ready', third, undefined, undefined]);
});

// The board's branch can change under a build, which still names what it then builds again by the new one.
for (const same of [true, false]) {
  test(`an automatic build that gives way after the board's branch changed to ${same ? 'the same' : 'another'} commit builds the new branch`, async (t) => {
    const said = await signals();
    fresh();
    const first = tip(endless(said, 'main'));
    await tick();
    const building = await said.next();
    let trunk = first;
    if (!same) {
      setScript(server(32123), repo);
      trunk = commit(repo, 'trunk');
    }
    git(repo, 'update-ref', 'refs/remotes/origin/trunk', trunk);
    manifest.sites.orch.branch = 'trunk';
    await tick();
    assert.deepEqual([main().sha, main().branch], [first, same ? 'trunk' : 'main'], 'another commit keeps the name of what builds');
    const land = work('T-8');
    // A held turn would hang the tests after a failure here.
    t.after(land.release);
    await land.has;
    await building.closed;
    await waiting();
    assert.deepEqual([main().sha, main().branch], [trunk, 'trunk']);
  });
}

test('an automatic build waits behind work asked after it, a blocked task’s too', async () => {
  fresh();
  const first = work('T-1');
  await first.has;
  tip(server(32123));
  await tick();
  const blocked = work('T-2', { check: true, blocked: true });
  await blocked.waits;
  assert.deepEqual(await cards(waitingNow()), ['T-2', MAIN]);
  await first.release();
  await blocked.has;
  assert.equal(main().state, 'running');
  await blocked.release();
  await manager.settled();
  assert.equal(main().state, 'ready');
});

test('a tap while the newest commit builds restarts nothing, and the build then gives way to no other work', async () => {
  const said = await signals();
  fresh();
  tip(endless(said, 'main'));
  await tick();
  await said.next();
  const before = main();
  assert.equal(before.tap, undefined);
  assert.deepEqual(await tapMain(), { status: 'started' });
  assert.deepEqual(main(), { ...before, tap: true });
  assert.deepEqual((await runningNow()).map((e) => [e.card, e.tap, e.yields]), [[MAIN, true, false]]);
  const land = work('T-8');
  await land.waits;
  await tapMain();
  await tick();
  assert.deepEqual([await cards(runningNow()), await cards(waitingNow()), main().since], [[MAIN], ['T-8'], before.since]);
  await manager.stop();
  await land.has;
  await land.release();
});

test('a tap on a waiting build moves it among the owner’s taps, in the order tapped', async () => {
  fresh();
  const first = work('T-1');
  await first.has;
  tip(server(32123));
  await tick();
  const [asked] = await waitingNow();
  const land = work('T-2');
  await land.waits;
  const build = work('T-3', { kind: 'build', check: true, tap: true });
  await build.waits;
  assert.deepEqual(await cards(waitingNow()), ['T-3', 'T-2', MAIN]);
  await assert.rejects(start({ key: 'main' }), /already running for main/, 'an agent takes nothing over');
  await tapMain();
  const line = await waitingNow();
  assert.deepEqual([line.map((e) => e.card), line[1].id, line[1].tap, main().tap], [['T-3', MAIN, 'T-2'], asked.id, true, true]);
  await Promise.all([first.release(), build.release()]);
  await land.has;
  assert.equal(main().state, 'ready', 'it was up before the land began');
  assert.equal(main().tap, undefined, 'the tap was on that one build');
  await land.release();
});

test('a tap while an older commit builds stops it and builds the newest as the owner’s', async () => {
  const said = await signals();
  fresh();
  tip(endless(said, 'old'));
  await tick();
  const old = await said.next();
  const newest = tip(endless(said, 'new'));
  await tapMain();
  await old.closed;
  assert.equal((await said.next()).text, 'new');
  assert.deepEqual([main().state, main().sha, main().tap, main().newest], ['running', newest, true, true]);
  const land = work('T-8');
  await land.waits;
  assert.deepEqual(await cards(runningNow()), [MAIN]);
  await manager.stop();
  await land.has;
  await land.release();
});

test('a tap on a failed build builds the newest commit, not the one that failed, and its tap ends with it', async () => {
  fresh();
  const failed = tip('process.exit(3);');
  await tick();
  await manager.settled();
  assert.deepEqual([main().state, main().sha], ['failed', failed]);
  const newest = tip('process.exit(4);');
  const first = work('T-1');
  await first.has;
  await tapMain();
  assert.deepEqual([(await waitingNow()).map((e) => [e.card, e.tap]), main().sha, main().tap], [[[MAIN, true]], newest, true]);
  await first.release();
  await manager.settled();
  assert.deepEqual([main().state, main().sha, main().tap], ['failed', newest, undefined]);
});

test('a tapped build the hub’s stop interrupted is the owner’s in the next hub too, and one that was up is not', async () => {
  const said = await signals();
  fresh();
  tip(endless(said, 'main'));
  await tick();
  await said.next();
  await tapMain();
  await manager.stop();
  fresh();
  const land = work('T-1');
  await land.has;
  await tick();
  assert.deepEqual((await waitingNow()).map((e) => [e.card, e.tap, e.yields]), [[MAIN, true, false]]);
  assert.equal(main().tap, true);
  await manager.stop();
  // As an older kickflip left it: the tap of a retry kept on a Main that was up, and no word on whether it was the newest.
  const saved = state();
  saved.kind = 'web';
  saved.main = { ...saved.main, state: 'ready', tap: true };
  delete saved.main.newest;
  write(path.join(site, 'data/try.json'), saved);
  fresh();
  await tick();
  assert.deepEqual((await waitingNow()).map((e) => [e.card, e.tap, e.yields]), [[MAIN, false, true]]);
  await manager.stop();
  await land.release();
});

// A next version whose build stops the old one, a server on 32123, before its own answers: for its port, or on a second
// try, once it has been refused beside it.
for (const [how, next] of [['takes the old version’s port', server(32123)], ['is refused beside the old version', oneServer(32124)]]) {
  // → that build with the old version down and its own server not answering until up is called.
  const underWay = async () => {
    const said = await signals();
    const logs = [];
    let answers = true;
    setManager(tryManager({ answers: async () => answers, log: (line) => logs.push(line) }));
    tip(oneServer(32123));
    await tick();
    await manager.settled();
    assert.equal(main().state, 'ready');
    answers = false;
    const sha = tip(`${next} ${signal(said, 'next')}`);
    await tick();
    const building = await said.next();
    await manager.when('main', (entry) => !entry.serving);
    return { sha, building, up: () => { answers = true; }, refusals: () => logs.filter((line) => line.includes('refused to run beside the old one')).length };
  };

  test(`an automatic build that ${how} gives way too, with nothing up until the line is empty`, async () => {
    const { sha, building, up, refusals } = await underWay();
    const refused = refusals();
    const land = work('T-8');
    await land.has;
    await building.closed;
    await waiting();
    assert.deepEqual([await cards(runningNow()), await cards(waitingNow())], [['T-8'], [MAIN]]);
    assert.deepEqual([main().state, main().waits, main().error, main().serving, main().https], ['running', "next, after T-8's tests", undefined, undefined, undefined]);
    assert.equal(manager.lookup('orch', 'main', { manifest }), null);
    up();
    await land.release();
    await manager.settled();
    assert.deepEqual([main().state, main().sha, main().waits, refusals()], ['ready', sha, undefined, refused]);
  });

  test(`a build that ${how} finishes before other work once the owner taps it`, async () => {
    const { sha, up } = await underWay();
    await tapMain();
    const land = work('T-8');
    await land.waits;
    assert.deepEqual([await cards(runningNow()), await cards(waitingNow())], [[MAIN], ['T-8']]);
    up();
    await land.has;
    assert.deepEqual([main().state, main().sha], ['ready', sha]);
    await land.release();
  });

  test(`a tap on a build that ${how} and gave way puts it ahead, and it then finishes`, async () => {
    const { sha, up } = await underWay();
    const land = work('T-8');
    await land.has;
    await waiting();
    const check = work('T-9');
    await check.waits;
    await tapMain();
    assert.deepEqual(await cards(waitingNow()), [MAIN, 'T-9']);
    await land.release();
    await manager.when('main', (entry) => !entry.waits);
    assert.deepEqual([await cards(runningNow()), await cards(waitingNow())], [[MAIN], ['T-9']]);
    up();
    await check.has;
    assert.deepEqual([main().state, main().sha], ['ready', sha]);
    await check.release();
  });
}
