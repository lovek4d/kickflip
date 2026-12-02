import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// docs/adr/2026-11-13-2130-the-main-suite-holds-no-new-timer-waits.md
// The main suite waits on state, never on time: a test file may hold no more timer waits than TIMED lists for it,
// and a file TIMED doesn't list holds none. A timer wait is a line, outside a // comment, that:
// - sleeps (setTimeout, sleep or delay called),
// - polls against a wall-clock ceiling (until called),
// - measures elapsed time (Date.now() less a variable, performance.now, process.hrtime),
// - sets a deadline (Date.now() plus something, but not a timestamp made with new Date), or
// - sets a time limit (a timeout or *Timeout key, a number; a limit, *Limit or *Ms key, 100 or more; AbortSignal.timeout).
// docs/test-determinism-audit.md lists each one and the seam that replaces it; a fix task that removes some lowers its
// file's count here, and timing checks move to the perf bench, outside the main suite.
// docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md
const WAIT = /\b(?:setTimeout|sleep|delay|until)\s*\(|\bDate\.now\(\)\s*-\s*[A-Za-z_$]|(?<!new Date\()\bDate\.now\(\)\s*\+|\bperformance\.now\(|\bprocess\.hrtime\b|\bAbortSignal\.timeout\(|\b\w*(?:[tT]imeout(?:Ms)?\s*:\s*\d|(?:[lL]imit|Ms)\s*:\s*\d[\d_]{2,})/g;

const timerWaits = (source) => source.split('\n').reduce((n, line) =>
  (line.trimStart().startsWith('//') ? n : n + (line.match(WAIT)?.length ?? 0)), 0);

const TIMED = {
  '.kickflip/build.test.mjs': 1,
  'bin/wait-events.test.mjs': 4,
  'board/agents.test.mjs': 2,
  'board/board-builder-done.test.mjs': 2,
  'board/board-builder.test.mjs': 1,
  'board/board-land.test.mjs': 1,
  'board/board-threads.test.mjs': 1,
  'board/domain.test.mjs': 2,
  'board/headless.test.mjs': 1,
  'board/land-queue.test.mjs': 11,
  'board/orchestrator-stops.test.mjs': 1,
  'board/prototype-phone.test.mjs': 2,
  'board/prototype-switcher.test.mjs': 1,
  'board/repo-tests.test.mjs': 1,
  'board/server-stale.test.mjs': 1,
  'board/server.test.mjs': 1,
  'board/suite-run.test.mjs': 9,
  'board/test-cut-off.test.mjs': 2,
  'board/ui.test.mjs': 2,
  'board/view.test.mjs': 1,
  'hub/boards.test.mjs': 2,
  'hub/close-board.test.mjs': 1,
  'hub/locks.test.mjs': 1,
  'hub/new-board.test.mjs': 5,
  'hub/presence.test.mjs': 4,
  'hub/readiness.test.mjs': 1,
  'hub/repos.test.mjs': 1,
  'hub/restart-board.test.mjs': 2,
  'hub/restart-port.test.mjs': 1,
  'hub/sessions.test.mjs': 1,
  'hub/sign-in.test.mjs': 1,
  'hub/try.test.mjs': 1,
  'hub/views.test.mjs': 1,
  'shared/chrome.test.mjs': 1,
  'shared/owner-sign-in.test.mjs': 2,
  'shared/test-helpers.test.mjs': 5,
};

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const self = path.relative(root, fileURLToPath(import.meta.url));

test('a timer wait counts once per call, elapsed-time read, deadline or time limit, and not in a comment, as a fixed timestamp or as a count', () => {
  assert.equal(timerWaits([
    "await setTimeout(50);",
    "await until(() => seen, 'seen');",
    "assert.ok(Date.now() - started < 1000);",
    "execFileSync('git', [], { timeout: 5000 });",
    "await fetch(url, { signal: AbortSignal.timeout(5000) });",
    "await nodeTests(dir, { limit: 8000, fileLimit: 60_000 });",
    "await runScript({ body, timeoutMs: 300 });",
    "await started({ waitMs: 2000 });",
    "env.ENDS = String(Date.now() + 10000);",
    "// await setTimeout(50) in a comment",
    "const hourAgo = Date.now() - 3600_000;",
    "const reset = new Date(Date.now() + 3600_000).toISOString();",
    "await restart({ limit: 5 });",
    "const until2 = 1; seenUntil(x);",
  ].join('\n')), 10);
});

test('no main-suite test file holds more timer waits than its count, and each count is what its file holds', () => {
  const files = execFileSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', '*.test.mjs'], { encoding: 'utf8' })
    .split('\n').filter((f) => f && f !== self && !/(^|\/)(\.repos|node_modules)\//.test(f) && fs.existsSync(path.join(root, f)));
  const over = [];
  const stale = [];
  for (const file of files) {
    const held = timerWaits(fs.readFileSync(path.join(root, file), 'utf8'));
    const allowed = TIMED[file] ?? 0;
    if (held > allowed) over.push(`${file}: ${held} timer waits, ${allowed} allowed`);
    else if (held < allowed) stale.push(`${file}: lower its count to ${held}`);
  }
  for (const file of Object.keys(TIMED)) if (!files.includes(file)) stale.push(`${file}: gone, drop its count`);
  assert.deepEqual(over, [], 'a test waits on state through a seam, not on time; a timing check belongs in the perf bench (docs/test-determinism-audit.md)');
  assert.deepEqual(stale, [], `TIMED in ${self} counts more timer waits than these files hold`);
});
