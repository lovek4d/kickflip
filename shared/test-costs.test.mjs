// [Tests stay lean by counted ceilings](../docs/adr/2026-12-31-1610-tests-stay-lean-by-counted-ceilings.md)
// What makes a test slow or brittle, counted in each test file's source. A file holds no more of a kind than ALLOWED, or
// than its line in test-cost-ceilings.json, which may only fall; two branches' lines merge by their minimum.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const LIST = 'shared/test-cost-ceilings.json';
const SELF = 'shared/test-costs.test.mjs';

/** @type {Record<string, {counts: RegExp, allowed: number, instead: string}>} */
const KINDS = {
  repo: {
    counts: /['"]init['"],\s*['"]-(?:q|b|-quiet|-bare|-initial-branch)|\bgit init -/g, allowed: 1,
    instead: 'make a test repo once in the file and copy it (madeOnce, board/made-once.mjs)',
  },
  program: {
    counts: /\b(?:spawn|spawnSync|execFile|execFileSync|execFileAsync|fork)\(\s*(?:process\.execPath|['"]node['"])/g, allowed: 1,
    instead: 'call the function; start a program only when the program is the thing tested',
  },
  style: {
    counts: /\bread\w*\([^\n]*?\.css\b|\b(?:boardCss|desktopCss|outsideDesktopCss)\b(?!\s*[,}][^\n]*from )/g, allowed: 0,
    instead: 'test what the page does, not the value in its stylesheet',
  },
  screen: {
    counts: /Emulation\.setDeviceMetricsOverride/g, allowed: 0,
    instead: 'use setScreen (shared/test-helpers.mjs)',
  },
};

// → {'<kind> <file>': count} for each file's text, comments aside, where it holds any.
function costs(sources) {
  const found = {};
  for (const [file, text] of Object.entries(sources)) {
    const code = text.split('\n').filter((line) => !line.trimStart().startsWith('//')).join('\n');
    for (const [kind, { counts }] of Object.entries(KINDS)) {
      const n = code.match(counts)?.length ?? 0;
      if (n) found[`${kind} ${file}`] = n;
    }
  }
  return found;
}

// → a line for each count past its ceiling, and for each ceiling that no longer matches its file.
function faults(sources, ceilings) {
  const found = costs(sources);
  const allowed = (key) => KINDS[key.split(' ')[0]].allowed;
  return [
    ...Object.entries(found).flatMap(([key, n]) => {
      const most = ceilings[key] ?? allowed(key);
      return n > most ? [`${key}: ${n}, past its ${most}: ${KINDS[key.split(' ')[0]].instead}`] : [];
    }),
    ...Object.entries(ceilings).flatMap(([key, most]) => {
      const n = found[key] ?? 0;
      if (n <= allowed(key)) return [`${key}: delete its line in ${LIST}`];
      return n < most ? [`${key}: lower its line in ${LIST} to ${n}`] : [];
    }),
  ];
}

test('no test file makes more repos, starts more programs, reads more styles or sets more screens than its ceiling', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.test.mjs'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter((f) => f && f !== SELF && fs.existsSync(path.join(ROOT, f)));
  const sources = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));
  assert.deepEqual(faults(sources, JSON.parse(fs.readFileSync(path.join(ROOT, LIST), 'utf8'))), []);
});

test('each kind is counted, a comment and the init command are not, and a ceiling follows its file down', () => {
  const text = [
    "git(dir, 'init', '--quiet', '-b', 'main');",
    "execFileSync('git', ['init', '-q', dir]);",
    "// git('init', '-q')",
    "readFlags('init', ['--session', 'abc']); run('init', '--dry-run');",
    'spawnSync(process.execPath, [CLI]);',
    "execFileSync('node', [script]);",
    "import { boardCss } from './sheets';",
    "const css = fs.readFileSync(new URL('./public/some.css', import.meta.url), 'utf8');",
    'assert.match(boardCss, /x/);',
    "tab.cdp('Emulation.setDeviceMetricsOverride', {});",
  ].join('\n');
  const found = { 'repo a': 2, 'program a': 2, 'style a': 2, 'screen a': 1 };
  assert.deepEqual(costs({ a: text }), found);
  assert.deepEqual(faults({ a: text }, found), []);
  assert.deepEqual(faults({ a: text }, {}).map((line) => line.split(', past')[0]), ['repo a: 2', 'program a: 2', 'style a: 2', 'screen a: 1']);
  assert.deepEqual(faults({ a: text }, { ...found, 'repo a': 3 }), [`repo a: lower its line in ${LIST} to 2`]);
  assert.deepEqual(faults({ a: '' }, { 'style a': 2 }), [`style a: delete its line in ${LIST}`]);
});
