// [Every wait on a command is listed, and the list only shrinks](../docs/adr/2026-12-26-1040-every-wait-on-a-command-is-listed-and-the-list-only-shrinks.md)
// [A server that would wait on a command throws](../docs/adr/2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md)
// This reads the source: a command that holds its process still is run through shared/waiting-command.mjs, or a helper
// over it, only by a file that runs in a process of its own (a lander, the CLI, a test run), where a wait holds up
// nobody. Each has its count in own-process-waiting-ceilings.json: lower it as its waits go, and delete its line at none.
// That the servers refuse a wait as they run is hub/servers-refuse-waits.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const MODULE = 'shared/waiting-command.mjs';
const OWN_PROCESS = 'shared/own-process-waiting-ceilings.json';

// The exports that wait on whatever their caller hands them. A use of one is a wait, as a use of the module is.
const WAITING = {
  [MODULE]: ['spawnAndWait', 'execFileAndWait'],
  'board/git.mjs': ['git'],
  'shared/gh.mjs': ['ghSync'],
  'shared/service.mjs': ['runCommand'],
};

const IMPORT = /^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?/gm;
const codeOf = (text) => text.replace(/\/\*\*\s[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

const byHand = (text) => /\b(spawnSync|execFileSync|execSync|Atomics\.wait)\b/.test(codeOf(text));

// How many times file's text calls a waiting export it imports, or hands one on.
function waitsIn(file, text) {
  const code = codeOf(text);
  const names = [...code.matchAll(IMPORT)].flatMap(([, imported, from]) => {
    const waiting = WAITING[path.posix.join(path.posix.dirname(file), from)] ?? [];
    return imported.split(',').map((one) => one.trim().split(/\s+as\s+/)).filter(([name]) => waiting.includes(name)).map((one) => one.at(-1));
  });
  const body = code.replace(IMPORT, '');
  return names.reduce((sum, name) => sum + body.match(new RegExp(`(?<![\\w.$'"\`/-])${name}\\(|[=(,:?]\\s*${name}\\s*(?=[,)};\\n])`, 'g'))?.length, 0) || 0;
}

const WAY_OUT = `run it without waiting (board/git.mjs gitAsync, shared/gh.mjs gh, or node's execFile), or, for a command that only ever runs in a process of its own such as a lander or the CLI, use ${MODULE} and count it in ${OWN_PROCESS}`;

// What is wrong with sources ({file: text}) against the list. → [sentence]
function faults(sources, list) {
  const files = Object.entries(sources).filter(([file]) => file !== MODULE);
  const counts = Object.fromEntries(files.map(([file, text]) => [file, waitsIn(file, text)]));
  const raw = files.filter(([, text]) => byHand(text)).map(([file]) => `${file} waits on a command by hand: ${WAY_OUT}`);
  const past = Object.entries(counts).flatMap(([file, count]) => {
    const ceiling = list[file] ?? 0;
    return count > ceiling ? [`${file} waits on a command in ${count} places, past its ${ceiling}: ${WAY_OUT}`] : [];
  });
  const stale = Object.keys(list).filter((file) => !counts[file]).map((file) => `${file} waits on no command now: delete its line in ${OWN_PROCESS}`);
  return [...raw, ...past, ...stale];
}

// Tests, benchmarks and their helpers wait as they like.
const FOR_TESTS = /\.(test|bench)\.[cm]?js$|fixture\.mjs$|^board\/(served-build|made-once)\.mjs$|^shared\/(fake-|test-helpers)/;
const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.mjs', '*.js', '*.cjs'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !FOR_TESTS.test(f) && fs.existsSync(path.join(ROOT, f)));

test('no file waits on a command in more places than its list says', () => {
  const sources = Object.fromEntries(tracked.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));
  assert.deepEqual(faults(sources, JSON.parse(fs.readFileSync(path.join(ROOT, OWN_PROCESS), 'utf8'))), []);
});

test('a new wait is refused, by hand, through the module or through a helper, naming the way out', () => {
  const refused = (file, text) => {
    const found = faults({ [file]: text }, {});
    assert.equal(found.length, 1, found.join('\n'));
    assert.ok(found[0].startsWith(`${file} waits on a command `) && found[0].endsWith(WAY_OUT), found[0]);
  };
  refused('hub/new.mjs', "import { spawnSync } from 'node:child_process';\n");
  refused('hub/new.mjs', "const { execSync } = require('node:child_process');\n");
  refused('hub/new.mjs', 'Atomics.wait(nap, 0, 0, 5);\n');
  refused('hub/new.mjs', "import { spawnAndWait } from '../shared/waiting-command.mjs';\nspawnAndWait('git', []);\n");
  refused('hub/new.mjs', "import { git } from '../board/git.mjs';\nconst head = git(dir, 'rev-parse', 'HEAD').out;\n");
  refused('hub/new.mjs', "import { git as run } from '../board/git.mjs';\nconst head = run(dir, 'rev-parse', 'HEAD').out;\n");
  refused('hub/new.mjs', "import { runCommand } from '../shared/service.mjs';\nexport function starts({ run = runCommand } = {}) {}\n");
});

test("a file past its count is refused, and one at or under it isn't", () => {
  const twice = { 'board/a.mjs': "import { git } from './git.mjs';\ngit(dir, 'add', '.');\ngit(dir, 'commit');\n" };
  assert.match(faults(twice, { 'board/a.mjs': 1 }).join('\n'), /^board\/a\.mjs waits on a command in 2 places, past its 1: /);
  for (const count of [2, 3]) assert.deepEqual(faults(twice, { 'board/a.mjs': count }), []);
});

test('the list names only files that still wait', () => {
  const quiet = { 'board/a.mjs': "import { gitAsync } from './git.mjs';\n// once git(dir), 'git'\nawait gitAsync(dir, 'status');\n" };
  assert.deepEqual(faults(quiet, {}), []);
  assert.deepEqual(faults(quiet, { 'board/a.mjs': 1 }), [`board/a.mjs waits on no command now: delete its line in ${OWN_PROCESS}`]);
});

test("the list merges by each file's minimum, as the size ceilings do", () => {
  assert.equal(execFileSync('git', ['check-attr', 'merge', '--', OWN_PROCESS], { cwd: ROOT, encoding: 'utf8' }).trim(), `${OWN_PROCESS}: merge: ceilings`);
});
