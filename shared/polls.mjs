// Every recurring job the hub, its board servers, the board pages and the hooks run, one entry each; the hub's clock
// runs its jobs from this list. Each timer in hub/, board/ and board/public/
// carries a `poll: <id>` comment naming its entry, on its line or the line above (`poll: none` on a helper that
// is no poll itself, such as B.every's own setInterval), and polls.test.mjs fails on a setInterval or B.every without
// one, or an entry whose file doesn't name it once
// (docs/adr/2026-11-17-0330-every-poll-is-in-one-registry-and-the-hub-runs-on-two-clocks.md).
//
// An entry is {id, where, clock?, times?}:
//   where: the repo file holding its `poll: <id>` comment;
//   clock, times: a hub job's clock (CLOCKS) and how many of its ticks pass between runs, which hub/clock.mjs runs it by.

// The hub's clock: every recurring hub job runs on it, every `times` ticks.
export const CLOCKS = Object.freeze({ quarter: 15_000 });

const on = (clock, times) => ({ clock, times });
const DAY = 24 * 60 * 60 * 1000;

/** @type {ReadonlyArray<{id: string, where: string, clock?: string, times?: number}>} */
export const POLLS = Object.freeze([
  // The usage reading, first on its clock: the hub runs a tick's jobs in this order, and the rest read the figure it saves
  // (docs/adr/2026-12-24-2140-the-hub-reads-usage-first-each-beat-and-everything-else-reads-that-figure.md).
  { id: 'usage-reading', ...on('quarter', 1), where: 'hub/hub.mjs' },

  // GitHub and PRs
  { id: 'github-poll', where: 'hub/hub.mjs' },
  // [A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md)
  { id: 'linear-comments', ...on('quarter', 1), where: 'hub/hub.mjs' },
  { id: 'review-digest', where: 'hub/slack.mjs' },

  // Slack
  { id: 'slack-poll', ...on('quarter', 1), where: 'hub/hub.mjs' },

  // Sessions
  { id: 'reconcile', ...on('quarter', 1), where: 'hub/hub.mjs' },
  { id: 'hung-check', ...on('quarter', 1), where: 'hub/hub.mjs' },
  { id: 'watcher-pass', where: 'bin/wait-events.mjs' },

  // Board upkeep
  { id: 'board-minute', where: 'board/server.mjs' },

  // Hub upkeep
  { id: 'tick', ...on('quarter', 1), where: 'hub/hub.mjs' },
  { id: 'reminders', ...on('quarter', 1), where: 'hub/hub.mjs' },
  { id: 'self-restart', ...on('quarter', 1), where: 'hub/hub.mjs' },
  { id: 'nightly-suite', ...on('quarter', 60), where: 'hub/hub.mjs' },
  { id: 'leftovers-sweep', ...on('quarter', DAY / CLOCKS.quarter), where: 'hub/hub.mjs' },
  { id: 'move-boards', ...on('quarter', 4), where: 'hub/hub.mjs' },
  { id: 'stall-beat', where: 'hub/stall.mjs' },

  // Updates
  { id: 'npm-update', where: 'hub/upgrade.mjs' },

  // Pages
  { id: 'sidebar-counts', where: 'board/public/sidebar.js' },
  { id: 'load-sheet-top', where: 'board/public/sidebar.js' },
  { id: 'pin-countdown', where: 'board/public/view-hub.js' },
  { id: 'run-log', where: 'board/public/app-reader.js' },
  { id: 'run', where: 'board/public/app-reader.js' },
  { id: 'build-log', where: 'board/public/app-try.js' },
  { id: 'build-now', where: 'board/public/app-try.js' },
  { id: 'log-page', where: 'board/public/log.html' },
  { id: 'page-tick', where: 'board/public/app.js' },
  { id: 'down-check', where: 'board/public/app.js' },
  { id: 'sidebar-refresh', ...on('quarter', 1), where: 'hub/hub.mjs' },
  { id: 'stream-ping', where: 'hub/stream.mjs' },

  // Back-offs, not polls: each runs only while something is down, starting or busy.
  { id: 'board-asks-wait', where: 'board/asks.mjs' },
  { id: 'helper-wait', where: 'board/helpers.mjs' },
  { id: 'lander-follow', where: 'board/lander.mjs' },
  { id: 'builder-asks-wait', where: 'board/builder-asks.mjs' },
  { id: 'agent-session-wait', where: 'board/agents.mjs' },
  { id: 'try-port-wait', where: 'hub/try.mjs' },
  { id: 'try-relay-wait', where: 'hub/try-relay.mjs' },
  { id: 'restart-hub-wait', where: 'board/public/view-hub.js' },
  { id: 'stream-reopen', where: 'board/public/shell.js' },
  { id: 'test-run-watch', where: 'board/exit-with-starter.cjs' },
  { id: 'lock-heartbeat', where: 'hub/locks.mjs' },
  { id: 'down-retry', where: 'board/public/app.js' },
  { id: 'settings-retry', where: 'board/public/settings-answers.js' },
  { id: 'test-progress', where: 'board/test-runs.mjs' },
  { id: 'test-words', where: 'board/words-watch.mjs' },
]);

// The hub jobs due on a clock's nth tick, counting from 1.
export const dueOn = (clock, n) => POLLS.filter((p) => p.clock === clock && n % p.times === 0);
