// What a Home Screen app reads of the hub: its icons' addresses, and its /manifest.webmanifest and pictures.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HUB_DIR = path.dirname(fileURLToPath(import.meta.url));

// iOS caches a Home Screen icon by its URL, so each URL carries the file's mtime: a replaced icon gets a new address.
export function iconUrl(size) {
  let v = '0';
  try { v = Math.floor(fs.statSync(path.join(HUB_DIR, `icon-${size}.png`)).mtimeMs).toString(36); } catch {}
  return `/_hub/icon-${size}.png?v=${v}`;
}

const manifestJson = () => JSON.stringify({
  name: 'Claude sites', short_name: 'Claude', start_url: '/', scope: '/', display: 'standalone',
  background_color: '#121514', theme_color: '#121514',
  icons: [{ src: iconUrl(192), sizes: '192x192', type: 'image/png' }, { src: iconUrl(512), sizes: '512x512', type: 'image/png' }],
});

// The hub's answer at the path p when it is the manifest, an icon or a launch picture (launch-pictures.mjs), its body
// null for a file that isn't there; null for any other path.
export function appFile(p) {
  if (p === '/manifest.webmanifest') return { type: 'application/manifest+json', body: manifestJson(), headers: {} };
  const picture = /^\/_hub\/(icon-(?:180|192|512)\.png|launch\/\d+x\d+\.png)$/.exec(p);
  if (!picture) return null;
  let body = null;
  try { body = fs.readFileSync(path.join(HUB_DIR, picture[1])); } catch {}
  return { type: 'image/png', body, headers: { 'cache-control': 'max-age=86400' } };
}
