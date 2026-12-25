// A board's site as the hub serves it: its folder's board files and a free port. `kickflip join` makes them for a board
// it adds, and the hub for a New board as soon as its clone is ready, so the board opens while its orchestrator starts
// and the orchestrator's join keeps the same site (docs/adr/2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { kickflipHas, onboardingCards, onboardingItems, onboardingTarget, repoHas } from '../board/onboarding.mjs';
import { storedPath, nodeBin } from '../bin/install.mjs';
import { cloneRoot } from '../shared/repos.mjs';
import { editJSON } from '../board/files.mjs';
import { homeStamp } from '../board/settings.mjs';
import { repoScriptsDir } from './repo-scripts.mjs';

const FIRST_SITE_PORT = 4600;

// Whether something answers on the port.
export function connects(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    const done = (v) => { s.destroy(); resolve(v); };
    s.setTimeout(500, () => done(false));
    s.on('connect', () => done(true));
    s.on('error', () => done(false));
  });
}
function bindable(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '0.0.0.0', () => srv.close(() => resolve(true)));
  });
}

// The first port from KICKFLIP_FIRST_SITE_PORT (a test's, shared/temp-dir.mjs), else FIRST_SITE_PORT, that no site, closed board or starting board's site of manifest m holds and
// nothing answers on. Throws when none is free.
export async function freePort(m) {
  const sites = [...Object.values(m.sites || {}), ...Object.values(m.closed || {}).map((c) => c.site), ...Object.values(m.starting || {}).map((s) => s.site)];
  const taken = new Set(sites.map((s) => s?.port));
  const first = Number(process.env.KICKFLIP_FIRST_SITE_PORT) || FIRST_SITE_PORT;
  for (let p = first; p < first + 400; p++) {
    if (taken.has(p)) continue;
    if (!(await connects(p)) && (await bindable(p))) return p;
  }
  throw new Error('no free port found from ' + first);
}

// The board template's files in dir: board.json with its title, its home stamp, this HOME unless it has one
// (docs/adr/2026-12-08-0430-a-board-copied-under-another-home-runs-inert.md: joining a copy keeps it inert), items ("waves" or an item file, made when missing with
// the onboarding tasks in Todo, board/onboarding.mjs onboardingItems) and, when given, tickets. repo and ref are where main's test and build scripts, glossary and ADRs are looked for;
// github, remote and base are the site record's, which with repo name the folder kickflip holds the repo's scripts in
// (repo-scripts.mjs), so a new board on a repo that has them gets no script task. One with one build target starts on it.
// → the board server's cmd for dir, its server named as storedPath stores it, so the hub and a session that runs
// kickflip through its link write the same command and the hub never restarts the server between them
/** @param {string} dir @param {{title: string, items?: string, tickets?: object, repo: string, ref: string, github?: string, remote?: string, base?: object}} board */
export async function boardFiles(dir, { title, items, tickets, repo, ref, github, remote, base }) {
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  // A board that exists runs meanwhile, so its board.json is edited; one that doesn't parse stops the join.
  const editBoard = (edit) => editJSON(path.join(dir, 'board.json'), edit, { told: false, strict: true });
  const stored = await editBoard((cfg) => {
    cfg.title = title;
    cfg.items = storedPath(items || cfg.items || 'waves');
    if (tickets) cfg.tickets = tickets;
    cfg.home ??= homeStamp();
    return cfg.items;
  });
  const itemsFile = stored === 'waves' ? null : path.resolve(dir, stored);
  if (itemsFile && !fs.existsSync(itemsFile)) {
    const has = { ...repoHas(repo, ref), kickflip: kickflipHas(repoScriptsDir({ github, remote, base, owner: { repo } })) };
    // A new board's one build target is its Build target from the start (board/onboarding.mjs onboardingTarget).
    const target = onboardingTarget(has);
    if (target) await editBoard((cfg) => { cfg.build_target = target; });
    fs.mkdirSync(path.dirname(itemsFile), { recursive: true });
    const cards = await onboardingItems(onboardingCards(has, title), path.dirname(itemsFile));
    // A task filed since the look above made the file, and keeps it.
    await editJSON(itemsFile, (itemFile) => { if (!itemFile.items) Object.assign(itemFile, { title, items: cards }); }, { told: false });
  }
  return [nodeBin(), storedPath(path.join(cloneRoot(), 'board', 'server.mjs')), dir];
}
