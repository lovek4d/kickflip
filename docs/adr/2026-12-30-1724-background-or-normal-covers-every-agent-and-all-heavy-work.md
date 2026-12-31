# Background or normal covers every agent and all heavy work

Status: accepted (lovek4d/kickflip#2171, owner 12/26: "Builder background or normal in hub should cover all agents, not just builders. Rename to Agents. Test suites should be Builds and test suites. Same concept, but for any heavy work that runs in lock")

Amends:

- [Hub settings get a Priority section, and the pull takes the oldest first](2026-12-04-2008-hub-settings-priority-and-the-pull-takes-the-oldest-first.md):
  what each of the two controls covers, and its name.
- [Builds run at background priority](2026-11-18-0400-builds-run-at-background-priority.md): planners, readers and
  Builds take a setting, where they were always in the background.
- [A test run lifts itself out of its builder's background priority](2026-12-05-1445-a-test-run-lifts-itself-out-of-its-builders-background-priority.md):
  so does every other job that takes the host's turn.

## Context

The Priority settings named two kinds of process. Readers, grills, prototypes and skill runs stayed in the background
whatever Builders said, and so did a Build. A command an agent ran in the host's line took whatever priority that agent
had.

## Decision

- **Agents** is the first setting: every agent the board launches, a resumed one included. `launchAgent`
  (board/agents.mjs) reads it as the agent launches, so a running one keeps its priority.
- **Builds and test suites** is the second: what takes the host's turn. That is test runs, Builds (hub/try.mjs) and
  `turn` commands, benchmarks and `--now` ones included (board/turn.mjs). Each starts through `turnArgv`
  (board/turn-line.mjs), so the setting holds whatever the priority of the process starting it. A Hub restart holds the
  turn too, and starts no process of this kind.
- **The wrapper reads no setting.** `priorityArgv` (board/background.mjs), which was `testSuiteArgv`, is told the
  priority. A headless Chrome starts through it (shared/chrome.mjs), which the shared test helpers reach, so an import of
  the settings there would rerun their tests on any board server or page change.
- **Orchestrators** are under neither. They run at normal speed, being what answers the owner.
- **A server a Build leaves running** keeps the Build's priority, as it is the Build's child.
- **A Codex builder** still launches at the Builds and test suites priority, as its sandbox refuses the lift, and what
  takes the turn inside it runs bare.
- **Stored names stay.** `buildersNormalPriority` and `testsNormalPriority`, their routes and their accessors keep their
  names, so nobody's choice is lost and nothing needs an alias.
- **A missing `turn` command** is refused before the wrapper starts, as `launchAgent` does for a missing agent: the
  wrapper would report it only as its own exit.

## Consequences

- With Agents at Normal, planners, readers and skill runs compete with the board and hub servers for the Mac's CPU.
- A new install starts both at Normal, so its planners and Builds do too.
- Off macOS, Normal runs a job as itself, so one started by a Background agent stays in the background, as a test run
  already did.
