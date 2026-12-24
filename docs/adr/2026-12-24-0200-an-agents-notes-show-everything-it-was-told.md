# An agent's notes show everything it was told

Status: accepted, 2026-12-24 (lovek4d/kickflip#1938)

## Context

An agent's notes showed only what the agent wrote. Its brief, the orchestrator's words, a failed land's output and an update sent while it ran were in the prompt, or on the record as `news` until the agent read them, and then gone.

The same words could be lost before the agent read them. The board took a resume's cause and news off the record before the launch and put them back if the launch failed, so a write back that failed too, or a server that stopped between the two, left a build that never resumed and nothing saying why.

## Decision

- What a run is told is kept beside its notes log, in `data/run-notes/<card>-<start>.told.json`, which the board alone writes and the record names as `told`. An entry is `{id, at, from, text, line, read?}`: who sent it and when, its whole text, how many lines the log held then, and when the agent got it.
- An entry is written as the words are sent, before anything is launched or marked. The entries replace the record's `news`: one with no `read` waits for the agent, and its next command, its resume or its own `builder start` gives it every one that waits and marks those read. A migration moves news already waiting.
- A launch keeps its prompt as the first entry, the brief, before it launches, and marks it read once the agent is up. A launch tried again replaces a brief no agent got. A resume after a pause is kept the same way.
- A resume's cause, `rerun` or `pause`, stays on the record as `taken` while its launch runs, and goes once the launch is up. The launch claim still lets one launch take it. A server that stops in between leaves the mark and the unread words, and the next pass resumes the build with them.
- The page draws the entries among the log's lines, each under a heading with its sender and time. A resumed row opens at the words it resumed with (`resume.told_from`), so its agent writes no "## Resumed" heading.
- A stop takes the mark off, one under way included, and leaves the unread words for a later resume.

## Considered

- **The board writes into the agent's log.** The agent sends its log whole each time, which would write over the board's words.
- **The server joins both into one markdown file.** A code fence left open in a brief or a test's output would swallow all that follows, and the times would be the server's, not the reader's. The API answers both and the page orders them.
- **Keeping `news` on the record beside the entries.** Two places to say whether a word was read can disagree.

## Consequences

A server that stops after the agent's process starts and before its launch is recorded may give an agent its words twice. Losing them is worse.

A run from before this has no `told`, and its notes show as they did.
