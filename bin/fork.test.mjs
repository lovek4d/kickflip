import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';
import { chooseInstall, ghLogin, forkCheckout, initFork, switchToBase, dropForkLink, releaseRefusal, UPSTREAM, KICKFLIP_HUB } from './fork.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

// A scratch home with a bare repo standing in for every GitHub repo, and a run that answers gh as login, holding
// repos: {<owner/name>: {parent}} (parent null for a repo that isn't a fork). gh repo clone clones the bare repo
// and sets origin to the repo's GitHub address, as gh does; git runs for real; npm and node are recorded.
function world(login, repos = {}) {
  const home = fs.realpathSync(tempDir('kickflip-fork-'));
  const bare = path.join(home, 'kickflip.git');
  const seed = path.join(home, 'seed');
  git(home, 'init', '--quiet', '-b', 'main', seed);
  fs.writeFileSync(path.join(seed, 'README.md'), 'kickflip\n');
  git(seed, 'add', '-A');
  git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'first');
  git(home, 'clone', '--quiet', '--bare', seed, bare);
  const calls = [];
  const run = (command, argv, options = {}) => {
    calls.push({ command, argv, ...(options.cwd ? { cwd: options.cwd } : {}) });
    if (command === 'gh') {
      const [verb, sub, repo] = argv;
      if (verb === 'api' && sub === 'user') return { status: 0, stdout: `${login}\n`, error: '' };
      if (verb === 'repo' && sub === 'view') {
        if (!Object.hasOwn(repos, repo)) return { status: 1, stdout: '', error: `GraphQL: Could not resolve to a Repository with the name '${repo}'.` };
        const parent = repos[repo].parent && { name: repos[repo].parent.split('/')[1], owner: { login: repos[repo].parent.split('/')[0] } };
        return { status: 0, stdout: JSON.stringify({ isFork: Boolean(parent), parent }), error: '' };
      }
      if (verb === 'repo' && sub === 'fork') { repos[`${login}/kickflip`] = { parent: UPSTREAM }; return { status: 0, stdout: '', error: '' }; }
      if (verb === 'repo' && sub === 'clone') {
        const dest = argv[3];
        git(home, 'clone', '--quiet', bare, dest);
        git(dest, 'remote', 'set-url', 'origin', `https://github.com/${repo}.git`);
        return { status: 0, stdout: '', error: '' };
      }
      throw new Error(`unexpected gh ${argv.join(' ')}`);
    }
    if (command === 'git') {
      const r = spawnSync('git', argv, { encoding: 'utf8', cwd: options.cwd });
      return { status: r.status, stdout: r.stdout, error: r.stderr.trim() };
    }
    return { status: 0, stdout: '', error: '' };
  };
  const base = path.join(home, '.claude', 'kickflip', 'repos');
  const gh = () => calls.filter((c) => c.command === 'gh').map((c) => c.argv.slice(0, 2).join(' '));
  return { home, base, run, calls, gh, log: () => {} };
}

test('a login with no fork gets one, cloned to repos/<login>/kickflip with an upstream remote on lovek4d/kickflip', () => {
  const w = world('Alice');
  const { repo, dir, forked } = forkCheckout(w);
  assert.equal(repo, 'Alice/kickflip');
  assert.equal(forked, true);
  assert.equal(dir, path.join(w.base, 'alice', 'kickflip'));
  assert.deepEqual(w.gh(), ['api user', 'repo view', 'repo fork', 'repo clone']);
  assert.deepEqual(w.calls.find((c) => c.argv[1] === 'fork').argv, ['repo', 'fork', UPSTREAM, '--clone=false']);
  assert.equal(git(dir, 'remote', 'get-url', 'origin'), 'https://github.com/Alice/kickflip.git');
  assert.equal(git(dir, 'remote', 'get-url', 'upstream'), `https://github.com/${UPSTREAM}.git`);
});

test('a login that already forked kickflip keeps its fork, and a second run keeps its checkout', () => {
  const w = world('bob', { 'bob/kickflip': { parent: UPSTREAM } });
  const first = forkCheckout(w);
  assert.equal(first.forked, false);
  assert.deepEqual(w.gh(), ['api user', 'repo view', 'repo clone']);
  fs.writeFileSync(path.join(first.dir, 'mine.txt'), 'kept');
  w.calls.length = 0;
  const again = forkCheckout(w);
  assert.equal(again.dir, first.dir);
  assert.deepEqual(w.gh(), ['api user', 'repo view'], 'the checkout is there, so nothing is cloned again');
  assert.equal(fs.readFileSync(path.join(first.dir, 'mine.txt'), 'utf8'), 'kept');
  assert.equal(git(first.dir, 'remote', 'get-url', 'upstream'), `https://github.com/${UPSTREAM}.git`);
});

test("upstream's owner clones upstream itself, with no fork and no upstream remote", () => {
  const w = world('lovek4d');
  const { repo, dir, forked } = forkCheckout(w);
  assert.deepEqual([repo, forked], [UPSTREAM, false]);
  assert.equal(dir, path.join(w.base, 'lovek4d', 'kickflip'));
  assert.deepEqual(w.gh(), ['api user', 'repo clone']);
  assert.equal(spawnSync('git', ['-C', dir, 'remote', 'get-url', 'upstream']).status, 2, 'no upstream remote');
});

test("a <login>/kickflip that isn't a fork of kickflip, a checkout cloned from elsewhere and a signed-out gh are refused", () => {
  const notFork = world('carol', { 'carol/kickflip': { parent: null } });
  assert.throws(() => forkCheckout(notFork), { message: `carol/kickflip is on GitHub and isn't a fork of ${UPSTREAM}; rename it, then run kickflip init --fork again` });
  assert.deepEqual(notFork.gh(), ['api user', 'repo view']);

  const elsewhere = world('dan', { 'dan/kickflip': { parent: UPSTREAM } });
  const dir = path.join(elsewhere.base, 'dan', 'kickflip');
  git(elsewhere.home, 'init', '--quiet', '-b', 'main', dir);
  git(dir, 'remote', 'add', 'origin', 'https://github.com/dan/other.git');
  assert.throws(() => forkCheckout(elsewhere), { message: `${dir} is a clone of dan/other, not dan/kickflip; move it aside, then run kickflip init --fork again` });

  const signedOut = world('x');
  const run = (command, argv, options) => (command === 'gh' ? { status: 1, stdout: '', error: 'not logged in' } : signedOut.run(command, argv, options));
  assert.throws(() => forkCheckout({ ...signedOut, run }), { message: 'kickflip init --fork needs gh signed in: not logged in; run gh auth login, then kickflip init --fork again' });
});

test('init --fork npm links the checkout over the global install, runs init from it, then joins it as Kickflip Hub', () => {
  const w = world('erin', { 'erin/kickflip': { parent: UPSTREAM } });
  const prefix = path.join(w.home, 'prefix');
  initFork({ ...w, prefix, node: '/usr/bin/node', boardOn: () => null, record: () => w.calls.push({ command: 'record' }) });
  assert.ok(w.calls.findIndex((c) => c.command === 'record') > w.calls.findIndex((c) => c.command === 'npm') && w.calls.findIndex((c) => c.command === 'record') < w.calls.findIndex((c) => c.command === '/usr/bin/node'), 'recorded after the link, before init runs again');
  w.calls.splice(w.calls.findIndex((c) => c.command === 'record'), 1);
  const dir = path.join(w.base, 'erin', 'kickflip');
  const cli = path.join(dir, 'bin', 'kickflip.mjs');
  assert.deepEqual(w.calls.filter((c) => c.command !== 'gh' && c.command !== 'git'), [
    { command: 'npm', argv: ['link', '--prefix', prefix], cwd: dir },
    { command: '/usr/bin/node', argv: [cli, 'init'] },
    { command: '/usr/bin/node', argv: [cli, 'join', '--name', KICKFLIP_HUB], cwd: dir },
  ]);
  assert.equal(KICKFLIP_HUB, 'Kickflip Hub');

  w.calls.length = 0;
  const lines = [];
  initFork({ ...w, prefix: null, node: '/usr/bin/node', boardOn: () => 'kickflip-hub', record: () => {}, log: (l) => lines.push(l) });
  assert.deepEqual(w.calls.filter((c) => c.command !== 'gh' && c.command !== 'git').map((c) => c.argv), [['link'], [cli, 'init']], 'a clone has no prefix, and a joined checkout is not joined again');
  assert.equal(lines.at(-1), `${dir} is already the board /kickflip-hub`);
});

test('init --fork stops when npm link fails, before init or join run', () => {
  const w = world('fay', { 'fay/kickflip': { parent: UPSTREAM } });
  const run = (command, argv, options) => (command === 'npm' ? { status: 1, stdout: '', error: 'EACCES' } : w.run(command, argv, options));
  assert.throws(() => initFork({ ...w, run, prefix: null, node: 'node', boardOn: () => null, record: () => {} }), { message: `npm link in ${path.join(w.base, 'fay', 'kickflip')} failed: EACCES` });
  assert.equal(w.calls.some((c) => c.command === 'node'), false);
});

test("a release is refused from a checkout whose origin is a fork of kickflip on GitHub, and allowed from upstream's", () => {
  const dir = tempDir('kickflip-release-origin-');
  git(dir, 'init', '--quiet', '-b', 'main');
  assert.equal(releaseRefusal(dir), null, 'no origin');
  git(dir, 'remote', 'add', 'origin', 'git@github.com:LoveK4d/kickflip.git');
  assert.equal(releaseRefusal(dir), null);
  git(dir, 'remote', 'set-url', 'origin', 'https://github.com/someone/kickflip.git');
  assert.equal(releaseRefusal(dir), `this checkout's origin is someone/kickflip, a fork: only ${UPSTREAM} releases kickflip`);
});

test('init takes --fork or --base as given, asks only when nothing is recorded, and takes base while gh is signed out', async () => {
  const quiet = { log: () => {} };
  const asked = [];
  const answers = (...typed) => async (q) => { asked.push(q); return typed.shift(); };
  assert.equal(await chooseInstall({ fork: true, recorded: 'base', ...quiet }), 'fork');
  assert.equal(await chooseInstall({ base: true, login: null, ...quiet }), 'base');
  assert.equal(await chooseInstall({ recorded: 'fork', login: 'erin', ask: answers('base'), ...quiet }), null, 'a recorded choice is not asked again');
  assert.equal(await chooseInstall({ dryRun: true, login: 'erin', ask: answers('base'), ...quiet }), null);
  assert.equal(await chooseInstall({ login: 'erin', ...quiet }), null, 'no terminal and no flag: a plain init');
  assert.deepEqual(asked, []);
  assert.equal(await chooseInstall({ login: 'erin', ask: answers('maybe', 'Fork'), ...quiet }), 'fork', 'asks again until fork or base');
  assert.equal(asked.length, 2);
  assert.match(asked[0], /erin/);
  const lines = [];
  assert.equal(await chooseInstall({ login: null, ask: answers('fork'), log: (l) => lines.push(l) }), null, 'signed-out gh installs base without recording a choice');
  assert.equal(asked.length, 2, 'signed-out gh asks nothing');
  assert.match(lines[0], /gh is not signed in, so init installs the base npm package and records no choice/);
});

test('ghLogin is the login gh answers, or null while gh fails', () => {
  assert.equal(ghLogin(() => ({ status: 0, stdout: 'erin\n', error: '' })), 'erin');
  assert.equal(ghLogin(() => ({ status: 1, stdout: '', error: 'not logged in' })), null);
});

test('init --base on a fork unlinks it, installs the npm package globally and runs init --base from it, leaving the checkout', () => {
  const w = world('gus', { 'gus/kickflip': { parent: UPSTREAM } });
  const dir = forkCheckout(w).dir;
  w.calls.length = 0;
  const run = (command, argv, options) => {
    if (command === 'npm' && argv[0] === 'prefix') { w.calls.push({ command, argv }); return { status: 0, stdout: '/opt/np\n', error: '' }; }
    return w.run(command, argv, options);
  };
  switchToBase({ run, node: '/usr/bin/node', log: () => {} });
  assert.deepEqual(w.calls, [
    { command: 'npm', argv: ['uninstall', '-g', '@lovek4d/kickflip'] },
    { command: 'npm', argv: ['i', '-g', '@lovek4d/kickflip'] },
    { command: 'npm', argv: ['prefix', '-g'] },
    { command: '/usr/bin/node', argv: ['/opt/np/lib/node_modules/@lovek4d/kickflip/bin/kickflip.mjs', 'init', '--base'] },
  ]);
  assert.ok(fs.existsSync(path.join(dir, '.git')), 'the checkout stays');
});

test('init --base stops when the npm install fails, before init runs', () => {
  const calls = [];
  const run = (command, argv) => { calls.push(argv[0]); return command === 'npm' && argv[0] === 'i' ? { status: 1, stdout: '', error: 'ENOTFOUND' } : { status: 0, stdout: '', error: '' }; };
  assert.throws(() => switchToBase({ run, node: 'node', log: () => {} }), { message: 'npm i -g @lovek4d/kickflip failed: ENOTFOUND; run kickflip init --base again' });
  assert.deepEqual(calls, ['uninstall', 'i']);
});

test("uninstall on a fork removes the npm link, and a failure says so", () => {
  const calls = [];
  dropForkLink({ run: (command, argv) => { calls.push([command, ...argv]); return { status: 0, stdout: '', error: '' }; }, log: () => {} });
  assert.deepEqual(calls, [['npm', 'uninstall', '-g', '@lovek4d/kickflip']]);
  assert.throws(() => dropForkLink({ run: () => ({ status: 1, stdout: '', error: 'EACCES' }), log: () => {} }), { message: "could not remove the npm link: EACCES" });
});
