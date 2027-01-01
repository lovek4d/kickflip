import { home, bin, inProcessHub } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { advance, buildNow, calls, clock, commit, copy, fakeRelays, git, kill, manager, manifest, prober, repo, script, setManager, setScript, signal, signals, site, start, state, tailnet, thread, tick, tryManager, until, worktree, write } from './try-fixture.mjs';

test('the hub build route enforces loopback and fixed inputs', async (t) => {
  setScript("require('node:http').createServer((req, res) => res.end('ok')).listen(0, '127.0.0.1', function () { console.log('port ' + this.address().port); });");
  const web = path.join(home, '.claude/kickflip');
  write(path.join(web, 'manifest.json'), manifest);
  write(path.join(web, 'settings.json'), { quiet: { start: '23:59', end: '00:00', hold: false } });
  // Try builds wait until the tailnet serves the hub (readiness.mjs), which the fake tailnet always does.
  const { port } = await inProcessHub(t);
  // Resolves once the board's try.json holds a ready w/A1: read again every 20 ms, as a missed file event would hang a watch.
  const ready = () => new Promise((resolve) => {
    const timer = setInterval(() => { if (state().cards['w/A1']?.state === 'ready') { clearInterval(timer); resolve(); } }, 20);
  });
  // POSTs body to the hub's /_hub/<route> → its status code. http.request, not fetch, so a test can set Host.
  const call = (route, body, headers = {}) => new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: `/_hub/${route}`, method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (response) => {
      response.resume(); response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', reject); request.end(JSON.stringify(body));
  });
  const outside = [{ origin: 'https://mac.ts.net' }, { 'x-forwarded-for': '100.64.0.1' }, { host: 'mac.ts.net' }];
  const input = { route: 'orch', key: 'w/A1' };
  for (const headers of outside) assert.equal(await call('build', input, headers), 403);
  assert.equal(await call('build', { ...input, command: '/bin/sh' }), 400);
  assert.equal(await call('build', { ...input, key: 'main' }), 409);
  assert.equal(await call('build', input), 202);
  await ready();
  const kill = { ...input, build: buildNow() };
  for (const headers of outside) assert.equal(await call('kill', kill, headers), 403);
  assert.equal(await call('kill', { ...kill, anyway: true }), 400);
  assert.equal(await call('kill', input), 400, 'a Kill names its build');
  assert.equal(await call('kill', kill), 200);
  assert.equal(state().cards['w/A1'].state, undefined);
  assert.equal(await call('kill', kill), 200, 'its build over, it does nothing');
  for (const headers of outside) assert.equal(await call('pull', { route: 'orch' }, headers), 403);
  assert.equal(await call('pull', { route: 'orch', key: 'main' }), 400);
  assert.equal(await call('pull', { route: 'orch' }), 200);
});

test('a running script with no port fails after sixty minutes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  setScript('setInterval(() => {}, 1000);');
  await start();
  t.mock.timers.tick(59 * 60_000);
  assert.equal(state().cards['w/A1'].state, 'running');
  t.mock.timers.tick(60_000);
  await manager.settled();
  assert.equal(thread().length, 1);
  assert.equal(state().cards['w/A1'].state, 'failed');
  assert.match(thread()[0].detail, /No port line within 60 minutes/);
  t.mock.timers.reset();
});

test('an unanswered announced port fails after sixty seconds', async () => {
  const { answers, asked } = prober(() => false);
  setManager(tryManager({ now: () => clock, answers, log() {} }));
  setScript("console.log('port 32123'); setInterval(() => {}, 1000);");
  await start();
  await asked(32123);
  advance(61_000);
  await manager.settled();
  assert.equal(thread().length, 1);
  assert.equal(state().cards['w/A1'].state, 'failed');
  assert.match(thread()[0].detail, /Nothing answered.*60 seconds/);
});

test('shutdown kills the whole process group, escalating when a server ignores SIGTERM, with no failure message, and refuses new starts', async () => {
  // No grace: the stop escalates to SIGKILL at once, which the server needs.
  setManager(tryManager({ now: () => clock, log() {}, grace: 0 }));
  const up = await signals();
  const server = `process.on('SIGTERM', () => {}); ${signal(up, 'server')} setInterval(() => {}, 1000);`;
  setScript(`require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(server)}], { stdio: 'ignore' });
setInterval(() => {}, 1000);`);
  await start();
  const { closed } = await up.next();
  await manager.stop();
  // The server ignored SIGTERM, so its socket closes only once the SIGKILL reached it.
  await closed;
  assert.deepEqual(thread(), []);
  await assert.rejects(start(), /hub is stopping/);
});

test('a serve a hub restart can’t start again reads failed with one useful thread line, and a main failure survives a restart', async () => {
  setScript('process.exit(0);');
  fs.chmodSync(script(), 0o600);
  const sha = commit(worktree, 'not executable');
  write(path.join(site, 'data/try.json'), { kind: 'web', main: null, cards: { 'w/A1': { head: sha, sha, ahead: 1, script: true, state: 'ready' } } });
  setManager(tryManager({ log() {} }));
  await tick();
  assert.equal(state().cards['w/A1'].state, 'failed');
  assert.match(thread()[0].detail, /^Build script must be executable/);
  await tick();
  assert.equal(thread().length, 1);
  setScript('process.exit(0);', repo);
  const mainSha = commit(repo, 'main script');
  git(repo, 'update-ref', 'refs/remotes/origin/main', mainSha);
  await manager.stop();
  write(path.join(site, 'data/try.json'), { kind: 'web', cards: {}, main: { sha: mainSha, state: 'failed', script: true } });
  setManager(tryManager({ log() {} }));
  await manager.initialize(manifest);
  await tick();
  assert.equal(state().main.state, 'failed');
  assert.equal(fs.existsSync(path.join(home, '.claude/kickflip/try/orch-main-a')), false);
  assert.equal(fs.existsSync(path.join(home, '.claude/kickflip/try/orch-main-b')), false);
});

test('startup removes only unowned in-range ports', async () => {
  tailnet.serve({ 8499: 'x', 8500: 'x', 8599: 'x', 8600: 'x' });
  await manager.initialize(manifest);
  assert.deepEqual(calls(), ['served', 'unserve 8500', 'unserve 8599']);
});

test('a failed tailnet serve fails the run with its error and removes the port, and a served card whose server dies serves again', async (t) => {
  const relays = fakeRelays(t);
  setManager(tryManager({ answers: async () => true, log() {} }));
  tailnet.failServes(true);
  setScript("console.log('port 32123'); setInterval(() => {}, 1000);");
  await start();
  await manager.settled();
  assert.equal(thread().length, 1);
  assert.equal(state().cards['w/A1'].state, 'failed');
  assert.equal(state().cards['w/A1'].https, undefined);
  assert.match(thread()[0].detail, /Couldn't open try port 8500: fake tailnet refused/);
  assert.ok(relays[0].closed);
  assert.ok(calls().includes('unserve 8500'));
  tailnet.failServes(false);
  setScript("require('node:fs').writeFileSync('server.pid', String(process.pid)); console.log('port 32123'); setInterval(() => {}, 1000);");
  await start();
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready');
  assert.equal(state().cards['w/A1'].https, 8500);
  // A served card whose server is stopped outside the hub serves again on its port, with no thread line.
  const servedAgain = manager.next('w/A1', 'ready');
  const build = buildNow();
  process.kill(Number(fs.readFileSync(path.join(copy(), 'server.pid'), 'utf8')), 'SIGTERM');
  await servedAgain;
  await manager.settled();
  assert.equal(buildNow(), build, 'it is the same build, so a Kill tapped on it still ends it');
  assert.equal(relays.length, 3);
  assert.equal(state().cards['w/A1'].https, 8500);
  assert.equal(calls().filter((call) => call === 'unserve 8500').length, 2);
  assert.ok(relays.slice(0, 2).every((relay) => relay.closed));
  assert.equal(thread().length, 1);
});

test('card ports skip every board’s fixed main port, including closed boards, and release on Kill', async (t) => {
  fakeRelays(t);
  setManager(tryManager({ now: () => clock, answers: async () => true, log() {} }));
  const other = path.join(home, 'other');
  write(path.join(other, 'data/try.json'), { main_port: 8500 });
  manifest.closed = { other: { site: { dir: other } } };
  write(path.join(site, 'data/try.json'), { kind: 'web', main_port: 8501, cards: {} });
  setScript("console.log('port 32123'); setInterval(() => {}, 1000);");
  await start();
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready');
  assert.equal(state().cards['w/A1'].https, 8502);
  await kill();
  assert.ok(calls().includes('unserve 8502'));
  assert.equal(state().main_port, 8501);
  write(path.join(site, 'data/agents/A2.json'), { worktree: { path: worktree, repo } });
  await start({ key: 'w/A2' });
  await manager.settled();
  assert.equal(state().cards['w/A2'].state, 'ready');
  assert.equal(state().cards['w/A2'].https, 8502);
  manifest.sites = {};
  await tick();
  assert.equal(calls().filter((call) => call === 'unserve 8502').length, 2);
  assert.equal(state().cards['w/A2'], undefined);
});

test('exhausted try ports fail clearly without adding a serve entry', async () => {
  setManager(tryManager({ answers: async () => true, log() {} }));
  manifest.closed = {};
  for (let port = 8500; port <= 8599; port++) {
    const dir = path.join(home, `reserved-${port}`);
    write(path.join(dir, 'data/try.json'), { main_port: port });
    manifest.closed[port] = { site: { dir } };
  }
  setScript("console.log('port 32123'); setInterval(() => {}, 1000);");
  await start();
  await manager.settled();
  assert.equal(thread().length, 1);
  assert.match(thread()[0].detail, /No try ports available \(8500–8599\)/);
  assert.equal(calls().some((call) => call.startsWith('serve ')), false);
});

test('startup cleanup failure logs and still allows a build', async () => {
  const logs = [];
  setManager(tryManager({ log: (line) => logs.push(line) }));
  tailnet.failServes(true);
  await manager.initialize(manifest);
  tailnet.failServes(false);
  assert.match(logs[0], /try startup cleanup: fake tailnet refused/);
  setScript('process.exit(0);');
  await start();
  await manager.settled();
  assert.equal(state().cards['w/A1'].state, 'ready');
});

test('try builds refuse with 409 while waiting and main rebuilds wait without a failure', async () => {
  const reason = 'Try builds wait on Tailscale: Tailscale / is not serving the hub.';
  const launched = path.join(home, 'build-started');
  setScript(`require('node:fs').writeFileSync(${JSON.stringify(launched)}, 'yes');`);
  setScript(`require('node:fs').writeFileSync(${JSON.stringify(launched)}, 'yes');`, repo);
  commit(repo);
  const messages = [];
  setManager(tryManager({ waiting: async () => reason, log: (text) => messages.push(text) }));
  await assert.rejects(start(), (error) => error.status === 409 && error.message === reason);
  await tick();
  assert.equal(fs.existsSync(launched), false);
  assert.equal(state().main, null);
  assert.equal(Object.values(state().cards).some((card) => card.state === 'failed' || card.state === 'running'), false);
  assert.deepEqual(thread(), []);
  assert.deepEqual(messages, []);
});

// The manager's own probe, asking a page that starts its every response after delay ms of the test's clock: a probe that
// gives up sooner times out. → the time limit of each probe made.
function slowPage(t, delay) {
  const limits = [];
  t.mock.method(http, 'get', (options, respond) => {
    limits.push(options.timeout);
    const req = Object.assign(new EventEmitter(), { destroy: () => req.emit('error', new Error('socket hang up')) });
    queueMicrotask(() => {
      advance(Math.min(delay, options.timeout));
      if (delay <= options.timeout) respond({ destroy() {} });
      else req.emit('timeout');
    });
    return req;
  });
  return limits;
}

async function serveSlowPage(t, delay, options = {}) {
  fakeRelays(t);
  const limits = slowPage(t, delay);
  setManager(tryManager({ now: () => clock, log() {}, lingers: async () => false, ...options }));
  setScript("console.log('port 32123'); setInterval(() => {}, 1000);");
  commit(worktree);
  await start();
  await manager.settled();
  return limits;
}

test('a page that takes 1.5 seconds to start every response is served', async (t) => {
  const limits = await serveSlowPage(t, 1500);
  assert.equal(state().cards['w/A1'].state, 'ready');
  assert.deepEqual(limits, [60_000]);
});

test('a page that accepts and never answers fails at the end of the 60 seconds, after one probe', async (t) => {
  // The manager asks for the process table as it stops the failed script, which still runs: its next probe comes due then.
  t.mock.timers.enable({ apis: ['setInterval'] });
  const ps = async () => { await null; t.mock.timers.tick(250); return null; };
  const limits = await serveSlowPage(t, Infinity, { ps });
  assert.deepEqual([state().cards['w/A1'].state, state().cards['w/A1'].error], ['failed', 'Nothing answered on the build script’s port within 60 seconds.']);
  assert.deepEqual(limits, [60_000]);
});
