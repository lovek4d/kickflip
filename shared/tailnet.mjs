// The tailnet: the one module the rest of kickflip calls for it
// (docs/adr/2026-12-05-0221-the-tailnet-sits-behind-one-removable-adapter.md), and its opt-in
// (docs/adr/2026-11-18-0300-the-tailnet-is-opt-in-with-kickflip-tailnet.md). The hub listens on 127.0.0.1 only;
// `kickflip tailnet on` has the adapter serve / on the tailnet to it so the phone reaches it, and records
// `tailnet: true` in the hub's settings.json. Unset is off: the hub serves this host only, and the adapter isn't asked
// until the owner turns it on. Every caller reads tailnetOn on each call, since the command changes it underneath.
// The adapter is ./tailscale.mjs; a fork that deletes it gets ./no-tailnet.mjs, and tests name ./fake-tailnet.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { read, update } from './hub-settings.mjs';
import { hubAddress, hubPort } from './hub-call.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

// What every adapter exports. name: how it's named; refusalWords: {account, subject}, how the refusal pages
// (../hub/front-door.mjs) name the owner's account on it, and name it opening a sentence, account in plain ASCII since
// a refusal also sends it as a header to the board page;
// address() → a promise of https://<this host's tailnet name>, rejecting with the reason it has none; serveHub({port, pick}): serves / on
// the tailnet to the hub;
// unserveHub({ports}): undoes it and unserves each port ports(port) names, → the words saying what it did;
// servePort(port, target), unservePort(port), servedPorts() → {port: target}: the try ports; node() → {login,
// addresses, name} of this host's own node, or null; nodeName(ip) → a tailnet device's name, or ''; visitor(req) → the
// login the tailnet's proxy named on a request, or ''; identityHeaders: the headers that carry it; check(options) →
// {prereqs: doctor's rows, root: the / row or null, ...state}; readinessRow(state) → the Tailnet row's {ready,
// missing, fix} or {ready, detail}. A refusal for want of a tailnet carries code NO_TAILNET.
export const INTERFACE = ['name', 'refusalWords', 'address', 'serveHub', 'unserveHub', 'servePort', 'unservePort', 'servedPorts', 'node', 'nodeName', 'visitor', 'identityHeaders', 'check', 'readinessRow'];

// → the adapter module's path: the one env KICKFLIP_TAILNET_ADAPTER names, else ./tailscale.mjs while it's there, else
// ./no-tailnet.mjs.
export function adapterFile({ env = process.env, exists = fs.existsSync } = {}) {
  if (env.KICKFLIP_TAILNET_ADAPTER) return env.KICKFLIP_TAILNET_ADAPTER;
  const tailscale = path.join(here, 'tailscale.mjs');
  return exists(tailscale) ? tailscale : path.join(here, 'no-tailnet.mjs');
}
export const adapter = await import(pathToFileURL(adapterFile()).href);

export const tailnetOn = (home = os.homedir()) => read(home).tailnet === true;

export const setTailnet = (on, home = os.homedir()) => update(({ tailnet: _, ...rest }) => (on ? { ...rest, tailnet: true } : rest), home);

// The hub, or a site at route, on this host.
export const localUrl = (route, port = hubPort()) => hubAddress(`/${route ? route + '/' : ''}`, port);

// The HTTPS address the phone opens: the tailnet's / is the hub, so the hub is at https://<host>/ and a site at
// https://<host>/<route>/. Throws the adapter's one-line reason when it has none. options go to the adapter.
export const tailnetUrl = async (route, options) => `${await adapter.address(options)}/${route ? route + '/' : ''}`;

// The hub's or a site's address: the tailnet's while it's on, else this host's. Off asks no adapter.
export const hubUrl = async (route, { home = os.homedir(), port = hubPort(), ...options } = {}) => (tailnetOn(home) ? tailnetUrl(route, options) : localUrl(route, port));

// hubUrl, or this host's address while the tailnet has none.
export const anyUrl = (route, { port = hubPort() } = {}) => hubUrl(route, { port }).catch(() => localUrl(route, port));

// A full address of one of the hub's own pages → its path, which still opens after the host's name changes; any other
// address → itself. The hub's own addresses are this host's and, while the tailnet is on, the tailnet's.
export async function hubPath(address, { port = hubPort() } = {}) {
  if (!/^https?:\/\//i.test(address)) return address;
  const url = new URL(address);
  const own = [localUrl(undefined, port), `http://localhost:${port}`, await anyUrl(undefined, { port })];
  return own.some((hub) => new URL(hub).origin === url.origin) ? url.pathname + url.search + url.hash : address;
}

// The tailnet's / and every try port (../hub/try.mjs) unserved. → the words saying what it did.
export async function unserveAll(options) {
  // try.mjs reaches back to install's checks through readiness, so it loads only here.
  const { isTryPort } = await import('../hub/try.mjs');
  return adapter.unserveHub({ ...options, ports: isTryPort });
}

// kickflip tailnet on: serves / to the hub, then records on. → the line to print. Throws, leaving it off, when there's
// no tailnet or serving fails.
export async function turnOn({ home = os.homedir(), port = hubPort(), ...options } = {}) {
  await adapter.serveHub({ ...options, home, port, pick: true });
  await setTailnet(true, home);
  try { return `tailnet on: the hub is at ${await tailnetUrl(undefined, options)}`; } catch (e) { return `tailnet on; ${e.message}`; }
}

// kickflip tailnet off: unserves / and the try ports, then records off. → the line to print.
export async function turnOff({ home = os.homedir(), port = hubPort(), ...options } = {}) {
  const unmapped = await unserveAll({ ...options, home, port });
  await setTailnet(false, home);
  return `tailnet off${unmapped ? `; ${unmapped}` : ''}. The hub serves this host at ${localUrl(undefined, port)}`;
}

// kickflip tailnet status. → the line to print; throws the reason when it's on with no tailnet address.
export async function tailnetStatus({ home = os.homedir(), port = hubPort(), ...options } = {}) {
  if (!tailnetOn(home)) return `off: the hub serves this host only, at ${localUrl(undefined, port)}; kickflip tailnet on adds it to your tailnet`;
  try { return `on: the hub is at ${await tailnetUrl(undefined, options)}`; } catch (e) { throw new Error(`on, but ${e.message}`); }
}
