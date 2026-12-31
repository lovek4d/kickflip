// The Board defaults section's controls in Hub settings: Builders, Agents and Orchestrators, the hub's picks, which every
// board takes (docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md), each a row and the sheet it opens
// (runsViews), and the Auto settings and Pull in issues, which a board can override
// (docs/adr/2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md), drawn by ui-hub.js modelControl:
// → {name, label, value: the choice on, choices: [{value, label, on}], description}
import { DEFAULT_LEVEL, THINKING_LEVELS, THINKING_MODELS } from './hub-settings.mjs';

const NAMES = { opus: 'Opus', auto: 'Auto', sonnet: 'Sonnet', on: 'On', off: 'Off', assigned: 'Assigned only', all: 'All', background: 'Background', normal: 'Normal' };

// The runs that take a model and a level, in the section's order: each one's setting among hubView's (hub/views.mjs), its
// route, its model choices and the lines under them. Auto never switches an orchestrator: its session is long-lived, and
// a change reaches it only at its next start.
const RUNS = {
  builders: { label: 'Builders', setting: 'claudeModel', route: 'claude-model', choices: ['opus', 'auto', 'sonnet'],
    hints: ['Auto: small tasks get Sonnet, the rest Opus, unless a task names a model.'] },
  agents: { label: 'Agents', setting: 'agentModel', route: 'agent-model', choices: ['opus', 'auto', 'sonnet'],
    hints: ['Auto: Sonnet, or Opus where the orchestrator asks for it.', 'Agents are grills, readers, prototypes and typed skills.'] },
  orchestrators: { label: 'Orchestrators', setting: 'orchestratorModel', route: 'orchestrator-model', choices: ['opus', 'sonnet'], hints: [] },
};
const FOOT = [`Tap the picked bar again for ${DEFAULT_LEVEL}: Claude Code decides.`, 'A running session takes a change at its next start.'];
const post = (setting) => `/_hub/settings/${setting}`;
// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
// A row for each of RUNS and what its sheet holds (board/public/runs-sheet.js), by name. models: hub-settings.mjs
// readModels. → {<runs>: {name, label, sub: the row's second line, model: {value, choices, action}, hints, levels: [{model,
// label, value, none: the value of no pick, steps, action}], foot}}, each action the route its value posts to
export const runsViews = (models) => Object.fromEntries(Object.entries(RUNS).map(([name, { label, setting, route, choices, hints }]) => {
  const value = models[setting];
  const level = models.thinking[name];
  return [name, {
    name, label, hints, foot: FOOT,
    sub: value === 'auto' ? ['Auto', ...THINKING_MODELS.map((m) => `${NAMES[m]} ${level[m]}`)].join(' · ') : `${NAMES[value]} · ${level[value]}`,
    model: { value, choices: choices.map((c) => ({ value: c, label: NAMES[c] })), action: post(route) },
    levels: THINKING_MODELS.map((m) => ({ model: m, label: `${NAMES[m]} thinking`, value: level[m], none: DEFAULT_LEVEL, steps: THINKING_LEVELS, action: post(`${name}-${m}-thinking`) })),
  }];
}));

const view = (name, label, words, value) => ({
  name, label, value,
  choices: Object.keys(words).map((m) => ({ value: m, label: NAMES[m], on: m === value })),
  description: words[value],
});

// The Auto settings by board.json key, in the section's order: each one's label and words for its choices, in the
// order the control draws them, Off left of On. Words that depend on another default are a function of the defaults.
const AUTO = {
  auto_merge: ['Auto merge', {
    off: 'Approved, green PRs and verified builds wait for your Merge.',
    on: 'Claude merges a PR once it is approved, green and merges cleanly, and a verified build with no PR into the base branch.',
  }],
  // [The Close switch lets the orchestrator mark a task Done](../docs/adr/2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md)
  auto_close: ['Close', {
    off: 'Only your Done closes a task.',
    on: 'The orchestrator marks a task Done without your tap, with a thread line saying so.',
  }],
  // docs/adr/2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md
  auto_start: ['Auto start', {
    off: 'Only your Start starts a task.',
    on: 'The orchestrator stages any task it judges ready, and each part of a task it splits, without your Start.',
  }],
  // docs/adr/2026-11-27-2345-a-board-pulls-in-open-github-issues-no-task-names.md
  pull_issues: ['Pull in issues', {
    off: 'Issues come onto a board only when you add them.',
    assigned: 'The hub files each open issue assigned to you on a board’s GitHub repo that no task names, as a task to discuss.',
    all: 'The hub files each open issue on a board’s GitHub repo that no task names, as a task to discuss.',
  }],
  // docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md
  // [On Assigned, the mirror posts only to the owner's issues](../docs/adr/2026-12-25-0739-on-assigned-the-mirror-posts-only-to-the-owners-issues.md)
  linear_mirror: ['Mirror Linear issues', ({ pull_issues }) => ({
    off: 'Responds on Linear only to comments that say kickflip or !kf.',
    on: `Mirrors each task’s conversation between Linear and kickflip${pull_issues === 'assigned' ? ', on issues assigned to you' : ''}.`,
  })],
};
// defaults: shared/hub-settings.mjs readBoardDefaults. → one view per Auto setting, named by its board.json key, its
// value on or off, or the word a setting with choices holds.
export const autoViews = (defaults) => Object.entries(AUTO).map(([key, [label, words]]) => view(key, label, typeof words === 'function' ? words(defaults) : words, typeof defaults[key] === 'boolean' ? (defaults[key] ? 'on' : 'off') : defaults[key]));

// docs/adr/2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md
// Hub settings' Priority section.
const AGENTS_PRIORITY = {
  background: 'Agents run at background priority. The Mac stays responsive while they run slower.',
  normal: 'Agents finish sooner, but the Mac slows while they run.',
};
const BUILDS_AND_TEST_SUITES_PRIORITY = {
  background: 'Builds, test suites and other heavy work run at background priority. The Mac stays responsive while they run slower.',
  normal: 'Builds, test suites and other heavy work finish sooner, but the Mac slows while they run.',
};
const priorityOf = (normal) => (normal ? 'normal' : 'background');
// The views and their settings keep the names they were stored under, so nobody's choice is lost.
// normal: hub-settings.mjs readBuildersNormalPriority.
export const buildersPriorityView = (normal) => view('builders_priority', 'Agents', AGENTS_PRIORITY, priorityOf(normal));
// normal: hub-settings.mjs readTestsNormalPriority.
export const testSuitesPriorityView = (normal) => view('tests_normal_priority', 'Builds and test suites', BUILDS_AND_TEST_SUITES_PRIORITY, priorityOf(normal));
