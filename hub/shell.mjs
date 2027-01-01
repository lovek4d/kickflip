// The app shell, board/public/app.html (docs/adr/2026-10-29-2005-one-app-for-the-whole-hub.md): which requests the hub answers
// with it, and its HTML, which the hub and each board server both serve. A load of `/` or a hub page, and a browser's
// top-level load of any site's page, gets the shell from the hub, with the sidebar drawn in; the shell shows a board's
// page or a hub page as its view, and any other page in a frame. Every other request goes on to its site: the frame's
// own load, curl, an API call, an image. A board server answers its view pages with the shell too, without the
// sidebar, so a browser that sends no Sec-Fetch-Dest gets it there, and a frame's shell hands its URL to the app around
// it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COLORS, linkBundles, readPage, sourcesOf, versionOf } from './bundle.mjs';
import { textSizes } from '../shared/text-sizes.mjs';
import { launchHead } from './launch-pictures.mjs';

// A board's pages that are views of the shell, by their path under the board (board/public/router.js).
export const VIEW_PAGES = new Set(['', 'settings.html', 'questions.html', 'notes.html']);

// A page's path under its route: a folder or an .html file. board/public/router.js viewOf frames the same paths.
const isPagePath = (rest) => rest === '' || rest.endsWith('/') || /\.html?$/.test(rest);

// The hub's own pages, views of the shell with no page of their own (board/public/router.js).
const HUB_PAGES = new Set(['/', '/_hub/', '/_hub/settings', '/_hub/settings/polling']);

// The dest pageOf takes from a request's headers. hub/sw.js answers a page load by fetching it again, which Chrome
// sends with Sec-Fetch-Dest: empty, so the worker marks that fetch X-App-Shell: 1.
export const destOf = (headers) => (headers['x-app-shell'] === '1' ? 'document' : headers['sec-fetch-dest']);

// method, pathname and dest (destOf) from the request; sites, the set of every
// site's route. A GET of `/` or a hub page is the shell for every dest: a frame's copy hands its URL to the app around
// it, and curl sees the shell.
// → 'shell' | 'hub' (the hub's own paths) | 'forward' (a site's path, forwarded with its prefix stripped)
export function pageOf({ method = 'GET', pathname = '/', dest, sites = new Set() }) {
  if (HUB_PAGES.has(pathname)) return method === 'GET' || method === 'HEAD' ? 'shell' : 'hub';
  if (pathname === '/_hub' || pathname.startsWith('/_hub/') || pathname === '/sw.js' || pathname === '/manifest.webmanifest' || pathname === '/favicon.ico') return 'hub';
  if (method !== 'GET' || dest !== 'document') return 'forward';
  const m = /^\/([^/]+)\/(.*)$/.exec(pathname);
  let route = null;
  try { route = m ? decodeURIComponent(m[1]) : null; } catch { route = null; }
  return route !== null && sites.has(route) && isPagePath(m[2]) ? 'shell' : 'forward';
}

// The version /_hub/colors.css?v= pins for a year.
export const colorsVersion = () => { const st = fs.statSync(COLORS); return `${Math.floor(st.mtimeMs).toString(36)}-${st.size.toString(36)}`; };

// Dark until the stylesheets say otherwise, unless the device says light: the start of a page's head, as app.html and the
// prototype pages' have it.
const DARK_FIRST = `<meta name="color-scheme" content="dark light">
<style>html{background:#000000}@media (prefers-color-scheme:light){html{background:#f2f2f7}}</style>`;

// The head and opening of the page the hub answers a site that is down or missing with, which a frame or curl gets too
// and which links none of the board's own sheets. title is HTML, icon the Home Screen icon's URL.
export const downHead = ({ title, icon, extra = '' }) => `<!doctype html><html lang="en" class="hub-view"><head><meta charset="utf-8">${DARK_FIRST}<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" type="image/png" href="/_hub/kickflip.png?v=0c9302c3"><link rel="apple-touch-icon" href="${icon}">
<meta name="apple-mobile-web-app-title" content="Claude">${launchHead()}${extra}<link rel="stylesheet" href="/_hub/colors.css?v=${colorsVersion()}"><style>${textSizes()}</style><link rel="stylesheet" href="/_hub/hub.css"></head><body><main>`;

const SHAPES = fileURLToPath(new URL('../board/shapes/', import.meta.url));

// The saved copies' key (app.html data-shape): a hash of the names of board/shapes' entries, one file for each change
// that makes the page read an older copy wrong, so two branches' entries both count however they merge
// (docs/adr/2026-12-24-1146-each-change-to-a-saved-copys-shape-adds-an-entry-of-its-own.md). Read on each call, as
// app.html is.
export const shapeOf = (dir = SHAPES) => crypto.createHash('sha1').update(JSON.stringify(fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort())).digest('base64url').slice(0, 16);

// app.html, read on each call so an edit is live on the next load, with its scripts and stylesheets linked as their
// bundles (bundle.mjs), each by its version. sidebar is the sidebar's rows and sidebarData their data as JSON for a
// script; a server with neither leaves the sidebar empty, and shell.js fetches /_hub/sidebar.json. touchIcon is the Home
// Screen icon's URL. The page's build hashes their versions, so an edit to any file changes it; jank records carry it
// (board/public/jank.js).
export function shellHtml({ sidebar = '', sidebarData = 'null', touchIcon = '/_hub/icon-180.png' } = {}) {
  const page = readPage();
  const versions = { js: versionOf(sourcesOf('js', page)), late: versionOf(sourcesOf('late', page)), css: versionOf(sourcesOf('css', page)) };
  const build = crypto.createHash('sha1').update(Object.values(versions).join(' ')).digest('base64url').slice(0, 16);
  const fill = { sidebar, sidebarData, touchIcon, launchHead: launchHead(), build, shape: shapeOf() };
  return linkBundles(page, versions).replace(/\{\{(sidebar|sidebarData|touchIcon|launchHead|build|shape)\}\}/g, (_, k) => fill[k]);
}
