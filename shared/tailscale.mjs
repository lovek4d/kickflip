import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { read as readSettingsFile, update as updateSettings } from './hub-settings.mjs';

// The Tailscale daemon kickflip talks to, and how it reaches it
// (docs/adr/2026-11-17-0311-kickflip-records-the-tailscale-daemon-it-uses.md). A Mac can run two at once: brew's
// standalone tailscaled on DARWIN_SOCKET, and the GUI app's own. A daemon is {kind, cli, socket?, node?}:
// - tailscaled: brew's, reached by the first `tailscale` on PATH with `--socket`, which talks only to that socket. A CLI
//   without --socket asks the GUI app first and falls back to the socket.
// - app: the GUI app's, reached by the CLI inside its bundle. The App Store build never puts that CLI on PATH, and the
//   standalone build does only after Settings › CLI integration (tailscale.com/kb/1080/cli). It has to run from its own
//   path, not through a plain symlink. With the app quit it falls back to DARWIN_SOCKET and answers as brew's node.
// - cli: a lone CLI and the daemon it reaches by default, on Linux or when env KICKFLIP_TAILSCALE names it.
// node: the Self.ID the daemon answered as when it was picked, so a status read can tell a fall-through.
export const DARWIN_SOCKET = '/var/run/tailscaled.socket';
const APP_CLI = path.join('Tailscale.app', 'Contents', 'MacOS', 'Tailscale');
const APPS = ['/Applications', path.join(os.homedir(), 'Applications')];

const isExecutable = (file) => {
  try { return fs.statSync(file).isFile() && (fs.accessSync(file, fs.constants.X_OK), true); } catch { return false; }
};

// Every daemon kickflip can reach on this host, brew's before the app's. env KICKFLIP_TAILSCALE names the only one, as a
// try run's demo hub is given its failing stub so it never touches the host's Tailscale. → [daemon]
export function tailscaleDaemons({ env = process.env, platform = process.platform, apps = APPS } = {}) {
  if (env.KICKFLIP_TAILSCALE) return [{ kind: 'cli', cli: env.KICKFLIP_TAILSCALE }];
  const cli = (env.PATH || '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, 'tailscale')).find(isExecutable);
  if (platform !== 'darwin') return cli ? [{ kind: 'cli', cli }] : [];
  const app = apps.map((dir) => path.join(dir, APP_CLI)).find(isExecutable);
  return [...(cli ? [{ kind: 'tailscaled', cli, socket: DARWIN_SOCKET }] : []), ...(app ? [{ kind: 'app', cli: app }] : [])];
}

// → [file, argv] that runs `tailscale <args>` against daemon.
export const tailscaleArgv = (daemon, args) => [daemon.cli, [...(daemon.socket ? ['--socket', daemon.socket] : []), ...args]];

// → a promise of {status, stdout, error: why it failed, its first line}; never rejects.
const runCommand = (command, argv, { env = process.env, timeout = 10_000 } = {}) => new Promise((resolve) => {
  execFile(command, argv, { env, timeout }, (error, stdout, stderr) => resolve({ status: error ? 1 : 0, stdout, error: (stderr || error?.message || '').trim().split('\n')[0] }));
});

const readJson = async (daemon, args) => {
  const r = await runCommand(...tailscaleArgv(daemon, args), { timeout: 3000 });
  try { return JSON.parse(r.stdout); } catch { return null; }
};
// → daemon's `status --json`, or null when it doesn't answer.
export const daemonStatus = (daemon) => readJson(daemon, ['status', '--json']);

const isRunning = (status) => status?.BackendState === 'Running';

// The `/` proxy of a `serve status --json` config and every path it serves on 443.
export function tailscaleRoot(config) {
  const handlers = Object.entries(config?.Web || {}).filter(([host]) => !/:\d+$/.test(host) || host.endsWith(':443')).flatMap(([, web]) => Object.entries(web.Handlers || {}));
  return { root: handlers.find(([route]) => route === '/')?.[1]?.Proxy || null, paths: [...new Set(handlers.map(([route]) => route))] };
}
// Whether a serve config maps / to the hub on this host's port.
export function servesHub(config, port) {
  try {
    const url = new URL(tailscaleRoot(config).root);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && Number(url.port) === port && url.pathname === '/' && !url.search && !url.hash;
  } catch { return false; }
}
const hubPort = (env) => Number(env.KICKFLIP_HUB_PORT || 4500);

// The running daemons, each with its status. One that answers as an earlier one's node is that daemon reached by a
// fall-through (the app quit), so it isn't running. → [{daemon, status}]
async function runningDaemons(daemons, status) {
  const seen = new Set();
  return (await Promise.all(daemons.map(async (daemon) => ({ daemon, status: await status(daemon) })))).filter(({ status: s }) => {
    if (!isRunning(s)) return false;
    const fresh = !seen.has(s.Self?.ID);
    seen.add(s.Self?.ID);
    return fresh;
  });
}

// Init's rule (owner, gh481-pick-rule): of the running daemons, the one serving / to the hub, else the app's, else the
// first. With none running, the app's, else the first, with no node. serves(daemon) → whether it serves the hub.
// → daemon with its node, or null.
export async function pickDaemon(daemons, { status = daemonStatus, serves }) {
  const up = await runningDaemons(daemons, status);
  const serving = await Promise.all(up.map(({ daemon }) => serves(daemon)));
  const chosen = up.find((_, i) => serving[i]) ??up.find(({ daemon }) => daemon.kind === 'app') ?? up[0];
  if (chosen) return { ...chosen.daemon, node: chosen.status.Self?.ID };
  return daemons.find((daemon) => daemon.kind === 'app') ?? daemons[0] ?? null;
}

const defaults = ({ env = process.env, home = os.homedir(), port = hubPort(env), status = daemonStatus, serves = async (daemon) => servesHub(await readJson(daemon, ['serve', 'status', '--json']), port), ...options } = {}) => ({ env, home, status, serves, ...options });

// Picks by init's rule and records the pick in the hub's settings.json as `tailscale`, for doctor --fix and init while
// the tailnet is on, and kickflip tailnet on (./tailnet.mjs). A pick
// with no daemon running has no node and isn't recorded, so a recorded daemon stays until another runs.
// → the pick, or null.
export async function repickDaemon(options) {
  const { env, home, status, serves, ...rest } = defaults(options);
  if (env.KICKFLIP_TAILSCALE) return tailscaleDaemons({ env, ...rest })[0];
  const daemon = await pickDaemon(tailscaleDaemons({ env, ...rest }), { status, serves });
  if (daemon?.node) await updateSettings((settings) => ({ ...settings, tailscale: daemon }), home);
  return daemon;
}

// The daemon every kickflip call runs: the recorded one, down or not (owner, gh481-recorded-down), else a pick made and
// recorded now (gh481-no-record). Read on every call, since doctor --fix can record another. → daemon, or null.
export async function tailscaleDaemon(options) {
  const { env, home } = defaults(options);
  const recorded = readSettingsFile(home).tailscale;
  if (!env.KICKFLIP_TAILSCALE && recorded?.cli && recorded.node) return recorded;
  return repickDaemon(options);
}

// When status came from another daemon than the recorded one (its Self.ID isn't daemon.node), that daemon's machine;
// else null.
export function answeredBy(daemon, status) {
  if (!daemon?.node || !status?.Self?.ID || status.Self.ID === daemon.node) return null;
  return machineOf(status) || status.Self.ID;
}

// The recorded-daemon fault when stdout, a `status --json` output, came from another daemon than the recorded one; else
// null. Every read of status and every write checks it, so nothing lands on another daemon (owner, gh481-recorded-down).
export function recordedFault(daemon, stdout) {
  let status = null;
  try { status = JSON.parse(stdout); } catch {}
  const machine = answeredBy(daemon, status);
  return machine ? `Tailscale's recorded daemon isn't running (${machine} answered in its place); start it, or run kickflip doctor --fix to pick again` : null;
}

// The running daemons other than chosen, for doctor's line; one answering as chosen's node is chosen reached by a
// fall-through. → [{daemon, machine}]
export async function otherDaemons(chosen, { status = daemonStatus, ...options } = {}) {
  const own = chosen && (chosen.node ?? (await status(chosen))?.Self?.ID);
  return (await runningDaemons(tailscaleDaemons(options).filter((daemon) => !sameDaemon(daemon, chosen)), status))
    .filter(({ status: s }) => !own || s.Self?.ID !== own)
    .map(({ daemon, status: s }) => ({ daemon, machine: machineOf(s) }));
}
const sameDaemon = (a, b) => Boolean(a && b) && a.kind === b.kind && a.cli === b.cli && a.socket === b.socket;
const machineOf = (status) => status?.Self?.HostName || status?.Self?.DNSName?.split('.')[0] || '';

// How doctor names a daemon.
export function daemonLabel(daemon) {
  if (daemon.kind === 'app') return `the Tailscale app, ${daemon.cli}`;
  if (daemon.kind === 'tailscaled') return `tailscaled, ${daemon.cli} --socket ${daemon.socket}`;
  return daemon.cli;
}

// The command that installs Tailscale (the cask is the standalone GUI app), and the hint that also names the download
// page, where the App Store build is.
export const tailscaleInstallCommand = (platform = process.platform) => platform === 'darwin'
  ? 'brew install --cask tailscale-app' : 'curl -fsSL https://tailscale.com/install.sh | sh';
export const tailscaleInstallHint = (platform = process.platform) => platform === 'darwin'
  ? `install Tailscale from https://tailscale.com/download, or ${tailscaleInstallCommand(platform)}` : tailscaleInstallCommand(platform);

// The Tailscale adapter: the interface shared/tailnet.mjs loads
// (docs/adr/2026-12-05-0221-the-tailnet-sits-behind-one-removable-adapter.md). Each call runs the daemon kickflip
// recorded, and checks first that the recorded daemon answers, so nothing reads or lands on another. Every option
// below is for tests: tailscale, the daemon or a promise of it; run, how a command runs.
export const name = 'Tailscale';
export const refusalWords = { account: 'Tailscale account', subject: 'Tailscale' };
const noTailnet = (message) => Object.assign(new Error(message), { code: 'NO_TAILNET' });
const missing = (platform) => noTailnet(`Tailscale isn't installed on this host; ${tailscaleInstallHint(platform)}`);
const execAsync = promisify(execFile);

// → https://<this host's tailnet name>. Throws the one-line reason when Tailscale isn't installed or running, or the
// tailnet has no HTTPS certificate for this host.
/** @param {Record<string, any>} [options] */
export async function address({ run = runCommand, platform = process.platform, tailscale: daemon = tailscaleDaemon({ platform }) } = {}) {
  const tailscale = await daemon;
  if (!tailscale) throw missing(platform);
  const r = await run(...tailscaleArgv(tailscale, ['status', '--json']));
  let status = null;
  try { status = r.status === 0 ? JSON.parse(r.stdout) : null; } catch {}
  const fault = recordedFault(tailscale, r.stdout);
  if (fault) throw new Error(fault);
  if (status?.BackendState !== 'Running') throw new Error("Tailscale isn't running on this host; start it, or run tailscale up");
  const host = status.Self?.DNSName?.replace(/\.$/, '') || '';
  if (!host || !status.CertDomains?.includes(host)) throw new Error("HTTPS isn't on for this tailnet; turn on HTTPS Certificates on the DNS page of the Tailscale admin console");
  return `https://${host}`;
}

// Maps tailscale / to the hub on port, and unmaps each old per-site mount the manifest still names. pick: init's pick
// made again and recorded (repickDaemon), for kickflip tailnet on and init; else the recorded daemon. Throws the
// recorded-daemon fault, or serve's error.
/** @param {Record<string, any>} [options] */
export async function serveHub({ port = hubPort(process.env), home = os.homedir(), run = runCommand, env = process.env, platform = process.platform, pick = false, tailscale: daemon = (pick ? repickDaemon : tailscaleDaemon)({ env, platform, home, port }) } = {}) {
  const tailscale = await daemon;
  if (!tailscale) throw missing(platform);
  const fault = tailscale.node && recordedFault(tailscale, (await run(...tailscaleArgv(tailscale, ['status', '--json']), { env })).stdout);
  if (fault) throw new Error(fault);
  const mapped = await run(...tailscaleArgv(tailscale, ['serve', '--bg', String(port)]), { env });
  if (mapped.status !== 0) throw new Error(mapped.error || 'tailscale serve failed');
  let config;
  try { config = JSON.parse((await run(...tailscaleArgv(tailscale, ['serve', 'status', '--json']), { env })).stdout); } catch { return; }
  let sites = {};
  try { sites = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'kickflip', 'manifest.json'), 'utf8')).sites || {}; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const route of tailscaleRoot(config).paths) {
    if (route !== '/' && Object.hasOwn(sites, route.replace(/^\//, '').replace(/\/$/, ''))) await run(...tailscaleArgv(tailscale, ['serve', '--https=443', '--set-path=' + route, 'off']), { env });
  }
}

// Unmaps tailscale / and every served port ports(port) names. → the words saying what it did, '' with no daemon.
export async function unserveHub({ ports = () => false, run = runCommand, env = process.env, platform = process.platform, home = os.homedir(), port = hubPort(env), tailscale: daemon = tailscaleDaemon({ env, platform, home, port }) } = {}) {
  const tailscale = await daemon;
  if (!tailscale) return '';
  const fault = tailscale.node && recordedFault(tailscale, (await run(...tailscaleArgv(tailscale, ['status', '--json']), { env })).stdout);
  if (fault) return `tailscale / left mapped: ${fault}`;
  await run(...tailscaleArgv(tailscale, ['serve', '--https=443', '--set-path=/', 'off']), { env });
  let config = null;
  try { config = JSON.parse((await run(...tailscaleArgv(tailscale, ['serve', 'status', '--json']), { env })).stdout); } catch {}
  const unmapped = Object.keys(config?.TCP || {}).filter(ports);
  for (const port of unmapped) await run(...tailscaleArgv(tailscale, ['serve', `--https=${port}`, 'off']), { env });
  return `tailscale /${unmapped.length ? ` and try port${unmapped.length > 1 ? 's' : ''} ${unmapped.join(', ')}` : ''} unmapped`;
}

// Runs `tailscale <args>` on the recorded daemon, once it answers as itself. → {stdout}; throws.
async function served(args, { exec = execAsync, tailscale: daemon = tailscaleDaemon() } = {}) {
  const tailscale = await daemon;
  if (!tailscale) throw missing(process.platform);
  const options = { encoding: 'utf8', timeout: 10_000 };
  if (tailscale.node) {
    const status = await exec(...tailscaleArgv(tailscale, ['status', '--json']), options).catch(() => ({ stdout: '' }));
    const fault = recordedFault(tailscale, status.stdout);
    if (fault) throw new Error(fault);
  }
  return exec(...tailscaleArgv(tailscale, args), options);
}

// Serves HTTPS on the tailnet's port to target, an http://127.0.0.1:<port> on this host.
export const servePort = async (port, target, options) => { await served(['serve', '--bg', `--https=${port}`, target], options); };
export const unservePort = async (port, options) => { await served(['serve', `--https=${port}`, 'off'], options); };
// → {port: the target it serves, or null}, for every port the tailnet serves besides /.
export async function servedPorts(options) {
  const config = JSON.parse((await served(['serve', 'status', '--json'], options)).stdout);
  return Object.fromEntries([...new Set([...Object.keys(config?.TCP || {}), ...Object.keys(config?.Web || {}).map((host) => host.split(':').at(-1))])]
    .filter((port) => port !== '443')
    .map((port) => [port, Object.entries(config?.Web || {}).find(([host]) => host.endsWith(`:${port}`))?.[1]?.Handlers?.['/']?.Proxy ?? null]));
}

// `tailscale status --json` from the recorded daemon, or null when it isn't installed, doesn't answer, or another
// daemon answers for it.
async function readStatus({ exec = execAsync, tailscale: daemon = tailscaleDaemon() } = {}) {
  const tailscale = await daemon;
  if (!tailscale) return null;
  try {
    const status = JSON.parse((await exec(...tailscaleArgv(tailscale, ['status', '--json']), { timeout: 5000 })).stdout);
    return answeredBy(tailscale, status) ? null : status;
  } catch { return null; }
}

// This host's own node: {login: its user, addresses: its tailnet addresses, name: its MagicDNS name}, or null.
export async function node(options) {
  const status = await readStatus(options);
  if (!status?.Self) return null;
  const user = status.User?.[status.Self.UserID];
  return { login: user?.LoginName, addresses: status.Self.TailscaleIPs || [], name: String(status.Self.DNSName || '').replace(/\.$/, '').toLowerCase() };
}

// ip: a tailnet address → the first label of its node's MagicDNS name, or ''
// (docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md).
export async function nodeName(ip, options) {
  const status = await readStatus(options);
  const found = [status?.Self, ...Object.values(status?.Peer || {})].find((n) => n?.TailscaleIPs?.includes(ip));
  return found ? String(found.DNSName || found.HostName || '').split('.')[0].toLowerCase() : '';
}

// The headers tailscale serve sets on what it proxies to name the visitor, and the visitor's login from them.
export const identityHeaders = ['tailscale-user-login', 'tailscale-user-name', 'tailscale-user-profile-pic'];
export const visitor = (req) => req.headers['tailscale-user-login'] || '';

// What doctor and the Tailnet readiness row check: installed, signed in, the operator on Linux, and / serving the hub.
// thorough: doctor's full check, which also names the other running daemons. elsewhere: the machine of another daemon
// that answered for the recorded one, which then isn't running. → {prereqs: doctor's rows, root: the / row, ...state}
export async function check({ thorough = false, run = runCommand, env = process.env, home = os.homedir(), platform = process.platform, uid = process.getuid(), username = os.userInfo().username, port = hubPort(env), tailscale: daemon = tailscaleDaemon({ env, home, platform, port }), others: known } = {}) {
  const tailscale = await daemon;
  const others = known ?? (thorough ? await otherDaemons(tailscale, { env, platform }) : []);
  const execute = async (args) => {
    try { return await run(...tailscaleArgv(tailscale, args)); } catch (e) { return { status: 1, error: e.message }; }
  };
  const json = (r) => { try { return r.status === 0 ? JSON.parse(r.stdout) : null; } catch { return null; } };
  const version = tailscale ? await execute(['version']) : null;
  const installed = version?.status === 0;
  const status = installed ? json(await execute(['status', '--json'])) : null;
  const elsewhere = answeredBy(tailscale, status);
  const signedIn = status?.BackendState === 'Running' && !elsewhere;
  const dns = signedIn ? status.Self?.DNSName?.replace(/\.$/, '') || '' : '';
  const operatorChecked = installed && !elsewhere && platform === 'linux' && uid !== 0;
  const operator = operatorChecked ? json(await execute(['debug', 'prefs']))?.OperatorUser : null;
  const serveConfig = installed && !elsewhere ? json(await execute(['serve', 'status', '--json'])) : null;
  const serve = tailscaleRoot(serveConfig);
  const pointsAtHub = servesHub(serveConfig, port);
  const entry = (item, ok, detail, fix, state = 'yours') => ({ item, state: ok ? 'ok' : state, detail, fix: ok ? null : fix });
  const machine = signedIn && (status.Self?.HostName || dns.split('.')[0]);
  const running = others.map(({ daemon, machine }) => `${daemonLabel(daemon)}${machine ? ` on ${machine}` : ''}`).join(' and ');
  // A recorded daemon that's down stays chosen; with another running, doctor --fix picks again (owner, gh481-recorded-down).
  const repick = Boolean(elsewhere || others.length);
  const prereqs = [
    entry('Tailscale', installed, installed ? `${(version.stdout || 'installed').trim().split('\n')[0]} (${daemonLabel(tailscale)})${machine ? ` on ${machine}` : ''}${running ? `; also running: ${running}` : ''}` : `not on this session’s PATH${platform === 'darwin' ? ' or in Applications' : ''}`, tailscaleInstallHint(platform)),
    entry('Tailscale signed in', signedIn, signedIn ? `signed in${dns ? ' as ' + dns : ''}` : elsewhere ? `the recorded daemon isn’t running; ${elsewhere} answered in its place` : installed ? 'not connected' : 'needs Tailscale',
      repick ? 'kickflip doctor --fix' : 'tailscale up', repick ? 'fixable' : 'yours'),
  ];
  if (operatorChecked) prereqs.push(entry('Tailscale operator', operator === username, operator === username ? username : `${operator || 'none'} (expected ${username})`, 'sudo tailscale set --operator=$USER'));
  const mounts = serve.paths.filter((route) => route !== '/');
  const fixable = signedIn || repick;
  const root = entry('tailscale /', pointsAtHub, `${serve.root || 'nothing'}${pointsAtHub ? '' : ` (expected the hub on ${port})`}${mounts.length ? '; other mounts: ' + mounts.join(', ') : ''}`, fixable ? 'kickflip doctor --fix' : installed ? 'tailscale up' : tailscaleInstallHint(platform), fixable ? 'fixable' : 'yours');
  return { installed, signedIn, elsewhere, dns, operatorChecked, operator, username, pointsAtHub, prereqs, root, serveConfig };
}

// The Tailnet readiness row (../hub/readiness.mjs) for check's state. → {ready, missing, fix} or {ready, detail}
export function readinessRow(value, { platform = process.platform } = {}) {
  let missing, command;
  if (!value.installed) { missing = "Tailscale isn't installed on the host"; command = tailscaleInstallCommand(platform); }
  else if (value.elsewhere) { missing = `Tailscale's recorded daemon isn't running; ${value.elsewhere} answered in its place`; command = 'kickflip doctor --fix'; }
  else if (!value.signedIn) { missing = "Tailscale isn't signed in"; command = 'tailscale up'; }
  else if (!value.pointsAtHub) { missing = 'Tailscale / is not serving the hub'; command = 'kickflip doctor --fix'; }
  else if (value.operatorChecked && value.operator !== value.username) { missing = `Tailscale operator is ${value.operator || 'none'} (expected ${value.username})`; command = 'sudo tailscale set --operator=$USER'; }
  return missing ? { ready: false, missing, fix: { command } }
    : { ready: true, detail: `Serving ${value.dns}${value.operatorChecked ? ' · operator ' + value.operator : ''}` };
}
