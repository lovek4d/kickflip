// [The Home Screen app opens on a dark picture of the skateboard](../docs/adr/2026-12-31-2305-the-home-screen-app-opens-on-a-dark-picture-of-the-skateboard.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { downHead, shellHtml } from './shell.mjs';

const links = (html) => [...html.matchAll(/<link rel="apple-touch-startup-image" media="([^"]*)" href="([^"]*)">/g)].map(([, media, href]) => ({ media, href }));

// The pixels a link's media query asks for: device-width and device-height are the screen upright, however it is held.
function pixels(media) {
  const m = /^\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\) and \(orientation: (portrait|landscape)\)$/.exec(media);
  assert.ok(m, media);
  const [w, h, scale] = m.slice(1, 4).map(Number);
  return m[4] === 'portrait' ? [w * scale, h * scale] : [h * scale, w * scale];
}

test('the app and a down page link the same launch pictures, and ask iOS to use them', () => {
  const app = shellHtml();
  const down = downHead({ title: 'x', icon: '/_hub/icon-180.png' });
  assert.ok(links(app).length);
  assert.deepEqual(links(down), links(app));
  // iOS asks for no picture without it, manifest or not.
  for (const html of [app, down]) assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
});

test('every screen a link names has a picture with those pixels', () => {
  const all = links(shellHtml());
  for (const { media, href } of all) {
    const file = /^\/_hub\/(launch\/\d+x\d+\.png)\?v=\w+$/.exec(href)?.[1];
    assert.ok(file, href);
    const png = fs.readFileSync(new URL(file, import.meta.url));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], pixels(media), href);
  }
  assert.equal(new Set(all.map((l) => l.media)).size, all.length, 'no screen is named twice');
});
