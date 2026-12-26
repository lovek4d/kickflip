// The failures of a node --test TAP run (docs/adr/2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md).
import fs from 'node:fs';
import { CHROME_LOST } from '../shared/chrome.mjs';

const UNKEYED = ['location', 'duration_ms', 'stack'];
// The runner's failure types of a test that failed before its checks ran: its hook threw, or its parent's did. A
// failure that carries the file's exitCode is the file's own, thrown outside any test, so its tests never ran
// (docs/adr/2026-12-10-0511-a-land-excuses-only-a-main-failure-whose-test-reached-its-checks.md).
const SETUP_FAILURES = ['hookFailed', 'cancelledByParent'];
// The runner's failure types of a test that failed only since another did: a subtest of it, or its parent.
const FOLLOWING = ['subtestsFailed', 'cancelledByParent'];
// Each failing test of a TAP run in dir: {name, after its parents' ("parent > test"); text, the name, location and error excerpt a refusal shows; location; key,
// its name and diagnostic without the location, duration and stack, and dir read as ".", so the same failure in another
// checkout of the repo has the same key; setup, whether it failed before its checks ran;
// chromeLost, whether it failed as its Chrome was lost (CHROME_LOST, its error's code); follows, whether only since another test failed}.
export function tapFailures(tap, dir) {
  // The longer first, so a symlinked tmp's real path (/private/var/…) isn't half replaced through its link (/var/…).
  const here = [...new Set([dir, fs.realpathSync(dir)])].sort((a, b) => b.length - a.length);
  const lines = tap.split('\n');
  const parents = [];
  const failures = [];
  const scalar = (s) => s.startsWith("'") ? s.slice(1, -1).replaceAll("''", "'") : s.startsWith('"') ? JSON.parse(s) : s;
  for (let i = 0; i < lines.length; i++) {
    const subtest = /^(\s*)# Subtest: (.*)$/.exec(lines[i]);
    if (subtest) {
      const indent = subtest[1].length;
      while (parents.length && parents.at(-1).indent >= indent) parents.pop();
      parents.push({ indent, name: subtest[2] });
    }
    const failed = /^(\s*)not ok \d+ - (.*)$/.exec(lines[i]);
    if (!failed || / # (?:TODO|SKIP)\b/i.test(failed[2])) continue;
    const indent = failed[1].length;
    const name = [...parents.filter((p) => p.indent < indent).map((p) => p.name), failed[2]].join(' > ');
    const diagnostic = [];
    for (let j = i + 1; j < lines.length && lines[j].startsWith(' '.repeat(indent + 2)); j++) diagnostic.push(lines[j]);
    const field = (key) => diagnostic.find((line) => line.startsWith(`${' '.repeat(indent + 2)}${key}: `))?.slice(indent + key.length + 4);
    const location = field('location');
    const error = field('error');
    let excerpt = [];
    if (error && /^[|>]/.test(error)) {
      const start = diagnostic.findIndex((line) => line.startsWith(`${' '.repeat(indent + 2)}error: `)) + 1;
      for (let j = start; j < diagnostic.length && diagnostic[j].startsWith(' '.repeat(indent + 4)); j++) excerpt.push(diagnostic[j].slice(indent + 4));
    } else if (error) excerpt = scalar(error).split('\n');
    if (excerpt[0] === 'test failed') {
      const output = [];
      let j = i - 1;
      if (lines[j]?.startsWith('# Subtest: ')) j--;
      for (; j >= 0 && lines[j].startsWith('# ') && !lines[j].startsWith('# Subtest: '); j--) output.unshift(lines[j].slice(2));
      const start = output.findIndex((line) => /^\w*Error(?: \[[^\]]+\])?:/.test(line));
      if (start >= 0) excerpt = output.slice(start);
    }
    const kept = [];
    let dropping = false;
    for (const line of diagnostic) {
      const key = line.startsWith(' '.repeat(indent + 2)) && !line.startsWith(' '.repeat(indent + 3)) && /^\s*([\w-]+):/.exec(line)?.[1];
      if (key) dropping = UNKEYED.includes(key);
      else if (line.slice(indent + 2).startsWith('...') || line.slice(indent + 2).startsWith('---')) dropping = false;
      if (!dropping) kept.push(line.slice(indent + 2));
    }
    failures.push({
      name,
      chromeLost: scalar(field('code') ?? '') === CHROME_LOST,
      follows: FOLLOWING.includes(scalar(field('failureType') ?? '')),
      setup: SETUP_FAILURES.includes(scalar(field('failureType') ?? '')) || field('exitCode') !== undefined,
      text: `${name}\n  ${location ? scalar(location) : 'file not reported by test runner'}${excerpt.length ? '\n' + excerpt.slice(0, 3).map((line) => `  ${line}`).join('\n') : ''}`,
      location: location && scalar(location),
      key: here.reduce((k, d) => k.split(d).join('.'), [name, ...kept].join('\n')),
    });
  }
  return failures;
}
