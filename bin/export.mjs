// `kickflip export` and `kickflip import` (./kickflip.mjs): one board as a .tgz, or the whole hub as a .zip
// (docs/adr/2026-12-09-1630-a-hub-export-is-an-allowlisted-zip-read-under-the-board-locks.md).
// io is the CLI's own: fail(msg, code) throws its exit, readManifest, withLock (the manifest lock) and freePort(m). An
// imported board has no folder recorded; the line import prints for each (./join-folder.mjs joinLine) gives it one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnAndWait } from '../shared/waiting-command.mjs';
import { isBoardSite, writeManifest } from '../hub/boards.mjs';
import { routeRecord, validRoute } from '../hub/routes.mjs';
import { cloneRoot } from '../shared/repos.mjs';
import { runDir } from '../shared/run-dir.mjs';
import { STARTING_SETTINGS, read as readSettingsFile, update as updateSettings } from '../shared/hub-settings.mjs';
import { nodeBin } from './install.mjs';
import { joinLine } from './join-folder.mjs';
import { zipFiles, unzipFiles } from './zip.mjs';
import { leftBehind } from './export-left.mjs';

const SKILL = cloneRoot();
const HOME = path.join(os.homedir(), '.claude', 'kickflip');
// A manifest entry's fields that hold on another host; the rest name this host's paths, port, session or restarts.
const EXPORT_KEYS = ['title', 'description', 'description_source', 'description_at', 'icon', 'color', 'created', 'watch', 'filter', 'github', 'remote', 'branch', 'local'];
// The hub settings the owner chose to carry (Notifications, the nightly and review digest times, Codex share); never a
// key or an integration.
const EXPORT_SETTINGS = ['notifications', 'nightly', 'digest', 'codexShare'];
// The settings that describe this host's Tailscale, which a hub import leaves as the new host has them.
const HOST_SETTINGS = ['tailnet', 'tailscale'];
const BUNDLE = 'kickflip-board';
const HUB_BUNDLE = 'kickflip-hub';
const HUB_SITES = `${HUB_BUNDLE}/sites/`;
// What in a board's data/ belongs to this host: a watcher's cursor, the next one's start mark (../hub/boards.mjs
// markStart) and the pid record of its sessions (./wait-events.mjs), and the files that only name its processes, the
// launch claims and the agents still to stop (../board/headless.mjs). An export leaves them, and an import drops any it
// is given.
const HOST_FILE = /^(\.watch-cursor-.*\.json|\.watch-start\.json|watcher\.json|launches|unstopped-agents\.json)$/;
const dropHostFiles = (board) => {
  const data = path.join(board, 'data');
  for (const name of fs.existsSync(data) ? fs.readdirSync(data).filter((n) => HOST_FILE.test(n)) : []) fs.rmSync(path.join(data, name), { recursive: true, force: true });
};
// What a hub export takes of each board's folder; the rest of it is this host's.
const BOARD_PARTS = ['board.json', 'data', 'drafts', 'public'];
// A lock's directory and a write in flight (../hub/locks.mjs, ../hub/boards.mjs saveJSON) are never a board's state.
const NOT_STATE = /\.(lock|tmp)$/;
// What --lean leaves out of a board's data/: the Done archive and its count, and the day logs.
const LEAN_OUT = /^(done-archive(-count)?\.json|.*-\d{4}-\d{2}-\d{2}\.jsonl)$/;
// A board's audit holds each saved script's text (../board/build-script.mjs), which may hold a secret typed into it, and a
// hub export takes no script, so it leaves those lines out.
const AUDIT_DAY = /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/;
const isScriptLine = (line) => { try { const e = JSON.parse(line); return e.call === 'setting' && e.setting.startsWith('script '); } catch { return false; } };
const withoutScripts = (text) => Buffer.from(text.split('\n').filter((l) => !isScriptLine(l)).join('\n'));
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const boardCmd = (dir) => [nodeBin(), path.join(SKILL, 'board', 'server.mjs'), dir];

// COPYFILE_DISABLE and --no-xattrs keep macOS's ._ files and extended attributes out, which GNU tar warns about.
function tar(argv, io) {
  const r = spawnAndWait('tar', argv[0] === '-czf' ? ['--no-xattrs', ...argv] : argv, { encoding: 'utf8', env: { ...process.env, COPYFILE_DISABLE: '1' } });
  if (r.status !== 0) io.fail(`tar ${argv[0]} failed: ${(r.stderr || r.error?.message || '').trim()}`);
}

// [An export closes the old boards first and names what stays behind](../docs/adr/2026-12-31-1203-an-export-closes-the-old-boards-first-and-names-what-stays-behind.md)
// What a README and the printed output say of the old machine, left as export-left.mjs leftBehind gives it.
const listSection = (title, words, lines) => (lines.length ? `\n## ${title}\n\n${words}\n\n${lines.map((l) => `- ${l}`).join('\n')}\n` : '');
const scriptsSection = (left) => listSection('Scripts left on the old machine', 'The export carries none of these scripts kickflip holds, and closing a board keeps their files. Set each up again on the new machine: copy its text into the board’s Board Settings there, or commit it to the repo as `.kickflip/<name>`. Board Settings adds no release script, so ask the board’s orchestrator to save that one.', left.scripts_left);
// The steps on the old machine, which come before any on the new one. close: the line that closes its boards.
function oldSteps(left, close) {
  const steps = [...(left.only_here.length ? ['Commit and push, or copy, what’s listed under Only on the old machine: the export carries none of it.'] : []), close];
  return `## On the old machine, right after this export

${steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}
${listSection('Only on the old machine', 'Read from git as the export was written. None of it is in the export.', left.only_here)}`;
}
const CLOSE_WHY = 'before anything runs it on the new machine, so only one machine ever acts on its tasks. Do it right away: what a board writes after the export stays behind. Closing keeps its files, and Reopen, under Closed boards on the Hub page, brings it back.';
const nextStep = (left, routes) => `${left.only_here.length ? 'Commit and push, or copy, what only_here lists, then close' : 'Close'} ${routes.map((r) => `/${r}`).join(', ')} in Board Settings on this machine, then import on the new one, so two machines never act on the same tasks. Reopen, under Closed boards on the Hub page, brings a board back.`;
const closeFirst = (routes) => `Before you run ${routes.length > 1 ? 'a' : 'the'} join line, close ${routes.map((r) => `/${r}`).join(', ')} in Board Settings on the old machine if still open there, so two machines never act on the same tasks.`;

function boardReadme(b, file, left) {
  const title = b.entry.title || b.route;
  const settings = Object.keys(b.settings).map((k) => ({ notifications: 'Notifications', nightly: 'Nightly time', digest: 'Review digest time', codexShare: 'Codex share' })[k]);
  return `# Moving ${title} (/${b.route}) to another machine

Exported from ${b.from} at ${b.exported_at}. This bundle holds the board's folder and manifest entry${settings.length ? `, and the hub's ${settings.length > 1 ? `${settings.slice(0, -1).join(', ')} and ${settings.at(-1)}` : settings[0]} settings, which import writes over the new machine's` : ''}.

${oldSteps(left, `Close ${title} in its Board Settings, ${CLOSE_WHY}`)}
## On the new machine

${NEW_MACHINE}
3. Run \`kickflip import ${file}\`. It refuses when /${b.route} already exists there.
4. In a terminal, in a clone of the board's repo, run the \`join\` line the import prints. The board works from that folder, and the hub starts its orchestrator.

## Set up again

${SET_UP_AGAIN}
- Other hub settings, such as the pause line and Rules for every board, stay on the old machine.
${scriptsSection(left)}
Manifest fields left out, which the new machine sets itself: ${b.dropped.length ? b.dropped.join(', ') : 'none'}.
`;
}

const NEW_MACHINE = `1. Install Git, Node 22+, Claude Code and gh.
2. Run \`npm i -g @lovek4d/kickflip\`, then \`kickflip init\`, and fix what its report marks yours. To reach the hub from your phone, install Tailscale, turn on HTTPS certificates for the tailnet and run \`kickflip tailnet on\`.`;
const SET_UP_AGAIN = `The bundle carries no secret and nothing tied to the old machine. Set these up on the new machine:

- GitHub sign-in: \`gh auth login\`.
- Linear API key: Hub → Linear.
- Slack: connect Slack in claude.ai and sign in to claude.ai on the new machine; the hub reaches Slack through Claude's Slack connector. Digests follow the hub's Slack timezone, set with \`board.mjs slack set --timezone Area/City\`.
- Codex: \`codex login\`, if Codex builds.
- Notifications: open the Hub page on each phone and tap Turn on.`;

function hubReadme(b, file, left) {
  return `# Moving this hub to another machine

Exported from ${b.from} at ${b.exported_at}${b.lean ? ', lean: without the boards\' Done archives and day logs' : ''}. This zip holds the hub's settings and integrations, and each board's board.json, data/, drafts/ and public/: ${b.boards.map((r) => `/${r}`).join(', ')}.

${oldSteps(left, `Close each board in its Board Settings, ${CLOSE_WHY}`)}
## On the new machine

${NEW_MACHINE}
3. Run \`kickflip import ${file}\`. It refuses when any of its boards already exists there, and then imports none.
4. No repo is in the zip: clone each board's repo. Then, in a terminal, run each board's \`join\` line the import prints in the clone of its repo. The board works from that folder, and the hub starts its orchestrator.

## Set up again

${SET_UP_AGAIN}
- Tailscale: the new machine keeps its own tailnet settings.
${scriptsSection(left)}`;
}

export async function exportBoard(route, { out }, io) {
  if (!validRoute(route)) io.fail('export needs a route: lowercase letters, digits and dashes, or --hub for the whole hub', 2);
  const file = path.resolve(out || `kickflip-${route}.tgz`);
  if (fs.existsSync(file)) io.fail(`${file} already exists; pass another --out`, 2);
  const site = routeRecord(io.readManifest().sites, route) || io.fail('no site at /' + route);
  if (!isBoardSite(site)) io.fail(`/${route} is not a board; export moves a board`, 2);
  const dir = fs.realpathSync(site.dir);
  await refuseOutsideItems(route, dir, io);
  const { openBoardBuilders } = await import('../board/store.mjs');
  const builders = await openBoardBuilders(dir);
  if (builders.length) io.fail(`a builder is open on /${route}: ${builders.map((b) => `${b.key} (${b.label})`).join(', ')}; export once it is done`);
  const entry = pick(site, EXPORT_KEYS);
  const bundle = {
    kickflip_export: 1, route, exported_at: new Date().toISOString(), from: os.hostname(),
    entry, settings: pick(readSettingsFile(), EXPORT_SETTINGS),
    dropped: Object.keys(site).filter((k) => !EXPORT_KEYS.includes(k)),
  };
  const left = await leftBehind([{ route, site, dir }], { carriesBoard: true });
  const stage = fs.mkdtempSync(path.join(runDir(), 'export-'));
  try {
    const root = path.join(stage, BUNDLE);
    const data = path.join(dir, 'data');
    const site = path.join(root, 'site');
    // The filter runs before a file is looked at, so a lock let go mid-copy, such as a hub export's, doesn't fail it.
    fs.cpSync(dir, site, { recursive: true, filter: (src) => !NOT_STATE.test(src) && !(path.dirname(src) === data && HOST_FILE.test(path.basename(src))) });
    // From the board's own files, as a copy's times are cut to the millisecond. One deleted since the copy has none.
    fs.writeFileSync(path.join(root, FILE_TIMES), fileTimes(filesIn(site).flatMap(({ name }) => {
      const stat = fs.statSync(path.join(dir, name), { throwIfNoEntry: false });
      return stat ? [[name, stat.mtimeMs]] : [];
    })));
    const times = await replyTimesOf(dir);
    if (times) fs.writeFileSync(path.join(site, REPLY_TIMES), times);
    fs.writeFileSync(path.join(root, 'export.json'), JSON.stringify(bundle, null, 2) + '\n');
    fs.writeFileSync(path.join(root, 'README.md'), boardReadme(bundle, path.basename(file), left));
    tar(['-czf', file, '-C', stage, BUNDLE], io);
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  return { route, file, entry: Object.keys(entry), dropped: bundle.dropped, settings: Object.keys(bundle.settings), ...left, next: nextStep(left, [route]) };
}

// [A reply's time is stored, not its file's date](../docs/adr/2026-12-29-1417-a-replys-time-is-stored-not-its-files-date.md)
// The board's stored reply times (../board/reply-files.mjs) as an export carries them, with the file's date of each reply
// that has none stored, since the files get new dates on the other host. Null for a board with no replies. Read after the
// board's files, so every reply among them has its time.
const REPLY_TIMES = 'data/reply-times.json';
async function replyTimesOf(dir) {
  const { allReplyTimes } = await import('../board/reply-files.mjs');
  const times = await allReplyTimes(dir);
  return Object.keys(times).length ? Buffer.from(JSON.stringify({ times }, null, 2) + '\n') : null;
}

// [An export carries each file's time, and the import sets it](../docs/adr/2026-12-30-2200-an-export-carries-each-files-time.md)
// Beside the boards' files in either export: {times: {<path>: when it was last written, in ms since 1970}}, each path from
// the board's folder in a .tgz and from the folder of the boards in a .zip, whose own dates are local and in 2 second steps.
const FILE_TIMES = 'times.json';
/** @param {[string, number][]} times */
const fileTimes = (times) => Buffer.from(JSON.stringify({ times: Object.fromEntries(times) }) + '\n');
// The regular files under dir. → [{name: its path from dir, / between its parts, full}]
const filesIn = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
  const full = path.join(e.parentPath, e.name);
  return { name: path.relative(dir, full).split(path.sep).join('/'), full };
});
// Gives each file unpacked under dir the time the export has for it.
/** @param {string} dir @param {Record<string, number> | undefined} times */
function setFileTimes(dir, times) {
  for (const { name, full } of filesIn(dir)) {
    const ms = routeRecord(times, name);
    if (ms !== undefined) fs.utimesSync(full, ms / 1000, ms / 1000);
  }
}

async function refuseOutsideItems(route, dir, io) {
  const { itemSources } = await import('../board/store.mjs');
  const outside = (await itemSources(dir)).find((s) => path.relative(dir, s.file).startsWith('..'));
  if (outside) io.fail(`/${route}'s tasks live outside its folder (${outside.file}); export moves only a board whose board.json items is a file in its folder`);
}

// A board folder's files a hub export takes: BOARD_PARTS, regular files only (a link may point anywhere on this
// host), with no lock, write in flight or HOST_FILE in data/, and with lean none of LEAN_OUT there. → [{name, data,
// at: when it was last written, in ms}]
function boardFiles(dir, route, lean) {
  const files = [];
  const walk = (rel) => {
    const full = path.join(dir, rel);
    const stat = fs.lstatSync(full, { throwIfNoEntry: false });
    if (!stat || NOT_STATE.test(rel)) return;
    const name = path.basename(rel);
    if (path.dirname(rel) === 'data' && (HOST_FILE.test(name) ||(lean && LEAN_OUT.test(name)))) return;
    if (stat.isDirectory()) for (const child of fs.readdirSync(full).sort()) walk(path.join(rel, child));
    else if (stat.isFile()) files.push({ name: `${HUB_SITES}${route}/${rel.split(path.sep).join('/')}`, at: stat.mtimeMs, data: path.dirname(rel) === 'data' && AUDIT_DAY.test(name) ? withoutScripts(fs.readFileSync(full, 'utf8')) : fs.readFileSync(full) });
  };
  for (const part of BOARD_PARTS) walk(part);
  return files;
}

// docs/adr/2026-12-09-1630-a-hub-export-is-an-allowlisted-zip-read-under-the-board-locks.md
// The whole hub as one zip of what's named here and nothing else: the manifest's boards with only EXPORT_KEYS,
// settings.json, integrations.json, and each board's own files, each board read while its tickets and
// Done archive locks are held. Open builders don't stop it. → {file, boards, lean}
export async function exportHub({ out, lean }, io) {
  const file = path.resolve(out || 'kickflip-hub.zip');
  if (fs.existsSync(file)) io.fail(`${file} already exists; pass another --out`, 2);
  const { ticketWrite, archiveWrite } = await import('../board/cards.mjs');
  const boards = Object.entries(io.readManifest().sites).filter(([, s]) => isBoardSite(s)).sort(([a], [b]) => a.localeCompare(b));
  const manifest = { sites: {} };
  const files = [];
  /** @type {[string, number][]} */
  const written = [];
  for (const [route, site] of boards) {
    const dir = fs.realpathSync(site.dir);
    await refuseOutsideItems(route, dir, io);
    manifest.sites[route] = pick(site, EXPORT_KEYS);
    try {
      const own = await ticketWrite(dir, () => archiveWrite(dir, () => boardFiles(dir, route, lean)));
      for (const f of own) written.push([f.name.slice(HUB_SITES.length), f.at]);
      const name = `${HUB_SITES}${route}/${REPLY_TIMES}`;
      const times = await replyTimesOf(dir);
      files.push(...own.filter((f) => f.name !== name), ...(times ? [{ name, data: times }] : []));
    } catch (e) { if (e.code === 'ELOCKED') io.fail(`/${route}: ${e.message}`); throw e; }
  }
  const left = await leftBehind(boards.map(([route, site]) => ({ route, site, dir: fs.realpathSync(site.dir) })), { carriesBoard: false });
  const meta = { kickflip_hub_export: 1, exported_at: new Date().toISOString(), from: os.hostname(), lean: Boolean(lean), boards: Object.keys(manifest.sites) };
  const text = (o) => Buffer.from(JSON.stringify(o, null, 2) + '\n');
  const hubFiles = [
    { name: 'hub.json', data: text(meta) },
    { name: 'README.md', data: Buffer.from(hubReadme(meta, path.basename(file), left)) },
    { name: 'manifest.json', data: text(manifest) },
    { name: FILE_TIMES, data: fileTimes(written) },
    ...['settings.json', 'integrations.json'].filter((f) => fs.existsSync(path.join(HOME, f))).map((f) => ({ name: f, data: fs.readFileSync(path.join(HOME, f)) })),
  ].map((f) => ({ ...f, name: `${HUB_BUNDLE}/${f.name}` }));
  fs.writeFileSync(file, zipFiles([...hubFiles, ...files]), { flag: 'wx' });
  return { file, boards: meta.boards, lean: meta.lean, ...left, next: nextStep(left, meta.boards) };
}

// What kickflip export wrote: a hub's .zip or a board's .tgz.
export async function importFile(arg, io) {
  if (!arg) io.fail('import needs the file kickflip export wrote', 2);
  const file = path.resolve(arg);
  if (!fs.existsSync(file)) io.fail(`no file at ${file}`, 2);
  fs.mkdirSync(HOME, { recursive: true });
  const head = Buffer.alloc(4);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
  return head.readUInt32LE(0) === 0x04034b50 ? importHub(file, io) : importBoard(file, io);
}

// A board's manifest entry on this host: its portable fields, this host's folder, a free port and this host's server.
/** @returns {Promise<any>} */
async function placedEntry(m, entry, dir, io) {
  return { ...pick(entry || {}, EXPORT_KEYS), dir, port: await io.freePort(m), cmd: boardCmd(dir), updated: new Date().toISOString() };
}
function refuseTaken(m, route, dir, io) {
  if (routeRecord(m.sites, route) || routeRecord(m.closed, route) || routeRecord(m.starting, route)) io.fail(`/${route} already exists on this host; import never replaces a board`);
  if (fs.existsSync(dir)) io.fail(`${dir} already exists; import never replaces a board's folder`);
}

// A board whose data is older than its server would take (../board/migrations.mjs requireMigrated) is refused while its
// folder is still staged, so nothing is placed.
async function refuseOlder(route, staged, io) {
  const { RETIRED, retiredMissing } = await import('../board/migrations.mjs');
  if (!(await retiredMissing(staged)).length) return;
  io.fail(`/${route} was exported by a kickflip too old for this one to read, so nothing was imported. Install ${RETIRED.release}, npm i -g @lovek4d/kickflip@${RETIRED.release}, import it there and start the board once, then update kickflip again`);
}

async function importBoard(file, io) {
  const stage = fs.mkdtempSync(path.join(HOME, '.import-'));
  try {
    tar(['-xzf', file, '-C', stage], io);
    let bundle = null;
    try { bundle = JSON.parse(fs.readFileSync(path.join(stage, BUNDLE, 'export.json'), 'utf8')); } catch {}
    if (bundle?.kickflip_export !== 1 || !validRoute(bundle.route) || !fs.statSync(path.join(stage, BUNDLE, 'site'), { throwIfNoEntry: false })?.isDirectory()) io.fail(`${file} is not a kickflip export`, 2);
    const { route } = bundle;
    const dir = path.join(HOME, 'sites', route);
    // An older kickflip's export has none.
    const times = path.join(stage, BUNDLE, FILE_TIMES);
    if (fs.existsSync(times)) setFileTimes(path.join(stage, BUNDLE, 'site'), JSON.parse(fs.readFileSync(times, 'utf8')).times);
    await refuseOlder(route, path.join(stage, BUNDLE, 'site'), io);
    dropHostFiles(path.join(stage, BUNDLE, 'site'));
    const site = await io.withLock(async () => {
      const m = io.readManifest();
      refuseTaken(m, route, dir, io);
      const imported = await placedEntry(m, bundle.entry, dir, io);
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      fs.renameSync(path.join(stage, BUNDLE, 'site'), dir);
      m.sites = { ...m.sites, [route]: imported };
      await writeManifest(m);
      return imported;
    });
    const settings = pick(bundle.settings || {}, EXPORT_SETTINGS);
    if (Object.keys(settings).length) await updateSettings((current) => ({ ...current, ...settings }));
    return { route, dir, port: site.port, settings: Object.keys(settings), next: closeFirst([route]), join: joinLine(route, site.title) };
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

// Every board of a hub zip or none: each route is checked free before any is placed. Settings are written over this
// host's but for HOST_SETTINGS; integrations.json only where this host has none.
async function importHub(file, io) {
  let files;
  try { files = unzipFiles(fs.readFileSync(file)); } catch (e) { io.fail(`${file} is not a kickflip export: ${e.message}`, 2); }
  const named = new Map(files.map((f) => [f.name, f.data]));
  const json = (name) => { try { return JSON.parse(named.get(`${HUB_BUNDLE}/${name}`)); } catch { return null; } };
  const meta = json('hub.json');
  const sites = json('manifest.json')?.sites;
  if (meta?.kickflip_hub_export !== 1 || !sites || !Object.keys(sites).every(validRoute)) io.fail(`${file} is not a kickflip hub export`, 2);
  const stage = fs.mkdtempSync(path.join(HOME, '.import-'));
  try {
    for (const { name, data } of files) {
      if (!name.startsWith(HUB_SITES)) continue;
      const target = path.join(stage, ...name.slice(HUB_SITES.length).split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
    }
    // An older kickflip's export has none.
    setFileTimes(stage, json(FILE_TIMES)?.times);
    for (const route of Object.keys(sites)) {
      await refuseOlder(route, path.join(stage, route), io);
      dropHostFiles(path.join(stage, route));
    }
    const placed = await io.withLock(async () => {
      const m = io.readManifest();
      for (const route of Object.keys(sites)) refuseTaken(m, route, path.join(HOME, 'sites', route), io);
      const done = [];
      for (const [route, entry] of Object.entries(sites)) {
        const dir = path.join(HOME, 'sites', route);
        const site = await placedEntry(m, entry, dir, io);
        fs.mkdirSync(path.join(stage, route), { recursive: true });
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        fs.renameSync(path.join(stage, route), dir);
        m.sites = { ...m.sites, [route]: site };
        done.push({ route, dir, port: site.port, join: joinLine(route, site.title) });
      }
      await writeManifest(m);
      return done;
    });
    const carriedSettings = json('settings.json');
    const settings = Object.fromEntries(Object.entries(carriedSettings || {}).filter(([k]) => !HOST_SETTINGS.includes(k)));
    // The hub moving in keeps what it has: a starting setting this host's init wrote goes where that hub holds none, as
    // Keep awake off is stored.
    if (carriedSettings) await updateSettings((current) => ({ ...Object.fromEntries(Object.entries(current).filter(([k]) => !Object.hasOwn(STARTING_SETTINGS, k))), ...settings }));
    const integrations = path.join(HOME, 'integrations.json');
    const carried = named.has(`${HUB_BUNDLE}/integrations.json`) && !fs.existsSync(integrations);
    if (carried) fs.writeFileSync(integrations, named.get(`${HUB_BUNDLE}/integrations.json`));
    return { boards: placed, settings: Object.keys(settings), integrations: carried, next: closeFirst(placed.map((b) => b.route)) };
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
