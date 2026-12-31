import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../shared/temp-dir.mjs';

process.env.HOME = fs.realpathSync(tempDir('icon-colors-'));
const { siteIcon, freeColor, ICONS, ICON_COLORS } = await import('./icons.mjs');
const { readManifest, withManifestLock, writeManifest } = await import('./boards.mjs');

const manifestFile = path.join(process.env.HOME, '.claude', 'kickflip', 'manifest.json');
// Writes the manifest's file itself, so nothing colors a site on the way.
const stored = (sites) => { fs.mkdirSync(path.dirname(manifestFile), { recursive: true }); fs.writeFileSync(manifestFile, JSON.stringify({ sites })); };
const edit = (change) => withManifestLock(async () => { const m = readManifest(); change(m); await writeManifest(m); });
const add = (route, site = {}) => edit((m) => { m.sites[route] = { dir: `/pages/${route}`, ...site }; });
const colors = () => Object.values(readManifest().sites).map((s) => s.color);

const drawn = (html) => /data-icon="([a-z]+)"/.exec(html)?.[1] ?? null;

test('a manifest icon key wins over the route and title', () => {
  const html = siteIcon('backend-audit', { title: 'Backend Audit', icon: 'book', color: '#8b5cf6' });
  assert.equal(drawn(html), 'book');
  assert.ok(html.includes(ICONS.book));
  assert.match(html, /--c:#8b5cf6/);
});

test('without a key, the route and title pick the icon', () => {
  assert.equal(drawn(siteIcon('ios-orchestrator', { title: 'iOS Orchestrator', icon: '📱' })), 'phone');
  assert.equal(drawn(siteIcon('backend-audit', { title: 'Backend Audit' })), 'audit');
  assert.equal(drawn(siteIcon('learn', { title: 'Sync V2.1 course' })), 'book');
});

test('a site no keyword fits gets its title letter', () => {
  const html = siteIcon('zz', { title: 'zebra notes', icon: 'unicorn' });
  assert.equal(drawn(html), null);
  assert.match(html, /class="icon letter"[^>]*>Z<\/span>$/);
});

// [A site gets its icon color once, as it joins the hub](../docs/adr/2026-12-31-1547-a-site-gets-its-icon-color-once-as-it-joins-the-hub.md)
test('a site is drawn in its stored color, whatever its route', () => {
  assert.match(siteIcon('shop', { color: '#db2777' }), /--c:#db2777/);
  assert.match(siteIcon('renamed', { color: '#db2777' }), /--c:#db2777/);
});

test('eight sites made in a row all differ, and the ninth repeats one', async () => {
  stored({});
  for (let i = 0; i < 8; i++) await add(`s${i}`);
  assert.deepEqual(colors().sort(), [...ICON_COLORS].sort());
  await add('ninth');
  assert.ok(ICON_COLORS.includes(readManifest().sites.ninth.color));
});

test('sites made at once take different colors', async () => {
  stored({});
  await Promise.all(Array.from({ length: 8 }, (_, i) => add(`s${i}`)));
  assert.equal(new Set(colors()).size, 8);
});

test('a free color is one the fewest sites have, picked at random among equals', () => {
  const sites = [...ICON_COLORS, ...ICON_COLORS.slice(0, 6)].map((color) => ({ color: color.toUpperCase() }));
  assert.equal(freeColor(sites, () => 0), ICON_COLORS[6]);
  assert.equal(freeColor(sites, () => 0.99), ICON_COLORS[7]);
  assert.equal(freeColor([], () => 0.99), ICON_COLORS[7]);
  assert.equal(freeColor([{ color: '#f97316' }, { color: '#fff' }, {}], () => 0), ICON_COLORS[0], 'a color outside the eight counts for none of them');
});

test('a color given as the site is made stands', async () => {
  stored({});
  await add('mine', { color: '#f97316' });
  assert.equal(readManifest().sites.mine.color, '#f97316');
});

test('a rename and a later write keep the color', async () => {
  stored({});
  await add('old');
  const { color } = readManifest().sites.old;
  await edit((m) => { m.sites = { new: m.sites.old }; });
  await edit((m) => { m.sites.new.title = 'New'; });
  assert.deepEqual(colors(), [color]);
});

test('a site whose color is cleared takes a free one, and an older entry with none is left alone', async () => {
  stored({ older: { dir: '/pages/older' }, mine: { dir: '/pages/mine', color: '#f97316' } });
  await edit((m) => { delete m.sites.mine.color; });
  assert.equal(readManifest().sites.older.color, undefined);
  assert.ok(ICON_COLORS.includes(readManifest().sites.mine.color));
});
