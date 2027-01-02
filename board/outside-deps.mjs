// docs/adr/2026-11-28-2300-blocked-by-names-another-boards-task-or-a-pr.md
// A card's blockers outside its board, another board's task or a PR (deps.mjs parseDep): the page's check of one, what
// each goes by, whether it has ended, and its end on each card that waits on it.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { askStillApplies } from './blockers.mjs';
import { appendStatus, blockEnded, blockerList, cardName, parseKey, shownCard } from './cards.mjs';
import { BoardError, fail } from './checks.mjs';
import { outside, outsideLink, parseDep } from './deps.mjs';
import { readItem } from './done-archive.mjs';
import { editItem } from './edit-item.mjs';
import { itemSources, readJSON, sitesDir } from './files.mjs';
import { isOver } from './is-over.mjs';
import { taskRef, tasksDrawn } from './task-ref.mjs';
import { samePath } from '../hub/boards.mjs';
import { currentRoute } from '../hub/routes.mjs';
import { prRefOf, storedPRs } from '../shared/card-prs.mjs';
import { gh } from '../shared/gh.mjs';
import { TASK, spoken } from '../shared/refs.mjs';

const siteAt = (route) => path.join(sitesDir(), route);
const isBoard = (site) => existsSync(path.join(site, 'board.json'));

// The ref of task key on the board at route, by its name there now. A board that is gone names it no more, so its route
// and the task's id stand in.
export async function taskAt(route, key) {
  const site = siteAt(currentRoute(route));
  return isBoard(site) ? taskRef(site, key, await cardName(site, key)) : { type: TASK, route, key, ref: parseKey(key).id, board: route };
}
// Outside dep d (parseDep's) as a line on the card says it: its task's ref, or its PR's.
export const depSaid = async (d) => (d.kind === 'task' ? taskAt(d.route, d.key) : prRefOf(d, null));
// The ref of each other board's task among the deps of files' cards (snapshot.mjs liveFiles), by the dep's name.
export async function outsideTasks(files) {
  const deps = new Map(files.flatMap(({ slug, itemFile }) => itemFile.items.flatMap((it) => it.deps || []).map((d) => parseDep(d, slug)))
    .filter((d) => d?.kind === 'task').map((d) => [d.name, d]));
  return Object.fromEntries(await Promise.all([...deps].map(async ([name, d]) => [name, await taskAt(d.route, d.key)])));
}

// docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
// The page's check of an outside blocker typed in the open card's Blocked by search, for card key: blockerList's reading
// of it, with its refusal's words. → {name: as deps would store it, ref and url: how its chip reads and where that goes,
// kind: 'task' or 'pr', route (a task's), ended: how it already ended, or null}
export async function checkBlocker(site, key, typed) {
  const word = String(typed).trim();
  if (!outside(word)) fail(`"${word}" names no pull request or other board’s task`);
  const slug = parseKey(key).file;
  let read;
  try { read = await blockerList(site, slug, word); } catch (e) { if (e instanceof BoardError) fail(e.message.replace(/^--blocked-by /, '')); throw e; }
  const [name] = read.list;
  const dep = parseDep(name, slug);
  const { ref, url } = outsideLink(dep, dep.kind === 'task' ? tasksDrawn(site).ref(await taskAt(dep.route, dep.key)) : undefined);
  return { name, ref, url, kind: dep.kind, ...(dep.kind === 'task' ? { route: dep.route } : {}), ended: read.ended[name]?.how || null };
}

// Another board's task {route, key, name} → its end when it has finished ({at, how: 'done' or 'closed'}), else null.
export async function taskEnd(site, dep) {
  const other = siteAt(dep.route);
  if (!isBoard(other)) fail(`--blocked-by ${dep.name}: no board at route ${dep.route}`);
  if (site && samePath(other, site)) fail(`--blocked-by ${dep.name} names this board; pass ${dep.key}`);
  const card = await shownCard(other, dep.key).catch((e) => { if (e instanceof BoardError) fail(`--blocked-by ${dep.name}: ${e.message}`); throw e; });
  if (!card.finished) return null;
  const { item } = await readItem(other, dep.key);
  return { at: new Date().toISOString(), how: landedAt(item) ? 'done' : 'closed' };
}
// Whether a closed card landed: a land's commit or a merged PR.
const landedAt = (item) => Boolean(item.landed_sha) || storedPRs(item).some((p) => p.merged_at);
// A PR {repo, number, name} → its end when it has merged or closed ({at, how: 'merged' or 'closed'}), else null.
export async function prEnd(dep) {
  if (!dep.repo) fail(`--blocked-by ${dep.name}: this board has no GitHub repo, so name the PR as owner/repo#${dep.number}`);
  const read = await gh(['pr', 'view', String(dep.number), '--repo', dep.repo, '--json', 'state,mergedAt,closedAt']);
  if (read.status !== 0) fail(`--blocked-by ${dep.name}: GitHub has no such PR, or gh couldn't read it (${read.stderr.trim().split('\n')[0]})`);
  const view = JSON.parse(read.stdout);
  if (view.state === 'MERGED') return { at: view.mergedAt || new Date().toISOString(), how: 'merged' };
  if (view.state === 'CLOSED') return { at: view.closedAt || new Date().toISOString(), how: 'closed' };
  return null;
}

// The line an outside dep's end writes on a card it unblocks, by how it ended.
const END_LINES = { task: { done: 'unblocked-done', closed: 'unblocked-closed' }, pr: { merged: 'unblocked-merged', closed: 'unblocked-pr-closed' } };

// Outside dep name ended {how}: card key on the board at site records it in deps_ended, once. If nothing blocks the
// card then, a line names how it ended and its block ends (blockEnded); one that closed without landing or merging
// leaves the check that the task still applies. → whether this call recorded it
export async function endOutsideDep(site, key, name, how) {
  const was = await shownCard(site, key);
  const recorded = await editItem(site, key, (item) => {
    if (!(item.deps || []).includes(name) || item.deps_ended?.[name]) return false;
    item.deps_ended = { ...item.deps_ended, [name]: { at: new Date().toISOString(), how } };
    return true;
  });
  if (!recorded) return false;
  const now = await shownCard(site, key);
  if (was.blocked && !now.blocked && now.lane !== 'done') {
    const dep = parseDep(name, parseKey(key).file);
    const card = await depSaid(dep);
    const { line } = await appendStatus(site, key, END_LINES[dep.kind][how], { card });
    await blockEnded(site, key, line.ts, { closedBy: how === 'closed' ? spoken(card) : null });
  } else if (how === 'closed') await askStillApplies(site, key, spoken(await depSaid(parseDep(name, parseKey(key).file))));
  return true;
}

// Card key on the board at site closed, landed or not: each open card on another board waiting on it as
// <route>:<key> records its end (endOutsideDep). A waves board shares its item files, so each file is read once.
export async function endOnOtherBoards(site, key, landed) {
  const name = `${path.basename(site)}:${key}`;
  const seen = new Set();
  for (const route of await fs.readdir(sitesDir()).catch(() => [])) {
    const other = siteAt(route);
    if (samePath(other, site) || !isBoard(other)) continue;
    for (const s of await itemSources(other)) {
      if (seen.has(s.file)) continue;
      seen.add(s.file);
      for (const it of (await readJSON(s.file, null))?.items || []) {
        if (!isOver(it) && (it.deps || []).includes(name)) await endOutsideDep(other, `${s.slug}/${it.id}`, name, landed ? 'done' : 'closed');
      }
    }
  }
}
