// Web Push for every hub site, with no dependencies. The hub serves the
// subscribe and unsubscribe side (hub.mjs); every push goes through deliver(), which refuses a push that isn't one of PUSH_KINDS and
// sends the rest at once to every subscription. One no device took waits in the queue, which flushQueue() sends after
// each of the hub's checks (schedule.mjs), each push as itself
// ([A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)).
// State lives in <home>/.claude/kickflip/push, home being os.homedir() unless a call names one: vapid.json (the signing key),
// subs.json (one entry per phone or browser that enabled notifications, with
// the hub origin it subscribed from and its user agent), queue.json (pushes to try again) and log.jsonl (the push log,
// pushLog). `notifications` and the nightly time are in ~/.claude/kickflip/settings.json (schedule.mjs). A push marked
// unseen goes only while the owner isn't looking at its board (seenOnHub)
// ([One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)).
// A subscription the push service reports gone (404 or 410) is dropped. deliver and flushQueue reach the push service
// and the hub through the fetch they are given, global fetch unless given.
// Payload encryption is RFC 8291 (aes128gcm); the Authorization header is RFC 8292 (VAPID).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { validate, settingsOf, flushAt, notifications } from './schedule.mjs';
import { withFileLock } from './locks.mjs';
import { keepBadBytes } from '../shared/keep-bad.mjs';
import { failedRead, sureRead } from '../shared/sure-read.mjs';
import { read as readSettingsFile, update as updateSettings } from '../shared/hub-settings.mjs';
import { recordKey } from '../shared/setting-audit.mjs';

const pushFile = (home, name) => path.join(home, '.claude', 'kickflip', 'push', name);
const vapidFile = (home) => pushFile(home, 'vapid.json');
const subsFile = (home) => pushFile(home, 'subs.json');
const queueFile = (home) => pushFile(home, 'queue.json');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(s, 'base64url');
const hmac = (key, input) => crypto.createHmac('sha256', key).update(input).digest();
const writePrivate = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
};

function vapidKey(home) {
  // A new key ends every device's subscription, so one is made only where there is none to read.
  try { return JSON.parse(fs.readFileSync(vapidFile(home), 'utf8')); } catch (e) { if (e.code && e.code !== 'ENOENT') throw e; }
  const jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  writePrivate(vapidFile(home), jwk);
  recordKey('push key', undefined, jwk.d, { home });
  return jwk;
}

export function publicKey(home = os.homedir()) {
  const jwk = vapidKey(home);
  return b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]));
}

function readSubs(home) {
  try { return JSON.parse(fs.readFileSync(subsFile(home), 'utf8')); } catch (e) { failedRead(subsFile(home), e); return []; }
}
// The subscriptions, for a save over them.
const subsToSave = (home) => sureRead('the devices that get notifications were left as they were', () => readSubs(home));

// origin: the https origin of the hub page that subscribed. It becomes the VAPID
// `sub` claim, which Apple's push service requires to be a mailto: or https: URL.
export function addSubscription(sub, origin, agent = '', home = os.homedir()) {
  if (!/^https:\/\//.test(sub?.endpoint || '') || !sub.keys?.p256dh || !sub.keys?.auth) throw Object.assign(new Error('bad subscription'), { status: 400 });
  const subs = subsToSave(home).filter((s) => s.endpoint !== sub.endpoint);
  subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, origin, agent: String(agent).slice(0, 200), added: new Date().toISOString() });
  writePrivate(subsFile(home), subs);
  return { count: subs.length, id: deviceId(sub.endpoint) };
}

// A device's id in the page: a hash of its endpoint, so the page can name a line without ever holding the endpoint.
const deviceId = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 16);

export function removeSubscriptionById(id, home = os.homedir()) {
  const subs = readSubs(home);
  const left = subs.filter((s) => deviceId(s.endpoint) !== id);
  if (left.length !== subs.length) writePrivate(subsFile(home), left);
  return left.length;
}

// The page of a device whose subscription went (hub-kit.js device) names its endpoint here; an endpoint the hub
// doesn't hold changes nothing. → the count left
export function removeSubscription(endpoint, home = os.homedir()) {
  const subs = readSubs(home);
  const left = subs.filter((s) => s.endpoint !== endpoint);
  if (left.length !== subs.length) writePrivate(subsFile(home), left);
  return left.length;
}

// The kind and browser a user agent names; a name it doesn't recognise is ''. iPhone and iPad agents also say "Mac OS X".
export function deviceNames(agent = '') {
  const kind = ['iPhone', 'iPad', 'Android', 'Windows', 'Macintosh', 'Linux'].find((k) => agent.includes(k));
  const browser = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['Firefox/', 'Firefox'], ['FxiOS/', 'Firefox'], ['CriOS/', 'Chrome'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(([m]) => agent.includes(m));
  return { kind: kind === 'Macintosh' ? 'Mac' : kind || '', browser: browser?.[1] || '' };
}

// added is the last time the device's page re-posted its subscription (hub-kit.js device), so it reads as last seen.
export function subscriptions(home = os.homedir()) {
  return readSubs(home)
    .map((s) => ({ id: deviceId(s.endpoint), host: new URL(s.endpoint).host, agent: s.agent, added: s.added, ...deviceNames(s.agent) }));
}

function encrypt(sub, payload) {
  const uaPublic = unb64u(sub.keys.p256dh);
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const prkKey = hmac(unb64u(sub.keys.auth), ecdh.computeSecret(uaPublic));
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

function authorization(sub, home) {
  const jwk = vapidKey(home);
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: sub.origin || 'mailto:kickflip@localhost' }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key: crypto.createPrivateKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${publicKey(home)}`;
}

// What waits on the owner, fresh from the hub's /_hub/needs.json: {total}, the Home Screen badge count, or {} when the
// hub doesn't answer.
const hubUrl = (p) => `http://127.0.0.1:${Number(process.env.KICKFLIP_HUB_PORT || 4500)}${p}`;
async function hubNeeds(fetch) {
  try {
    const r = await fetch(hubUrl('/_hub/needs.json?fresh=1'), { signal: AbortSignal.timeout(4000) });
    const { total } = await r.json();
    return { total: Number.isInteger(total) ? total : undefined };
  } catch { return {}; }
}

// Whether the owner is looking at the board a push's url opens, from the hub's /_hub/seen.json (presence.mjs
// ownerTracker sees): false when the url names no board or the hub doesn't answer, so the push goes.
async function seenOnHub(url, fetch) {
  const route = /^\/([^/?#_][^/?#]*)\//.exec(url || '')?.[1];
  if (!route) return false;
  try {
    const r = await fetch(hubUrl(`/_hub/seen.json?route=${encodeURIComponent(route)}`), { signal: AbortSignal.timeout(4000) });
    return (await r.json()).seen === true;
  } catch { return false; }
}

// message: {title, body, url, tag}. url is a path on the hub, such as
// /<route>/page.html#x; the service worker opens it on tap. The payload adds badge, the count of
// what waits on the owner across every site when this sends (needs, a hubNeeds result, else fetched now), which the
// service worker shows.
export const sendAll = (message) => sendTo(readSubs(os.homedir()), message, undefined, { home: os.homedir(), fetch });

// docs/adr/2026-11-15-2230-a-push-closes-the-older-notifications-under-its-tag.md (the declarative push spike)
// Apple's push service (iOS and macOS Safari) gets a declarative push (Safari 18.4): the browser shows the notification
// itself, under its tag, without the service worker, which only sees it where declarative push isn't supported.
const isApple = (sub) => new URL(sub.endpoint).host === 'web.push.apple.com';
function payloadFor(sub, message, badge, id) {
  if (!isApple(sub)) return { ...message, badge, id };
  const notification = { title: message.title, body: message.body || '', navigate: new URL(message.url || '/', sub.origin).href, tag: message.tag };
  if (Number.isInteger(badge)) notification.app_badge = badge;
  return { web_push: 8030, notification, id };
}

// The most a push's JSON may be, in bytes: a push service need take no more than a 4096-byte body (RFC 8030 section
// 7.2), of which encrypt adds 103 (salt 16, record size 4, key length 1, key 65, delimiter 1, tag 16)
// ([A push is cut only to the push service's limit](../docs/adr/2026-12-16-0600-a-push-is-cut-only-to-the-push-services-limit.md)).
export const PUSH_PAYLOAD_LIMIT = 4096 - 103;
// The payload's JSON, its body and then its title cut short with … where it runs past PUSH_PAYLOAD_LIMIT.
function payloadWithin(sub, message, badge, id) {
  const json = (m) => JSON.stringify(payloadFor(sub, m, badge, id));
  const fits = (m) => Buffer.byteLength(json(m)) <= PUSH_PAYLOAD_LIMIT;
  let out = message;
  for (const field of ['body', 'title']) {
    if (fits(out)) break;
    const chars = [...(out[field] || '')];
    const start = (n) => ({ ...out, [field]: `${chars.slice(0, n).join('')}…` });
    let [fitting, over] = [0, chars.length];
    while (over - fitting > 1) {
      const n = (fitting + over) >> 1;
      if (fits(start(n))) fitting = n; else over = n;
    }
    out = start(fitting);
  }
  return json(out);
}

async function sendTo(allSubs, message, needs, { home, fetch }) {
  // A close push to Apple would show a notification of its own (every push there shows one), so Apple gets none.
  const subs = message.close ? allSubs.filter((sub) => !isApple(sub)) : allSubs;
  if (!subs.length) return [];
  const badge = (needs || await hubNeeds(fetch)).total;
  const id = crypto.randomBytes(4).toString('hex');
  const results = await Promise.all(subs.map(async (sub) => {
    const payload = payloadWithin(sub, message, badge, id);
    try {
      const r = await fetch(sub.endpoint, {
        method: 'POST',
        headers: { authorization: authorization(sub, home), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' },
        body: encrypt(sub, payload),
        signal: AbortSignal.timeout(15000),
      });
      return { sub, status: r.status, error: r.ok ? undefined : (await r.text()).slice(0, 300) };
    } catch (e) { return { sub, status: 0, error: String(e.message || e) }; }
  }));
  const gone = new Set(results.filter((r) => r.status === 404 || r.status === 410).map((r) => r.sub.endpoint));
  if (gone.size) writePrivate(subsFile(home), subsToSave(home).filter((s) => !gone.has(s.endpoint)));
  const ts = new Date().toISOString();
  appendLog(home, results.map((r) => ({
    ts, id, tag: message.tag || message.close, title: message.title, close: message.close ? true : undefined,
    host: new URL(r.sub.endpoint).host, device: deviceId(r.sub.endpoint), declarative: !message.close && isApple(r.sub) ? true : undefined, status: r.status, error: r.error,
  })));
  return results.map((r) => ({ host: new URL(r.sub.endpoint).host, agent: r.sub.agent, status: r.status, error: r.error, dropped: gone.has(r.sub.endpoint) || undefined }));
}

// ---------- push log ----------
// push/log.jsonl: each push sent to each device, {ts, id, tag, title, close?, host, device, declarative?,
// status, error?}, and each report a service worker posts back for one of them (reportPush), the last LOG_MAX lines.
// `kickflip push log` prints it. Two processes send pushes (the hub's flush, kickflip push), so two writes at once
// can lose a line.
const LOG_MAX = 1000;
const logFile = (home) => pushFile(home, 'log.jsonl');

function appendLog(home, entries) {
  if (!entries.length) return;
  const lines = [...pushLog(home), ...entries].slice(-LOG_MAX).map((e) => JSON.stringify(e));
  writeLines(logFile(home), lines);
}
function writeLines(file, lines) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, lines.join('\n') + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function pushLog(home = os.homedir()) {
  let text;
  try { text = fs.readFileSync(logFile(home), 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
}

// body: what hub/sw.js report posts to /_hub/push/report, {id, sw, tag, older, closed, declarative, endpoint}. The
// endpoint is kept only as its device id. Throws {status: 400} for a report without an id or with counts that aren't.
export function reportPush(body, home = os.homedir()) {
  const count = (n) => n === undefined || (Number.isInteger(n) && n >= 0);
  if (typeof body?.id !== 'string' || !body.id || !count(body.older) || !count(body.closed)) throw Object.assign(new Error('bad push report'), { status: 400 });
  const text = (s) => (typeof s === 'string' ? s.slice(0, 200) : undefined);
  appendLog(home, [{
    ts: new Date().toISOString(), report: true, id: text(body.id), sw: text(body.sw), tag: text(body.tag), older: body.older, closed: body.closed,
    declarative: typeof body.declarative === 'boolean' ? body.declarative : undefined, device: typeof body.endpoint === 'string' ? deviceId(body.endpoint) : undefined,
  }]);
}

// One line per push to a device, oldest first, with the report from that device for it on the same line; a report
// whose push has left the log prints on its own.
export function pushLogLines(log) {
  const reports = new Map(log.filter((e) => e.report).map((e) => [`${e.id} ${e.device}`, e]));
  const phone = (r) => `phone: sw ${r.sw || '?'}${r.declarative ? ', declarative payload' : ''}, found ${r.older ?? '?'} older, closed ${r.closed ?? '?'}`;
  const sentKeys = new Set(log.filter((e) => !e.report).map((e) => `${e.id} ${e.device}`));
  return log.flatMap((e) => {
    if (e.report) return sentKeys.has(`${e.id} ${e.device}`) ? [] : [`${e.ts} ${e.id} ${e.tag || '-'} ${phone(e)}`];
    const what = e.close ? `close ${e.tag}` : `${e.tag || '-'}${e.declarative ? ' declarative' : ''} "${e.title}"`;
    const r = reports.get(`${e.id} ${e.device}`);
    return [`${e.ts} ${e.id} ${e.host} ${what} → ${e.status}${e.error ? ` ${e.error}` : ''}${r ? ` · ${phone(r)}` : ''}`];
  });
}

const delivered = (results) => results.some((r) => r.status >= 200 && r.status < 300);

// ---------- settings ----------
// The saved nightly time and notifications (schedule.mjs settingsOf): a missing or invalid file gives the defaults.
export function readSettings(home) {
  return settingsOf(readSettingsFile(home));
}

// Drops the settings that no longer exist: quiet hours, the `polling` windows and `push` block before them,
// `autoRestart` and `alerts`, and the notifications' snooze and weekends. The nightly time stays unset, so a hub that
// had quiet hours reads the 02:00 default
// ([One nightly time replaces quiet hours, and pushes go only unseen](../docs/adr/2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)).
// Returns whether it dropped any.
export async function migrateSettings(home) {
  let migrated = false;
  await updateSettings((file) => {
    const { quiet, push, polling, autoRestart, alerts, ...rest } = file;
    const { weekends_off, snoozed_until, ...kept } = rest.notifications ?? {};
    const held = weekends_off !== undefined || snoozed_until !== undefined;
    if (!held && Object.keys(rest).length === Object.keys(file).length) return file;
    migrated = true;
    return held ? { ...rest, notifications: kept } : rest;
  }, home);
  return migrated;
}

// Throws {status: 400} with the validation message; returns the saved settings. A setting the input leaves out keeps
// its saved value.
export async function saveSettings(input, home = os.homedir()) {
  const { settings, error } = validate({ ...readSettings(home), ...input });
  if (error) throw Object.assign(new Error(error), { status: 400 });
  await updateSettings(({ quiet, push, polling, ...rest }) => ({ ...rest, ...settings }), home, {}, Object.keys(input));
  return settings;
}

// Turns push notifications on or off for every device; off drops the queue. → {notifications, dropped}
export async function setNotifications(on, home = os.homedir()) {
  const { notifications: saved } = await saveSettings({ notifications: { on } }, home);
  const dropped = saved.on ? 0 : await withQueueLock(home, (save) => {
    const { items } = readQueue(home);
    if (items.length) save([]);
    return items.length;
  });
  return { notifications: saved, dropped };
}

// The queue is empty when there is no such file, or when it doesn't parse, its bytes then kept beside it (keep-bad.mjs).
// Any other failed read throws, so no save is made from it
// ([A failed read never counts as an empty file](../docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)).
function readQueue(home) {
  let text;
  try { text = fs.readFileSync(queueFile(home), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { items: [] }; throw e; }
  let q;
  try { q = JSON.parse(text); } catch { keepBadBytes(queueFile(home), text); return { items: [] }; }
  return { items: Array.isArray(q.items) ? q.items : [] };
}

// The CLI and the hub both write queue.json, under its file lock. fn is given save(items), which writes the queue unless
// the lock has been taken over.
function withQueueLock(home, fn) {
  const file = queueFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return withFileLock(file, (checkHeld) => fn((items) => { checkHeld(); writePrivate(file, { items }); }));
}

// { settings, count, nextFlushAt } for the settings page and the CLI. nextFlushAt is null when nothing is queued.
export function queueStatus(now = new Date(), home = os.homedir()) {
  let items = [];
  // A queue that can't be read shows as empty: this only counts it.
  try { ({ items } = readQueue(home)); } catch {}
  return { settings: readSettings(home), count: items.length, nextFlushAt: items.length ? flushAt(now) : null };
}

// What a push may be about ([A bell pushes every change on its task, and little else pushes](../docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)):
// login, a login that ran out or is about to; bell, a task gone idle whose bell is on; reminder, a push the owner
// asked for in words.
const PUSH_KINDS = ['login', 'bell', 'reminder'];
export class PushKindError extends Error {}
export const pushKindError = (kind) => (PUSH_KINDS.includes(kind) ? null
  : `a push needs --kind ${PUSH_KINDS.join('|')}${kind === undefined || kind === true ? '' : `, not "${kind}"`}; news goes on the board, not in a push`);

// message: as for sendAll. kind: one of PUSH_KINDS, else it throws a PushKindError and nothing is sent or queued.
// unseen: news of a board, such as a task done, which goes only while the owner isn't looking at it.
// Returns {noDevice: true} with nothing sent or queued when no device has subscribed;
// {dropped: true}, with nothing sent or queued, for any push while notifications are off;
// {seen: true}, with nothing sent or queued, for an unseen push while the owner looks at its board (seenOnHub);
// {sent: results} for one that reached a device; else {queued: {count, replaced, nextFlushAt}}. A push queued or
// sent replaces a queued one with the same tag. A push sent now, or flushed later, reaches every subscription at that moment.
export async function deliver(message, { kind, unseen = false, at = new Date(), home = os.homedir(), fetch = globalThis.fetch } = {}) {
  const refused = pushKindError(kind);
  if (refused) throw new PushKindError(refused);
  if (!readSubs(home).length) return { noDevice: true };
  const msg = { title: message.title, body: message.body || '', url: message.url || '/', tag: message.tag || undefined };
  if (!readSettings(home).notifications.on) return { dropped: true };
  if (unseen && await seenOnHub(msg.url, fetch)) return { seen: true };
  const results = await sendTo(readSubs(home), msg, undefined, { home, fetch });
  if (delivered(results)) {
    // The push went, so a queue that can't be saved is logged rather than thrown, which would have it sent again.
    if (msg.tag) await withQueueLock(home, (save) => save(readQueue(home).items.filter((i) => i.tag !== msg.tag)))
      .catch((e) => console.error(`${new Date().toISOString()} push ${msg.tag} went, but an older one queued under its tag may go too: ${e.message}`));
    return { sent: results };
  }
  const item = { id: crypto.randomUUID(), ...msg, kind, queuedAt: at.toISOString() };
  const queued = await withQueueLock(home, (save) => {
    const { items } = readQueue(home);
    const kept = item.tag ? items.filter((i) => i.tag !== item.tag) : items;
    save([...kept, item]);
    return { replaced: kept.length < items.length };
  });
  const status = queueStatus(at, home);
  return { queued: { ...queued, count: status.count, nextFlushAt: status.nextFlushAt } };
}

// docs/adr/2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md
// Withdraws the pushes with these tags on route's board, which no longer wait on the owner: a queued one is dropped
// (question ids are unique only within a site, so the shared queue matches the route too), and for a tag with none
// queued, one already went out, so {close: tag} goes to every subscription now and the service worker closes that
// tag's notification. While notifications are off nothing is sent. → {dropped, closed}, the tags of each
export async function withdraw(tags, route, { home = os.homedir(), fetch = globalThis.fetch } = {}) {
  const wanted = new Set(tags);
  const matches = (item) => wanted.has(item.tag) && typeof item.url === 'string' && item.url.startsWith(`/${route}/`);
  const dropped = !readQueue(home).items.some(matches) ? [] : await withQueueLock(home, (save) => {
    const { items } = readQueue(home);
    const gone = items.filter(matches);
    if (gone.length) save(items.filter((item) => !matches(item)));
    // One a flush was sending may be on the devices, so it is closed there too.
    return [...new Set(gone.filter((item) => !item.sending).map((item) => item.tag))];
  });
  const sent = tags.filter((tag) => !dropped.includes(tag));
  if (!sent.length || !readSettings(home).notifications.on || !readSubs(home).length) return { dropped, closed: [] };
  for (const tag of sent) await sendTo(readSubs(home), { close: tag }, undefined, { home, fetch });
  return { dropped, closed: sent };
}

let flushing = null;
// Sends the queue as schedule.mjs notifications to every subscription at flush time, one flush at a time. A push is
// marked sending before it goes and leaves the queue only once a device took it, so a hub stopped partway may send it
// again but never loses it; one withdrawn or replaced before its turn is skipped
// ([A queued push leaves the queue only once it went](../docs/adr/2026-12-22-2140-a-queued-push-leaves-the-queue-only-once-it-went.md)).
// Returns null when nothing was queued, else {count, sent, ok, results}, with sent the notifications that went.
export function flushQueue({ home = os.homedir(), fetch = globalThis.fetch } = {}) {
  flushing ||= (async () => {
    const items = await withQueueLock(home, () => readQueue(home).items);
    if (!items.length) return null;
    let sent = 0;
    let ok = true;
    const results = [];
    const needs = await hubNeeds(fetch);
    for (const m of notifications(items)) {
      const theirs = (i) => m.members.includes(i.id);
      const queued = await withQueueLock(home, (save) => {
        const q = readQueue(home).items;
        if (!q.some(theirs)) return false;
        save(q.map((i) => (theirs(i) ? { ...i, sending: true } : i)));
        return true;
      });
      if (!queued) continue;
      const r = await sendTo(readSubs(home), { title: m.title, body: m.body, url: m.url, tag: m.tag }, needs, { home, fetch });
      results.push(...r);
      if (!delivered(r)) { ok = false; continue; }
      sent++;
      await withQueueLock(home, (save) => save(readQueue(home).items.filter((i) => !theirs(i))));
    }
    return { count: items.length, sent, ok, results };
  })().finally(() => { flushing = null; });
  return flushing;
}
