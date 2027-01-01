import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SKILLS_SOURCE, addArgv, addCommand, missingSkills } from '../shared/skills.mjs';
import { cloneRoot as runningClone } from '../shared/repos.mjs';
import { registerMergeDrivers } from '../shared/merge-drivers.mjs';
import { writeStartingSettings } from '../shared/hub-settings.mjs';
import { hubService, runCommand } from '../shared/service.mjs';
import { tailnetOn, localUrl, adapter } from '../shared/tailnet.mjs';
import { hubPort, hubStatus } from '../shared/hub-call.mjs';

// How long install and doctor give the hub's status read
// ([kickflip waits for a slow hub](../docs/adr/2026-11-13-2230-kickflip-waits-for-a-slow-hub.md)).
export const STATUS_WAIT = 1500;

// Homebrew's node link survives `brew upgrade`, which removes the versioned Cellar folder process.execPath names.
// Another install (nvm, a system node) keeps its own execPath.
const HOMEBREW_LINK = '/opt/homebrew/bin/node';
export const nodeBin = (execPath = process.execPath, link = HOMEBREW_LINK) => (execPath.startsWith('/opt/homebrew/Cellar/') && fs.existsSync(link) ? link : execPath);
// A stored command or service file naming a versioned Cellar node (`node/<version>`, not a `node@NN` keg) names the
// Homebrew link instead, where the link exists. The link's folder replaces the versioned bin folder too.
const CELLAR_NODE = /\/opt\/homebrew\/Cellar\/node\/[^/\s"'<>:]+\/bin(\/node)?(?![^/\s"'<>:])/g;
export const relinkCellarNode = (text, link = HOMEBREW_LINK) => (fs.existsSync(link) ? text.replace(CELLAR_NODE, (_, node) => (node ? link : path.dirname(link))) : text);
const realPath = (file) => { try { return fs.realpathSync(file); } catch { return null; } };
// The npm prefix that owns an install laid out as <prefix>/lib/node_modules/@lovek4d/kickflip, else null (a clone).
export const installPrefix = (cloneRoot = runningClone()) => {
  const layout = ['lib', 'node_modules', '@lovek4d', 'kickflip'];
  const root = realPath(cloneRoot);
  if (!root) return null;
  const folders = root.split(path.sep);
  return layout.some((name, i) => folders.at(i - layout.length) !== name) ? null : path.resolve(root, ...layout.map(() => '..'));
};
// The node in the prefix that holds the install, null for a clone or a prefix with no node.
const owningNode = (cloneRoot = runningClone()) => {
  const prefix = installPrefix(cloneRoot);
  const node = prefix && path.join(prefix, 'bin', 'node');
  return node && fs.existsSync(node) ? node : null;
};
// The watcher a site's owning session runs as a background task (bin/wait-events.mjs).
export const watcherCommand = (route, session, root = runningClone()) => `${nodeBin()} ${path.join(root, 'bin', 'wait-events.mjs')} ${route} ${session}`;

export function storedPath(realPath, { home = os.homedir(), skillsDir = path.join(home, '.claude', 'skills'), cloneRoot = runningClone() } = {}) {
  if (typeof realPath !== 'string' || !path.isAbsolute(realPath)) return realPath;
  const relative = path.relative(cloneRoot, realPath);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return realPath;
  // A worktree or a scratch HOME has no link to this clone; naming the link there would store a dangling path or another checkout's code.
  const link = path.resolve(skillsDir, 'kickflip');
  let linked = false;
  try { linked = fs.realpathSync(link) === fs.realpathSync(cloneRoot); } catch {}
  return linked ? path.join(link, relative) : realPath;
}

// The skill every orchestrator starts with, linked through the kickflip skill's link, so it follows an update or a moved clone
// (docs/adr/2026-12-25-1334-two-slim-skills-one-for-any-session-and-one-for-orchestrators.md).
export const ORCHESTRATOR_SKILL = 'kickflip-orchestrator';
export const HOOKS_SKILL = 'kickflip-hooks';
// Each skill link that goes through the kickflip skill's link → its folder in the package.
const INNER_LINKS = { [HOOKS_SKILL]: 'hooks-plugin',[ORCHESTRATOR_SKILL]: path.join('skills', ORCHESTRATOR_SKILL) };

// Makes the orchestrator skill's link when nothing is at its path. An npm update runs no init, so the hub calls this
// before each start and resume of an orchestrator; doctor reports anything else found there.
export function linkOrchestratorSkill(home = os.homedir()) {
  const skillsDir = path.join(home, '.claude', 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });
  try { fs.symlinkSync(path.join(skillsDir, 'kickflip', INNER_LINKS[ORCHESTRATOR_SKILL]), path.join(skillsDir, ORCHESTRATOR_SKILL), 'dir'); } catch (e) { if (e.code !== 'EEXIST') throw e; }
}

// Removes the skill link name when it points into the kickflip skill, and leaves anything else at that path. → whether it did
export function unlinkSkill(name, home = os.homedir()) {
  const skillsDir = path.join(home, '.claude', 'skills');
  const link = path.join(skillsDir, name);
  if (!fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  const into = path.relative(path.join(skillsDir, 'kickflip'), path.resolve(skillsDir, fs.readlinkSync(link)));
  if (into.startsWith('..') || path.isAbsolute(into)) return false;
  fs.unlinkSync(link);
  return true;
}

export function inspectLinks({ home = os.homedir(), skillsDir = path.join(home, '.claude', 'skills'), cloneRoot = runningClone() } = {}) {
  const root = fs.realpathSync(cloneRoot);
  const links = ['kickflip', ...Object.keys(INNER_LINKS)].map((name) => {
    const inner = INNER_LINKS[name];
    const source = inner ? path.join(root, inner) : root;
    if (!fs.statSync(source, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`not a directory: ${source}`);
    const target = inner ? path.resolve(skillsDir, 'kickflip', inner) : source;
    const link = path.resolve(skillsDir, name);
    const existing = fs.lstatSync(link, { throwIfNoEntry: false });
    let refusal;
    if (existing) {
      let real;
      try { real = fs.realpathSync(link); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      if (existing.isSymbolicLink()) {
        // A link that already names target is right, and dangles only until the kickflip link it goes through is made.
        if (real !== fs.realpathSync(source) && path.resolve(skillsDir, fs.readlinkSync(link)) !== target) refusal = `refusing to replace link ${link} -> ${fs.readlinkSync(link)}; remove that link explicitly, then rerun kickflip doctor --fix`;
      } else if (!existing.isDirectory() || real !== fs.realpathSync(source)) {
        refusal = `refusing to replace real path ${link}; move it aside explicitly, then rerun kickflip doctor --fix`;
      }
    }
    return { link, target, created: !existing, ...(refusal ? { refusal } : {}) };
  });
  const source = path.join(root, 'bin', 'statusline.mjs');
  if (!fs.statSync(source, { throwIfNoEntry: false })?.isFile()) throw new Error(`not a file: ${source}`);
  const statusline = path.join(home, '.claude', 'statusline.sh');
  const target = path.resolve(skillsDir, 'kickflip', 'bin', 'statusline.mjs');
  const existing = fs.lstatSync(statusline, { throwIfNoEntry: false });
  let replace = false;
  let refusal;
  if (existing) {
    if (!existing.isSymbolicLink()) refusal = `refusing to replace real path ${statusline}; move it aside explicitly, then rerun kickflip doctor --fix`;
    else {
      let real;
      try { real = fs.realpathSync(statusline); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      // A site's status-line prototype stands in only until kickflip's own is installed.
      const sites = path.join(home, '.claude', 'kickflip', 'sites');
      let sitesReal = sites;
      try { sitesReal = fs.realpathSync(sites); } catch {}
      const prototype = Boolean(real) && [sites, sitesReal].some((dir) => real.startsWith(dir + path.sep));
      if (real && real !== fs.realpathSync(source) && !prototype) refusal = `refusing to replace link ${statusline} -> ${fs.readlinkSync(statusline)}; remove that link explicitly, then rerun kickflip doctor --fix`;
      replace = prototype || path.resolve(path.dirname(statusline), fs.readlinkSync(statusline)) !== target || !real;
    }
  }
  links.push({ link: statusline, target, created: !existing, ...(replace ? { replaced: true } : {}), ...(refusal ? { refusal } : {}) });
  return links;
}

export function installLinks({ home = os.homedir(), skillsDir = path.join(home, '.claude', 'skills'), cloneRoot = runningClone(), dryRun = false } = {}) {
  const links = inspectLinks({ home, skillsDir, cloneRoot });
  const refused = links.find((entry) => entry.refusal);
  if (refused) throw new Error(refused.refusal);
  if (dryRun) return links;
  fs.mkdirSync(skillsDir, { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  for (const { link, target, created, replaced } of links) {
    if (replaced) fs.unlinkSync(link);
    if (created || replaced) fs.symlinkSync(target, link, link === path.join(home, '.claude', 'statusline.sh') ? 'file' : 'dir');
  }
  return links;
}

export function ownsStatusLine(statusLine, home = os.homedir()) {
  const command = path.join(home, '.claude', 'statusline.sh');
  const ownCommands = [command, `"${command}"`, `'${command.replaceAll("'", "'\\''")}'`, '~/.claude/statusline.sh', '$HOME/.claude/statusline.sh', '"$HOME/.claude/statusline.sh"', '${HOME}/.claude/statusline.sh', '"${HOME}/.claude/statusline.sh"'];
  return statusLine?.type === 'command' && ownCommands.includes(statusLine.command);
}

// The Stop hook that keeps a board's session from ending a turn with no live watcher (hooks-plugin/hooks/watcher-stop.mjs).
export const WATCHER_STOP = 'node "$HOME/.claude/skills/kickflip/hooks-plugin/hooks/watcher-stop.mjs"';
export const hasWatcherStop = (settings) => (Array.isArray(settings?.hooks?.Stop) ? settings.hooks.Stop : [])
  .some((group) => Array.isArray(group?.hooks) && group.hooks.some((hook) => hook?.type === 'command' && /\/hooks-plugin\/hooks\/watcher-stop\.mjs\b/.test(hook.command)));

// tailnet: whether the tailnet is on (../shared/tailnet.mjs); off leaves the tailnet alone, an existing mapping too.
// While it's on the adapter serves / to the hub with init's pick of its daemon; tailnetOptions go to it.
// wait(ms) is each pause of its polls (the old hub's exit, the login item's bootstrap, the new hub's first answer);
// KICKFLIP_INSTALL_POLL_MS in env sets every pause, as a test's CLI run does with 0
// (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).
export async function runInstall({ home = os.homedir(), cloneRoot = runningClone(), port = hubPort(), uid = process.getuid(), env = process.env, run = runCommand, platform = process.platform, wait = (ms) => new Promise((resolve) => setTimeout(resolve, Number(env.KICKFLIP_INSTALL_POLL_MS ?? ms))), fetch = globalThis.fetch, dryRun = false, log = console.log, tailnet = tailnetOn(home), ...tailnetOptions } = {}) {
  const state = path.join(home, '.claude', 'kickflip');
  const service = hubService({ platform, home, uid, env, run });
  if (dryRun) {
    try {
      for (const { link, target, created, replaced } of installLinks({ home, cloneRoot, dryRun })) log(`would ${created || replaced ? 'link' : 'check'} ${link} -> ${target}`);
    } catch (e) { log(`would refuse: ${e.message}`); }
    log(`would merge statusLine and the watcher Stop hook, turn on autoCompactEnabled and remove stale hooks in ${path.join(home, '.claude', 'settings.json')}`);
    const missing = missingSkills(home);
    if (missing.length) log(`would add ${missing.join(', ')} from ${SKILLS_SOURCE} with ${addCommand(missing)}`);
    for (const note of await service.install(null, { wait, dryRun })) log(note);
    log(tailnet ? `would serve ${adapter.name} / to the hub on ${port} and remove old site mounts` : 'would leave the tailnet alone: it is off');
    return;
  }
  for (const { link, target, created, replaced } of installLinks({ home, cloneRoot })) log(`${created || replaced ? 'linked' : 'checked'} ${link} -> ${target}`);
  if (await registerMergeDrivers(cloneRoot)) log(`registered the ceilings merge driver in ${cloneRoot}`);
  for (const note of installClaudeSettings({ home })) log(note);
  for (const note of removeRetiredState({ home })) log(note);
  const missing = missingSkills(home);
  if (missing.length) {
    const added = run('npx', addArgv(missing), { env, timeout: 300_000 });
    log(added.status === 0 ? `added ${missing.join(', ')} from ${SKILLS_SOURCE}` : `could not add ${missing.join(', ')} from ${SKILLS_SOURCE}: ${added.error}; run ${addCommand(missing)}`);
  }
  const node = owningNode(cloneRoot) ?? nodeBin();
  const entry = storedPath(path.join(cloneRoot, 'hub', 'hub.mjs'), { home, cloneRoot });
  fs.mkdirSync(state, { recursive: true });
  const hubLog = path.join(state, 'hub.log');
  // The service writes hub.log and uninstall keeps it, so with none no hub has been set up here. Before the service
  // starts, so the hub's first read has them.
  if (!fs.existsSync(hubLog)) await writeStartingSettings(home);
  const definition = service.definition({ node, entry, state, port, log: hubLog });
  for (const note of await service.install(definition, { wait })) log(note);
  let up = false;
  for (let i = 0; i < 30 && !up; i++) {
    await wait(300);
    up = Boolean(await hubStatus({ port, timeout: STATUS_WAIT, fetch }));
  }
  if (!up) throw new Error('hub did not start; see ' + hubLog);
  if (!tailnet) return log(`the tailnet is off: the hub serves this host at ${localUrl(undefined, port)}; kickflip tailnet on adds it to your tailnet`);
  // With no tailnet the hub still serves this host, so a board starts and lands; doctor and the hub's Tailnet row say what's missing.
  try { await adapter.serveHub({ ...tailnetOptions, port, home, run, env, platform, pick: true }); }
  catch (e) { if (e.code !== 'NO_TAILNET') throw e; log(`skipped serving / on the tailnet to the hub: ${e.message}`); }
}

// State files in ~/.claude/kickflip that no code reads any more.
const RETIRED_STATE = ['test.queue'];
export function removeRetiredState({ home = os.homedir() } = {}) {
  return RETIRED_STATE.flatMap((name) => {
    const file = path.join(home, '.claude', 'kickflip', name);
    if (!fs.existsSync(file)) return [];
    fs.rmSync(file, { recursive: true, force: true });
    return [`removed ${file}`];
  });
}

const claudeSettingsFile = (home) => path.join(home, '.claude', 'settings.json');

// A missing file reads as {}; one that can't be read or isn't a JSON object throws.
/** @returns {{ settings: Record<string, any>, mode: number }} */
function readClaudeSettings(file) {
  let settings = {};
  let mode = 0o600;
  try {
    settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    mode = fs.statSync(file).mode;
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error(`not a settings object: ${file}`);
  return { settings, mode };
}

function writeClaudeSettings(file, settings, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', { mode, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

// The status line command init writes. statusLine.command runs in a shell; a home with shell metacharacters is quoted.
function statusLineCommand(home) {
  const command = path.join(home, '.claude', 'statusline.sh');
  return /^[\w/.-]+$/.test(command) ? command : `'${command.replaceAll("'", "'\\''")}'`;
}

// There while auto-compact is on because init turned it on from off, which uninstall puts back.
const autoCompactWasOff = (home) => path.join(home, '.claude', 'kickflip', 'auto-compact-was-off');

export function installClaudeSettings({ home = os.homedir() } = {}) {
  const file = claudeSettingsFile(home);
  const { settings, mode } = readClaudeSettings(file);
  const notes = [];
  let changed = false;
  if (!Object.hasOwn(settings, 'statusLine')) {
    const shellCommand = statusLineCommand(home);
    settings.statusLine = { type: 'command', command: shellCommand };
    changed = true;
    notes.push(`set statusLine in ${file} -> ${shellCommand}`);
  } else {
    if (!ownsStatusLine(settings.statusLine, home)) notes.push(`kept existing statusLine in ${file}; it points elsewhere`);
  }
  if (!hasWatcherStop(settings)) {
    const hooks = settings.hooks && typeof settings.hooks === 'object' ? settings.hooks : {};
    settings.hooks = { ...hooks, Stop: [...(Array.isArray(hooks.Stop) ? hooks.Stop : []), { hooks: [{ type: 'command', command: WATCHER_STOP }] }] };
    changed = true;
    notes.push(`added the watcher Stop hook to ${file} -> ${WATCHER_STOP}`);
  }
  // A board session that fills its context stops answering until it compacts (docs/adr/2026-11-03-1823-a-board-session-compacts-before-its-context-fills.md).
  if (settings.autoCompactEnabled !== true) {
    const marker = autoCompactWasOff(home);
    if (settings.autoCompactEnabled === false) {
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, '');
    } else fs.rmSync(marker, { force: true });
    settings.autoCompactEnabled = true;
    changed = true;
    notes.push(`turned on autoCompactEnabled in ${file}`);
  }
  if (changed) writeClaudeSettings(file, settings, mode);
  return notes;
}

// Takes out of ~/.claude/settings.json what init wrote there, each by its exact value
// ([Uninstall takes back what init added to Claude Code](../docs/adr/2027-01-01-1440-uninstall-takes-back-what-init-added-to-claude-code.md)).
// Run after uninstallStatusLine: a file or link still at the status line's path is the user's, and so is its setting.
// → {removed, kept}, each a line's worth naming what
export function uninstallClaudeSettings({ home = os.homedir() } = {}) {
  const file = claudeSettingsFile(home);
  const removed = [];
  const kept = [];
  let read;
  try { read = readClaudeSettings(file); } catch (e) {
    return { removed, kept: [`${file} as it is, since kickflip can’t read it (${e.message}); take out the Stop hook ${WATCHER_STOP} yourself`] };
  }
  const { settings, mode } = read;
  const stop = settings.hooks?.Stop;
  const isInitStop = (hook) => hook?.type === 'command' && hook.command === WATCHER_STOP;
  if (Array.isArray(stop) && stop.some((group) => group?.hooks?.some?.(isInitStop))) {
    settings.hooks.Stop = stop.flatMap((group) => {
      if (!group?.hooks?.some?.(isInitStop)) return [group];
      const hooks = group.hooks.filter((hook) => !isInitStop(hook));
      return hooks.length ? [{ ...group, hooks }] : [];
    });
    if (!settings.hooks.Stop.length) delete settings.hooks.Stop;
    if (!Object.keys(settings.hooks).length) delete settings.hooks;
    removed.push(`the watcher Stop hook from ${file}`);
  }
  if (hasWatcherStop(settings)) kept.push(`a Stop hook that runs watcher-stop.mjs in ${file}, which init didn't write that way; remove it yourself`);
  if (settings.statusLine?.type === 'command' && settings.statusLine.command === statusLineCommand(home)
    && !fs.lstatSync(path.join(home, '.claude', 'statusline.sh'), { throwIfNoEntry: false })) {
    delete settings.statusLine;
    removed.push(`statusLine from ${file}`);
  }
  if (allowsBoardCli(settings)) {
    settings.permissions.allow = settings.permissions.allow.filter((rule) => rule !== BOARD_CLI_RULE);
    if (!settings.permissions.allow.length) delete settings.permissions.allow;
    if (!Object.keys(settings.permissions).length) delete settings.permissions;
    removed.push(`${BOARD_CLI_RULE} from permissions.allow in ${file}`);
  }
  const marker = autoCompactWasOff(home);
  if (settings.autoCompactEnabled === true) {
    if (fs.existsSync(marker)) {
      settings.autoCompactEnabled = false;
      removed.push(`init’s turning on of autoCompactEnabled in ${file}; it is off again`);
    } else kept.push(`autoCompactEnabled on in ${file}: kickflip has no record that it was off before init`);
  }
  if (removed.length) writeClaudeSettings(file, settings, mode);
  fs.rmSync(marker, { force: true });
  if (Object.keys(settings).length) kept.push(`every other setting in ${file}`);
  return { removed, kept };
}

// Removes the kickflip skill link when it names the running clone; a folder there, or a link to another clone, stays.
// → whether it did
export function unlinkClone({ home = os.homedir(), cloneRoot = runningClone() } = {}) {
  const link = path.join(home, '.claude', 'skills', 'kickflip');
  if (!fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() || realPath(link) !== realPath(cloneRoot)) return false;
  fs.unlinkSync(link);
  return true;
}

// docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: the one rule that lets Claude Code run the board CLI unchecked.
export const BOARD_CLI_RULE = 'Bash(kickflip board --site *)';

export const allowsBoardCli = (settings) => Array.isArray(settings?.permissions?.allow) && settings.permissions.allow.includes(BOARD_CLI_RULE);

// Init's question: may Claude Code run board commands unchecked? On yes, adds BOARD_CLI_RULE to permissions.allow in
// ~/.claude/settings.json and keeps all else there. Asks nothing, and changes nothing, with the rule there or no ask (no terminal),
// and leaves a settings.json that isn't a JSON object alone, saying so. ask(question) → the typed answer.
/** @param {{ home?: string, ask?: (question: string) => Promise<string>, log?: (line: string) => void }} [options] */
export async function offerBoardCliRule({ home = os.homedir(), ask, log = console.log } = {}) {
  const file = claudeSettingsFile(home);
  let read;
  try { read = readClaudeSettings(file); } catch (e) {
    return ask && log(`can’t read ${file} (${e.message}); changed nothing, add ${BOARD_CLI_RULE} to permissions.allow yourself`);
  }
  const { settings, mode } = read;
  if (!ask || allowsBoardCli(settings)) return;
  for (;;) {
    const answer = (await ask(`Allow Claude Code to run kickflip board commands without asking (adds ${BOARD_CLI_RULE} to permissions.allow in ${file})? (y/n) `)).toLowerCase();
    if (answer === 'n' || answer === 'no') return;
    if (answer === 'y' || answer === 'yes') break;
  }
  const permissions = settings.permissions && typeof settings.permissions === 'object' ? settings.permissions : {};
  settings.permissions = { ...permissions, allow: [...(Array.isArray(permissions.allow) ? permissions.allow : []), BOARD_CLI_RULE] };
  writeClaudeSettings(file, settings, mode);
  log(`added ${BOARD_CLI_RULE} to permissions.allow in ${file}`);
}

export function uninstallStatusLine({ home = os.homedir(), skillsDir = path.join(home, '.claude', 'skills'), cloneRoot = runningClone() } = {}) {
  const link = path.join(home, '.claude', 'statusline.sh');
  if (!fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  const target = path.resolve(path.dirname(link), fs.readlinkSync(link));
  let owned = target === path.resolve(skillsDir, 'kickflip', 'bin', 'statusline.mjs');
  try { owned ||= fs.realpathSync(link) === fs.realpathSync(path.join(cloneRoot, 'bin', 'statusline.mjs')); } catch {}
  if (!owned) return false;
  fs.unlinkSync(link);
  return true;
}
