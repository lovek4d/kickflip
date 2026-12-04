# What only the skill carried moves into its moment's words

Follows [a moment's rule lives in its wait's Next text](2026-11-16-0700-a-moments-rule-lives-in-its-waits-next-text.md) and [a wait's next step can be read again](2026-12-04-1409-a-waits-next-step-can-be-read-again.md).

An audit of SKILL.md found about 3,000 words that no wait, event line, command, help text or brief said: a session that lost them, by a cut or a compaction, would run the overnight triage, a GitHub tick or an incoming review from memory. Before SKILL.md is cut, each of those rules is said where its moment is, so the cut can drop the skill's copy.

Each rule's home is what the session reads at that moment:

| Rule | Home |
|---|---|
| The overnight triage's steps, and the description check when the event asks for it | the triage wait's Next (`board/domain.mjs` triageWaitOf) |
| An incoming review's steps: overlap first, what the board's work adds, line-level only when due, repeat nothing, hold with `--state needs` | the last line `review overlap` prints; the pr-review wait and line point at it |
| What one GitHub tick is | the `check-github` and `github-change` lines |
| A routed ask that isn't this board's goes on with `ask move --next` | the intake wait of an ask the Router filed |
| A Found call is filed as a task; a rebase run that hands back is tried once; an owner step goes on with `item set --owner-step` | the calls wait |
| An owner-step check that can't run: fix or drop it, and one thread line | the `owner-check-broken` line |
| The owner's words on a building task reach its builder only through `builder resume --quote`; a note after a final visual owes the next one | the reply wait, on those tasks |
| A review or audit task ends on its report, a question per finding and `thread --close` | the limbo wait once its reviewer posted |
| An answer that settles another question is resolved, with `--close` or `--implement` when it ends the task | the answer wait |
| An architecture review follows improve-codebase-architecture inside its scope, then `arch file` | the arch-review wait |
| A wrong wait is a fix task | the still-waiting reminder line |
| Run the watcher as a background task, never with `&` | `join`'s `runWatcher`, and the Stop hook's relaunch line |
| Don't relaunch after a handover or a removed route | the `handed-over` and `site-removed` lines |
| A paused or busy host: start nothing by hand | a `host busy` line and a `held:` line after the pause line |
| A link line: fix what is yours, tell the owner the rest | each `link` line |
| A design problem behind a bug fix is a `Design:` call | the builder brief |
| A page change's PR carries screenshots | the default PR guide in the builder brief |
| A question changing today's behaviour has an `existing: true` option | `question add` help |
| Board work is a board agent, not an in-process subagent | `agent launch` help |
| Board code lives in `board/`; ADR naming; hand commits' standard | AGENTS.md |

SKILL.md keeps its copy until the cut task removes it, and `bin/event-lines.test.mjs` no longer pins the Incoming reviews section, since the pr-review line no longer points at it.

Left out, as general agent behaviour rather than kickflip's: retries, permission denials, tool choice.

Considered: one `board.mjs` command per moment that prints its steps (`triage brief`, `tick`). A command the session has to remember to run is the same gap the skill had; the wait and the line print on the wake that needs them.
