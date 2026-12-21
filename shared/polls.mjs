// Every recurring job the hub, its board servers, the board pages and the hooks run, one entry each: the hub's Polls
// page (/_hub/polls, hub/polls-page.mjs) is drawn from this list alone. Each timer in hub/, board/ and board/public/
// carries a `poll: <id>` comment naming its entry, on its line or the line above (`poll: none` on a helper that
// is no poll itself, such as B.every's own setInterval), and polls.test.mjs fails on a setInterval or B.every without
// one, or an entry whose file doesn't name it once
// (docs/adr/2026-11-17-0330-every-poll-is-in-one-registry-and-the-hub-runs-on-two-clocks.md).
//
// An entry is {id, group, name, what, every, runs, where, clock?, times?, cadence?, steps?}:
//   every: its period in ms, by which the page orders a group fastest first;
//   clock, times: a hub job's clock (CLOCKS) and how many of its ticks pass between runs, which hub.mjs runs it by;
//   cadence: the words for a cadence every can't say, such as one that follows the owner's presence;
//   runs: Hub, Each board, Each open page or Hook;
//   where: the repo file holding its `poll: <id>` comment, whose line the page shows;
//   steps: [{name, what?, cadence?}], what one beat does, step by step.

// The hub's clock: every recurring hub job runs on it, every `times` ticks.
export const CLOCKS = Object.freeze({ quarter: 15_000 });

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const on = (clock, times) => ({ clock, times, every: CLOCKS[clock] * times });

// The groups, in page order, each with why it exists.
export const GROUPS = Object.freeze([
  { id: 'github', name: 'GitHub and PRs', why: 'What is open, red or waiting for review on GitHub.' },
  { id: 'slack', name: 'Slack', why: 'Messages sent to the hub, and replies it posts.' },
  { id: 'sessions', name: 'Sessions and prompts', why: 'Keeping board servers, Claude sessions and their prompts alive.' },
  { id: 'board', name: 'Board upkeep', why: 'What each board does on its own, once a minute.' },
  { id: 'hub', name: 'Hub upkeep', why: 'The hub’s own housekeeping.' },
  { id: 'updates', name: 'Updates', why: 'Whether there is a new version of kickflip.' },
  { id: 'pages', name: 'Pages', why: 'What each open page, and the hub for it, does to stay current.' },
  { id: 'backoff', name: 'Back-offs, not polls', why: 'Waits that only run while something is down, starting or busy.', muted: true },
]);

const PRESENCE = '1 min present · 5 min away · slower when GitHub points are low';
const NIGHTLY = 'the nightly time';

export const POLLS = Object.freeze([
  // GitHub and PRs
  { id: 'github-poll', group: 'github', name: 'GitHub poll and checks', what: 'Looks at PRs, checks and merges, fetches each board’s branches and pulls Main, and files open issues no task names on a board that pulls in issues; sends queued pushes.',
    every: MINUTE, cadence: PRESENCE, runs: 'Hub', where: 'hub/hub.mjs' },
  // [A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md)
  { id: 'linear-comments', group: 'github', name: 'Linear comments', what: 'Reads the new comments on every Linear board’s open tasks’ issues in one query, whatever the board count, onto their tasks; then posts the orchestrator’s replies to Linear comments, and each mirrored task’s new thread lines as one comment on its issue.',
    ...on('quarter', 1), cadence: '15 s present · 30 s away', runs: 'Hub', where: 'hub/hub.mjs' },
  { id: 'review-digest', group: 'github', name: 'Review digest', what: 'Posts each reviewer’s day digest of PRs waiting on them, weekdays only.',
    every: DAY, cadence: NIGHTLY, runs: 'Hub', where: 'hub/slack.mjs' },

  // Slack
  { id: 'slack-poll', group: 'slack', name: 'Slack poll', what: 'One headless Haiku call through Claude’s Slack connector, every minute and at once when something new waits to post: posts every reply, link, digest and reaction owed, as written, and reads new @kickflip asks in your DMs and the replies in Slack-filed tasks’ threads and the day threads; here or away, whatever GitHub’s points. Each 15 s tick checks for something new to post. While the connector answers not-found or refused, it calls less and less often, down to every 15 minutes, until one reaches Slack or Retry on Hub › Slack is tapped.',
    ...on('quarter', 1), cadence: '1 min', runs: 'Hub', where: 'hub/hub.mjs' },

  // Sessions and prompts
  { id: 'reconcile', group: 'sessions', name: 'Reconcile', what: 'The hub’s process supervisor: starts, stops and restarts board servers (crashed, removed or changed), ends a shared page whose share was taken away, and reconnects the hub to a board’s change stream that dropped and watches each board’s watcher file, while a page is open.',
    ...on('quarter', 1), runs: 'Hub', where: 'hub/hub.mjs' },
  { id: 'hung-check', group: 'sessions', name: 'Hung boards', what: 'Restarts a board server that hasn’t answered for a minute, and pushes you if it still hasn’t 2 minutes on.',
    ...on('quarter', 1), runs: 'Hub', where: 'hub/hub.mjs' },
  { id: 'session-prompts', group: 'sessions', name: 'Session prompts', what: 'Permission prompts and questions from hub sessions. 25 s is how long one wait is held open; your answer arrives at once. Not a timer.',
    every: 25 * SECOND, cadence: '25 s hold', runs: 'Hook', where: 'hub/prompts.mjs' },
  { id: 'morning-wake', group: 'sessions', name: 'Daily wake', what: 'Wakes each board’s session once, whether GitHub changed or not.',
    every: DAY, cadence: NIGHTLY, runs: 'Hub', where: 'hub/schedule.mjs' },

  { id: 'watcher-pass', group: 'sessions', name: 'Orchestrator watcher', what: 'Looks at the board’s event files for something to wake the orchestrator for, and exits when its session dies; a second 2 s pause batches events that arrive together.',
    every: 2 * SECOND, runs: 'Each board', where: 'bin/wait-events.mjs' },

  // Board upkeep
  { id: 'board-minute', group: 'board', name: 'Board minute', what: 'Everything a board checks about itself, once a minute.', every: MINUTE, runs: 'Each board', where: 'board/server.mjs',
    steps: [
      { name: 'Missed writes', what: 'a change no one told the board of reloads its pages' },
      { name: 'Overdue prototype requests' },
      { name: 'Run figures', what: 'keeps the cost, tokens, time and ending of each run whose process is gone, and what the orchestrator used' },
      { name: 'Revive a dead headless builder' },
      { name: 'Fail dead script runs' },
      { name: 'Launch lost builds' },
      { name: 'Pick-ups at their time' },
      { name: 'Schedules due', what: 'each files its task, unless its last one isn’t Done; none while the board is paused' },
      { name: 'Re-stage stale ready cards' },
      { name: 'Pauses, auto and overnight triage' },
      { name: 'Needs-you push row' },
      { name: 'Orchestrator waits' },
    ] },

  // Hub upkeep
  { id: 'tick', group: 'hub', name: 'Tick', what: 'The hub’s main beat. Every step runs each tick unless it has its own cadence.', ...on('quarter', 1), runs: 'Hub', where: 'hub/hub.mjs',
    steps: [
      { name: 'Try runs', what: 'worktrees, serves and Main' },
      { name: 'Route incoming asks', what: 'sorted onto boards by Haiku' },
      { name: 'Usage pause lift', what: 'resumes once the limit resets' },
      { name: 'Mac load sample' },
      { name: 'Owner presence', what: 'and starts the GitHub and Linear poll when due', cadence: PRESENCE },
      { name: 'Settle Starting boards' },
      { name: 'Daily wake', cadence: `checked every 15 s, due once a day, at ${NIGHTLY}` },
      { name: 'Keep awake' },
      { name: 'npm update check', cadence: 'checked every 15 s, due every 15 min' },
      { name: 'Prune dead prompts' },
      { name: 'Session check', what: 'resumes or restarts sessions, logged-out push' },
    ] },
  { id: 'reminders', group: 'hub', name: 'Reminders', what: 'Sends each “remind me to” push whose time has come, once, through a snooze and the weekend.',
    ...on('quarter', 1), runs: 'Hub', where: 'hub/hub.mjs' },
  { id: 'self-restart', group: 'hub', name: 'New hub code', what: 'Restarts the hub once its new code is whole on disk and no land is landing.',
    ...on('quarter', 1), runs: 'Hub', where: 'hub/hub.mjs' },
  { id: 'nightly-suite', group: 'hub', name: 'Nightly suite check', what: 'Whether tonight’s full test run is due, in the night from the nightly time; on the npm check’s 15 minutes.',
    ...on('quarter', 60), runs: 'Hub', where: 'hub/hub.mjs' },
  { id: 'leftovers-sweep', group: 'hub', name: 'Leftovers sweep', what: 'Removes the worktrees closed tasks left, 14 days after the close when they hold work that never landed, folders git no longer lists, agent and failed-land logs older than 14 days, and temp folders whose process is gone; also as the hub starts.',
    ...on('quarter', DAY / CLOCKS.quarter), runs: 'Hub', where: 'hub/hub.mjs' },
  { id: 'move-boards', group: 'hub', name: 'Board moves', what: 'Gives each board that still shares a repo copy’s own folder a worktree of its own, once none of its tasks is building, landing or on Try; also as the hub starts.',
    ...on('quarter', 4), runs: 'Hub', where: 'hub/hub.mjs' },

  // Updates
  { id: 'npm-update', group: 'updates', name: 'npm update check', what: 'Checks npm for a new release and pulls it once you’ve been away 15 minutes. The auto update box turns the pull off.',
    every: 15 * MINUTE, runs: 'Hub', where: 'hub/upgrade.mjs' },

  // Pages
  { id: 'sidebar-counts', group: 'pages', name: 'Sidebar counts', what: 'Counts up how long each live status in the sidebar has run, while the page shows.', every: 30 * SECOND, runs: 'Each open page', where: 'board/public/sidebar.js' },
  { id: 'load-sheet-top', group: 'pages', name: 'Load sheet top', what: 'Reads the host again, redraws the load sheet’s load, average and line and counts up each process’s age, only while the sheet is open.', every: 15 * SECOND, runs: 'Each open page', where: 'board/public/sidebar.js' },
  { id: 'pin-countdown', group: 'pages', name: 'Sign-in PIN countdown', what: 'Drains the Sign in a device dialog’s bar and renews its PIN at 0, only while the dialog is open.', every: SECOND, runs: 'Each open page', where: 'board/public/view-hub.js' },
  { id: 'run-log', group: 'pages', name: 'Script log', what: 'Reads a script’s output log again while it’s open in the reader sheet.', every: 3 * SECOND, runs: 'Each open page', where: 'board/public/app-reader.js' },
  { id: 'run', group: 'pages', name: 'Agent run', what: 'Reads an agent run’s notes and activity again while it’s open and the run works, so both grow as the agent works.', every: 3 * SECOND, runs: 'Each open page', where: 'board/public/app-reader.js' },
  { id: 'log-page', group: 'pages', name: 'Log page', what: 'Reads a site’s log again while the log page is open.', every: 3 * SECOND, runs: 'Each open page', where: 'board/public/log.html' },
  { id: 'page-tick', group: 'pages', name: 'Page timer', what: 'One timer per open page repaints the header’s “updated” line every 15 s, and every 30 s how long each live status has run and the waits sheet’s ages.', every: 15 * SECOND, runs: 'Each open page', where: 'board/public/app.js' },
  { id: 'down-check', group: 'pages', name: 'Down-check, stream down', what: 'Reloads the board or the hub page only while the page’s stream is down: one check on the page timer.', every: 15 * SECOND, runs: 'Each open page', where: 'board/public/app.js' },
  { id: 'sidebar-refresh', group: 'pages', name: 'Sidebar refresh', what: 'Sends open pages the board list again, and has an open hub page read its data again.', ...on('quarter', 1), runs: 'Hub', where: 'hub/hub.mjs' },
  { id: 'stream-ping', group: 'pages', name: 'Hub stream ping', what: 'Keeps Tailscale Serve from idling an open page’s stream out.', every: 25 * SECOND, runs: 'Hub', where: 'hub/stream.mjs' },

  // Back-offs, not polls
  { id: 'board-asks-wait', group: 'backoff', name: 'asks --wait', what: 'only while a board’s ask to another board is unanswered; gives up after 9 min and is run again', every: 2 * SECOND, runs: 'Each board', where: 'board/asks.mjs' },
  { id: 'helper-wait', group: 'backoff', name: 'agent wait', what: 'only while a builder’s helper runs; gives up after 9 min and is run again', every: 2 * SECOND, runs: 'Each board', where: 'board/helpers.mjs' },
  { id: 'lander-follow', group: 'backoff', name: 'Land follow', what: 'only while a CLI land command follows its detached lander, copying its output out', every: 250, runs: 'Each board', where: 'board/lander.mjs' },
  { id: 'builder-asks-wait', group: 'backoff', name: 'builder asks --wait', what: 'only while a builder’s ask waits on the orchestrator; gives up after 9 min and is run again', every: 2 * SECOND, runs: 'Each board', where: 'board/runs.mjs' },
  { id: 'try-group-wait', group: 'backoff', name: 'Try run stop wait', what: 'only while a stopped try run’s processes are exiting', every: 20, runs: 'Hub', where: 'hub/try-group.mjs' },
  { id: 'agent-session-wait', group: 'backoff', name: 'Agent session wait', what: 'only while a starting agent hasn’t named its session yet', every: 100, runs: 'Each board', where: 'board/agents.mjs' },
  { id: 'try-port-wait', group: 'backoff', name: 'Try run port wait', what: 'only while a try run starts', every: 250, runs: 'Hub', where: 'hub/try.mjs' },
  { id: 'try-relay-wait', group: 'backoff', name: 'Try relay port wait', what: 'only while another process holds a starting try run’s port, 15 s at most', every: 250, runs: 'Hub', where: 'hub/try.mjs' },
  { id: 'restart-hub-wait', group: 'backoff', name: 'Hub restart wait', what: 'only after Restart hub, until it’s back, 2 minutes at most', every: SECOND, runs: 'Each open page', where: 'board/public/view-hub.js' },
  { id: 'stream-reopen', group: 'backoff', name: 'Stream reopen', what: 'only while the page’s hub stream is closed', every: SECOND, cadence: '1 s → 30 s', runs: 'Each open page', where: 'board/public/shell.js' },
  { id: 'test-run-watch', group: 'backoff', name: 'Test run watch', what: 'only while a test run’s processes run; each exits once its run is gone', every: SECOND, runs: 'Each board', where: 'board/exit-with-run.mjs' },
  { id: 'permission-hook-retry', group: 'backoff', name: 'Permission hook retry', what: 'only while the hub is down; a session waiting on a prompt sleeps between tries', every: 2 * SECOND, runs: 'Hook', where: 'hub/permission-hook.mjs' },
  { id: 'lock-heartbeat', group: 'backoff', name: 'Lock heartbeat', what: 'only while a lock is held, such as a clone or a ticket write', every: 5 * SECOND, runs: 'Hub', where: 'hub/locks.mjs' },
  { id: 'down-retry', group: 'backoff', name: 'Retries while a board is down', what: 'only while the board doesn’t answer', every: 5 * SECOND, runs: 'Each open page', where: 'board/public/app.js' },
  { id: 'settings-retry', group: 'backoff', name: 'Settings retry', what: 'only while Board settings shows a saved copy', every: 5 * SECOND, runs: 'Each open page', where: 'board/public/settings-answers.js' },
  { id: 'test-progress', group: 'backoff', name: 'Test run progress', what: 'only while a test run runs', every: 2 * MINUTE, runs: 'Each board', where: 'board/test-runs.mjs' },
]);

const UNITS = [[DAY, 'day'], [60 * MINUTE, 'h'], [MINUTE, 'min'], [SECOND, 's'], [1, 'ms']];
// A period in ms as words: 250 → "250 ms", 15000 → "15 s", 900000 → "15 min".
export function spanWords(ms) {
  const [size, unit] = UNITS.find(([u]) => ms >= u && ms % u === 0) || [1, 'ms'];
  return `${ms / size} ${unit}`;
}

// An entry's cadence as the page shows it: its own words, else "every 2 s", with a hub clock job's ticks after it
// when they are more than one: "every 15 min (60 × 15 s)".
export function cadenceOf(poll) {
  if (poll.cadence) return poll.cadence;
  const every = `every ${spanWords(poll.every)}`;
  return poll.clock && poll.times > 1 ? `${every} (${poll.times} × ${spanWords(CLOCKS[poll.clock])})` : every;
}

// The hub jobs due on a clock's nth tick, counting from 1.
export const dueOn = (clock, n) => POLLS.filter((p) => p.clock === clock && n % p.times === 0);
