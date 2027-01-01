// [A tapped Install waits until the phone takes the app](../docs/adr/2026-12-31-1830-a-tapped-install-waits-until-the-phone-takes-the-app.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { startBoard } from '../shared/start-board.mjs';
import { installFiles } from './install-files.mjs';

const ROOT = 'https://mac.ts.net/b';
const ios = (manifest) => `itms-services://?action=download-manifest&url=${manifest}`;
const APP = ios(`${ROOT}/installs/items-T-1/manifest.plist`);

// The page's Install over a clock of its own. phone(file) is the phone asking the board for a file of installs/.
function page() {
  let at = 0;
  const timers = new Map();
  let next = 0;
  const context = vm.createContext({ URL, Date: { now: () => at }, setTimeout: (fn, ms) => { timers.set(++next, { fn, due: at + ms }); return next; }, clearTimeout: (id) => timers.delete(id) });
  for (const file of ['ui-icon-text.js', 'ui.js', 'ui-try.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  const ui = context.BoardUI;
  const files = installFiles(() => ui.checkInstalls(), () => at);
  const asked = [];
  const ask = async (file) => { asked.push(file); return files.ages(file); };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  return {
    ui, asked,
    tap: (url = APP) => ui.openInstall(url, ask),
    async phone(file) { files.serving(`/installs/${file}`); await flush(); },
    async pass(ms) {
      const until = at + ms;
      for (;;) {
        const [id, timer] = [...timers].sort((a, b) => a[1].due - b[1].due)[0] ?? [];
        if (!timer || timer.due > until) break;
        at = timer.due;
        timers.delete(id);
        timer.fn();
        await flush();
      }
      at = until;
    },
    foot: (url = APP) => ui.buildFoot({ phase: 'up', kind: 'app', url, acts: [] }, '', ROOT),
  };
}
const WAITING = /<button type="button" class="primary" disabled><span[^>]*><span class="it-i it-spinner"[^>]*><\/span><span class="it-w">Install<\/span><\/span><\/button>/;
const UP = /<a class="button primary" href="itms-services:[^"]*" data-install>Install<\/a>/;

test('two taps open one install, and its button waits through a repaint', async () => {
  const p = page();
  assert.match(p.foot(), UP);
  assert.equal(p.tap(), true);
  assert.equal(p.tap(), false);
  assert.match(p.foot(), WAITING);
  await p.pass(5000);
  assert.match(p.foot(), WAITING);
});

test('the button comes back once the board serves the app file', async () => {
  const p = page();
  p.tap();
  await p.phone('items-T-1/manifest.plist');
  await p.phone('items-T-2/other.ipa');
  assert.match(p.foot(), WAITING, 'another build’s app file is not this one’s');
  await p.phone('items-T-1/App.ipa');
  assert.match(p.foot(), UP);
  await p.pass(1);
  assert.equal(p.tap(), true);
  assert.match(p.foot(), WAITING, 'the file served before this tap doesn’t end it');
});

test('with only the manifest served, as after Cancel, it comes back 10 s after that', async () => {
  const p = page();
  p.tap();
  await p.pass(2000);
  await p.phone('items-T-1/manifest.plist');
  await p.pass(9999);
  assert.match(p.foot(), WAITING);
  await p.pass(1);
  assert.match(p.foot(), UP);
  assert.doesNotMatch(p.foot(), /didn’t ask/);
});

test('with neither served it comes back after 30 s, saying the phone didn’t ask, until the next tap', async () => {
  const p = page();
  p.tap();
  await p.pass(29999);
  assert.match(p.foot(), WAITING);
  await p.pass(1);
  assert.match(p.foot(), UP);
  assert.match(p.foot(), /The phone didn’t ask for the app\./);
  p.tap();
  assert.doesNotMatch(p.foot(), /didn’t ask/);
});

test('an Android app is one file, and it comes back when that is served', async () => {
  const p = page();
  const apk = 'https://mac.ts.net/b/installs/main/app.apk';
  p.tap(apk);
  await p.phone('main/app.apk');
  assert.match(p.foot(apk), /data-install>Install<\/a>/);
  assert.deepEqual(p.asked, ['main/app.apk']);
});

test('an install whose files aren’t the board’s comes back after 10 s with no line, and Visit is a plain link', async () => {
  const p = page();
  const away = 'https://example.com/app.apk';
  p.tap(away);
  await p.pass(10_000);
  assert.match(p.foot(away), /data-install>Install<\/a>/);
  assert.doesNotMatch(p.foot(away), /didn’t ask/);
  assert.doesNotMatch(p.ui.buildFoot({ phase: 'up', kind: 'web', url: 'https://mac.ts.net:8501/', acts: [] }, '', ROOT), /data-install/);
});

test('the board tells what it has served of an install', async (t) => {
  const site = fs.mkdtempSync(path.join(home, 'site-'));
  fs.mkdirSync(path.join(site, 'public', 'installs', 'main'), { recursive: true });
  fs.mkdirSync(path.join(site, 'data'));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), '{"items":[]}');
  fs.writeFileSync(path.join(site, 'public', 'installs', 'main', 'manifest.plist'), '<plist/>');
  const { base, settled } = await startBoard(t, { site });
  await settled();
  const ages = async () => (await fetch(`${base}/api/installs?file=main/manifest.plist`)).json();
  assert.deepEqual(await ages(), { manifest: null, app: null });
  assert.equal((await fetch(`${base}/installs/main/manifest.plist`)).status, 200);
  const { manifest, app } = await ages();
  assert.equal(typeof manifest, 'number');
  assert.equal(app, null);
});

test('Install opens the board’s own build on the page’s address, whatever host it was stored with, and no other', () => {
  const { ui } = page();
  const href = (url) => /href="([^"]*)"/.exec(ui.buildFoot({ phase: 'up', kind: 'app', url, acts: [] }, '', ROOT))[1].replaceAll('&amp;', '&');
  const here = ios(`${ROOT}/installs/items-T-1/manifest.plist`);
  assert.equal(href(ios('https://old-mac.ts.net/b/installs/items-T-1/manifest.plist')), here);
  assert.equal(href(ios('/b/installs/items-T-1/manifest.plist')), here);
  assert.equal(href('https://old-mac.ts.net/b/installs/main/app.apk'), `${ROOT}/installs/main/app.apk`);
  assert.equal(href('/b/installs/main/app.apk'), `${ROOT}/installs/main/app.apk`);
  for (const away of ['https://example.com/app.apk', ios('https://example.com/installs/a/manifest.plist')]) assert.equal(href(away), away);
});

test('the manifest is served with the app file on the host that was asked', async (t) => {
  const site = fs.mkdtempSync(path.join(home, 'site-'));
  const folder = path.join(site, 'public', 'installs', 'main');
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(path.join(site, 'data'));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(site, 'data', 'items.json'), '{"items":[]}');
  const asset = (url) => `<dict><key>kind</key><string>software-package</string><key>url</key><string>${url}</string></dict>`;
  const old = 'https://old-mac.ts.net/b/installs/main/My%20App.ipa';
  const stored = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>items</key><array><dict>
<key>assets</key><array>${asset(old)}${asset('https://cdn.example.com/icon.png')}</array>
<key>metadata</key><dict><key>title</key><string>A &amp; B ${old}</string><key>url</key><string>${old}</string><key>needs-shine</key><true/></dict>
</dict></array></dict></plist>
`;
  fs.writeFileSync(path.join(folder, 'manifest.plist'), stored);
  fs.writeFileSync(path.join(folder, 'My App.ipa'), 'app');
  const { base, settled } = await startBoard(t, { site });
  await settled();
  const get = (host, etag) => fetch(`${base}/installs/main/manifest.plist`, { headers: { 'x-forwarded-host': host, 'x-forwarded-prefix': '/b', ...(etag && { 'if-none-match': etag }) } });
  const first = await get('mac.ts.net');
  // The asset's address alone changes: the same words elsewhere in the file stay.
  assert.equal(await first.text(), stored.replace(asset(old), asset('https://mac.ts.net/b/installs/main/My%20App.ipa')));
  assert.equal((await get('mac.ts.net', first.headers.get('etag'))).status, 304);
  const other = await get('new-mac.ts.net', first.headers.get('etag'));
  assert.equal(await other.text(), stored.replace(asset(old), asset('https://new-mac.ts.net/b/installs/main/My%20App.ipa')));
});
