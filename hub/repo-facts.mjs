// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// What Board settings' Repo section says of a board's repo, read only, each fact from a record the hub or a board
// already keeps. One with no record yet is absent. Drawn by board/public/ui-repo-facts.js.
import os from 'node:os';
import path from 'node:path';
import { archiveFile } from '../board/cards.mjs';
import { refOf } from '../board/domain.mjs';
import { KEPT_RUNS, lengthWords, limitOf, repoKey } from '../board/test-limits.mjs';
import { listBoards, readJSON, readManifest, samePath, suiteStateFile } from './boards.mjs';
import { boardRepo } from './board-repo.mjs';
import { inGitRepo } from './folders.mjs';
import { routeRecord } from './routes.mjs';

const itemsOf = (board) => board.files.flatMap(({ slug, itemFile }) => itemFile.items.map((item) => ({ key: `${slug}/${item.id}`, item })));

// The open task that has branch's own failing tests to fix, on a board of boards: one filed by a land
// (board/finish.mjs mainFix), or the task its ask was folded into, whose own start isn't the failure's.
function openFix(boards, branch) {
  for (const board of boards) {
    const data = path.join(board.dir, 'data');
    const { links = {} } = readJSON(path.join(data, 'ask-links.json'), {});
    for (const [ask, { base }] of Object.entries(readJSON(path.join(data, 'main-fixes.json'), {}))) {
      if (base !== branch) continue;
      const fix = itemsOf(board).find(({ key, item }) => item.lane !== 'done' && (item.from_ask === ask || key === routeRecord(links, ask)));
      if (fix) return { ok: false, ...(fix.item.from_ask === ask ? { at: fix.item.created } : {}), href: cardHref(board, fix.key) };
    }
  }
  return null;
}
const cardHref = (board, key) => `/${board.route}/#selectedCard=${encodeURIComponent(key)}`;

// The last test run of branch as it landed: a landed task's last passing one, whose commit the branch then was.
function lastLanded(boards) {
  const ran = boards.flatMap(itemsOf).map(({ item }) => item.land?.state === 'landed' && item.land.tries?.at(-1))
    .filter((t) => t && t.result === 'passed').map((t) => t.ended ?? t.at).sort();
  return ran.length ? { ok: true, at: ran.at(-1) } : null;
}

// The nightly suite's last run of the branch the boards are on: {at, ok, href?: the task its failure filed, error?: why
// it couldn't run}.
function lastNightly(boards) {
  const { last } = readJSON(suiteStateFile(), {});
  const run = last?.runs.find((r) => boards.some((b) => b.route === r.route));
  return run ? { at: last.at, ok: run.ok, ...(run.href ? { href: run.href } : {}), ...(run.error ? { error: run.error } : {}) } : null;
}

// An open fix says the branch fails whatever landed since, as a land passes over a failure that is the branch's own.
function mainTests(boards, branch, nightly) {
  const fix = openFix(boards, branch);
  if (fix) return fix;
  const ran = [lastLanded(boards), nightly && !nightly.error ? nightly : null].filter(Boolean).sort((a, b) => a.at.localeCompare(b.at));
  return ran.at(-1) ?? null;
}

// The tasks an orchestrator's reason may name, for the page to link (board/public/ui-links.js linkContext): those of the
// board it was given on, as another board of the repo reuses the ids, live or archived. key is the task whose tests ran,
// or none of the board's file for the nightly's. → {key, base: the board's page, items}
/** @param {any[]} boards @param {string} repo @param {NonNullable<import('../board/stored.d.ts').TestLimit['changed']>} changed */
function reasonTasks(boards, repo, { site, key, reason }) {
  const board = boards.find((b) => samePath(b.dir, site));
  if (!board) return {};
  const live = board.files.flatMap(({ slug, itemFile }) => itemFile.items.map((item) => ({ file: slug, item, ref: refOf(itemFile, item, board.tickets) })));
  const archived = readJSON(archiveFile(board.dir), { cards: [] }).cards.map(({ file, item }) => ({ file, item, ref: refOf(null, item, board.tickets) }));
  const items = [...live, ...archived].filter(({ item, ref }) => reason.includes(item.id) || reason.includes(ref))
    .map(({ file, item, ref }) => ({ key: `${file}/${item.id}`, file, id: item.id, ref, lane: item.lane, ...(repo ? { repo } : {}) }));
  return { tasks: { key: key ?? `${board.files[0]?.slug}/`, base: `/${board.route}/`, items } };
}

// One limit as the page says it: runs is how many passing runs it follows, longest the longest of them.
function limitFacts(boards, source, suite) {
  const { minutes, runs, changed } = limitOf(repoKey(source), suite);
  return {
    minutes, runs: Math.min(runs.length, KEPT_RUNS), ...(runs.length ? { longest: lengthWords(Math.max(...runs.map((r) => r.seconds))) } : {}),
    ...(changed ? { changed: { at: changed.at, from: changed.from, why: changed.why, ...(changed.seconds ? { length: lengthWords(changed.seconds) } : {}),
      ...(changed.reason ? { reason: changed.reason, ...reasonTasks(boards, source.github, changed) } : {}) } } : {}),
  };
}

// → {folder, git: whether the board works on a git repo, boards: every board's route on the repo, branch, limits: {land, nightly}, main?, nightly?}
export function repoFacts(route, manifest = readManifest()) {
  const source = boardRepo(route, manifest);
  const repo = repoKey(source);
  const sources = new Map(listBoards(manifest).map((board) => [board, boardRepo(board.route, manifest)]));
  const boards = [...sources.keys()].filter((b) => repoKey(sources.get(b)) === repo);
  const branch = source.branch || 'main';
  const here = boards.filter((b) => (sources.get(b).branch || 'main') === branch);
  const nightly = lastNightly(here);
  const main = mainTests(here, branch, nightly);
  const folder = source.copy ?? source.repo;
  return {
    folder: folder.startsWith(`${os.homedir()}/`) ? `~${folder.slice(os.homedir().length)}` : folder,
    git: Boolean(source.github || source.remote || source.copy) || (folder !== '' && inGitRepo(folder)),
    boards: boards.map((b) => b.route), branch,
    limits: { land: limitFacts(boards, source, 'land'), nightly: limitFacts(boards, source, 'nightly') },
    ...(main ? { main } : {}), ...(nightly ? { nightly } : {}),
  };
}
