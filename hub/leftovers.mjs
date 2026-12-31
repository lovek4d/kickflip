// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
// The hub's sweep of what kickflip leaves on disk, run as the hub starts and once a day: the worktrees under
// ~/.claude/kickflip/worktrees a task's close left (board/card-trees.mjs removeCardWorktrees keeps one holding work that never
// landed, and one a running build still works in), folders there git no longer lists, the logs past their days in the
// retention table (shared/retention.mjs; the run logs through board/log-expiry.mjs), the peer outbox the asks between
// hubs left, and the temp folders of processes that are gone (temp-sweep.mjs). It runs in the hub's process,
// so every git call and file read, removal and stat is async but hub.log's trim (shared/retention.mjs trimTimedLog): the
// biggest sweep, the first, never holds the hub's event loop.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isBoardSite, readManifest } from './boards.mjs';
import { buildLogFile } from '../board/build-script.mjs';
import { timesFileOf } from '../board/build-output.mjs';
import { eventsLog, itemSources, namesIn, readJSON, waitsLog } from '../board/files.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { readArchive } from '../board/cards.mjs';
import { launchLives } from '../board/headless.mjs';
import { hasGit } from '../board/leftover-folder.mjs';
import { expireLogs } from '../board/log-expiry.mjs';
import { logsDir } from '../shared/run-log.mjs';
import { removeClosedWorktree, worktreesDir } from '../board/worktree.mjs';
import { gitAsync } from '../board/git.mjs';
import { mergedHeads } from '../shared/card-prs.mjs';
import { hubAudit, boardAudit } from '../shared/audit.mjs';
import { SETTING } from '../shared/setting-audit.mjs';
import { autoRestartsFile } from './auto-restarts.mjs';
import { RETENTION, sweepDays, trimTimedLog } from '../shared/retention.mjs';
import { sweepRunDirs, sweepUserTemp } from './temp-sweep.mjs';

const DAY = 86400_000;
const KEEP_DAYS = 14;
const KEEP = KEEP_DAYS * DAY;
const list = (dir) => fs.readdir(dir).catch(() => []);

// Each worktree path a board's builder records name → the records naming it, [{key, item, tree, base, started, live}]:
// item the card as its item file or Done archive holds it, else null; base the branch its build came from, the card's
// own PR base else the board's branch else main, and lands the board's base worktree's record (base-worktree.mjs), if
// any, as board/worktree.mjs builderRepo reads them; live while a run the board
// launched for that record's agent lives. A file that can't be read stops the sweep: a tree a record in it names would
// read as nobody's.
const recordedTrees = (manifest) => sureRead('the sweep waits for its next run', async () => {
  const found = new Map();
  for (const site of Object.values(manifest.sites || {}).filter(isBoardSite)) {
    const archived = new Map((await readArchive(site.dir)).map((c) => [c.key, c.item]));
    for (const source of await itemSources(site.dir)) {
      const items = (await readJSON(source.file, null))?.items ?? [];
      const agents = path.join(source.dir, 'agents');
      for (const name of (await namesIn(agents)).filter((n) => n.endsWith('.json'))) {
        const record = await readJSON(path.join(agents, name), null);
        if (!record?.worktree?.path) continue;
        const [id, agent = 'main'] = name.slice(0, -'.json'.length).split('@');
        const key = `${source.slug}/${id}`;
        const item = items.find((it) => it?.id === id) ?? archived.get(key) ?? null;
        const at = path.resolve(record.worktree.path);
        const use = { key, item, tree: record.worktree, base: item?.base || site.branch || 'main', lands: site.base, started: record.started ?? '', live: launchLives(site.dir, key, agent) };
        found.set(at, [...(found.get(at) ?? []), use]);
      }
      // The worktrees a card had for one PR alone (board/pr-run-tree.mjs), which its records let go of.
      const cards = [...items.map((item) => [`${source.slug}/${item.id}`, item]), ...[...archived].filter(([key]) => key.startsWith(`${source.slug}/`))];
      for (const [key, item] of cards) for (const tree of item.repo_worktrees ?? []) {
        const at = path.resolve(tree.path);
        found.set(at, [...(found.get(at) ?? []), { key, item, tree, base: tree.base, started: '', live: launchLives(site.dir, key, 'main') }]);
      }
    }
  }
  return found;
});

// Whether git still lists the worktree at dir: its .git file names a worktree folder of its repo that is there.
async function listed(dir) {
  try {
    const gitdir = /^gitdir: (.+)$/m.exec(await fs.readFile(path.join(dir, '.git'), 'utf8'))?.[1];
    return Boolean(gitdir) && await fs.stat(path.resolve(dir, gitdir)).then(() => true, () => false);
  } catch (e) { return e.code === 'EISDIR'; }
}

// The line logs kept one file per day (shared/retention.mjs): the hub's audit and auto-restarts, and each board's audit,
// event log and waits records, their days past the table's deleted, but for the audits' setting lines; then
// hub.log trimmed to its days. A board's event log or waits records of one file, from before they kept days, are left
// whole. → the day files' names deleted
async function expireDays(home, now, manifest) {
  const at = new Date(now);
  const settings = { keep: (e) => e.call === SETTING };
  /** @type {[string, number, Parameters<typeof sweepDays>[3]?][]} */
  const logs = [[hubAudit(home), RETENTION.audit, settings], [autoRestartsFile(), RETENTION['auto-restarts']]];
  for (const site of Object.values(manifest.sites || {}).filter(isBoardSite)) {
    logs.push([boardAudit(site.dir), RETENTION.audit, settings],
      [eventsLog(site.dir), RETENTION.events, { adopt: false }], [waitsLog(site.dir), RETENTION['waits-history'], { adopt: false }]);
  }
  const deleted = [];
  for (const [base, days, options] of logs) deleted.push(...await sweepDays(base, days, at, options));
  trimTimedLog(path.join(home, '.claude', 'kickflip', 'hub.log'), RETENTION['hub.log'], at);
  for (const route of Object.keys(manifest.sites || {})) trimTimedLog(path.join(logsDir(home), `${route}.log`), RETENTION['board-server'], at);
  return deleted;
}

// The try serve logs in each board's data/try, each deleted with its times file (board/build-output.mjs) once last written over their days ago, but for one whose serve is
// up: its entry in data/try.json (hub/try.mjs) is running or ready. → their names
async function expireTryLogs(now, manifest) {
  const expired = [];
  for (const site of Object.values(manifest.sites || {}).filter(isBoardSite)) {
    const dir = path.join(site.dir, 'data', 'try');
    const saved = await readJSON(path.join(site.dir, 'data', 'try.json'), {});
    const up = new Set();
    for (const [key, entry] of [['main', saved.main], ...Object.entries(saved.cards || {})]) {
      if (['running', 'ready'].includes(entry?.state)) up.add(path.basename(buildLogFile(site.dir, key)));
    }
    for (const name of (await list(dir)).filter((n) => n.endsWith('.log') && !up.has(n))) {
      const file = path.join(dir, name);
      if (now - (await fs.stat(file)).mtimeMs <= RETENTION['try-serve'] * DAY) continue;
      await Promise.all([file, timesFileOf(file)].map((gone) => fs.rm(gone, { force: true })));
      expired.push(name);
    }
  }
  return expired;
}

// The folders the sweep looks at: each under the worktrees folder, and each under a board's route folder
// (board/worktree.mjs worktreePath), which is no worktree itself. The staging folder is a build's (board/worktree.mjs
// buildAside), which clears its own.
async function worktreeFolders(root, manifest) {
  const routes = new Set(Object.entries(manifest.sites || {}).filter(([, site]) => isBoardSite(site)).map(([route]) => route));
  const found = [];
  for (const name of await list(root)) {
    if (name === '.staging') continue;
    const dir = path.join(root, name);
    const holdsTrees = routes.has(name) && !await fs.stat(path.join(dir, '.git')).then(() => true, () => false);
    if (holdsTrees) found.push(...(await list(dir)).map((child) => path.join(dir, child)));
    else found.push(dir);
  }
  return found;
}

// One sweep. Each folder under the worktrees folder goes, its branch with it, when every record naming it is a closed
// card's with no launched run alive: at once when it holds no work that never landed (what a PR merged at landed),
// else KEEP_DAYS after the newest card's close, its branch then staying with the commits that never landed. A folder git
// no longer lists goes once a day old, as a younger one may be a worktree being added, but only with no .git: one with a
// .git may be a worktree whose repo moved, with work in it, so it stays and the line names it. One no record names, or an
// open card's, stays. git worktree prune then runs in each repo a worktree was removed from. The temp folders go last
// (temp-sweep.mjs). → {worktrees: the folders removed, left: those named, logs: the log files deleted, temps: the temp
// folders removed, failed: ["<folder>: why"], said: the hub log's line, null for none}
export async function sweepLeftovers({ manifest = readManifest(), now = Date.now() } = {}) {
  const trees = await recordedTrees(manifest);
  const root = worktreesDir();
  const worktrees = [];
  const left = [];
  const failed = [];
  const repos = new Set();
  for (const dir of await worktreeFolders(root, manifest)) {
    try {
      if (!await listed(dir)) {
        if (now - (await fs.stat(dir)).mtimeMs <= DAY) continue;
        if (await hasGit(dir)) { left.push(dir); continue; }
        await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
        worktrees.push(dir);
        continue;
      }
      const uses = trees.get(dir) ?? [];
      if (!uses.length || uses.some((u) => u.live || u.item?.lane !== 'done')) continue;
      const { tree, base, lands, item } = uses.reduce((a, b) => (b.started > a.started ? b : a));
      const closedAt = Math.max(...uses.map((u) => Date.parse(u.item.closed_at) || 0));
      const why = await removeClosedWorktree(tree, { base, lands, landed: mergedHeads(item), force: now - closedAt >= KEEP ? 'folder' : undefined });
      repos.add(tree.repo);
      if (!why) worktrees.push(dir);
    } catch (e) { failed.push(`${dir}: ${e.message}`); }
  }
  for (const repo of repos) await gitAsync(repo, 'worktree', 'prune');
  // docs/adr/2026-12-05-0202-hubs-stop-talking-over-the-tailnet.md: the outbox of asks between hubs, which nothing reads.
  await fs.rm(path.join(os.homedir(), '.claude', 'kickflip', 'peer-outbox.json'), { force: true });
  const home = os.homedir();
  const logs = [...await expireLogs({ manifest, now }), ...await expireTryLogs(now, manifest), ...await expireDays(home, now, manifest)];
  const runs = await sweepRunDirs();
  const old = await sweepUserTemp();
  const temps = [...runs.removed, ...old.removed];
  const swept = worktrees.length || logs.length || temps.length ? [`swept ${worktrees.length} worktrees, ${logs.length} logs and ${temps.length} temp folders`] : [];
  const said = [...swept, ...left.map((dir) => `left ${dir}: it has a .git, but git lists no worktree there`)].join('; ') || null;
  return { worktrees, left, logs, temps, failed: [...failed, ...runs.failed, ...old.failed], said };
}
