// A board's stored files are saved through board/files.mjs alone
// ([The old way of saving is gone](../docs/adr/2026-12-22-1502-the-old-way-of-saving-is-gone.md)).
// This reads the source: it refuses a file that writes JSON itself in board/, or elsewhere when it also names a board's folder.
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
  'bin/wait-events.mjs': "the watcher's own watcher.json, cursor and shown lines, which it also writes as a signal ends it",
  'board/build-turns.mjs': "the host's build turns",
  'board/land-marker.mjs': "the host's landing markers",
  'board/land-queue.mjs': "the host's land queue",
  'board/sync.mjs': "data/sync.json, the board server's own, saved compact",
  'board/test-limits.mjs': "the hub's test limits",
  'board/worktree.mjs': "a worktree's staging folder",
  'hooks-plugin/hooks/board-messages.mjs': "the lines its own session was shown",
  'hub/boards.mjs': "the hub's files, and a watcher's cursor before its watcher runs",
  'hub/github.mjs': "the hub's files, and data/checked.json, the hub's own",
  'hub/incoming.mjs': "the hub's files, and data/incoming.json, the hub's own",
  'hub/logged-out.mjs': "the hub's files",
  'hub/rename-board.mjs': "the hub's files that name a renamed board",
  'hub/router.mjs': "the hub's files",
  'hub/sessions.mjs': "the hub's files",
  'hub/try.mjs': "the hub's files, and data/try.json, the hub's own",
  'hub/upstream-merge.mjs': "data/upstream-merges.json, the hub's own",
};

const WRITES_JSON = /(?<![.\w])saveJSON\(|(?<![.\w])(replace|writeAtomic)\([^\n]*JSON\.stringify|\bwriteFile(Sync)?\([^;\n]*JSON\.stringify/;
const NAMES_A_BOARDS_FOLDER = /path\.(join|resolve)\([^;\n]*'(data|board\.json)['/]/;
const refused = (file, text) => WRITES_JSON.test(text) && (file.startsWith('board/') || NAMES_A_BOARDS_FOLDER.test(text));

// The tests and npm run bench's timing checks, which write scratch boards of their own.
const FOR_TESTS = /\.(test|bench)\.m?js$|fixture\.mjs$|^board\/served-build\.mjs$|^shared\/(fake-|test-helpers)/;
const writers = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.mjs', '*.js'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && f !== 'board/files.mjs' && !FOR_TESTS.test(f) && fs.existsSync(path.join(ROOT, f)))
  .filter((f) => refused(f, fs.readFileSync(path.join(ROOT, f), 'utf8')));

test("nothing outside the saving module writes a board's stored files", () => {
  assert.deepEqual(writers.filter((f) => !(f in OWN_WRITERS)), [], "save a board's file with editJSON, editItem, editRecord or editOwner, or replace it whole with replaceJSON (board/files.mjs)");
});

test('each file listed with a writer of its own still has one', () => {
  assert.deepEqual(Object.keys(OWN_WRITERS).filter((f) => !writers.includes(f)), []);
});

test('the check sees a save made by hand', () => {
  assert.ok(refused('board/x.mjs', 'const save = (file, value) => replace(file, JSON.stringify(value));'));
  assert.ok(refused('hub/x.mjs', "fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify(cfg, null, 2) + '\\n');"));
  assert.ok(refused('hub/x.mjs', "saveJSON(path.join(board.dir, 'data', 'x.json'), value);"));
  assert.ok(!refused('board/x.mjs', "const name = title.replace('a', JSON.stringify(b)); await replaceJSON(file, value);"));
});
