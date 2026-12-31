// [Notifications belong to a device](../docs/adr/2026-12-30-1830-notifications-belong-to-a-device.md)
// The hub's one list of devices, each with its notifications under it: a device in owner-sign-in.json
// (../shared/owner-sign-in.mjs) keeps push, {endpoint, keys, origin, agent, added, on}, its Web Push subscription, the
// hub origin it was made on and whether its Notifications are on. A device that gets notifications and never signed in
// with a PIN is a record of its own, {id, push}. Removing a device, by either file's functions, takes its push with it.
// A page posts its subscription again on each load, which links it to the device its cookie signs in, or takes the place
// of one its browser replaced. Such a repeat never adds a subscription the hub doesn't hold, so a removed device stays
// removed until the owner turns notifications on there.
// push/subs.json is an older kickflip's list of subscriptions, linked to no device. Every read here counts them as
// devices that never signed in, and the first change saves them as that and deletes the file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keepBadBytes } from '../shared/keep-bad.mjs';
import { change, idOf, readFile, signInFile } from '../shared/owner-sign-in.mjs';
import { failedRead } from '../shared/sure-read.mjs';

const oldFile = (home) => path.join(home, '.claude', 'kickflip', 'push', 'subs.json');

// A subscription's name in the push log, and the id of a device that is only that: a hash, which never gives the endpoint.
export const subscriptionId = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 16);

function oldSubscriptions(home) {
  let text;
  try { text = fs.readFileSync(oldFile(home), 'utf8'); } catch (e) { failedRead(oldFile(home), e); return []; }
  try { return JSON.parse(text); } catch { keepBadBytes(oldFile(home), text); return []; }
}
function withOld(file, home) {
  const held = new Set(file.devices.map((d) => d.push?.endpoint));
  const old = new Map(oldSubscriptions(home).filter((s) => !held.has(s.endpoint)).map((s) => [s.endpoint, s]));
  return { ...file, devices: [...file.devices, ...[...old.values()].map((s) => ({ id: subscriptionId(s.endpoint), push: { ...s, on: true } }))] };
}

function devices(home) {
  let file;
  try { file = readFile(home); } catch (e) { failedRead(signInFile(home), e); return []; }
  return withOld(file, home).devices;
}
// fn(devices) → {devices, result}, saved with any old subscriptions moved in. → result
const save = (home, fn) => change(home, Date.now, (f) => {
  const { devices: next, result } = fn(withOld(f, home).devices);
  return { file: { ...f, devices: next }, result };
}, () => fs.rmSync(oldFile(home), { force: true }));

// Moves an older kickflip's subscriptions into the list of devices. → whether there were any to move
export async function moveSubscriptions(home = os.homedir()) {
  if (!fs.existsSync(oldFile(home))) return false;
  await save(home, (list) => ({ devices: list, result: undefined }));
  return true;
}

// The device without its notifications: null where it was only those.
const without = (d) => { const { push, ...rest } = d; return d.hash ? rest : null; };

// A page's subscription, sub, posted from the signed-in device with id device. origin: the https origin of the hub page,
// which becomes the VAPID `sub` claim, as Apple's push service requires a mailto: or https: URL there. was: the endpoint
// this browser posted before, when it has another now. on: the owner is turning notifications on there.
// → {on: whether the device gets notifications, changed: whether anything was saved}
/** @param {any} sub @param {{origin: string, agent?: string, device?: string | null, was?: string, on?: boolean, home?: string}} from */
export async function saveSubscription(sub, { origin, agent = '', device = null, was = undefined, on = false, home = os.homedir() }) {
  if (!/^https:\/\//.test(sub?.endpoint || '') || !sub.keys?.p256dh || !sub.keys?.auth) throw Object.assign(new Error('bad subscription'), { status: 400 });
  const fresh = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, origin, agent: String(agent).slice(0, 200) };
  const find = (list) => {
    const me = list.find((d) => d.hash && idOf(d) === device);
    const holder = (endpoint) => endpoint && list.find((d) => d.push?.endpoint === endpoint);
    return { me, held: holder(sub.endpoint) || holder(was) || (me?.push && me) };
  };
  // A page posts on each load, so one that says nothing new takes no lock and writes nothing.
  const { me, held } = find(devices(home));
  if (!held && !on) return { on: false, changed: false };
  if (held && held === me && (held.push.on || !on)) {
    const { added, on: kept, ...same } = held.push;
    if (JSON.stringify(same) === JSON.stringify(fresh)) return { on: kept, changed: false };
  }
  return save(home, (list) => {
    const now = find(list);
    if (!now.held && !on) return { devices: list, result: { on: false, changed: false } };
    const push = { ...fresh, added: new Date().toISOString(), on: on || now.held.push.on };
    const target = now.me || now.held || { id: subscriptionId(sub.endpoint) };
    const ours = (d) => d.push && [sub.endpoint, was].includes(d.push.endpoint);
    const next = list.map((d) => (d === target ? { ...d, push } : ours(d) ? without(d) : d)).filter(Boolean);
    return { devices: list.includes(target) ? next : [...next, { ...target, push }], result: { on: push.on, changed: true } };
  });
}

// Turns a device's notifications on or off, keeping its subscription. → whether it has one
export function turnNotifications(id, on, home = os.homedir()) {
  return save(home, (list) => ({ devices: list.map((d) => (d.push && idOf(d) === id ? { ...d, push: { ...d.push, on } } : d)), result: list.some((d) => d.push && idOf(d) === id) }));
}

// Drops the subscriptions with these endpoints, which the push service or their own browser says are gone.
export function dropSubscriptions(endpoints, home = os.homedir()) {
  return save(home, (list) => ({ devices: list.map((d) => (endpoints.includes(d.push?.endpoint) ? without(d) : d)).filter(Boolean), result: undefined }));
}
export const forgetSubscription = (endpoint, home = os.homedir()) => dropSubscriptions([endpoint], home);

// Where a push goes: the subscription of each device whose Notifications are on.
export const notifiedSubscriptions = (home = os.homedir()) => devices(home).flatMap((d) => (d.push?.on ? [d.push] : []));

// The kind and browser a user agent names; a name it doesn't recognise is ''. iPhone and iPad agents also say "Mac OS X".
export function deviceNames(agent = '') {
  const kind = ['iPhone', 'iPad', 'Android', 'Windows', 'Macintosh', 'Linux'].find((k) => agent.includes(k));
  const browser = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['Firefox/', 'Firefox'], ['FxiOS/', 'Firefox'], ['CriOS/', 'Chrome'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(([m]) => agent.includes(m));
  return { kind: kind === 'Macintosh' ? 'Mac' : kind || '', browser: browser?.[1] || '' };
}
const browserWords = (agent) => { const { kind, browser } = deviceNames(agent); return [kind, browser].filter(Boolean).join(' · '); };

// → [{id, name, browser, signedIn, at, seen, push: {on} | null}], the signed-in devices, the latest signed in first, then
// those that never signed in, each named by its browser. push is null for a device that never turned notifications on.
export function listedDevices(home = os.homedir()) {
  const listed = devices(home).map((d) => ({
    id: idOf(d), signedIn: Boolean(d.hash), push: d.push ? { on: d.push.on } : null,
    ...(d.hash ? { name: d.name || 'A device', browser: browserWords(d.agent ?? d.push?.agent), at: d.at, seen: d.seen || d.at }
      : { name: browserWords(d.push.agent) || 'A device', browser: '', at: null, seen: d.push.added }),
  }));
  return [...listed.filter((d) => d.signedIn).sort((a, b) => b.at.localeCompare(a.at)), ...listed.filter((d) => !d.signedIn)];
}
