import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isTryPort } from '../hub/try.mjs';
import { folderOf } from '../hub/base-worktree.mjs';
import { githubGitArgv, gitReachFault } from '../hub/repos.mjs';
import { buildsLocally, isBoardSite } from '../hub/boards.mjs';
import { tokenFile } from '../hub/claude-login.mjs';
import { claudeBin } from '../hub/sessions.mjs';
import { newer } from '../hub/upgrade.mjs';
import { cloneRoot as runningClone, reposDir } from '../shared/repos.mjs';
import { codexStatus } from '../shared/codex.mjs';
import { MATTPOCOCK_SKILLS,SKILLS_SOURCE, addCommand, skillsState, updateCommand } from '../shared/skills.mjs';
import { hubService, runCommand } from '../shared/service.mjs';
import { tailnetOn, localUrl, adapter } from '../shared/tailnet.mjs';
import { BOARD_CLI_RULE, allowsBoardCli, inspectLinks, installPrefix, ownsStatusLine, hasWatcherStop, runInstall, STATUS_WAIT } from './install.mjs';
import { hubPort, hubStatus } from '../shared/hub-call.mjs';

const FIX = 'kickflip doctor --fix';
const MARKS = { ok: 'ok', fixable: 'fixable', yours: 'yours', optional: 'optional', note: 'note' };
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
// Homebrew on macOS; apt elsewhere.
const INSTALL = {
  darwin: { git: 'xcode-select --install', gh: 'brew install gh', fzf: 'brew install fzf' },
  other: { git: 'sudo apt install git', gh: 'sudo apt install gh', fzf: 'sudo apt install fzf' },
};
// Checked when gh lists no repo of the owner's own.
const PUBLIC_REPO = 'cli/cli';
const REPO_TIMEOUT = 15_000;
const MIN_NODE = 22;
// The first Claude Code with permissions.denyInsteadOfPrompting (board/agents.mjs BG_SETTINGS); an older one stops a
// board session on a dialog nobody sees
// ([A board session refuses instead of prompting](../docs/adr/2026-12-21-2030-a-board-session-refuses-instead-of-prompting.md)).
const MIN_CLAUDE = '2.1.319';
// The prereqs init needs before it installs anything; a yours line among them stops init.
const REQUIRED = ['git', 'node on Claude’s PATH', 'Node 22+', 'gh', 'gh signed in', 'GitHub clone', 'Claude Code', 'git identity'];
// [A hub with no Claude login yet says so and holds its work](../docs/adr/2027-01-01-2225-a-hub-with-no-claude-login-yet-says-so-and-holds-its-work.md)
// The one yours line init leaves for after it, which its last line names.
const SIGN_IN = 'Claude Code signed in';
const SIGN_IN_STEP = 'One step is left before a board can work: sign in to Claude with the Sign in button on the hub page (kickflip link opens the hub on a device), or run claude auth login.';

const realPath = (file) => { try { return fs.realpathSync(file); } catch { return null; } };

// Board clones in the places they lived before the clone home (../shared/repos.mjs reposDir): the running root's .repos
// folder, and any other .repos folder that holds a repo the manifest records for an open, closed or starting board.
// A folder with a .git entry is a clone. → the clones no board records, by path: a clone a board's repo is in is in use, so it is left out.
function oldBoardClones({ home = os.homedir(), cloneRoot = runningClone() } = {}) {
  let manifest = {};
  try { manifest = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'kickflip', 'manifest.json'), 'utf8')); } catch {}
  const recorded = [
    ...[...Object.entries(manifest.sites || {}), ...Object.entries(manifest.closed || {}).map(([route, entry]) => [route, entry?.site])]
      .flatMap(([route, site]) => [[route, site?.owner?.repo], [route, site?.base?.copy]]),
    ...Object.entries(manifest.starting || {}).map(([route, pending]) => [route, pending?.repo]),
  ].map(([route, repo]) => [route, repo && realPath(repo)]).filter(([, repo]) => repo);
  const marker = `${path.sep}.repos${path.sep}`;
  const bases = new Set([realPath(path.join(cloneRoot, '.repos')), ...recorded.map(([, repo]) => repo.includes(marker) ? repo.slice(0, repo.indexOf(marker) + marker.length - 1) : null)].filter(Boolean));
  const clones = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sub = path.join(dir, entry.name);
      if (fs.existsSync(path.join(sub, '.git'))) clones.push(sub);
      else walk(sub);
    }
  };
  for (const base of bases) walk(base);
  return clones.sort().filter((clone) => !recorded.some(([, repo]) => repo === clone || repo.startsWith(clone + path.sep)));
}

// → [{group: prereqs|setup|hub, item, state, detail, fix}]. state is ok; fixable, which `doctor --fix` sets up; yours,
// which only the person can fix with the fix command; optional, yours but not needed for the hub; or note, which the
// hub handles itself. Reads only: runs the read commands through run(command, argv, {env}) and asks the hub on port.
// tailnet: whether the tailnet is on (../shared/tailnet.mjs); off asks no adapter and shows one Tailnet row for it.
// tailnetOptions go to the adapter's check.
export async function doctorReport({ home = os.homedir(), cloneRoot = runningClone(), port = hubPort(), uid = process.getuid(), env = process.env, run = runCommand, platform = process.platform, username = os.userInfo().username, fetch = globalThis.fetch, tailnet = tailnetOn(home), ...tailnetOptions } = {}) {
  const hints = INSTALL[platform === 'darwin' ? 'darwin' : 'other'];
  const items = [];
  let group;
  const add = (item, state, detail, fix = null) => items.push({ group, item, state, detail, fix: state === 'ok' || state === 'note' ? null : fix });
  const execute = (command, argv, extraEnv = null, timeout = undefined) => {
    try { return run(command, argv, { env: extraEnv ? { ...env, ...extraEnv } : env, ...(timeout && { timeout }) }); } catch (e) { return { status: 1, error: e.message }; }
  };
  const installed = (item, command, argv, fix, missing = 'not on this session’s PATH') => {
    const r = execute(command, argv);
    const ok = r.status === 0;
    add(item, ok ? 'ok' : 'yours', ok ? (r.stdout || 'installed').trim().split('\n')[0] : missing, fix);
    return ok;
  };

  group = 'prereqs';
  const git = installed('git', 'git', ['--version'], hints.git);
  const node = execute('node', ['--version']);
  const nodeVersion = (node.stdout || '').trim().split('\n')[0];
  add('node on Claude’s PATH', node.status === 0 ? 'ok' : 'yours', node.status === 0 ? nodeVersion || 'installed' : `not on this session’s PATH (${env.PATH || 'empty'})`, `add ${quote(path.dirname(process.execPath))} to PATH in your shell profile, then restart Claude Code`);
  const nodeMajor = node.status === 0 ? Number(/^v?(\d+)/.exec(nodeVersion)?.[1]) : NaN;
  add('Node 22+', nodeMajor >= MIN_NODE ? 'ok' : 'yours', nodeMajor >= MIN_NODE ? `node ${nodeVersion}` : node.status === 0 ? `node ${nodeVersion} is older than ${MIN_NODE}` : 'needs node on the PATH', `install Node ${MIN_NODE} or newer`);
  const gh = installed('gh', 'gh', ['--version'], hints.gh);
  const ghAuth = gh && execute('gh', ['auth', 'status']).status === 0;
  add('gh signed in', ghAuth ? 'ok' : 'yours', ghAuth ? 'signed in' : gh ? 'not signed in' : 'needs gh', 'gh auth login');
  if (git) {
    const listed = ghAuth ? execute('gh', ['repo', 'list', '--limit', '1', '--json', 'nameWithOwner', '--jq', '.[0].nameWithOwner']) : null;
    const repo = (listed?.status === 0 && listed.stdout.trim()) || PUBLIC_REPO;
    const reach = execute('git', githubGitArgv(['ls-remote', `https://github.com/${repo}.git`, 'HEAD']), { GIT_TERMINAL_PROMPT: '0' });
    add('GitHub clone', reach.status === 0 ? 'ok' : 'yours',
      reach.status === 0 ? `git reaches ${repo} over https` : `git can’t reach ${repo} over https: ${reach.error}`,
      ghAuth ? 'gh auth refresh -h github.com, then kickflip doctor' : 'check this machine reaches https://github.com, then kickflip doctor');
  } else add('GitHub clone', 'yours', 'needs git', hints.git);
  const claudeCli = claudeBin({ home, env });
  const claudeRun = execute(claudeCli, ['--version']);
  const claude = claudeRun.status === 0;
  const claudeVersion = (claudeRun.stdout || '').trim().split('\n')[0];
  if (!claude) add('Claude Code', 'yours', 'not on this session’s PATH', 'npm i -g @anthropic-ai/claude-code');
  else if (newer(MIN_CLAUDE, claudeVersion.split(' ')[0])) add('Claude Code', 'yours', `${claudeVersion} is older than ${MIN_CLAUDE}, so a board session can stop on a permission prompt nobody sees`, 'claude update');
  else add('Claude Code', 'ok', claudeVersion);
  // [Every Claude the hub starts reads kickflip's setup-token](../docs/adr/2026-12-16-1400-every-claude-the-hub-starts-reads-kickflips-setup-token.md):
  // whether the hub page saved one, which signs in every Claude the hub starts, and only its owner can read it, never
  // what it holds.
  const token = tokenFile(home);
  const tokenMode = fs.statSync(token, { throwIfNoEntry: false })?.mode;
  const claudeAuth = claude && execute(claudeCli, ['auth', 'status']).status === 0;
  const signedIn = claudeAuth || (claude && tokenMode !== undefined);
  add(SIGN_IN, signedIn ? 'ok' : 'yours', claudeAuth ? 'signed in' : signedIn ? 'signed in on the hub page' : claude ? 'not signed in' : 'needs Claude Code', 'sign in on the hub page, or run claude auth login');
  if (tokenMode === undefined) add('Claude setup-token', 'ok', 'none saved; the Claudes the hub starts use Claude Code’s own login');
  else add('Claude setup-token', (tokenMode & 0o777) === 0o600 ? 'ok' : 'yours', `${token} is ${(tokenMode & 0o777).toString(8).padStart(4, '0')}`, `chmod 600 ${token}`);
  const unset = git ? ['user.name', 'user.email'].filter((key) => !execute('git', ['config', key]).stdout?.trim()) : [];
  add('git identity', git && !unset.length ? 'ok' : 'yours', !git ? 'needs git' : unset.length ? `git ${unset.join(' and ')} not set; builders’ commits need ${unset.length === 1 ? 'it' : 'them'}` : 'user.name and user.email set',
    unset.length ? unset.map((key) => `git config --global ${key} "<${key === 'user.name' ? 'your name' : 'your email'}>"`).join(' && ') : hints.git);
  const ts = tailnet ? await adapter.check({ thorough: true, ...tailnetOptions, run: (command, argv) => execute(command, argv), env, home, platform, uid, username, port }) : null;
  if (ts) for (const entry of ts.prereqs) add(entry.item, entry.state, entry.detail, entry.fix);
  else add('Tailnet', 'optional', `off; the hub serves this host only, at ${localUrl(undefined, port)}`, 'kickflip tailnet on');
  const codex = codexStatus({ home, env, platform });
  add('Codex', codex.usable ? 'ok' : 'optional', codex.usable ? 'installed and logged in' : `${codex.reason}; Codex builds need it`, codex.fix);
  const skills = skillsState({ home, run: execute, gh: ghAuth });
  if (skills.missing.length) add('mattpocock skills', 'optional', `${skills.missing.join(', ')} not installed; grills, prototypes and a skill typed in a task use ${skills.missing.length === 1 ? 'it' : 'them'}`, addCommand(skills.missing));
  else if (skills.stale.length) add('mattpocock skills', 'optional', `${skills.stale.join(', ')} out of date with ${SKILLS_SOURCE}`, updateCommand(skills.stale));
  else add('mattpocock skills', 'ok', `${MATTPOCOCK_SKILLS.join(', ')} installed${skills.checked ? ' and current' : ''}`);

  const fzf = execute('fzf', ['--version']);
  add('fzf', fzf.status === 0 ? 'ok' : 'optional', fzf.status === 0 ? (fzf.stdout || 'installed').trim().split('\n')[0] : 'not installed; with it, a command given no name offers a list to pick from', hints.fzf);

  group = 'setup';
  const linkItems = ['kickflip skill link', 'kickflip-hooks link', 'kickflip-orchestrator link', '~/.claude/statusline.sh'];
  for (const [i, entry] of inspectLinks({ home, cloneRoot }).entries()) {
    if (entry.refusal) {
      const stat = fs.lstatSync(entry.link);
      add(linkItems[i], 'yours', stat.isSymbolicLink() ? `links to ${fs.readlinkSync(entry.link)}, not kickflip` : `a real ${stat.isDirectory() ? 'folder' : 'file'}, not kickflip’s link`,
        `${stat.isSymbolicLink() ? `rm ${quote(entry.link)}` : `mv ${quote(entry.link)} ${quote(entry.link + '.backup')}`} && ${FIX}`);
    } else add(linkItems[i], entry.created || entry.replaced ? 'fixable' : 'ok', `${entry.created ? 'missing' : entry.replaced ? 'needs relinking' : 'linked'} -> ${entry.target}`, FIX);
  }
  const settingsFile = path.join(home, '.claude', 'settings.json');
  let settings = {};
  let settingsError;
  try {
    settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('not a settings object');
  } catch (e) { if (e.code !== 'ENOENT') settingsError = e.message; }
  const cliAllowed = !settingsError && allowsBoardCli(settings);
  const statusLine = 'settings.json statusLine';
  if (settingsError) add(statusLine, 'yours', `unreadable: ${settingsError}`, `repair the JSON in ${quote(settingsFile)}, then ${FIX}`);
  else if (!Object.hasOwn(settings, 'statusLine')) add(statusLine, 'fixable', 'missing', FIX);
  else if (ownsStatusLine(settings.statusLine, home)) add(statusLine, 'ok', 'runs ~/.claude/statusline.sh');
  else add(statusLine, 'yours', 'another tool’s status line is selected', `remove statusLine from ${quote(settingsFile)}, then ${FIX}`);
  const stopHook = 'settings.json watcher Stop hook';
  if (settingsError) add(stopHook, 'yours', `unreadable: ${settingsError}`, `repair the JSON in ${quote(settingsFile)}, then ${FIX}`);
  else if (hasWatcherStop(settings)) add(stopHook, 'ok', 'runs hooks-plugin/hooks/watcher-stop.mjs');
  else add(stopHook, 'fixable', 'missing; a board session the hub didn’t start can end a turn with no live watcher or a message left Working on it', FIX);
  const autoCompact = 'settings.json autoCompactEnabled';
  if (settingsError) add(autoCompact, 'yours', `unreadable: ${settingsError}`, `repair the JSON in ${quote(settingsFile)}, then ${FIX}`);
  else if (settings.autoCompactEnabled === true) add(autoCompact, 'ok', 'on');
  else add(autoCompact, 'fixable', `${Object.hasOwn(settings, 'autoCompactEnabled') ? 'off' : 'not set'}; a board session that fills its context stops answering`, FIX);
  // The owner's to add, never --fix: init asks (offerBoardCliRule), and doctor has no one to ask.
  const cliRuleItem = 'settings.json board CLI rule';
  if (settingsError) add(cliRuleItem, 'yours', `unreadable: ${settingsError}`, `repair the JSON in ${quote(settingsFile)}`);
  else if (cliAllowed) add(cliRuleItem, 'ok', `allows ${BOARD_CLI_RULE}`);
  else add(cliRuleItem, 'optional', `doesn’t allow ${BOARD_CLI_RULE}; auto mode can refuse a board command`, `add "${BOARD_CLI_RULE}" to permissions.allow in ${quote(settingsFile)} if you choose to, or answer yes when kickflip init asks`);
  const service = hubService({ platform, home, uid, env, run });
  const login = service.status();
  add(service.item, login.running ? 'ok' : login.stopping ? 'note' : service.manager ? 'fixable' : 'yours', login.detail, service.manager ? FIX : `run ${service.restartCommand} under a service manager of your own`);
  const serviceNode = login.installed ? service.node() : null;
  if (serviceNode) {
    const prefix = installPrefix(cloneRoot);
    const nodePrefix = path.dirname(path.dirname(serviceNode));
    const item = 'hub service node';
    if (!fs.existsSync(serviceNode)) add(item, 'fixable', `${serviceNode} is missing, so the hub can’t start${prefix ? `; the install’s node is ${path.join(prefix, 'bin', 'node')}` : ''}`, FIX);
    else if (!prefix) add(item, 'ok', `${serviceNode}; kickflip runs from a clone, so no node owns it`);
    else if (nodePrefix === prefix || (realPath(nodePrefix) && realPath(nodePrefix) === realPath(prefix))) add(item, 'ok', `${serviceNode} owns the installed kickflip`);
    else add(item, 'fixable', `${serviceNode} doesn’t own the installed kickflip, which npm keeps under ${prefix}; an update installs there, out of the hub’s reach`, FIX);
  }
  for (const note of service.notes()) add(note.item, note.state, note.detail, note.fix);
  if (platform === 'darwin') {
    // Spotlight's Privacy list is root's (VolumeConfiguration.plist) and a .noindex folder isn't honoured, so doctor asks
    // the index for kickflip's manifest by name across ~/.claude: `mdfind -onlyin` a folder deeper than that finds nothing,
    // indexed or not (docs/adr/2026-11-06-1500-spotlight-privacy-is-the-owners-step.md).
    const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
    const found = execute('mdfind', ['-onlyin', path.join(home, '.claude'), 'kMDItemFSName == "manifest.json"']);
    if ((found.stdout || '').split('\n').includes(manifest)) add('Spotlight', 'yours', `indexes ~/.claude/kickflip, so every builder worktree drives its CPU up; ${FIX} can’t change that`, 'System Settings › Spotlight › Search Privacy (or Spotlight › Privacy): add ~/.claude/kickflip');
    else add('Spotlight', 'ok', 'skips ~/.claude/kickflip');
  }

  group = 'hub';
  const hub = await hubStatus({ port, timeout: STATUS_WAIT, fetch });
  // A service restarting its hub: the old one still answers until it exits, so the row follows the service's state.
  if (login.stopping) add('hub', 'note', `stopping; ${hub ? 'still answering' : 'not answering'} on 127.0.0.1:${port}`);
  else add('hub', hub ? 'ok' : 'fixable', `${hub ? 'running' : 'not running'} on 127.0.0.1:${port}`, FIX);
  if (ts?.root) add(ts.root.item, ts.root.state, ts.root.detail, ts.root.fix);

  let sites = hub?.sites;
  if (!sites) {
    const file = path.join(home, '.claude', 'kickflip', 'manifest.json');
    try {
      const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
      sites = Object.entries(manifest.sites || {}).map(([route, site]) => ({ ...site, route, state: 'hub not running' }));
    } catch (e) {
      if (e.code !== 'ENOENT') add('site manifest', 'yours', e.message, `repair the JSON in ${quote(file)}`);
      sites = [];
    }
  }
  let manifest = {};
  try { manifest = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'kickflip', 'manifest.json'), 'utf8')); } catch {}
  if (ts) {
    const { serveConfig } = ts;
    const owners = new Map();
    const recorded = [...Object.entries(manifest.sites || {}), ...Object.entries(manifest.closed || {}).map(([route, entry]) => [route, entry.site]), ...sites.map((site) => [site.route, site])];
    for (const [route, site] of recorded) {
      if (!site?.dir) continue;
      let state;
      try { state = JSON.parse(fs.readFileSync(path.join(site.dir, 'data', 'try.json'), 'utf8')); } catch { continue; }
      if (isTryPort(state.main_port)) owners.set(Number(state.main_port), `/${route} main`);
      if (isTryPort(state.main?.https)) owners.set(Number(state.main.https), `/${route} main`);
      for (const [key, card] of Object.entries(state.cards || {})) if (isTryPort(card.https)) owners.set(Number(card.https), `/${route} ${key}`);
    }
    const ports = Object.keys(serveConfig?.TCP || {}).filter(isTryPort).sort((a, b) => a - b);
    add('try ports', 'ok', ports.map((port) => {
      const web = Object.entries(serveConfig.Web || {}).find(([host]) => host.endsWith(`:${port}`))?.[1];
      const target = web?.Handlers?.['/']?.Proxy || serveConfig.TCP[port].TCPForward || 'HTTPS';
      return `${port} → ${target} (${owners.get(Number(port)) || 'unknown'})`;
    }).join('; ') || 'none');
  }
  if (!sites.length) add('sites', 'ok', 'none');
  for (const site of sites) {
    const where = site.port ? `port ${site.port}` : `files ${site.dir}`;
    const detail = `${site.state}  ${where}  owner ${site.owner?.label || site.owner?.session || '-'}  ${site.title || ''}`.trimEnd();
    if (site.state === 'up') add('/' + site.route, 'ok', detail);
    else if (!hub) add('/' + site.route, 'fixable', detail, FIX);
    else if (site.serves === 'port') add('/' + site.route, 'note', `${detail}; its session runs this server, not the hub`);
    else if (site.serves === 'files') add('/' + site.route, 'note', `${detail}; its folder is missing`);
    else add('/' + site.route, 'note', `${detail}; the hub restarts it, see kickflip logs ${site.route}`);
  }
  // docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: a board CLI call auto mode refused on a board
  // (board/permissions.mjs recordRefusal), and whether settings.json allows the CLI's one form.
  for (const [route, site] of Object.entries(manifest.sites || {})) {
    let refused;
    try { refused = JSON.parse(fs.readFileSync(path.join(site.dir, 'data', 'permission-refusals.json'), 'utf8')).boardCli; } catch {}
    if (!refused) continue;
    add(`/${route} board CLI`, 'yours', `auto mode refused ${refused.command} at ${refused.at}${cliAllowed ? `, with ${BOARD_CLI_RULE} allowed in settings.json` : `; settings.json doesn’t allow ${BOARD_CLI_RULE}`}`,
      `${cliAllowed ? 'call it as one kickflip board --site <route> command, with no script around it' : `allow ${BOARD_CLI_RULE} in ${quote(settingsFile)} if you choose to`}; docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md`);
  }
  // Each board repo the hub fetches (hub/fetch-branches.mjs fetchTryBranches, which skips a local board), through git's own credential as the hub's fetch
  // uses it: GitHub clone above reaches a repo through gh's token, so it can pass while these fail.
  if (git) {
    for (const [route, site] of Object.entries(manifest.sites || {})) {
      const repo = folderOf(site ?? {});
      if (!isBoardSite(site) || buildsLocally(site) || !repo) continue;
      const reach = execute('git', ['-C', repo, 'ls-remote', '--exit-code', 'origin', 'HEAD'], { GIT_TERMINAL_PROMPT: '0' }, REPO_TIMEOUT);
      const { error, hint } = gitReachFault(reach.error, { github: site.github || '', repo });
      add(`/${route} repo`, reach.status === 0 ? 'ok' : 'yours',
        reach.status === 0 ? `git reaches ${site.github || 'origin'} from ${repo}` : `git can’t reach ${site.github || 'origin'} from ${repo}: ${error}`, hint);
    }
  }
  for (const clone of oldBoardClones({ home, cloneRoot })) {
    add('old board clone', 'optional', `${clone} is in an old place and no board uses it; board clones now live in ${reposDir(home)}`, FIX);
  }
  return items;
}

export function doctorLines(items) {
  const width = Math.max(...Object.values(MARKS).map((mark) => mark.length));
  return items.flatMap((entry) => [`${MARKS[entry.state].padEnd(width)} ${entry.item}: ${entry.detail}`, ...(entry.fix ? [`${' '.repeat(width + 1)}→ ${entry.fix}`] : [])]);
}

// --fix runs install's steps, then asks through ask(question) → answer about each old board clone no board uses, removing the ones
// answered yes; with no ask (no terminal to ask in) it removes none. A Claude sign-in left to do ends its report and is no
// failure of it.
export async function runDoctor({ fix = false, dryRun = false, json = false, write = console.log, error = console.error, install = runInstall, ask, ...options } = {}) {
  let failed = false;
  if (fix) {
    const log = json ? error : write;
    const missing = (await doctorReport(options)).filter((entry) => entry.state === 'yours' && REQUIRED.includes(entry.item));
    if (missing.length) {
      error(`kickflip: init stops before installing anything; ${missing.length === 1 ? 'a prereq is' : 'prereqs are'} missing:`);
      error(doctorLines(missing).join('\n'));
      return { items: missing, exitCode: 1 };
    }
    try { await install({ ...options, dryRun, log }); }
    catch (e) { failed = true; error('kickflip: ' + e.message); }
    const old = oldBoardClones(options);
    if (dryRun) {
      for (const clone of old) log(`would ask to remove the old board clone ${clone}`);
      return { items: [], exitCode: failed ? 1 : 0 };
    }
    for (const clone of ask ? old : []) {
      const answer = await ask(`Remove the old board clone ${clone}? (y/N) `);
      if (!/^y(es)?$/i.test(answer.trim())) continue;
      fs.rmSync(clone, { recursive: true, force: true });
      log(`removed ${clone}`);
    }
  }
  const items = await doctorReport(options);
  write(json ? JSON.stringify({ items }, null, 2) : doctorLines(items).join('\n'));
  const left = items.filter((entry) => entry.state === 'fixable' || entry.state === 'yours');
  const signInLeft = fix && left.some((entry) => entry.item === SIGN_IN);
  if (signInLeft && !json) write(SIGN_IN_STEP);
  return { items, exitCode: failed || left.length > (signInLeft ? 1 : 0) ? 1 : 0 };
}
