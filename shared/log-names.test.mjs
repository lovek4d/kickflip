// The hub's daily sweep (hub/leftovers.mjs) deletes only the logs whose names it knows, so a run's log in
// ~/.claude/kickflip/logs is named by logName (run-log.mjs). This reads the source: it refuses a log name made by hand in
// any file that names that folder, but those listed below
// ([A run's log is named by logName, and a test refuses one made by hand](../docs/adr/2026-12-30-1652-a-runs-log-is-named-by-logname.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

// Each name made by hand, by the file that makes it, as the text its line holds.
const BY_HAND = {
  // logName itself.
  'shared/run-log.mjs': ['export const logName ='],
  // The hub's own log, which the sweep trims.
  'hub/leftovers.mjs': ["'hub.log'"],
  // A board server's log, which the sweep trims, and its pid, in the run folder; an update's log, which the sweep's
  // UPDATE_LOG takes.
  'hub/hub.mjs': ["route + '.log'", "route + '.pid'", '`kickflip-update-'],
  'bin/kickflip-commands.mjs': ["route + '.log'"],
  // A script run's log and pid, which the sweep's SCRIPT_LOG takes.
  'board/scripts.mjs': ['`script-${id}.log`', '`script-${id}.pid`'],
  // A failed test run's output, which the sweep's LAND_LOG takes.
  'board/test-runs.mjs': ['`land-${randomUUID()}.${extension}`'],
  // A lander's stderr, beside its log and named from it.
  'board/lander.mjs': ["'.err.log'"],
};

// A literal that ends a file name as a log's does, or with an extension of its own choosing.
const NAME = /\.(?:log|tap|pid|\$\{\w+\})(?=['"`])/;
// The file names the logs folder, so it may write there.
const FOLDER = /logsDir|['"`/]logs['"`/]/;

const code = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n')
  .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line));

const made = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.mjs', '*.js', '*.cjs'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !/\.test\.[cm]?js$/.test(f) && fs.existsSync(path.join(ROOT, f)))
  .flatMap((file) => {
    const lines = code(file);
    if (!lines.some((line) => FOLDER.test(line))) return [];
    // A reader's endsWith makes no name.
    return lines.filter((line) => NAME.test(line.replace(/endsWith\([^)]*\)/g, ''))).map((line) => ({ file, line: line.trim() }));
  });

test('a log in the logs folder is named by logName, so the sweep knows it', () => {
  for (const { file, line } of made) {
    assert.ok(BY_HAND[file]?.some((name) => line.includes(name)),
      `${file} makes a log name by hand: ${line}\nName a run's log with logName (shared/run-log.mjs) and have the sweep (hub/leftovers.mjs) expire its word, or list here what ends it.`);
  }
});

test('each listed name is still made by hand', () => {
  for (const [file, names] of Object.entries(BY_HAND)) {
    for (const name of names) assert.ok(made.some((m) => m.file === file && m.line.includes(name)), `${file} no longer makes ${name}: take it off the list`);
  }
});
