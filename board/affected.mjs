// The tests a change affects: the test files of a repo whose computed set reaches a file the change touches
// (docs/adr/2026-11-12-2104-lands-and-builders-run-only-the-tests-a-change-affects.md).
import fs from 'node:fs';
import path from 'node:path';
import { git as run } from './git.mjs';

// A change to one of these runs the full suite: what installs the code, what runs it in CI, and the selector itself.
const FULL = ['package.json', 'package-lock.json', '.github/', 'board/affected.mjs', 'board/test-map.json'];
const MODULE = /\.(mjs|js)$/;
const IMPORT = /\b(?:from|import)\s*\(?\s*(['"])(\.{1,2}\/[^'"\n]+)\1/g;
const MAP = 'board/test-map.json';

function git(dir, ...args) {
  const r = run(dir, ...args);
  if (!r.ok) throw new Error(`git ${args.join(' ')} failed in ${dir}: ${r.err}`);
  return r.out.split('\n').filter(Boolean);
}

const STRING = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;

// The repo files a module names in its quoted strings: each string, and each run of strings separated only by commas
// (path.join(root, 'hub', 'hub.mjs')) joined with slashes, from any string of the run to its end, resolved from
// the module's folder and from the repo root. An import specifier is a quoted string, so imports are among them. A
// string written as ./ or ../ and a name, that names a folder, names every file in it; a template string counts up to
// its first ${}, so `./public/${file}` names the files in public.
export function literalPaths(file, source, files) {
  const found = new Set();
  const here = path.posix.dirname(file);
  const add = (candidate) => {
    if (!candidate || candidate.length > 200 || candidate.startsWith('/') || /^[a-z]+:/i.test(candidate)) return;
    for (const from of [here, '.']) {
      const at = path.posix.normalize(path.posix.join(from, candidate)).replace(/\/$/, '');
      if (files.has(at)) found.add(at);
      else if (/^\.\.?\/(\.\.\/)*[^./]/.test(candidate) && !at.startsWith('..')) {
        for (const f of files) if (f.startsWith(`${at}/`)) found.add(f);
      }
    }
  };
  let run = [];
  let end = 0;
  const close = () => { for (let i = 0; i < run.length; i++) { add(run[i]); add(run.slice(i).join('/')); } };
  for (const m of source.matchAll(STRING)) {
    if (!/^\s*,\s*$/.test(source.slice(end, m.index))) { close(); run = []; }
    run.push(m[1] ?? m[2] ?? m[3].split('${')[0]);
    end = m.index + m[0].length;
  }
  close();
  return found;
}

// The repo's board/test-map.json: {checks: tests that scan the whole repo, which every run includes and a land runs
// first, core: other tests every run includes, full: files whose change runs the full suite, browser: the name a test
// imports to know whether to run its browser tests, paths: {module: files it builds the path of at runtime, a name ending
// in / meaning every file in that folder}}.
function testMap(dir) {
  const file = path.join(dir, MAP);
  const map = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  return { checks: map.checks ?? [], core: map.core ?? [], full: map.full ?? [], browser: map.browser ?? null, paths: map.paths ?? {} };
}

// The repo's whole-repo checks (testMap), repo-relative.
export const checkTests = (dir) => testMap(dir).checks;

// [A land leaves the browser tests it didn't edit to the nightly](../docs/adr/2026-12-25-2330-a-land-leaves-the-browser-tests-it-didnt-edit-to-the-nightly.md)
// The files among tests that hold browser tests: those importing the map's browser name. A run with
// KICKFLIP_BROWSER_TESTS=off skips these tests of a file and runs its others.
export function browserTests(dir, tests) {
  const { browser } = testMap(dir);
  if (!browser) return [];
  const imports = new RegExp(`\\bimport\\s*\\{[^}]*\\b${browser}\\b[^}]*\\}\\s*from\\b`);
  return tests.filter((test) => imports.test(fs.readFileSync(path.join(dir, test), 'utf8')));
}

// The repo's files, tracked or untracked and not ignored, outside other repos' clones (.repos) and installed packages.
const repoFiles = (dir) => new Set(git(dir, 'ls-files', '--cached', '--others', '--exclude-standard')
  .filter((f) => !/(^|\/)(\.repos|node_modules)\//.test(f) && fs.existsSync(path.join(dir, f))));

// The repo files a module imports by a relative specifier, statically or with import().
function importPaths(file, source, files) {
  const here = path.posix.dirname(file);
  return new Set([...source.matchAll(IMPORT)].map((m) => path.posix.join(here, m[2])).filter((f) => files.has(f)));
}

// Each test file of the repo at dir → the set of repo files it reaches: itself and, from each file reached, the paths a
// test or a page names (literalPaths), the files a module imports, and the files the map adds for it. A module's other
// quoted paths aren't followed: code that stores or serves a path doesn't run it.
export function testDependencies(dir, files = repoFiles(dir), map = testMap(dir)) {
  const edges = new Map();
  const named = (file) => {
    if (!edges.has(file)) {
      const read = () => fs.readFileSync(path.join(dir, file), 'utf8');
      const out = file.endsWith('.test.mjs') || file.endsWith('.html') ? literalPaths(file, read(), files)
        : MODULE.test(file) ? importPaths(file, read(), files) : new Set();
      for (const entry of map.paths[file] ?? []) {
        for (const f of files) if (entry.endsWith('/') ? f.startsWith(entry) : f === entry) out.add(f);
      }
      edges.set(file, out);
    }
    return edges.get(file);
  };
  const deps = new Map();
  for (const test of [...files].filter((f) => f.endsWith('.test.mjs')).sort()) {
    const seen = new Set([test]);
    const todo = [test];
    while (todo.length) for (const next of named(todo.pop())) if (!seen.has(next)) { seen.add(next); todo.push(next); }
    deps.set(test, seen);
  }
  return deps;
}

// docs/adr/2026-12-01-2334-a-land-runs-its-tests-one-at-a-time-and-reaches-fewer-tests.md
// The test files to run for the change in the worktree at dir since its merge base with base: its commits, its
// uncommitted edits and its untracked files. → {files, full}, the files repo-relative and sorted; full is null, or why
// every test file runs: a change to a FULL file or one of the map's full files, a deleted or renamed file other than
// markdown, or a changed file no test reaches. A markdown file no test reaches, changed, renamed or deleted, needs none. The map's
// core tests are always among the files. A test in a nested package whose dependencies aren't installed
// (uninstalledPackages) is left out of files and touched, and skipped names each such package a test of the run was in.
export function affectedTests(dir, base) {
  const [since] = git(dir, 'merge-base', base, 'HEAD');
  const files = repoFiles(dir);
  const map = testMap(dir);
  const changed = [];
  const gone = [];
  let lost = null;
  let broad = null;
  for (const line of git(dir, 'diff', '--name-status', '-M', since)) {
    const [status, file, to] = line.split('\t');
    if (status !== 'D' && !status.startsWith('R')) changed.push(file);
    else if (file.endsWith('.md')) { gone.push(file); if (to) changed.push(to); }
    else lost ??= `${file} was ${status === 'D' ? 'deleted' : 'renamed'}`;
  }
  // A markdown file is read, never imported, so a test still naming one that went reaches it by its old path.
  for (const file of gone) files.add(file);
  const deps = testDependencies(dir, files, map);
  const all = [...deps.keys()];
  const uninstalled = uninstalledPackages(dir, files, all);
  // The answer for the tests chosen: those that can run, and the packages of those that can't.
  const can = (test) => !uninstalled.has(test);
  const answer = (full, chosen, touched) => ({
    files: chosen.filter(can), full, touched: touched.filter(can),
    skipped: [...new Set(chosen.map((test) => uninstalled.get(test)).filter(Boolean))].sort(),
  });
  if (lost) return answer(lost, all, all);
  changed.push(...gone);
  changed.push(...git(dir, 'ls-files', '--others', '--exclude-standard'));
  const run = new Set([...map.checks, ...map.core]);
  const touched = new Set();
  for (const file of [...new Set(changed)].sort()) {
    const reached = all.filter((test) => deps.get(test).has(file));
    for (const test of reached) touched.add(test);
    if ([...FULL, ...map.full].some((f) => (f.endsWith('/') ? file.startsWith(f) : file === f))) broad ??= `${file} changed`;
    else if (!reached.length && !file.endsWith('.md')) broad ??= `${file} reaches no test`;
    for (const test of reached) run.add(test);
  }
  // A broad change runs every file, but only the files it reaches are ones it touched.
  return answer(broad, broad ? all : [...run].sort(), [...touched].sort());
}

// [A land skips a nested package's tests when its dependencies aren't installed](../docs/adr/2026-12-10-0915-a-land-skips-a-nested-packages-tests-when-its-dependencies-arent-installed.md)
// Each of tests in a nested package whose dependencies the worktree at dir lacks → that package's folder. A test's
// package is the nearest folder above it, below the root, with a package.json among files.
function uninstalledPackages(dir, files, tests) {
  const lacking = new Map();
  const lacks = (pkg) => {
    if (!lacking.has(pkg)) lacking.set(pkg, lacksDependencies(dir, pkg));
    return lacking.get(pkg);
  };
  const found = new Map();
  for (const test of tests) {
    let pkg = path.posix.dirname(test);
    while (pkg !== '.' && !files.has(`${pkg}/package.json`)) pkg = path.posix.dirname(pkg);
    if (pkg !== '.' && lacks(pkg)) found.set(test, pkg);
  }
  return found;
}

// Whether the package in folder pkg of the worktree at dir lacks its dependencies: one its package.json declares is in
// no node_modules from its folder up to the root's, where Node would look.
export function lacksDependencies(dir, pkg) {
  const { dependencies = {}, devDependencies = {} } = JSON.parse(fs.readFileSync(path.join(dir, pkg, 'package.json'), 'utf8'));
  const folders = [];
  for (let at = pkg; at !== '.'; at = path.posix.dirname(at)) folders.push(at);
  folders.push('.');
  const found = (name) => folders.some((at) => fs.existsSync(path.join(dir, at, 'node_modules', name)));
  return !Object.keys({ ...dependencies, ...devDependencies }).every(found);
}

// docs/adr/2026-12-01-2240-a-page-change-waits-for-its-final-visual-before-it-lands.md
// The page's files: the board's and hub's pages under board/public, and the colours they share.
const PAGE = ['board/public/', 'shared/colors.css'];

// The page files the change in the worktree at dir touches since its merge base with base: its commits, its uncommitted
// edits and its untracked files. → repo-relative and sorted.
export function pageFiles(dir, base) {
  const [since] = git(dir, 'merge-base', base, 'HEAD');
  const changed = [...git(dir, 'diff', '--name-only', since), ...git(dir, 'ls-files', '--others', '--exclude-standard')];
  return [...new Set(changed)].filter((f) => PAGE.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p))).sort();
}

// docs/adr/2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md
// A builder's own tests: the test files the change in the worktree at dir adds or edits since its merge base with base,
// committed, uncommitted or untracked, and still there. → repo-relative and sorted.
export function ownTests(dir, base) {
  const [since] = git(dir, 'merge-base', base, 'HEAD');
  const changed = [...git(dir, 'diff', '--name-only', since), ...git(dir, 'ls-files', '--others', '--exclude-standard')];
  return [...new Set(changed)].filter((f) => f.endsWith('.test.mjs') && fs.existsSync(path.join(dir, f))).sort();
}
