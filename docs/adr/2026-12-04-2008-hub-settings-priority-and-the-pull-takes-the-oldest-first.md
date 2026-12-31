# Hub settings get a Priority section, and the pull takes the oldest first

Status: accepted (#1419, owner 12/04: "there should be a new subsection \"Priority\" with the choice between background / normal for Builders and Test Suites, below capacity. drop the pull order option and set to always oldest first, bumps priority", and "Also update land tests to test suites for consistent language"). Supersedes [a hub setting orders the pull](2026-11-28-0300-a-hub-setting-orders-the-pull.md). Amends [builds run at background priority](2026-11-18-0400-builds-run-at-background-priority.md) for builders and node test runs, and [hub settings set the test time limit and test script priority](2026-12-04-1930-hub-settings-set-the-test-time-limit-and-test-script-priority.md) in its priority control.

## Decision

- **Priority**, a Hub settings section right below Capacity, has two Background · Normal controls, each Background by default.
- **Builders** (`buildersNormalPriority` in `~/.claude/kickflip/settings.json`). At Normal, agents.mjs `launchAgent` starts a builder, lander, rebase run or helper without the background wrapper, a resumed one too. Planners, visual agents and reviewers stay at background priority: headless.mjs `launchBuilder` passes `builder: false` for them. The setting is read as an agent launches, so a running one keeps its priority.
- **Test Suites** replaces the Test scripts at normal priority switch and keeps its stored key (`testsNormalPriority`, so a stored On reads Normal). At Normal, a board's test script and a node test run both start without the wrapper, whether a land, a PR push, the nightly suite or `board test` runs it: the owner names test suites as one choice, and a repo with no test script, kickflip among them, tests with node. A node run starts as many files at once at either priority.
- **No pull order setting.** The pull takes bumped tasks first, then the ones blocking a task In Progress, then the oldest ready task by creation, which is the Todo lane's order. A stored `pullOrder`, and a task's `ready_first`, are read by nothing.
- **Words.** The owner reads "test suites" where Hub settings said "land tests": Capacity's Maximum parallel test suites. The stored `landTests` key and its route keep their names.

## Consequences

- At the defaults, builders and test runs start as before. A hub that had Newest first set pulls the oldest first.
- A child inherits background priority, and nothing it starts lifts it. So the test runs a Background builder starts itself, its own land included, stay in the background with Test Suites at Normal.
- At Normal, builders or test suites compete with the board and hub servers for the Mac's CPU; each control's words say the Mac slows.

Superseded in part by [the pull takes the ready task readied first, and its label says its place](2026-12-21-0817-the-pull-takes-the-ready-task-readied-first-and-its-label-says-its-place.md): bumped tasks still go first, the rest by when each was readied, a task blocking one In Progress included.

Amended by [background or normal covers every agent and all heavy work](2026-12-30-1724-background-or-normal-covers-every-agent-and-all-heavy-work.md): Builders is Agents and covers every agent, and Test Suites is Builds and test suites and covers all that takes the host's turn.
