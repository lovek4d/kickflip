# Each thread line names who acted

A thread line's `who` is the voice the page shows, and 'claude' covered the orchestrator, the board server and every agent alike, so a line couldn't be read back as who moved, held or wrote. `thread --who love` let the orchestrator write lines in the owner's name.

Decision (the owner, on the grill of the task this splits from):

- Every thread line carries an `actor` beside `who`: `{role}`, role one of owner, orchestrator, builder, planner, visual, reviewer, board or hub, and for an agent the board launched `{role, run: {key, agent, label}}`, the card and agent its builder record names and the run's name (Builder, Lander, Helper scan, Grill planner…). `who` is unchanged, so unread counts, headings and what answers the owner read as before.
- The code sets it, never a caller: every thread write goes through `cards.mjs appendThreadLine`, which stamps `actor.mjs actorNow()`. A launch stamps its agent: `KICKFLIP_ACTOR` in its environment and `?run=` on its MCP URL, with the MCP tools' role. A CLI command acts as its stamp, and as the orchestrator with none, since the orchestrator's session is the one the board never launched; an MCP call acts as its URL's run (a bad one is a 400), and the orchestrator's tools as the orchestrator. The board server acts as the board, and a request from the owner's signed-in device as the owner; the passes a write signals run as the board whoever wrote. The hub process acts as the hub. No launched process passes its stamp on (`sessions.mjs inherited`).
- `thread --who <name>` needs `--via github|slack|linear`: it only brings in a comment written there, in its author's name. The orchestrator quotes the owner's words in its own line; only the owner's own taps and typing are theirs. Comments the hub's polls bring in keep their author, their actor the hub.
- The page shows a small "by <actor>" in each status line's footer ("by orchestrator", "by you", "by T-12 lander", the card id only when the run was another card's), and on a message only when an agent the board launched wrote it (its actor has a run: "by prototype planner") or it was relayed from where it was written. The orchestrator's and the owner's own messages read none: theirs are the usual voices of a thread. A status line inside a run's row reads none, as the row names its run.
- Lines written before this keep no actor and show no "by": nothing is guessed.

Holds and skips, push lines and moving per-task audit entries to the thread are tasks of their own; they write through the same field.
