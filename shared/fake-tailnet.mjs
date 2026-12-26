// A fake tailnet adapter for tests, which KICKFLIP_TAILNET_ADAPTER names
// (docs/adr/2026-12-05-0221-the-tailnet-sits-behind-one-removable-adapter.md). It keeps its state in <HOME>/tailnet.json,
// read on every call so a test and the hub it runs share it: {node, served: {port: target}, fail}. node is
// {login, addresses, name, names: {ip: node name}}, the host's own node, unset until setNode. Each call is recorded as a
// line in <HOME>/tailnet.calls. A visitor names itself with the Tailnet-User-Login header.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const name = 'fake tailnet';
export const refusalWords = { account: 'fake tailnet account', subject: 'The fake tailnet' };
const file = (base) => path.join(os.homedir(), base);
const state = () => { try { return JSON.parse(fs.readFileSync(file('tailnet.json'), 'utf8')); } catch { return {}; } };
const save = (next) => fs.writeFileSync(file('tailnet.json'), JSON.stringify(next));
const record = (line) => fs.appendFileSync(file('tailnet.calls'), line + '\n');
const refused = (message) => Object.assign(new Error(message), { code: 'NO_TAILNET' });

// For tests: the host's node, or null for a tailnet that doesn't answer; whether serves and the served ports' read
// fail; what's served; the calls so far; a fresh start with nothing served and no calls.
export const setNode = (node) => save({ ...state(), node });
export const failServes = (fail) => save({ ...state(), fail });
export const serve = (served) => save({ ...state(), served });
export const calls = () => { try { return fs.readFileSync(file('tailnet.calls'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
export const reset = () => { save({}); fs.writeFileSync(file('tailnet.calls'), ''); };

export async function address() {
  const { node } = state();
  if (!node?.name) throw refused('the fake tailnet has no node');
  return `https://${node.name}`;
}
export async function serveHub({ port } = {}) { record(`serve-hub ${port}`); }
export async function unserveHub({ ports = () => false } = {}) {
  record('unserve-hub');
  const { served = {}, ...rest } = state();
  const unmapped = Object.keys(served).filter(ports);
  save({ ...rest, served: Object.fromEntries(Object.entries(served).filter(([port]) => !unmapped.includes(port))) });
  return `fake / unmapped${unmapped.length ? `, and ${unmapped.join(', ')}` : ''}`;
}
export async function servePort(port, target) {
  record(`serve ${port} ${target}`);
  const current = state();
  if (current.fail) throw new Error('fake tailnet refused');
  save({ ...current, served: { ...current.served, [port]: target } });
}
export async function unservePort(port) {
  record(`unserve ${port}`);
  const { served = {}, ...rest } = state();
  delete served[port];
  save({ ...rest, served });
}
export async function servedPorts() {
  record('served');
  const current = state();
  if (current.fail) throw new Error('fake tailnet refused');
  return current.served || {};
}
export async function node() {
  record('node');
  const { node: own } = state();
  return own ? { login: own.login, addresses: own.addresses || [], name: own.name || '' } : null;
}
export const nodeName = async (ip) => state().node?.names?.[ip] || '';
export const identityHeaders = ['tailnet-user-login'];
export const visitor = (req) => req.headers['tailnet-user-login'] || '';
export const check = async () => ({ prereqs: [{ item: 'Tailnet', state: 'ok', detail: 'the fake tailnet', fix: null }], root: null });
export const readinessRow = () => ({ ready: true, detail: 'Serving the fake tailnet' });
