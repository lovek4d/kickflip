import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ROUTE_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

export const validRoute = (route) => typeof route === 'string' && ROUTE_RE.test(route);

export function routeFromName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41).replace(/-+$/, '');
}

export const routeRecord = (records, route) => (Object.hasOwn(records || {}, route) ? records[route] : undefined);

// The board name `kickflip join --name` takes for route: its title when the title hyphenates to the route, else the
// route itself, which a join keeps the title for (docs/adr/2026-11-03-0248-kickflip-join-adds-the-current-repository-as-a-board.md).
export const joinName = (route, title) => (title && routeFromName(title) === route ? title : route);

// docs/adr/2026-12-02-1100-a-board-is-renamed-with-its-route.md
// The route a board answers at now: route itself, or the one it was renamed to (rename-board.mjs), which the link it
// left at sites/<route> names.
export function currentRoute(route) {
  let target = null;
  try { target = fs.readlinkSync(path.join(os.homedir(), '.claude', 'kickflip', 'sites', String(route))); } catch {}
  return validRoute(target) ? target : route;
}

// Whether no new site may take route: one holds it, open, starting or closed, or had it before a rename.
export const routeTaken = (manifest, route) => [manifest.sites, manifest.starting, manifest.closed].some((records) => routeRecord(records, route)) || currentRoute(route) !== route;
