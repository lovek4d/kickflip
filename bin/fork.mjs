// `kickflip init --fork` (docs/adr/2026-11-28-2211-init-fork-forks-kickflip-links-it-and-makes-a-kickflip-hub-board.md): kickflip
// forked under the gh login, or that login's fork kept as it is, cloned to the clone home as repos/<login>/kickflip
// with an `upstream` remote on lovek4d/kickflip, npm linked over the global install, init run again from the
// checkout, and the checkout joined as a plain background board titled kickflip. A login that owns upstream clones
// upstream and forks nothing. A fork's checkout cuts no releases (releaseRefusal). Every init on a host recorded as
// fork runs the same board check (ensureForkBoard,
// docs/adr/2026-12-04-1130-every-init-on-a-fork-host-sees-to-the-kickflip-board.md).
import fs from 'node:fs';
import path from 'node:path';
import { spawnAndWait } from '../shared/waiting-command.mjs';
import { runCommand } from '../shared/service.mjs';
import { reposDir } from '../shared/repos.mjs';
import { githubFromOrigin, repoPath } from '../hub/repos.mjs';
import { copyOf } from '../hub/base-worktree.mjs';
import { isBoardSite, readManifest } from '../hub/boards.mjs';

export const UPSTREAM = 'lovek4d/kickflip';
export const KICKFLIP_HUB = 'kickflip';
const AGAIN = 'kickflip init --fork again';
// Set on the init that initFork runs from the checkout: initFork sees to the board itself once that init is done.
export const BOARD_BY_CALLER = 'KICKFLIP_BOARD_BY_CALLER';
const sameRepo = (a, b) => a.toLowerCase() === b.toLowerCase();

// run(command, argv, {cwd, stdio, env}) → {status, stdout, error}: gh through GitHub's limit gate (../shared/service.mjs),
// anything else spawned directly.
function runIn(command, argv, { cwd, stdio, env } = {}) {
  if (command === 'gh') return runCommand(command, argv, { timeout: 600_000 });
  const r = spawnAndWait(command, argv, { encoding: 'utf8', cwd, stdio, env });
  return { status: r.status ?? 1, stdout: r.stdout || '', error: (r.error?.message || r.stderr || `exit ${r.status}`).trim().split('\n')[0] };
}

const realPath = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

const origin = (dir, run) => {
  const r = run('git', ['-C', dir, 'remote', 'get-url', 'origin']);
  return r.status === 0 ? githubFromOrigin(r.stdout) : null;
};

// The checkout kickflip runs from after init --fork, made or kept. → {login, repo, dir, forked}
export function forkCheckout({ run = runIn, base = reposDir(), log = console.log } = {}) {
  const who = run('gh', ['api', 'user', '--jq', '.login']);
  if (who.status !== 0) throw new Error(`kickflip init --fork needs gh signed in: ${who.error}; run gh auth login, then ${AGAIN}`);
  const login = who.stdout.trim();
  const owner = sameRepo(login, UPSTREAM.split('/')[0]);
  const repo = owner ? UPSTREAM : `${login}/kickflip`;
  let forked = false;
  if (!owner) {
    const seen = run('gh', ['repo', 'view', repo, '--json', 'isFork,parent']);
    if (seen.status === 0) {
      const { parent } = JSON.parse(seen.stdout);
      if (!parent || !sameRepo(`${parent.owner.login}/${parent.name}`, UPSTREAM)) throw new Error(`${repo} is on GitHub and isn't a fork of ${UPSTREAM}; rename it, then run ${AGAIN}`);
      log(`kept your fork ${repo}`);
    } else {
      const made = run('gh', ['repo', 'fork', UPSTREAM, '--clone=false']);
      if (made.status !== 0) throw new Error(`could not fork ${UPSTREAM}: ${made.error}`);
      forked = true;
      log(`forked ${UPSTREAM} to ${repo}`);
    }
  }
  const dir = repoPath(repo, base);
  if (fs.existsSync(path.join(dir, '.git'))) {
    const found = origin(dir, run);
    if (!found || !sameRepo(found, repo)) throw new Error(`${dir} is a clone of ${found ?? 'no GitHub repo'}, not ${repo}; move it aside, then run ${AGAIN}`);
    log(`kept the checkout ${dir}`);
  } else {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const cloned = run('gh', ['repo', 'clone', repo, dir]);
    if (cloned.status !== 0) throw new Error(`could not clone ${repo} to ${dir}: ${cloned.error}`);
    log(`cloned ${repo} to ${dir}`);
  }
  // gh repo clone names a fork's parent `upstream`; a checkout cloned some other way gets it here.
  if (!owner && run('git', ['-C', dir, 'remote', 'get-url', 'upstream']).status !== 0) {
    const added = run('git', ['-C', dir, 'remote', 'add', 'upstream', `https://github.com/${UPSTREAM}.git`]);
    if (added.status !== 0) throw new Error(`could not add the upstream remote to ${dir}: ${added.error}`);
  }
  return { login, repo, dir, forked };
}

// gh's login, or null while gh is missing or signed out.
export const ghLogin = (run = runIn) => {
  const who = run('gh', ['api', 'user', '--jq', '.login']);
  return who.status === 0 ? who.stdout.trim() : null;
};

// Asks until the typed answer is yes or no. → true for yes
async function yesOrNo(ask, question) {
  for (;;) {
    const answer = (await ask(`${question} (y/n) `)).toLowerCase();
    if (answer === 'y' || answer === 'yes') return true;
    if (answer === 'n' || answer === 'no') return false;
  }
}

// Which install `kickflip init` goes on with: 'fork' or 'base' for --fork or --base or a choice made now, or null for a plain
// init that records nothing (a choice already recorded, a dry run, no terminal to ask in, or a signed-out gh, which says so and installs base).
// ask(question) → the typed answer; undefined with no terminal.
export async function chooseInstall({ fork, base, recorded, dryRun, login, ask, log = console.log }) {
  if (fork) return 'fork';
  if (base) return 'base';
  if (recorded || dryRun) return null;
  if (!login) {
    log('gh is not signed in, so init installs the base npm package and records no choice; run gh auth login, then kickflip init to be asked');
    return null;
  }
  if (!ask) return null;
  return (await yesOrNo(ask, 'Clone and fork kickflip repo for personalization?')) ? 'fork' : 'base';
}

// root's real path when it is a fork's checkout, a clone at <login>/kickflip in the clone home, else null.
export function runningCheckout(root, base = reposDir()) {
  const at = realPath(root);
  const home = realPath(base);
  if (!at || !home) return null;
  const [login, name, ...deeper] = path.relative(home, at).split(path.sep);
  return login !== '..' && name === 'kickflip' && !deeper.length && fs.existsSync(path.join(at, '.git')) ? at : null;
}

// The boards working in dir: the route of an open or starting one, and of the one closed last. Each null with none.
function boardsIn(dir, manifest) {
  const at = realPath(dir) ?? dir;
  const here = (repo) => Boolean(repo) && (realPath(repo) ?? repo) === at;
  const open = Object.entries(manifest.sites || {}).find(([, s]) => isBoardSite(s) && here(copyOf(s)))?.[0]
    ?? Object.entries(manifest.starting || {}).find(([, s]) => here(s?.repo))?.[0];
  const closed = Object.entries(manifest.closed || {}).filter(([, e]) => isBoardSite(e?.site) && here(copyOf(e.site)))
    .sort(([, a], [, b]) => String(b.closed_at).localeCompare(String(a.closed_at)))[0]?.[0];
  return { open: open ?? null, closed: closed ?? null };
}

const reopenClosed = async (route) => (await import('../hub/close-board.mjs')).reopenBoard(route);

// The kickflip board on a fork's checkout at dir: an open one is kept, a closed one is reopened on a yes, and with
// none the checkout is joined. ask(question) → the typed answer; undefined with no terminal, where nothing is reopened.
export async function ensureForkBoard({ dir, run = runIn, node, manifest = readManifest, ask, reopen = reopenClosed, stdio = 'inherit', log = console.log }) {
  const { open, closed } = boardsIn(dir, manifest());
  if (open) return log(`${dir} is already the board /${open}`);
  if (closed) {
    if (!ask) return log(`the board /${closed} is closed; reopen it in Hub settings`);
    if (!(await yesOrNo(ask, 'Reopen closed kickflip board?'))) return log(`left the board /${closed} closed`);
    await reopen(closed);
    return log(`reopened the board /${closed}`);
  }
  const joined = run(node, [path.join(dir, 'bin', 'kickflip.mjs'), 'join', '--name', KICKFLIP_HUB], { cwd: dir, stdio });
  if (joined.status !== 0) throw new Error(`kickflip join in ${dir} failed; run it there with --name ${KICKFLIP_HUB} once the above is fixed`);
}

// prefix: the npm prefix of the running install (./install.mjs installPrefix), null when kickflip runs from a clone.
// record(): saves the fork choice once the checkout is linked, before init runs again from it, so that init doesn't ask.
// manifest, ask and reopen are ensureForkBoard's.
export async function initFork({ run = runIn, base = reposDir(), prefix, node, record, manifest, ask, reopen, log = console.log } = {}) {
  const { dir } = forkCheckout({ run, base, log });
  const linked = run('npm', ['link', ...(prefix ? ['--prefix', prefix] : [])], { cwd: dir });
  if (linked.status !== 0) throw new Error(`npm link in ${dir} failed: ${linked.error}`);
  log(`npm linked ${dir} over the global install`);
  await record();
  // init's own report says what it fixed and what is left; its exit 1 for a line still yours doesn't stop the join,
  // which refuses on its own while the hub isn't running.
  run(node, [path.join(dir, 'bin', 'kickflip.mjs'), 'init'], { stdio: 'inherit', env: { ...process.env, [BOARD_BY_CALLER]: '1' } });
  await ensureForkBoard({ dir, run, node, manifest, ask, reopen, log });
}

const PACKAGE = '@lovek4d/kickflip';

// init --base on a fork: the npm link comes off, the npm package goes on globally, and init --base runs from it (which
// records base). The checkout and its kickflip board stay.
export function switchToBase({ run = runIn, node, log = console.log } = {}) {
  const unlinked = run('npm', ['uninstall', '-g', PACKAGE]);
  if (unlinked.status !== 0) throw new Error(`could not remove the npm link: ${unlinked.error}; run kickflip init --base again`);
  const installed = run('npm', ['i', '-g', PACKAGE], { stdio: 'inherit' });
  if (installed.status !== 0) throw new Error(`npm i -g ${PACKAGE} failed: ${installed.error}; run kickflip init --base again`);
  log(`installed ${PACKAGE} globally over the fork's link; the checkout and its board stay`);
  const prefix = run('npm', ['prefix', '-g']).stdout.trim();
  const cli = path.join(prefix, 'lib', 'node_modules', PACKAGE, 'bin', 'kickflip.mjs');
  const ran = run(node, [cli, 'init', '--base'], { stdio: 'inherit' });
  if (ran.status !== 0) throw new Error(`init --base from the installed package exited ${ran.status}; see its report above`);
}

// uninstall on a fork: the npm link that init --fork made comes off; the checkout stays.
export function dropForkLink({ run = runIn, log = console.log } = {}) {
  const r = run('npm', ['uninstall', '-g', PACKAGE]);
  if (r.status !== 0) throw new Error(`could not remove the npm link: ${r.error}`);
  log(`removed the npm link of ${PACKAGE}`);
}

// Why the checkout in cwd can't cut a kickflip release, or null: its origin is a GitHub repo other than upstream,
// whose v* tags would clash with upstream's numbering.
export function releaseRefusal(cwd = process.cwd()) {
  const github = originRepo(cwd);
  return github && !sameRepo(github, UPSTREAM) ? `this checkout's origin is ${github}, a fork: only ${UPSTREAM} releases kickflip` : null;
}

// The GitHub repo (owner/name) the checkout in cwd's origin names, else null.
export const originRepo = (cwd = process.cwd()) => origin(cwd, runIn);
