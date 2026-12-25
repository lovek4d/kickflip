// Shared by the tests of boards on a hub repo copy: a scratch home, an origin repo, its copy in the hub's repos folder or
// in the old place, and boards on that copy, made by hand as New board and earlier kickflips left them.
import { home } from './hub-fixture.mjs';
export { home };
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

fs.writeFileSync(path.join(home, '.gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n');
export const { readManifest, saveJSON } = await import('./boards.mjs');
export const { makeBase, newBase } = await import('./base-worktree.mjs');
export const { reposDir } = await import('../shared/repos.mjs');
const boardServer = fileURLToPath(new URL('../board/server.mjs', import.meta.url));

export const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
export const manifestFile = web('manifest.json');
export const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
export const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
export const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
export const commit = (dir, file, subject = `feat: ${file}`) => { write(path.join(dir, file), `${file}\n`); git(dir, 'add', '-A'); git(dir, 'commit', '--quiet', '-m', subject); return git(dir, 'rev-parse', 'HEAD'); };
export const branches = (dir) => git(dir, 'branch', '--format=%(refname:short)').split('\n').sort();

// A GitHub repo, acme/r<n>, whose link git reaches at a bare repo in the scratch home. A land's tests are the repo's own
// script, which passes.
let made = 0;
export function originRepo() {
  const name = `r${++made}`;
  const remote = `https://github.com/acme/${name}.git`;
  const bare = path.join(home, 'origins', `${name}.git`);
  const seed = path.join(home, 'seeds', name);
  fs.mkdirSync(seed, { recursive: true });
  git(seed, 'init', '--quiet', '-b', 'main');
  write(path.join(seed, '.kickflip', 'test'), '#!/bin/sh\necho ok\n');
  fs.chmodSync(path.join(seed, '.kickflip', 'test'), 0o755);
  commit(seed, 'first');
  git(home, 'clone', '--quiet', '--bare', seed, bare);
  git(home, 'config', '--global', `url.${bare}.insteadOf`, remote);
  git(seed, 'remote', 'add', 'origin', bare);
  // Commits file on main at origin, as someone else's push. → its sha
  const push = (file) => { git(seed, 'pull', '--quiet', 'origin', 'main'); const sha = commit(seed, file); git(seed, 'push', '--quiet', 'origin', 'main'); return sha; };
  return { remote, github: `acme/${name}`, bare, name, push, at: path.join(reposDir(), 'acme', name) };
}
// runRepo, with origin's link read as stored: git remote get-url answers the bare repo it is rewritten to.
export const runRepo = async (command, argv, options) => {
  const { runRepo: run } = await import('./repos.mjs');
  return argv.includes('get-url') ? run('git', [...argv.slice(0, 2), 'config', 'remote.origin.url']) : run(command, argv, options);
};

// The hub's copy of origin at dir, with session permissions of its own.
export function copyOfOrigin(origin, dir = origin.at) {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  git(home, 'clone', '--quiet', origin.remote, dir);
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '.claude\n');
  write(path.join(dir, '.claude', 'settings.local.json'), { permissions: { allow: ['Bash(npm test)'] } });
  return dir;
}

// A board at route working in copy, with one task, T1, in Todo with its Start; it lands its tasks on main itself. → its site
export function boardOn(route, origin, copy, more = {}) {
  const dir = web('sites', route);
  write(path.join(dir, 'board.json'), { title: route, slug: route, items: 'data/items.json', github_login: 'Me', auto_merge: true, prs: false });
  write(path.join(dir, 'data', 'items.json'), { items: [{ id: 'T1', title: 'feat: the task', lane: 'todo', go_ahead: { by: 'tap', at: '2026-12-18T09:00:00.000Z' } }] });
  const manifest = readManifest();
  const site = { dir, cmd: [process.execPath, boardServer, dir], port: 42000 + Object.keys(manifest.sites ?? {}).length, title: route, github: origin.github, branch: 'main', owner: { repo: copy }, ...more };
  manifest.sites = { ...manifest.sites, [route]: site };
  saveJSON(manifestFile, manifest);
  return site;
}
// The same, on a base worktree of its own, as New board makes one.
export async function baseBoardOn(route, origin, copy) {
  const { localSettings } = await import('./base-worktree.mjs');
  const base = await makeBase(newBase(route, copy), { ref: 'refs/remotes/origin/main', settings: localSettings(copy) });
  return boardOn(route, origin, copy, { base, owner: { repo: base.path } });
}
export const siteOf = (route) => readManifest().sites[route];

// Finishes the task as its builder does, with builder done in this process, then lands it as the board server's land
// pass does (board/land-pass.mjs), with land run. → {code, out: what they printed}, code the first that failed
export async function finishTask(route, worktree) {
  const { main } = await import('../board/bin/board.mjs');
  const { dir } = siteOf(route);
  // A rename keeps the slug its tasks' keys start with.
  const { slug } = read(path.join(dir, 'board.json'));
  write(path.join(dir, 'data', 'agents', 'T1.json'), { label: 'Builder', kind: 'build', started: '2026-12-18T12:00:00.000Z', worktree });
  const out = [];
  const { log, error } = console;
  console.log = console.error = (...parts) => out.push(parts.join(' '));
  const key = `${slug}/T1`;
  try {
    const code = await main(['--site', route, 'builder', 'done', key, '--summary', 'Built it.', '--calls', '0', '--text', 'Checked it.']) || await main(['--site', route, 'land', 'run', key]);
    return { code, out: out.join('\n') };
  } finally { Object.assign(console, { log, error }); }
}

// The board's task T1 in its own worktree with one commit, its builder's record open, or done.
export async function buildTask(route, { done = false } = {}) {
  const { boardWorktree } = await import('../board/worktree.mjs');
  const { dir } = siteOf(route);
  const tree = await boardWorktree(dir, 'T1');
  commit(tree.path, `${route}.txt`, 'feat: the task');
  const worktree = { path: tree.path, branch: tree.branch, repo: tree.repo };
  write(path.join(dir, 'data', 'agents', 'T1.json'), { label: 'Builder', kind: 'build', started: '2026-12-18T10:00:00.000Z', ...(done ? { done: '2026-12-18T11:00:00.000Z' } : {}), worktree });
  return worktree;
}
