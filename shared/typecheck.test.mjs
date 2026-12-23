// The land type-checks the JavaScript: tsc -p . over the repo by tsconfig.json, from JSDoc and .d.ts in plain
// JavaScript ([Types are checked from JSDoc and .d.ts in plain JavaScript](../docs/adr/2026-12-09-1548-types-are-checked-from-jsdoc-and-d-ts-in-plain-javascript.md)).
// A file with no ceiling below has no type error; the files that had errors when the check came in may only lose them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir } from './temp-dir.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

// TypeScript from this checkout's node_modules, else the main checkout's, for a worktree the board has copied none into.
const mainCheckout = path.dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).trim());
function tscBin() {
  for (const dir of [ROOT, mainCheckout]) {
    try { return path.join(path.dirname(createRequire(path.join(dir, 'package.json')).resolve('typescript/package.json')), 'bin', 'tsc'); } catch {}
  }
  assert.fail(`TypeScript isn't installed: run npm ci in ${mainCheckout}`);
}

// Each failing file's count of type errors, a ceiling. Lower it when the file loses errors; delete the line once it has none.
const CEILINGS = {
  'bin/doctor.mjs': 8,
  'bin/entry-points.test.mjs': 2,
  'bin/event-lines.test.mjs': 12,
  'bin/export.mjs': 2,
  'bin/feedback.test.mjs': 1,
  'bin/fork.mjs': 10,
  'bin/fork.test.mjs': 19,
  'bin/help.test.mjs': 1,
  'bin/install.mjs': 3,
  'bin/install.test.mjs': 77,
  'bin/join.test.mjs': 2,
  'bin/kickflip-commands.mjs': 5,
  'bin/tickets.test.mjs': 4,
  'bin/wait-events.mjs': 1,
  'bin/wait-events.test.mjs': 1,
  'board/affected.test.mjs': 5,
  'board/ask-cards.test.mjs': 9,
  'board/asks.mjs': 12,
  'board/attach.test.mjs': 11,
  'board/audit-records.test.mjs': 1,
  'board/bin/board.mjs': 2,
  'board/bin/builder-stop-hook.mjs': 1,
  'board/bin/script-run.mjs': 1,
  'board/blocked-card.test.mjs': 6,
  'board/board-asks.test.mjs': 11,
  'board/board-builder.test.mjs': 9,
  'board/board-copy.test.mjs': 4,
  'board/board-edge-gaps.test.mjs': 1,
  'board/board-fixture.mjs': 7,
  'board/board-items.test.mjs': 21,
  'board/board-peer-asks.test.mjs': 2,
  'board/board-questions.test.mjs': 2,
  'board/board-settings.test.mjs': 17,
  'board/board-threads.test.mjs': 7,
  'board/build-script.test.mjs': 3,
  'board/card-focus-ring.test.mjs': 1,
  'board/cards.mjs': 15,
  'board/commands.mjs': 4,
  'board/commit-message.mjs': 4,
  'board/denials.mjs': 1,
  'board/detached.mjs': 3,
  'board/domain.mjs': 5,
  'board/domain.test.mjs': 74,
  'board/drafts.test.mjs': 7,
  'board/escape-top-sheet.test.mjs': 1,
  'board/finish.mjs': 1,
  'board/headless.mjs': 8,
  'board/headless.test.mjs': 49,
  'board/heard.mjs': 1,
  'board/hold.test.mjs': 3,
  'board/implement-ready.test.mjs': 2,
  'board/in-page-confirm.test.mjs': 1,
  'board/item-ask.test.mjs': 3,
  'board/item-links.test.mjs': 3,
  'board/kill-group.test.mjs': 2,
  'board/land-queue.mjs': 3,
  'board/land-queue.test.mjs': 1,
  'board/manual-clock.mjs': 1,
  'board/mcp.mjs': 1,
  'board/migration-ledger.test.mjs': 3,
  'board/open-cards.test.mjs': 13,
  'board/open-items-order.test.mjs': 1,
  'board/outside-deps.test.mjs': 2,
  'board/outside-posts.test.mjs': 12,
  'board/pending-state.test.mjs': 2,
  'board/pill-rows.test.mjs': 5,
  'board/pr-comments.mjs': 4,
  'board/popup.test.mjs': 1,
  'board/prototype-kit.test.mjs': 1,
  'board/prototype-phone.test.mjs': 2,
  'board/prototype-sandbox.test.mjs': 4,
  'board/public/app-arch.js': 8,
  'board/public/app-asks.js': 8,
  'board/public/app-banner.js': 11,
  'board/public/app-cards.js': 38,
  'board/public/app-core.js': 7,
  'board/public/app-header.js': 40,
  'board/public/app-lanes.js': 8,
  'board/public/app-lightbox.js': 4,
  'board/public/app-link-hover.js': 3,
  'board/public/app-pane.js': 10,
  'board/public/app-questions-sheet.js': 57,
  'board/public/app-reader.js': 33,
  'board/public/app-search.js': 4,
  'board/public/app-snapshot.js': 2,
  'board/public/app-threads.js': 47,
  'board/public/app-waits.js': 5,
  'board/public/app.js': 30,
  'board/public/attach.js': 17,
  'board/public/col-resize.js': 4,
  'board/public/dialogs.js': 34,
  'board/public/drafts.js': 12,
  'board/public/hub-kit.js': 11,
  'board/public/linear-key.js': 13,
  'board/public/new-task.js': 22,
  'board/public/popup.js': 2,
  'board/public/preview-frame.js': 2,
  'board/public/prototype-kit.js': 21,
  'board/public/prototype-switcher.js': 11,
  'board/public/router.js': 2,
  'board/public/rules-editor.js': 3,
  'board/public/shell.js': 33,
  'board/public/sidebar.js': 40,
  'board/public/slack-emoji.js': 3,
  'board/public/ui-cards.js': 3,
  'board/public/ui-header.js': 5,
  'board/public/ui-hub.js': 3,
  'board/public/ui-icon-text.js': 1,
  'board/public/ui-links.js': 1,
  'board/public/ui-markdown.js': 1,
  'board/public/ui-page-header.js': 4,
  'board/public/ui-sheet.js': 5,
  'board/public/ui-sidebar.js': 3,
  'board/public/ui-threads.js': 14,
  'board/public/ui-waits.js': 1,
  'board/public/ui.js': 12,
  'board/public/view-frame.js': 5,
  'board/public/view-hub-settings.js': 45,
  'board/public/view-hub.js': 52,
  'board/public/view-settings.js': 42,
  'board/questions.mjs': 1,
  'board/recommend-page.test.mjs': 1,
  'board/recommend.mjs': 5,
  'board/render-check.mjs': 3,
  'board/render-check.test.mjs': 1,
  'board/review-overlap.mjs': 1,
  'board/rules-editor.test.mjs': 6,
  'board/runs.mjs': 23,
  'board/runs.test.mjs': 18,
  'board/script-offer.test.mjs': 1,
  'board/search-bar-phone.test.mjs': 1,
  'board/server-merge.test.mjs': 1,
  'board/server.mjs': 20,
  'board/server.test.mjs': 16,
  'board/settings.mjs': 1,
  'board/sheet-close.test.mjs': 3,
  'board/sheet-stack.test.mjs': 2,
  'board/sheet-swipe.test.mjs': 1,
  'board/slack-emoji.test.mjs': 3,
  'board/slack-reply-refs.test.mjs': 1,
  'board/slack-store.mjs': 2,
  'board/snapshot.mjs': 3,
  'board/suite-run.test.mjs': 10,
  'board/test-progress.test.mjs': 3,
  'board/ticket-paths.test.mjs': 6,
  'board/topmost-anchor.test.mjs': 35,
  'board/transcript.test.mjs': 2,
  'board/ui.test.mjs': 17,
  'board/view.test.mjs': 548,
  'board/wait-next.test.mjs': 1,
  'board/worktree.mjs': 6,
  'board/write-notify.test.mjs': 1,
  'hooks-plugin/hooks/ask-gate.test.mjs': 2,
  'hooks-plugin/hooks/watcher-stop.test.mjs': 2,
  'hub/auto-restarts.test.mjs': 7,
  'hub/awake.mjs': 4,
  'hub/boards.mjs': 3,
  'hub/boards.test.mjs': 18,
  'hub/cellar-node.test.mjs': 3,
  'hub/close-board.mjs': 2,
  'hub/close-board.test.mjs': 22,
  'hub/fake-device.mjs': 3,
  'hub/folders.test.mjs': 17,
  'hub/gate.test.mjs': 4,
  'hub/github.mjs': 7,
  'hub/github.test.mjs': 7,
  'hub/hub-fixture.mjs': 4,
  'hub/hub-runs.mjs': 3,
  'hub/hub-runs.test.mjs': 2,
  'hub/hub.mjs': 31,
  'hub/icons.mjs': 1,
  'hub/leftovers.mjs': 2,
  'hub/leftovers.test.mjs': 3,
  'hub/machine-load.mjs': 1,
  'hub/machine-load.test.mjs': 14,
  'hub/mcp-hub.mjs': 1,
  'hub/mcp-hub.test.mjs': 2,
  'hub/new-board.mjs': 5,
  'hub/new-board.test.mjs': 22,
  'hub/new-course.mjs': 5,
  'hub/new-course.test.mjs': 20,
  'hub/no-peer-routes.test.mjs': 4,
  'hub/orchestrator-model.test.mjs': 6,
  'hub/overnight.mjs': 1,
  'hub/overnight.test.mjs': 11,
  'hub/owner-checks.mjs': 1,
  'hub/pr-report.mjs': 3,
  'hub/pr-report.test.mjs': 1,
  'hub/presence.test.mjs': 5,
  'hub/push.mjs': 1,
  'hub/push.test.mjs': 1,
  'hub/readiness.mjs': 1,
  'hub/readiness.test.mjs': 2,
  'hub/release-watch.test.mjs': 1,
  'hub/reminders.mjs': 1,
  'hub/reminders.test.mjs': 5,
  'hub/rename-board.mjs': 6,
  'hub/rename-board.test.mjs': 5,
  'hub/repos.mjs': 2,
  'hub/repos.test.mjs': 5,
  'hub/restart-board.mjs': 5,
  'hub/restart-board.test.mjs': 6,
  'hub/restart-port.test.mjs': 2,
  'hub/router.mjs': 2,
  'hub/router.test.mjs': 26,
  'hub/schedule.mjs': 3,
  'hub/self-restart.mjs': 4,
  'hub/sessions.mjs': 22,
  'hub/sessions.test.mjs': 10,
  'hub/shell.test.mjs': 7,
  'hub/sign-in-device.test.mjs': 1,
  'hub/sign-in.test.mjs': 2,
  'hub/slack-intake.mjs': 2,
  'hub/slack-out.mjs': 2,
  'hub/slack-poll.mjs': 5,
  'hub/slack-poll.test.mjs': 27,
  'hub/stale-board.test.mjs': 3,
  'hub/start-flow.test.mjs': 17,
  'hub/start-signals.test.mjs': 11,
  'hub/stream.mjs': 3,
  'hub/sw.js': 30,
  'hub/sw.test.mjs': 30,
  'hub/try-fixture.mjs': 9,
  'hub/try-main.test.mjs': 2,
  'hub/try-run.test.mjs': 3,
  'hub/try.mjs': 8,
  'hub/try.test.mjs': 22,
  'hub/upgrade-pull.test.mjs': 4,
  'hub/upgrade.mjs': 6,
  'hub/upgrade.test.mjs': 21,
  'hub/usage.mjs': 2,
  'hub/views.mjs': 4,
  'hub/views.test.mjs': 23,
  'shared/audit.test.mjs': 13,
  'shared/chrome.mjs': 1,
  'shared/codex.mjs': 2,
  'shared/fake-gh.mjs': 1,
  'shared/fake-tailnet.mjs': 1,
  'shared/fixed-clock.mjs': 2,
  'shared/gh.test.mjs': 1,
  'shared/hub-settings.test.mjs': 10,
  'shared/keep-bad.test.mjs': 5,
  'shared/machine-gate.mjs': 3,
  'shared/machine-gate.test.mjs': 21,
  'shared/owner-check.mjs': 1,
  'shared/owner-check.test.mjs': 4,
  'shared/refs.mjs': 1,
  'shared/refs.test.mjs': 1,
  'shared/retention.mjs': 9,
  'shared/retention.test.mjs': 6,
  'shared/skills.mjs': 1,
  'shared/start-board.mjs': 1,
  'shared/tailnet-seam.test.mjs': 11,
  'shared/tailnet.test.mjs': 14,
  'shared/tailscale.mjs': 5,
  'shared/tailscale.test.mjs': 2,
  'shared/temp-dir.test.mjs': 1,
  'shared/test-helpers.mjs': 27,
  'shared/usage-gate.mjs': 8,
  'shared/usage-gate.test.mjs': 1,
  'starter/public/claude.js': 3,
  'tickets/github-comments.mjs': 3,
  'tickets/github-comments.test.mjs': 3,
  'tickets/issue-pull.test.mjs': 1,
  'tickets/linear-comments.mjs': 4,
  'tickets/linear-comments.test.mjs': 12,
  'tickets/linear.mjs': 6,
  'tickets/linear.test.mjs': 10,
  'tickets/subscriptions.mjs': 8,
  'tickets/tickets.mjs': 6,
};

const run = spawnSync(process.execPath, [tscBin(), '-p', ROOT, '--pretty', 'false'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const output = `${run.stdout}${run.stderr}`;
const errors = new Map();
const unplaced = [];
for (const line of output.split('\n')) {
  const at = /^(.+?)\(\d+,\d+\): error TS\d+/.exec(line);
  if (at) errors.set(at[1], (errors.get(at[1]) ?? 0) + 1);
  else if (/\berror TS\d+/.test(line)) unplaced.push(line);
}
// A tsc that didn't start, or stopped at its setup (an error in no file, such as types it can't find), checked nothing:
// it fails the file outside any test, so a land on a main failing the same way isn't excused
// ([A land excuses only a main failure whose test reached its checks](../docs/adr/2026-12-10-0511-a-land-excuses-only-a-main-failure-whose-test-reached-its-checks.md)).
assert.ok(run.status === 0 || errors.size, `tsc exited ${run.status} without a type error:\n${output}`);
assert.deepEqual(unplaced, [], 'tsc reported an error in no file: fix tsconfig.json');

test('a file has no type error, or no more than its ceiling', () => {
  for (const [file, count] of errors) {
    const ceiling = CEILINGS[file] ?? 0;
    assert.ok(count <= ceiling, `${file} has ${count} type errors, past its ceiling of ${ceiling}: run npx tsc -p . and fix them\n${output.split('\n').filter((l) => l.startsWith(`${file}(`)).join('\n')}`);
  }
});

test('a stored shape refuses a field it does not name, as a module typed by it would', () => {
  const dir = fs.realpathSync(tempDir('typecheck-'));
  const stored = path.join(ROOT, 'board', 'stored.d.ts');
  fs.writeFileSync(path.join(dir, 'probe.mjs'), [
    `/** @type {import(${JSON.stringify(stored)}).Item} */`,
    "export const item = { id: 'A1', title: 'A card', lane: 'todo', redy_at: '2026-12-09T00:00:00Z' };",
    `/** @type {import(${JSON.stringify(stored)}).ThreadLine} */`,
    "export const line = { ts: '2026-12-09T00:00:00Z', who: 'claude', text: 'hi' };",
  ].join('\n'));
  const { compilerOptions } = JSON.parse(fs.readFileSync(path.join(ROOT, 'tsconfig.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { ...compilerOptions, types: [] }, files: ['probe.mjs'] }));
  const probe = spawnSync(process.execPath, [tscBin(), '-p', dir, '--pretty', 'false'], { cwd: dir, encoding: 'utf8' });
  const said = `${probe.stdout}${probe.stderr}`.trim().split('\n');
  assert.equal(said.length, 1, said.join('\n'));
  assert.match(said[0], /^probe\.mjs\(2,\d+\): error TS\d+: .*'redy_at' does not exist in type 'Item'/);
});

test('a ceiling names a file that still has type errors', () => {
  for (const file of Object.keys(CEILINGS)) {
    assert.ok(errors.has(file), `${file} has no type error now: delete its ceiling so it cannot gain one`);
  }
});
