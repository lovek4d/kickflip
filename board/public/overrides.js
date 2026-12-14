// docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md
// Board settings' Overrides rows (view-settings.js), one per Board default a board can override: its label, its words
// under the row and after a save, and a setting's own choices. The Board defaults come first, then the Autonomous
// switches, which view-settings.js draws under their own head
// ([The Autonomous switches are one permissions seam](../../docs/adr/2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md)).
// serveWords: → ui.js tryWords for the board's build kind; opensPRs: → whether a land opens a PR; linear: → whether the tickets are in Linear.
(globalThis.BoardOverrides ||= {}).rows = ({ serveWords, opensPRs, linear }) => [
  // docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
  { key: 'pull_issues', label: 'Pull in issues', choices: ['off', 'assigned', 'all'], sub: () => 'The hub files each open issue on this board’s GitHub repo or Linear project that no task names as a task to discuss. Needs GitHub issues or Linear as the ticket source.',
    saved: (value) => ({ off: 'Saved. Issues come onto this board only when you add them.', assigned: 'Saved. Open issues assigned to you come in as tasks to discuss.',
      all: 'Saved. Each open issue no task names comes in as a task to discuss.' })[value] },
  // docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md: shown only while the tickets are in Linear.
  { key: 'linear_mirror', label: 'Mirror Linear issues', only: linear,
    sub: () => 'Each task’s thread posts to its Linear issue, and every comment there reaches the task as your message does, kickflip named or not.',
    saved: (on) => (on ? 'Saved. New thread lines post to each task’s Linear issue, and every comment there reaches the task.' : 'Saved. Only Linear comments naming kickflip wake the orchestrator.') },
  { key: 'auto_build', autonomous: true, label: 'Auto serve', sub: () => serveWords().autoSub, saved: (on) => serveWords().saved(on) },
  { key: 'auto_review', autonomous: true, label: 'Auto review', sub: () => 'Claude reviews teammates’ PRs that touch this board’s work. May use a lot of usage.',
    saved: (on) => (on ? 'Saved. When idle, Claude reviews incoming PRs that touch this board’s work.' : 'Saved. Claude leaves incoming PRs alone.') },
  { key: 'auto_merge', autonomous: true, label: 'Auto-merge', sub: () => 'Claude merges a PR once it is approved, green and merges cleanly, and lands a build waiting to merge into the base branch.',
    saved: (on) => (opensPRs() ? (on ? 'Saved. Claude merges approved, green PRs itself.' : 'Saved. Approved, green PRs wait for your Merge.')
      : on ? 'Saved. Each verified task lands on the base branch by itself.' : 'Saved. Each verified task waits for your Merge.') },
  // docs/adr/2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md
  { key: 'stage_splits', autonomous: true, label: 'Automatically stage split tickets', sub: () => 'When the orchestrator splits a task you approved, each split lands in Todo as staged, skipping New.',
    saved: (on) => (on ? 'Saved. Splits of a task you approved land in Todo as staged.' : 'Saved. Splits of a task you approved come in through New.') },
  // [The Close switch lets the orchestrator mark a task Done](../../docs/adr/2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md)
  { key: 'auto_close', autonomous: true, label: 'Close', sub: () => 'The orchestrator marks a task Done without your tap, with a thread line saying so.',
    saved: (on) => (on ? 'Saved. The orchestrator may mark a task Done.' : 'Saved. Only your Done closes a task.') },
  // docs/adr/2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md
  { key: 'auto_implement', autonomous: true, label: 'Auto implement', sub: () => 'The orchestrator stages any task it judges ready, without your Implement.',
    saved: (on) => (on ? 'Saved. The orchestrator stages the tasks it judges ready.' : 'Saved. Tasks wait for your Implement.') },
];
