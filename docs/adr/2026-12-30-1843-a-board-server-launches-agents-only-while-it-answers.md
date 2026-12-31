# A board server launches agents only while it answers

lovek4d/kickflip#2183. Amends [A stopping board takes no new work and has 15 seconds to finish](2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md) and [A stopping board server starts nothing and holds a start it cut off](2026-12-11-1925-a-stopping-board-server-starts-nothing-and-holds-a-start-it-cut-off.md).

## Context

An agent's board tools are served by its board's server, and its session connects to them once, as it starts. 26 agents started in the seconds while their board's server restarted for new code, and each ran its whole life on shell commands instead. It happened both ways:

- A server told to stop went on launching. The work under way when the signal came ran on, and a check under way launched what it still had due.
- A new server launched before it answered. Its start ran the launching passes first, and every request waited for them, the new agent's first call among them.

## Decision

A board server launches an agent, of any kind, only from when it answers its port until it is told to stop. The hub's restart stops its boards' servers, so the same rule covers it.

- **A launch isn't begun by a stopping server** (`board/launch-attempt.mjs`): nothing is opened, so a check under way ends between launches.
- **One already being opened isn't made.** Opening takes seconds where it makes a worktree, so the server's launcher looks again just before the spawn (`board/server-work.mjs` `launcher`) and refuses as a hold does.
- **No further land starts** either (`board/land-pass.mjs`).
- **A new server answers first.** The startup passes that make the board readable run before it answers. The ones that launch (the cut-off and stuck builds, the ended blocks, the Auto check) run after, and a build slot another board grants waits for that too.
- **A stop during the start is taken as any other.** The server listens for it as it begins to answer, so a change already being made finishes.

What is due stays due: nothing records it as launched, and the next server launches it.

## Consequences

- Requests are answered while the start's launching passes run, as they are during any later check. The launch claim is what keeps a run from launching twice.
- A launch refused part-way through its opening may wait for the next server's first minute check, as a launch a pause kept does.
