// A board's stored files are saved through board/files.mjs alone
// ([The old way of saving is gone](../docs/adr/2026-12-22-1502-the-old-way-of-saving-is-gone.md)).
// This reads the source: it refuses any file that writes JSON itself and isn't listed below, since a file handed a path
// can save a board's file without naming its folder
// ([The save check counts every JSON writer](../docs/adr/2026-12-23-1534-the-save-check-counts-every-json-writer.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

// The files with a writer of their own, each with what it writes: the hub's or the host's files, or one that a single
// process writes. A new save of a board's file is no entry here: it is an edit (editJSON) or a replacement (replaceJSON).
const OWN_WRITERS = {
  'bin/export.mjs': "the bundle's export.json",
  'bin/install.mjs': "Claude's settings.json",
  'bin/statusline.mjs': "each session's context reading",
  'bin/wait-events.mjs': "the watcher's own watcher.json, cursor and shown lines, which it also writes as a signal ends it",
  'board/build-turns.mjs': "the host's build turns",
  'board/land-marker.mjs': "the host's landing markers",
  'board/land-queue.mjs': "the host's land queue",
  'board/sync.mjs': "data/sync.json, the board server's own, saved compact",
  'board/test-limits.mjs': "the hub's test limits",
  'board/worktree.mjs': "a worktree's staging folder",
  'hooks-plugin/hooks/board-messages.mjs': "the lines its own session was shown",
  'hub/boards.mjs': "the hub's files, and a watcher's cursor before its watcher runs",
  'hub/claude-login.mjs': "the saved token's record",
  'hub/fetch-branches.mjs': "repo-fetch.json, the hub's own",
  'hub/github.mjs':"the hub's files, and data/checked.json, the hub's own",
  'hub/incoming.mjs': "the hub's files, and data/incoming.json, the hub's own",
  'hub/logged-out.mjs': "the hub's files",
  'hub/main-ci.mjs': "the hub's record of each main branch's CI",
  'hub/nightly-suite.mjs': "the hub's nightly suite state",
  'hub/our-posts.mjs': "the host's record of the posts Claude made",
  'hub/push.mjs': "the hub's push key, subscriptions and queue",
  'hub/reminders.mjs': "the hub's reminders",
  'hub/rename-board.mjs': "the hub's files that name a renamed board",
  'hub/review-requests.mjs': "the hub's review requests",
  'hub/routed-log.mjs': "the hub's log of routed asks",
  'hub/router.mjs': "the hub's files",
  'hub/secrets.mjs': "the hub's secrets.json",
  'hub/sessions.mjs': "the hub's files",
  'hub/slack-intake.mjs': "the hub's Slack intake mark",
  'hub/slack.mjs': "the hub's Slack settings, call status and run log",
  'hub/trust.mjs': "Claude's own .claude.json",
  'hub/try.mjs': "data/try.json, the hub's own",
  'hub/upstream-merge.mjs': "data/upstream-merges.json, the hub's own",
  'hub/usage.mjs': "the host's usage gate",
  'scripts/build.mjs': "the built package.json",
  'scripts/merge-ceilings.mjs': "the ceilings file git hands the merge driver",
  'shared/gh.mjs': "the host's gh rate limit gate",
  'shared/hub-settings.mjs': "the hub's settings",
  'shared/launch-claim.mjs': "the host's launch claims",
  'shared/machine-gate.mjs': "the host's machine reading",
  'shared/owner-sign-in.mjs': "the hub's signed-in devices and PINs",
  'shared/reviewer-list.mjs': "the hub's reviewers",
  'shared/usage-file.mjs': "the host's usage reading",
  'tickets/subscriptions.mjs': "the hub's ticket subscriptions and each session's read marks",
};

const WRITES_JSON = /(?<![.\w])saveJSON\(|(?<![.\w])(replace|writeAtomic)\([^\n]*JSON\.stringify|\bwriteFile(Sync)?\([^;\n]*JSON\.stringify/;

// The tests and npm run bench's timing checks, which write scratch boards of their own.
const FOR_TESTS = /\.(test|bench)\.m?js$|fixture\.mjs$|^board\/served-build\.mjs$|^shared\/(fake-|test-helpers)/;
const writers = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.mjs', '*.js'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && f !== 'board/files.mjs' && !FOR_TESTS.test(f) && fs.existsSync(path.join(ROOT, f)))
  .filter((f) => WRITES_JSON.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));

test("nothing outside the saving module writes a board's stored files", () => {
  assert.deepEqual(writers.filter((f) => !(f in OWN_WRITERS)), [], "save a board's file with editJSON, editItem, editRecord or editOwner, or replace it whole with replaceJSON (board/files.mjs)");
});

test('each file listed with a writer of its own still has one', () => {
  assert.deepEqual(Object.keys(OWN_WRITERS).filter((f) => !writers.includes(f)), []);
});

test('the check sees a save made by hand', () => {
  assert.match('const save = (file, value) => replace(file, JSON.stringify(value));', WRITES_JSON);
  assert.match("fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify(cfg, null, 2) + '\\n');", WRITES_JSON);
  // A hub file that saves to a path it was given.
  assert.match('const persist = (record) => saveJSON(record.file, record.state);', WRITES_JSON);
  assert.doesNotMatch("const name = title.replace('a', JSON.stringify(b)); await replaceJSON(file, value);", WRITES_JSON);
});
