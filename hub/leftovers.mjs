// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
// [What kickflip leaves is checked as the hub starts, with no daily run](../docs/adr/2026-12-31-0250-what-kickflip-leaves-is-checked-as-the-hub-starts-with-no-daily-run.md)
// The hub's sweep of what a crash, kill or restart leaves on disk, run as the hub starts: the worktrees under
// ~/.claude/kickflip/worktrees a task's close left (board/card-trees.mjs removeCardWorktrees keeps one holding work that never
// landed, and one a running build still works in), folders there git no longer lists, the logs past their days in the
// retention table (shared/retention.mjs; the run logs through board/log-expiry.mjs), and the temp folders of processes
// that are gone (temp-sweep.mjs). It runs in the hub's process, so every git call and file read, removal and stat is
// async but hub.log's trim (shared/retention.mjs trimTimedLog): a big sweep never holds the hub's event loop.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eachBoard, isBoardSite, readManifest } from './boards.mjs';
import { buildLogFile } from '../board/build-script.mjs';
import { timesFileOf } from '../board/build-output.mjs';
import { eventsLog, itemSources, namesIn, readJSON, waitsLog } from '../board/files.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { allTasks } from '../board/done-archive.mjs';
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
import { sweepRunDirs } from './temp-sweep.mjs';

const DAY = 86400_000;
const KEEP_DAYS = 14;
const KEEP = KEEP_DAYS * DAY;
const list = (dir) => fs.readdir(dir).catch(() => []);

// When the run a record is of ended, in ms: its close or its last ended run (board/run-figures.mjs), else its start.
const endOf = (record) => Math.max(...[record.done, ...(record.runs ?? []).map((run) => run.ended)].map((at) => Date.parse(at) || 0)) || Date.parse(record.started) || 0;

// Each worktree path a board's builder records name → the records naming it, [{item, tree, base, started, live, closed}]:
// item the card as its item file or Done archive holds it, none for one gone from the board; base the branch its build
// came from, the card's own PR base else the board's branch else main, and lands the board's base worktree's record
// (base-worktree.mjs), if any, as board/worktree.mjs builderRepo reads them; live while a run the board launched for that
// record's agent lives; closed when the card closed, or for one gone from the board when the record's run ended, in ms, and
// null for an open card or one whose item file says nothing. A file that can't be read throws, so no worktree goes: a
// tree a record in it names would read as nobody's.
const recordedTrees = (manifest) => sureRead('the worktrees stay until the hub next starts', async () => {
  const found = new Map();
  const add = (tree, use) => { const at = path.resolve(tree.path); found.set(at, [...(found.get(at) ?? []), { tree, ...use }]); };
  const closedAt = (item) => (item.lane === 'done' ? Date.parse(item.closed_at) || 0 : null);
  for (const site of Object.values(manifest.sites || {}).filter(isBoardSite)) {
    // The records are read before the tasks, so none is of a task made since and read as gone.
    const records = new Map();
    for (const { slug, dir } of await itemSources(site.dir)) {
      const agents = path.join(dir, 'agents');
      const kept = [];
      for (const name of (await namesIn(agents)).filter((n) => n.endsWith('.json'))) {
        const record = await readJSON(path.join(agents, name), null);
        if (record?.worktree?.path) kept.push([name, record]);
      }
      records.set(slug, kept);
    }
    for (const { source: { slug }, items } of await allTasks(site.dir)) {
      for (const [name, record] of records.get(slug) ?? []) {
        const [id, agent = 'main'] = name.slice(0, -'.json'.length).split('@');
        const item = items?.get(id);
        add(record.worktree, { item, base: item?.base || site.branch || 'main', lands: site.base, started: record.started ?? '',
          live: launchLives(site.dir, `${slug}/${id}`, agent), closed: item ? closedAt(item) : items ? endOf(record) : null });
      }
      // The worktrees a card had for one PR alone (board/pr-run-tree.mjs), which its records let go of.
      for (const [id, item] of items ?? []) for (const tree of item.repo_worktrees ?? []) {
        add(tree, { item, base: tree.base, started: '', live: launchLives(site.dir, `${slug}/${id}`, 'main'), closed: closedAt(item) });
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
// whole. → the day files deleted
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
  for (const [base, days, options] of logs) deleted.push(...(await sweepDays(base, days, at, options)).map((name) => path.join(path.dirname(base), name)));
  trimTimedLog(path.join(home, '.claude', 'kickflip', 'hub.log'), RETENTION['hub.log'], at);
  for (const route of Object.keys(manifest.sites || {})) trimTimedLog(path.join(logsDir(home), `${route}.log`), RETENTION['board-server'], at);
  return deleted;
}

// The try serve logs in each board's data/try, each deleted with its times file (board/build-output.mjs) once last written over their days ago, but for one whose serve is
// up: its entry in data/try.json (hub/try.mjs) is running or ready. A board whose try.json can't be read keeps its logs,
// and failed names it. → the logs deleted
/** @param {string[]} failed */
async function expireTryLogs(now, manifest, failed) {
  const expired = [];
  const boards = Object.entries(manifest.sites || {}).filter(([, site]) => isBoardSite(site)).map(([route, site]) => ({ route, dir: site.dir }));
  await eachBoard(boards, failed, async (board) => {
    const dir = path.join(board.dir, 'data', 'try');
    const saved = await readJSON(path.join(board.dir, 'data', 'try.json'), {});
    const up = new Set();
    for (const [key, entry] of [['main', saved.main], ...Object.entries(saved.cards || {})]) {
      if (['running', 'ready'].includes(entry?.state)) up.add(path.basename(buildLogFile(board.dir, key)));
    }
    for (const name of (await list(dir)).filter((n) => n.endsWith('.log') && !up.has(n))) {
      const file = path.join(dir, name);
      if (now - (await fs.stat(file)).mtimeMs <= RETENTION['try-serve'] * DAY) continue;
      await Promise.all([file, timesFileOf(file)].map((gone) => fs.rm(gone, { force: true })));
      expired.push(file);
    }
  });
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

// [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
// One sweep. Each folder under the worktrees folder goes, its branch with it, when every record naming it is of a card
// closed or gone from the board, with no launched run alive: at once when it holds no work that never landed (what a PR
// merged at landed), else KEEP_DAYS after the newest card's close, or the end of its run for one gone, its branch then staying with the commits that never landed. A folder git
// no longer lists goes once a day old, as a younger one may be a worktree being added, but only with no .git: one with a
// .git may be a worktree whose repo moved, with work in it, so it stays and the line names it. One no record names, or an
// open card's, stays. git worktree prune then runs in each repo a worktree was removed from. A file that says whose a
// worktree is and can't be read leaves every folder, and the rest is still cleared. The temp folders go last
// (temp-sweep.mjs). → {worktrees: the folders removed, left: those named, logs: the log files deleted, temps: the temp
// folders removed, failed: why each thing that stayed did, said: the hub log's line, null for none}
export async function sweepLeftovers({ manifest = readManifest(), now = Date.now() } = {}) {
  const root = worktreesDir();
  const worktrees = [];
  const left = [];
  const failed = [];
  const repos = new Set();
  const trees = await recordedTrees(manifest).catch((e) => { failed.push(e.message); return null; });
  for (const dir of trees ? await worktreeFolders(root, manifest) : []) {
    try {
      if (!await listed(dir)) {
        if (now - (await fs.stat(dir)).mtimeMs <= DAY) continue;
        if (await hasGit(dir)) { left.push(dir); continue; }
        await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
        worktrees.push(dir);
        continue;
      }
      const uses = trees.get(dir) ?? [];
      if (!uses.length || uses.some((u) => u.live || u.closed === null)) continue;
      const { tree, base, lands, item } = uses.reduce((a, b) => (b.started > a.started ? b : a));
      const closed = Math.max(...uses.map((u) => u.closed));
      const why = await removeClosedWorktree(tree, { base, lands, landed: mergedHeads(item), force: now - closed >= KEEP ? 'folder' : undefined });
      repos.add(tree.repo);
      if (!why) worktrees.push(dir);
    } catch (e) { failed.push(`${dir}: ${e.message}`); }
  }
  for (const repo of repos) await gitAsync(repo, 'worktree', 'prune');
  const home = os.homedir();
  const runLogs = (await expireLogs({ manifest, now })).map((name) => path.join(logsDir(home), name));
  const logs = [...runLogs, ...await expireTryLogs(now, manifest, failed), ...await expireDays(home, now, manifest)];
  const runs = await sweepRunDirs();
  const temps = runs.removed;
  /** @param {string} kind @param {string[]} gone */
  const named = (kind, gone) => (gone.length ? [`${kind} ${gone.join(', ')}`] : []);
  const removed = [...named('worktrees', worktrees), ...named('logs', logs), ...named('temp folders', temps)].join('; ');
  const said = [...(removed ? [`swept ${removed}`] : []), ...left.map((dir) => `left ${dir}: it has a .git, but git lists no worktree there`)].join('; ') || null;
  return { worktrees, left, logs, temps, failed: [...failed, ...runs.failed], said };
}
