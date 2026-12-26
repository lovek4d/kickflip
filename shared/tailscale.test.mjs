import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { address, tailscaleDaemons,tailscaleArgv, daemonStatus, pickDaemon, tailscaleDaemon, repickDaemon, otherDaemons, answeredBy, recordedFault, daemonLabel, tailscaleRoot, servesHub, DARWIN_SOCKET, tailscaleInstallCommand, tailscaleInstallHint } from './tailscale.mjs';
import { tempDir } from './temp-dir.mjs';
import { shAwaits } from './test-helpers.mjs';

let home;
beforeEach(() => { home = fs.realpathSync(tempDir('kickflip-tailscale-')); });

const executable = (file, mode = 0o755) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '#!/bin/sh\n', { mode });
  return file;
};
const bundle = (apps) => path.join(apps, 'Tailscale.app', 'Contents', 'MacOS', 'Tailscale');
const settings = () => { try { return JSON.parse(fs.readFileSync(path.join(home, '.claude', 'kickflip', 'settings.json'), 'utf8')); } catch { return {}; } };
const writeSettings = (value) => { fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true }); fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'settings.json'), JSON.stringify(value)); };

// A Mac with brew's CLI on PATH and the GUI app installed.
function twoDaemons() {
  const apps = [path.join(home, 'Applications')];
  const brew = executable(path.join(home, 'bin', 'tailscale'));
  const app = executable(bundle(apps[0]));
  const options = { env: { PATH: path.join(home, 'bin') }, platform: 'darwin', apps, home };
  return { brew, app, options, tailscaled: { kind: 'tailscaled', cli: brew, socket: DARWIN_SOCKET }, gui: { kind: 'app', cli: app } };
}
const running = (id, host = id) => ({ BackendState: 'Running', Self: { ID: id, HostName: host } });

test('a Mac lists brew’s tailscaled, addressed by the first CLI on PATH with --socket, then the GUI app’s daemon by its bundle CLI; elsewhere the first CLI on PATH', () => {
  const apps = [path.join(home, 'Applications'), path.join(home, 'user', 'Applications')];
  const empty = path.join(home, 'empty');
  fs.mkdirSync(empty);
  const list = (PATH, platform = 'darwin') => tailscaleDaemons({ env: { PATH }, platform, apps });
  assert.deepEqual(list(empty), []);
  const userApp = executable(bundle(apps[1]));
  assert.deepEqual(list(empty), [{ kind: 'app', cli: userApp }]);
  const systemApp = executable(bundle(apps[0]));
  assert.deepEqual(list(empty), [{ kind: 'app', cli: systemApp }]);
  const first = executable(path.join(home, 'bin', 'tailscale'));
  executable(path.join(home, 'bin2', 'tailscale'));
  const PATH = [empty, path.join(home, 'bin'), path.join(home, 'bin2')].join(':');
  assert.deepEqual(list(PATH), [{ kind: 'tailscaled', cli: first, socket: '/var/run/tailscaled.socket' }, { kind: 'app', cli: systemApp }]);
  // Linux has no app bundle and one daemon, which its CLI reaches by default.
  assert.deepEqual(list(empty, 'linux'), []);
  assert.deepEqual(list(PATH, 'linux'), [{ kind: 'cli', cli: first }]);
});

test('a tailscale that isn’t an executable file isn’t listed, and PATH is read on every call', () => {
  const apps = [path.join(home, 'Applications')];
  const dir = path.join(home, 'bin');
  fs.mkdirSync(path.join(dir, 'tailscale'), { recursive: true });
  const list = () => tailscaleDaemons({ env: { PATH: dir }, platform: 'darwin', apps });
  assert.deepEqual(list(), []);
  executable(bundle(apps[0]), 0o644);
  assert.deepEqual(list(), []);
  fs.chmodSync(bundle(apps[0]), 0o755);
  assert.deepEqual(list(), [{ kind: 'app', cli: bundle(apps[0]) }]);
  fs.rmSync(path.join(dir, 'tailscale'), { recursive: true });
  executable(path.join(dir, 'tailscale'));
  assert.deepEqual(list().map((d) => d.kind), ['tailscaled', 'app']);
});

test('a daemon’s argv puts --socket before the command when it has one', () => {
  assert.deepEqual(tailscaleArgv({ kind: 'tailscaled', cli: '/opt/homebrew/bin/tailscale', socket: DARWIN_SOCKET }, ['status', '--json']),
    ['/opt/homebrew/bin/tailscale', ['--socket', DARWIN_SOCKET, 'status', '--json']]);
  assert.deepEqual(tailscaleArgv({ kind: 'app', cli: '/A/Tailscale', node: 'n1' }, ['version']), ['/A/Tailscale', ['version']]);
});

test('daemonStatus is the daemon’s status --json, run with its socket, else null', async () => {
  const log = path.join(home, 'argv');
  const cli = (body) => { const file = path.join(home, `cli-${Math.random()}`); fs.writeFileSync(file, `#!/bin/sh\necho "$@" > ${log}\n${body}\n`, { mode: 0o755 }); return file; };
  assert.deepEqual(await daemonStatus({ kind: 'tailscaled', cli: cli(`echo '{"BackendState":"Running"}'`), socket: '/tmp/s' }), { BackendState: 'Running' });
  assert.equal(fs.readFileSync(log, 'utf8').trim(), '--socket /tmp/s status --json');
  assert.deepEqual(await daemonStatus({ kind: 'app', cli: cli(`echo '{"BackendState":"Stopped"}'; exit 1`) }), { BackendState: 'Stopped' });
  assert.equal(await daemonStatus({ kind: 'app', cli: cli('echo "failed to connect to local tailscaled" >&2; exit 1') }), null);
  assert.equal(await daemonStatus({ kind: 'app', cli: path.join(home, 'missing') }), null);
});

// [A server that would wait on a command throws](../docs/adr/2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md)
// The CLI answers only once this process has written its gate, which a process waiting on it never would.
test("the PIN's address waits for a slow tailscale without holding its process", async () => {
  const gate = path.join(home, 'gate');
  const cli = path.join(home, 'slow-tailscale');
  const answer = JSON.stringify({ ...running('n'), CertDomains: ['mac.ts.net'], Self: { ID: 'n', DNSName: 'mac.ts.net.' } });
  fs.writeFileSync(cli, `#!/bin/sh\n${shAwaits(gate)}\necho '${answer}'\n`, { mode: 0o755 });
  const asked = address({ tailscale: { kind: 'cli', cli } });
  fs.writeFileSync(gate, '');
  assert.equal(await asked, 'https://mac.ts.net');
});

test('with both daemons running, the pick is the one serving / to the hub, else the app; it carries the node it answered as', async () => {
  const { tailscaled, gui } = twoDaemons();
  const status = (up) => (d) => up[d.kind] ?? null;
  const both = status({ tailscaled: running('nBrew'), app: running('nApp') });
  assert.deepEqual(await pickDaemon([tailscaled, gui], { status: both, serves: (d) => d.kind === 'tailscaled' }), { ...tailscaled, node: 'nBrew' });
  assert.deepEqual(await pickDaemon([tailscaled, gui], { status: both, serves: () => false }), { ...gui, node: 'nApp' });
  assert.deepEqual(await pickDaemon([tailscaled, gui], { status: status({ tailscaled: running('nBrew') }), serves: () => false }), { ...tailscaled, node: 'nBrew' });
  // A Stopped daemon isn't running.
  assert.deepEqual(await pickDaemon([tailscaled, gui], { status: status({ tailscaled: running('nBrew'), app: { BackendState: 'Stopped' } }), serves: () => false }), { ...tailscaled, node: 'nBrew' });
  // With the app quit, its bundle CLI falls through to /var/run/tailscaled.socket and answers as brew's node: the app isn't running.
  assert.deepEqual(await pickDaemon([tailscaled, gui], { status: status({ tailscaled: running('nBrew'), app: running('nBrew') }), serves: () => false }), { ...tailscaled, node: 'nBrew' });
  // None running: the app, else the first, with no node.
  assert.deepEqual(await pickDaemon([tailscaled, gui], { status: () => null, serves: () => false }), gui);
  assert.deepEqual(await pickDaemon([tailscaled], { status: () => null, serves: () => false }), tailscaled);
  assert.equal(await pickDaemon([], { status: () => null, serves: () => false }), null);
});

test('a serve config serves the hub when its / proxies to the hub’s loopback port', () => {
  const config = (proxy, host = 'mac.ts.net:443') => ({ Web: { [host]: { Handlers: { '/': { Proxy: proxy }, '/x': { Proxy: 'http://127.0.0.1:9' } } } } });
  assert.deepEqual(tailscaleRoot(config('http://127.0.0.1:4500')), { root: 'http://127.0.0.1:4500', paths: ['/', '/x'] });
  assert.equal(servesHub(config('http://127.0.0.1:4500'), 4500), true);
  assert.equal(servesHub(config('http://localhost:4500/'), 4500), true);
  assert.equal(servesHub(config('http://127.0.0.1:4501'), 4500), false);
  assert.equal(servesHub(config('http://127.0.0.1:4500', 'mac.ts.net:8443'), 4500), false);
  assert.equal(servesHub(null, 4500), false);
});

test('with no daemon recorded, the first call picks by the rule and records it in the hub’s settings, keeping other keys', async () => {
  const { tailscaled, gui, options } = twoDaemons();
  writeSettings({ claudeModel: 'auto' });
  const asked = [];
  const status = (d) => { asked.push(d.kind); return running(d.kind === 'app' ? 'nApp' : 'nBrew'); };
  assert.deepEqual(await tailscaleDaemon({ ...options, status, serves: () => false }), { ...gui, node: 'nApp' });
  assert.deepEqual(settings(), { claudeModel: 'auto', tailscale: { ...gui, node: 'nApp' } });
  // Recorded, it is used as it stands: nothing is asked, even with brew’s daemon now serving the hub.
  asked.length = 0;
  assert.deepEqual(await tailscaleDaemon({ ...options, status, serves: (d) => d.kind === 'tailscaled' }), { ...gui, node: 'nApp' });
  assert.deepEqual(asked, []);
  // A re-pick (doctor --fix, init) picks again and records the new one.
  assert.deepEqual(await repickDaemon({ ...options, status, serves: (d) => d.kind === 'tailscaled' }), { ...tailscaled, node: 'nBrew' });
  assert.deepEqual(settings().tailscale, { ...tailscaled, node: 'nBrew' });
});

test('a pick with no daemon running isn’t recorded, so the next call picks again', async () => {
  const { gui, options } = twoDaemons();
  assert.deepEqual(await tailscaleDaemon({ ...options, status: () => null, serves: () => false }), gui);
  assert.equal(settings().tailscale, undefined);
  assert.deepEqual(await repickDaemon({ ...options, status: () => null, serves: () => false }), gui);
  assert.equal(settings().tailscale, undefined);
});

test('a re-pick with no daemon running keeps the old record, so kickflip stays on it', async () => {
  const { tailscaled, options } = twoDaemons();
  writeSettings({ tailscale: { ...tailscaled, node: 'nBrew' } });
  await repickDaemon({ ...options, status: () => null, serves: () => false });
  assert.deepEqual(settings().tailscale, { ...tailscaled, node: 'nBrew' });
});

test('KICKFLIP_TAILSCALE names the only CLI kickflip runs, with no record read or written', async () => {
  const { options, gui } = twoDaemons();
  writeSettings({ tailscale: { ...gui, node: 'nApp' } });
  const stub = executable(path.join(home, 'stub', 'tailscale'));
  const env = { ...options.env, KICKFLIP_TAILSCALE: stub };
  const asked = [];
  const status = (d) => { asked.push(d); return running('n'); };
  assert.deepEqual(tailscaleDaemons({ ...options, env }), [{ kind: 'cli', cli: stub }]);
  assert.deepEqual(await tailscaleDaemon({ ...options, env, status }), { kind: 'cli', cli: stub });
  assert.deepEqual(await repickDaemon({ ...options, env, status }), { kind: 'cli', cli: stub });
  assert.deepEqual(asked, []);
  assert.deepEqual(settings().tailscale, { ...gui, node: 'nApp' });
});

test('a status answers for a recorded daemon only when its node is the recorded one', () => {
  assert.equal(answeredBy({ kind: 'app', cli: 'a', node: 'nApp' }, running('nApp')), null);
  assert.equal(answeredBy({ kind: 'app', cli: 'a' }, running('nBrew')), null);
  assert.equal(answeredBy({ kind: 'app', cli: 'a', node: 'nApp' }, running('nBrew', 'other-mac')), 'other-mac');
  assert.equal(answeredBy({ kind: 'app', cli: 'a', node: 'nApp' }, null), null);
});

test('the recorded-daemon fault names the machine that answered in its place, from a status --json output', () => {
  const app = { kind: 'app', cli: 'a', node: 'nApp' };
  assert.equal(recordedFault(app, JSON.stringify(running('nBrew', 'brew-mac'))),
    "Tailscale's recorded daemon isn't running (brew-mac answered in its place); start it, or run kickflip doctor --fix to pick again");
  assert.equal(recordedFault(app, JSON.stringify(running('nApp'))), null);
  assert.equal(recordedFault(app, ''), null);
  assert.equal(recordedFault({ kind: 'cli', cli: 'tailscale' }, JSON.stringify(running('nBrew'))), null);
});

test('the other running daemons are every running one but the chosen, a fall-through to the chosen’s node not counted', async () => {
  const { tailscaled, gui, options } = twoDaemons();
  const status = (up) => (d) => up[d.kind] ?? null;
  assert.deepEqual(await otherDaemons({ ...gui, node: 'nApp' }, { ...options, status: status({ tailscaled: running('nBrew', 'brew-mac'), app: running('nApp') }) }), [{ daemon: tailscaled, machine: 'brew-mac' }]);
  assert.deepEqual(await otherDaemons({ ...tailscaled, node: 'nBrew' }, { ...options, status: status({ tailscaled: running('nBrew'), app: running('nBrew') }) }), []);
  assert.deepEqual(await otherDaemons({ ...tailscaled, node: 'nBrew' }, { ...options, status: status({ tailscaled: running('nBrew') }) }), []);
  assert.deepEqual(await otherDaemons(null, { ...options, status: status({ app: running('nApp', 'app-mac') }) }), [{ daemon: gui, machine: 'app-mac' }]);
});

test('a daemon’s label names its kind and how kickflip reaches it', () => {
  assert.equal(daemonLabel({ kind: 'app', cli: '/Applications/Tailscale.app/Contents/MacOS/Tailscale' }), 'the Tailscale app, /Applications/Tailscale.app/Contents/MacOS/Tailscale');
  assert.equal(daemonLabel({ kind: 'tailscaled', cli: '/opt/homebrew/bin/tailscale', socket: DARWIN_SOCKET }), 'tailscaled, /opt/homebrew/bin/tailscale --socket /var/run/tailscaled.socket');
  assert.equal(daemonLabel({ kind: 'cli', cli: 'tailscale' }), 'tailscale');
});

test('the install hint names the download page and the cask on macOS, the install script elsewhere', () => {
  assert.equal(tailscaleInstallHint('darwin'), 'install Tailscale from https://tailscale.com/download, or brew install --cask tailscale-app');
  assert.equal(tailscaleInstallHint('linux'), 'curl -fsSL https://tailscale.com/install.sh | sh');
  assert.equal(tailscaleInstallCommand('darwin'), 'brew install --cask tailscale-app');
  assert.equal(tailscaleInstallCommand('linux'), 'curl -fsSL https://tailscale.com/install.sh | sh');
});

// The Tailscale adapter (docs/adr/2026-12-05-0221-the-tailnet-sits-behind-one-removable-adapter.md).
const CLI_DAEMON = { kind: 'cli', cli: 'tailscale' };
// An async runner that answers `tailscale <args>` from outputs and records each call's args as one line.
function asyncTailscale(outputs = {}) {
  const calls = [];
  const exec = async (_command, argv) => {
    const key = argv.join(' ');
    calls.push(key);
    if (outputs[key] instanceof Error) throw outputs[key];
    return { stdout: typeof outputs[key] === 'string' ? outputs[key] : JSON.stringify(outputs[key] ?? {}) };
  };
  return { exec, calls };
}

test('with the app recorded and quit, a try port is refused with the recorded-daemon fault and no serve lands on the daemon that answered', async () => {
  const { servePort } = await import('./tailscale.mjs');
  // The quit app's CLI falls through to brew's socket, so the daemon that answers is brew's node.
  const { exec, calls } = asyncTailscale({ 'status --json': { BackendState: 'Running', Self: { ID: 'nBrew', HostName: 'mac' } } });
  const recorded = { kind: 'app', cli: 'tailscale', node: 'nApp' };
  await assert.rejects(servePort(8500, 'http://127.0.0.1:4', { exec, tailscale: recorded }),
    /^Error: Tailscale's recorded daemon isn't running \(mac answered in its place\); start it, or run kickflip doctor --fix to pick again$/);
  assert.deepEqual(calls, ['status --json']);
  await servePort(8500, 'http://127.0.0.1:4', { exec, tailscale: { ...recorded, node: 'nBrew' } });
  assert.deepEqual(calls.slice(1), ['status --json', 'serve --bg --https=8500 http://127.0.0.1:4']);
});

test('the served ports are every port the serve config maps besides /, each with the target it proxies', async () => {
  const { servedPorts, unservePort } = await import('./tailscale.mjs');
  const config = { TCP: { 443: {}, 8500: {}, 8501: {} }, Web: { 'mac.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4500' } } }, 'mac.ts.net:8500': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4' } } } } };
  const { exec, calls } = asyncTailscale({ 'serve status --json': config });
  assert.deepEqual(await servedPorts({ exec, tailscale: CLI_DAEMON }), { 8500: 'http://127.0.0.1:4', 8501: null });
  await unservePort(8501, { exec, tailscale: CLI_DAEMON });
  assert.deepEqual(calls, ['serve status --json', 'serve --https=8501 off']);
});

test("the host's node is its user, addresses and lower-cased name, and a device is named by its node's first label", async () => {
  const { node, nodeName, visitor } = await import('./tailscale.mjs');
  const status = { BackendState: 'Running', Self: { ID: 'n1', UserID: 7, TailscaleIPs: ['100.81.98.101'], DNSName: 'Studio.tail1234.ts.net.' }, User: { 7: { LoginName: 'love@github' } }, Peer: { a: { TailscaleIPs: ['100.64.0.31', 'fd7a::1'], DNSName: 'pixel-8.tail1234.ts.net.' } } };
  const { exec } = asyncTailscale({ 'status --json': status });
  const tailscale = { ...CLI_DAEMON, node: 'n1' };
  assert.deepEqual(await node({ exec, tailscale }), { login: 'love@github', addresses: ['100.81.98.101'], name: 'studio.tail1234.ts.net' });
  assert.equal(await nodeName('100.64.0.31', { exec, tailscale }), 'pixel-8');
  assert.equal(await nodeName('100.81.98.101', { exec, tailscale }), 'studio');
  assert.equal(await nodeName('100.64.9.9', { exec, tailscale }), '', "a node tailscale doesn't list");
  // Another daemon answering for the recorded one, or none answering, names nobody.
  assert.equal(await node({ exec, tailscale: { ...tailscale, node: 'n2' } }), null);
  assert.equal(await nodeName('100.64.0.31', { exec: asyncTailscale({ 'status --json': new Error('down') }).exec, tailscale }), '');
  assert.equal(await node({ tailscale: null }), null);
  assert.equal(visitor({ headers: { 'tailscale-user-login': 'love@github' } }), 'love@github');
});
