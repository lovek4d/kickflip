// The Board defaults section's controls, drawn by ui-hub.js modelControl in Hub settings: Builders and Orchestrators,
// the hub's picks, which every board takes (docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md),
// and the Auto settings and Pull in issues, which a board can override
// (docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md).
// → {name, label, value: the choice on, choices: [{value, label, on}], description}

const NAMES = { opus: 'Opus', auto: 'Auto', sonnet: 'Sonnet', on: 'On', off: 'Off', assigned: 'Assigned only', all: 'All', background: 'Background', normal: 'Normal' };

// docs/adr/2026-11-03-1526-usage-picks-opus-auto-or-sonnet-for-claude-builders.md
const BUILDERS = {
  opus: 'Always Opus. Auto would give small tasks to Sonnet.',
  auto: 'Auto: small tasks get Sonnet, the rest get Opus.',
  sonnet: 'Always Sonnet. Auto would give large tasks to Opus.',
};
// Auto never switches an orchestrator: its session is long-lived, and a change reaches it only at its next start.
const ORCHESTRATORS = {
  opus: 'Each board’s own session runs on Opus. A running session takes a change when it next starts, the hub board’s at once while idle.',
  sonnet: 'Each board’s own session runs on Sonnet. A running session takes a change when it next starts, the hub board’s at once while idle.',
};

const view = (name, label, words, value) => ({
  name, label, value,
  choices: Object.keys(words).map((m) => ({ value: m, label: NAMES[m], on: m === value })),
  description: words[value],
});

// value: hub/push.mjs readClaudeModel.
export const buildersView = (value) => view('builders', 'Builders', BUILDERS, value);
// value: hub/push.mjs readOrchestratorModel.
export const orchestratorsView = (value) => view('orchestrators', 'Orchestrators', ORCHESTRATORS, value);

// The Auto settings by board.json key, in the section's order: each one's label and words for on and off.
const AUTO = {
  auto_build: ['Auto serve', {
    on: 'The hub serves each task after each push, and main after each merge.',
    off: 'Tasks wait for your Serve. Main still serves after each merge.',
  }],
  auto_review: ['Auto review', {
    on: 'When idle, Claude reviews teammates’ PRs that touch a board’s work. May use a lot of usage.',
    off: 'Claude leaves teammates’ PRs alone.',
  }],
  auto_merge: ['Auto-merge', {
    on: 'Claude merges a PR once it is approved, green and merges cleanly, and lands a build waiting to merge into the base branch.',
    off: 'Approved, green PRs and verified builds wait for your Merge.',
  }],
  // docs/adr/2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md
  stage_splits: ['Automatically stage split tickets', {
    on: 'When the orchestrator splits a task you approved, each split lands in Todo as staged, skipping New.',
    off: 'Each split of a task you approved comes in as an ask through New, which the orchestrator sorts.',
  }],
  // [The Close switch lets the orchestrator mark a task Done](../docs/adr/2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md)
  auto_close: ['Close', {
    on: 'The orchestrator marks a task Done without your tap, with a thread line saying so.',
    off: 'Only your Done closes a task.',
  }],
  // docs/adr/2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md
  auto_implement: ['Auto implement', {
    on: 'The orchestrator stages any task it judges ready, without your Implement.',
    off: 'A task is staged only on your Implement or your build words, and staged splits.',
  }],
  // docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
  pull_issues: ['Pull in issues', {
    off: 'Issues come onto a board only when you add them.',
    assigned: 'The hub files each open issue assigned to you on a board’s GitHub repo that no task names, as a task to discuss.',
    all: 'The hub files each open issue on a board’s GitHub repo that no task names, as a task to discuss.',
  }],
  // docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md
  linear_mirror: ['Mirror Linear issues', {
    on: 'On a board whose tickets are in Linear, each task’s thread posts to its issue, and every comment there reaches the task as your message does.',
    off: 'Only Linear comments naming kickflip wake the orchestrator, and only its replies to them post back.',
  }],
};
// defaults: shared/hub-settings.mjs readBoardDefaults. → one view per Auto setting, named by its board.json key, its
// value on or off, or the word a setting with choices holds.
export const autoViews = (defaults) => Object.entries(AUTO).map(([key, [label, words]]) => view(key, label, words, typeof defaults[key] === 'boolean' ? (defaults[key] ? 'on' : 'off') : defaults[key]));

// docs/adr/2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md
// Hub settings' Priority section.
const BUILDERS_PRIORITY = {
  background: 'Builders run at background priority. The Mac stays responsive while they run slower.',
  normal: 'Builders finish sooner, but the Mac slows while they run. Planners stay at background priority.',
};
const TEST_SUITES_PRIORITY = {
  background: 'Test suites run at background priority. The Mac stays responsive while they run slower.',
  normal: 'Test suites finish sooner, but the Mac slows while they run.',
};
const priorityOf = (normal) => (normal ? 'normal' : 'background');
// normal: hub-settings.mjs readBuildersNormalPriority.
export const buildersPriorityView = (normal) => view('builders_priority', 'Builders', BUILDERS_PRIORITY, priorityOf(normal));
// normal: hub-settings.mjs readTestsNormalPriority.
export const testSuitesPriorityView = (normal) => view('tests_normal_priority', 'Test Suites', TEST_SUITES_PRIORITY, priorityOf(normal));
