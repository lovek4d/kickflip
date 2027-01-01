// An install's files (board.mjs item set --install), which public/installs/<folder>/ holds, and when the board last began
// serving each. iOS tells a page nothing about an install, but it asks for the manifest to show its prompt and for the
// app file to install it, so the page's waiting Install asks here (board/public/ui-try.js).
// [A tapped Install waits until the phone takes the app](../docs/adr/2026-12-31-1830-a-tapped-install-waits-until-the-phone-takes-the-app.md)
// The manifest goes out naming its app file on the host that was asked
// ([An install's address is made when it is used](../docs/adr/2026-12-31-2359-an-installs-address-is-made-when-it-is-used.md)).
import { existsSync } from 'node:fs';
import path from 'node:path';

// iOS's over-the-air installer fetches these itself and wants the manifest as XML; Android installs an .apk.
export const INSTALL_TYPES = { '.plist': 'text/xml; charset=utf-8', '.ipa': 'application/octet-stream', '.apk': 'application/vnd.android.package-archive' };

// An .ipa is found by its folder, since the page knows only the manifest beside it.
const nameOf = (file) => (file.endsWith('.ipa') ? file.replace(/[^/]*$/, '*.ipa') : file);

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const unescape = (text) => text.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => ENTITIES[entity]);
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Where each asset's url sits in an XML plist, [{start, end}] in order; none in a file that names no asset.
function assetURLs(xml) {
  const tags = [...xml.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-z]+)\b[^>]*?(\/?)>/g)].filter((tag) => tag[2]);
  let at = tags.findIndex((tag) => tag[2] === 'plist') + 1;
  const closes = () => !tags[at] || tags[at][1] === '/';
  // A leaf, such as a string or a key, is where its text sits; <true/> and its like have none.
  const leaf = () => {
    const open = tags[at++];
    if (!open || open[3]) return { start: 0, end: 0 };
    const end = tags[at++]?.index ?? xml.length;
    return { start: open.index + open[0].length, end };
  };
  const value = () => {
    const [, , name, empty] = tags[at] ?? [];
    if (name !== 'dict' && name !== 'array') return leaf();
    at++;
    const list = [], dict = {};
    if (!empty) {
      while (!closes()) {
        if (name === 'array') list.push(value());
        else {
          const key = leaf();
          dict[unescape(xml.slice(key.start, key.end))] = value();
        }
      }
      at++;
    }
    return name === 'array' ? list : dict;
  };
  const items = value().items;
  return (Array.isArray(items) ? items : []).flatMap((item) => item.assets ?? []).flatMap((asset) => asset.url ?? []);
}

// The manifest at request path p, read from file, as it goes out: each asset whose file is beside it is named on the
// address that was asked, whatever host the file says.
export function hostedManifest(xml, file, p, headers) {
  const folder = `https://${headers['x-forwarded-host'] || headers.host}${headers['x-forwarded-prefix'] || ''}${p.slice(0, p.lastIndexOf('/') + 1)}`;
  let out = xml;
  // From the last, so each earlier one stays where it was found.
  for (const { start, end } of assetURLs(xml).reverse()) {
    const name = path.basename(decodeURIComponent(new URL(unescape(xml.slice(start, end)).trim(), folder).pathname));
    if (existsSync(path.join(path.dirname(file), name))) out = out.slice(0, start) + escape(folder + encodeURIComponent(name)) + out.slice(end);
  }
  return out;
}

// served() is called as a file of an install is about to go out.
/** @param {() => void} served @param {() => number} [now] */
export function installFiles(served, now = Date.now) {
  const last = new Map();
  const age = (name) => (last.has(name) ? now() - last.get(name) : null);
  return {
    // A request's path, for a file the board has.
    serving(p) {
      const file = /^\/installs\/(.+\.(?:plist|ipa|apk))$/.exec(p)?.[1];
      if (!file) return;
      last.set(nameOf(file), now());
      // The board server's log keeps each with its time, to show the order a phone asks in.
      console.log(`${new Date(now()).toISOString()} Serving install file ${file}`);
      served();
    },
    // file: the install's manifest or .apk under installs/. → {manifest, app}: ms since each last went out, or null
    ages(file) {
      const apk = file.endsWith('.apk');
      return { manifest: apk ? null : age(file), app: age(apk ? file : nameOf(file.replace(/[^/]*$/, 'app.ipa'))) };
    },
  };
}
