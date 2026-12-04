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

export const NAME_RULE = 'A board name takes letters, digits and spaces, up to 41 characters of route.';

// What's wrong with a typed board name, or null: join's rule, and Board Settings' Rename (rename-board.mjs renameCheck),
// where own is the route of the board being renamed, which may keep or take back any name it had.
export function nameProblem(name, manifest, own = null) {
  const route = routeFromName(name);
  if (!/^[A-Za-z0-9 ]+$/.test(name) || !validRoute(route)) return NAME_RULE;
  if (own && currentRoute(route) === own) return null;
  return routeTaken(manifest, route) ? `/${route} is taken; pick another name.` : null;
}
