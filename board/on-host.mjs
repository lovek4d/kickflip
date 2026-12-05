// Whether a board request comes from a browser on the hub's own machine
// (docs/adr/2026-11-03-1544-a-building-card-opens-its-worktree-in-vs-code-on-the-host.md,
// docs/adr/2026-11-04-0236-the-hub-tells-the-hosts-browser-by-its-forwarded-address-then-its-tailnet-node.md).
// tailscale serve proxies every tailnet request from 127.0.0.1 and sets X-Forwarded-For to the client's tailnet
// address, replacing any the client sent, so a browser on the host names one of the host's own addresses; a request
// with no such header reached the hub straight on loopback. When the host's tailnet address isn't on one of its
// interfaces, the request is the host's when tailscale serve's Tailscale-User-Login is the host's user and the
// forwarded address is one of the host node's own (`tailscale status --json` Self).
// ownerGate tells who may reach the hub at all: the host, a direct loopback caller, or any device whose
// Tailscale-User-Login is the host node's user (docs/adr/2026-11-04-0502-only-the-signed-in-owner-changes-permissions-or-restarts.md).
// The hub listens on 127.0.0.1 alone, so only a local process can send that header past tailscale serve, which is why
// the gate isn't the owner's proof: past it, every request needs the owner's sign-in cookie, or is an agent path
// (../shared/owner-sign-in.mjs; docs/adr/2026-11-18-1200-the-owner-signs-in-with-a-link-that-sets-a-device-cookie.md).
// The tailnet adapter (../shared/tailnet.mjs) reads the login and the host's node; tailscale's are named here.
// While the tailnet is off, the host and the owner are a loopback client alone, and the adapter is never asked: a
// tailscale serve mapping left in place still forwards each tailnet device with its own address, which isn't loopback.
import os from 'node:os';
import { tailnetOn, adapter } from '../shared/tailnet.mjs';

const bare = (address) => String(address || '').trim().replace(/^::ffff:/, '');
const isLoopback = (address) => address === '::1' || /^127\.\d+\.\d+\.\d+$/.test(address);

const interfaceAddresses = () => Object.values(os.networkInterfaces()).flat().map((a) => a.address);
// The host as the gate reads it on each request: its interfaces' addresses, its tailnet node ({login, addresses, name},
// or null when the tailnet doesn't answer), the login the tailnet's proxy named on a request, and whether the tailnet
// is on.
const thisHost = { addresses: interfaceAddresses, node: () => adapter.node(), login: (req) => adapter.visitor(req), tailnet: () => tailnetOn() };

const clientOf = (req) => {
  const forwarded = req.headers['x-forwarded-for'];
  return bare(forwarded ? String(forwarded).split(',').at(-1) : req.socket.remoteAddress);
};

// req: {headers, socket: {remoteAddress}}; host: {addresses: () => [address], node: async () => {login, addresses} | null,
// login: (req) => the login the tailnet's proxy named or '', tailnet: () => boolean} → true on the host
export async function fromHost(req, host = thisHost) {
  const forwarded = req.headers['x-forwarded-for'];
  const client = clientOf(req);
  if (!host.tailnet()) return isLoopback(client);
  if (host.addresses().includes(client)) return true;
  const login = host.login(req);
  if (!forwarded || !login) return false;
  const node = await host.node();
  return Boolean(node) && node.login === login && node.addresses.includes(client);
}

// The front door to the whole hub and its try ports (docs/adr/2026-11-04-2156-the-whole-hub-answers-only-the-owner.md).
// host: as fromHost; now, retryMs: when tailscale is asked again after it didn't name the host's user
// → async (req) => 'owner' for the host, a direct loopback caller or a device whose Tailscale-User-Login is the host
// node's user; 'other' for any other login or none (a shared-in user, a tagged node, Funnel), which nothing serves
// (docs/adr/2026-11-18-0700-the-hub-has-no-sharing-only-the-owners-tailnet-identity-gets-in.md); 'unread' for a login
// while tailscale hasn't named the host's user yet. The user is read once and kept for the gate's lifetime.
export function ownerGate(host = thisHost, { now = Date.now, retryMs = 5000 } = {}) {
  let owner = null;
  let asking = null;
  let failedAt = -Infinity;
  const ownerNode = () => {
    if (owner || now() - failedAt < retryMs) return owner;
    asking ||= host.node().then((node) => {
      asking = null;
      if (node?.login) owner = node; else failedAt = now();
      return owner;
    });
    return asking;
  };
  return async (req) => {
    const named = await hostVerdict(req, host, ownerNode);
    if (named !== 'ok') return named;
    if (!host.tailnet()) return isLoopback(clientOf(req)) ? 'owner' : 'other';
    if (host.addresses().includes(clientOf(req))) return 'owner';
    const login = host.login(req);
    if (!login) return 'other';
    const found = await ownerNode();
    return !found ? 'unread' : found.login === login ? 'owner' : 'other';
  };
}

const LOOPBACK_NAMES = ['127.0.0.1', 'localhost', '[::1]'];
const nameOf = (hostPort) => String(hostPort).toLowerCase().replace(/:\d+$/, '');
const originHost = (origin) => { try { return new URL(origin).host || 'null'; } catch { return 'null'; } };

// The names a DNS-rebinding page can't take: this host's loopback and, while the tailnet is on, its own tailnet name and
// tailnet addresses (a page opened by address, whose Try link keeps that address); the port is ignored. The request's Host must be one of them, and an upgrade's Origin too, which stops another site's
// page opening a WebSocket from the owner's browser. A request with no Host header names nothing to rebind.
// → 'ok', 'host' for a foreign name, 'unread' while the tailnet name is wanted and tailscale hasn't given it
async function hostVerdict(req, host, ownerNode) {
  const names = [req.headers.host];
  if (req.headers.upgrade && req.headers.origin !== undefined) names.push(originHost(req.headers.origin));
  const foreign = names.filter((n) => n !== undefined && !LOOPBACK_NAMES.includes(nameOf(n)));
  if (!foreign.length) return 'ok';
  if (!host.tailnet()) return 'host';
  const node = await ownerNode();
  if (!node?.name) return 'unread';
  const own = [node.name, ...(node.addresses || []).flatMap((a) => [a, `[${a}]`])];
  return foreign.every((n) => own.includes(nameOf(n))) ? 'ok' : 'host';
}

// The hub process's one gate, shared by its own server and its try relays.
export const hubGate = ownerGate();

// Who typed a sign-in PIN, the client its misses and block are kept under: its tailnet node, by name, for a request
// the tailnet's proxy forwarded, else its address
// (docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md). nodeName(ip): the
// tailnet device's name, or ''. → async (req) => {key: 'node:<name>' | 'ip:<address>', name: the node's name or '', ip}
export const clientIdentity = (nodeName = (ip) => adapter.nodeName(ip)) => async (req) => {
  const ip = clientOf(req);
  const name = req.headers['x-forwarded-for'] ? await nodeName(ip) : '';
  return { key: name ? `node:${name}` : `ip:${ip}`, name, ip };
};
