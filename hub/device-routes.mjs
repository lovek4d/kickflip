// Hub settings › Devices' routes (hub.mjs serves them; the pane is board/public/view-hub-settings.js), over the hub's one
// list of devices (shared/owner-sign-in.mjs, device-notifications.mjs):
//   /_hub/pins                 POST → {pin, until, address}: a new 60-second PIN for Show PIN, and the hub's address;
//                              /_hub/pins/<pin> DELETE voids it as the dialog closes
//   /_hub/devices              GET → {devices: [{id, name, browser, signedIn, at, seen, push: {on} | null, me}],
//                              blocked: [{key, name, ip, at}]}: every device, the asking one first and marked me, with
//                              its notifications under it, and the blocked clients, at their last try
//   /_hub/devices/<id>         DELETE removes that device: it signs out, and its notifications go with it
//   /_hub/devices/<id>/notifications POST {on} turns that device's notifications on or off; 409 for one that never
//                              turned them on itself
//   /_hub/blocked/<key>        DELETE unblocks that client
//   /_hub/push/key             GET the VAPID public key
//   /_hub/push/subscribe       POST a page's subscription, with was, the endpoint it posted before, and on, true from
//                              the owner's Turn on → {on}, whether this device gets notifications
//   /_hub/push/unsubscribe     POST {endpoint} from a page whose browser lost that subscription
//   /_hub/push/report          POST the service worker's report on a push ({id, sw, tag, older, closed, declarative,
//                              endpoint}) into the push log (push.mjs reportPush)
//   /_hub/push/test            POST sends a test push to every device whose Notifications are on → {sent, results}
import { anyUrl } from '../shared/tailnet.mjs';
import { blockedClients, deviceIdOf, makePin, removeDevice, unblock, voidPin } from '../shared/owner-sign-in.mjs';
import { forgetSubscription, listedDevices, saveSubscription, turnNotifications } from './device-notifications.mjs';
import { publicKey, reportPush, sendAll } from './push.mjs';

// port() is the one the hub listens on; changed() tells every page to read again. → handle(req, res, p, sendJSON):
// answers one of the routes above and returns true, else false.
export function deviceRoutes({ port, readJSONBody, changed }) {
  const answer = async (req, p) => {
    const at = `${req.method} ${p}`;
    if (at === 'POST /_hub/pins') return [200, { address: await anyUrl('', { port: port() }), ...await makePin() }];
    if (at === 'GET /_hub/devices') {
      const me = deviceIdOf(req);
      const devices = listedDevices().map((d) => ({ ...d, me: d.id === me }));
      return [200, { devices: [...devices.filter((d) => d.me), ...devices.filter((d) => !d.me)],
        blocked: blockedClients().map((b) => ({ key: b.key, name: b.name || '', ip: b.ip || '', at: new Date(b.at).toISOString() })) }];
    }
    if (at === 'GET /_hub/push/key') return [200, { key: publicKey() }];
    if (at === 'POST /_hub/push/subscribe') {
      const { was, on, ...sub } = await readJSONBody(req) ?? {};
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const saved = await saveSubscription(sub, { origin: `https://${host}/`, agent: req.headers['user-agent'], device: deviceIdOf(req), was, on: on === true });
      // Every page posts as it loads, so only one that changed something has the others read again.
      if (saved.changed) changed();
      return [200, { on: saved.on }];
    }
    if (at === 'POST /_hub/push/unsubscribe') {
      await forgetSubscription((await readJSONBody(req))?.endpoint);
      changed();
      return [200, { ok: true }];
    }
    if (at === 'POST /_hub/push/report') {
      try { reportPush(await readJSONBody(req)); } catch (e) { return [e.status || 400, { error: e.message }]; }
      return [200, { ok: true }];
    }
    if (at === 'POST /_hub/push/test') {
      const results = await sendAll({ title: 'Claude', body: 'Test notification from the hub.', url: '/', tag: 'hub-test' });
      return [200, { sent: results.filter((r) => r.status >= 200 && r.status < 300).length, results }];
    }
    const [, kind, id, notifications] = /^\/_hub\/(pins|devices|blocked)\/([^/]+)(\/notifications)?$/.exec(p) ?? [];
    if (kind === 'devices' && notifications && req.method === 'POST') {
      if (!await turnNotifications(id, (await readJSONBody(req))?.on === true)) return [409, { error: 'Turn on from that device.' }];
      changed();
      return [200, { ok: true }];
    }
    if (notifications || req.method !== 'DELETE') return null;
    if (kind === 'pins') return [200, { voided: await voidPin(id) }];
    if (kind === 'devices') {
      if (!await removeDevice(id)) return [404, { error: 'That device is already gone.' }];
      changed();
      return [200, { removed: true }];
    }
    if (kind === 'blocked') return await unblock(decodeURIComponent(id)) ? [200, { unblocked: true }] : [404, { error: 'That device isn’t blocked.' }];
    return null;
  };
  return async (req, res, p, sendJSON) => {
    const answered = await answer(req, p);
    if (!answered) return false;
    sendJSON(...answered);
    return true;
  };
}
