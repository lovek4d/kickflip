# Agent wait closes a helper whose process exited

A write helper whose process ended on an API error, before it committed or ran `builder done`, couldn't be closed (lovek4d/kickflip#1520). `agent wait` refused, saying the process exited, and left the helper's record open; `agent merge` refused an open helper and pointed back at `agent wait`. The open record, its process gone, also read as the card's silent builder, so the card kept a stale wait ("Find out why the builder went silent") with nothing left to restart.

Amends [the implementer limit counts agents, and any agent on a card can ask the board for helpers](2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md):

- **Wait closes it.** When `agent wait` finds the helper's process gone without its done, it closes the helper's record marked `exited`, and prints that it is closed with nothing to merge and the spawner does its task itself. A later wait prints the same.
- **Merge merges nothing.** `agent merge` on an exited helper succeeds and says there is nothing to merge. It leaves the helper's worktree and branch where they are, since the spawner may do the helper's task from what the helper left there.
- **The stale wait goes.** A closed record is no running agent, so once no helper or builder runs on the card it no longer reads as a silent builder.

The helper's spawner commands (`agent launch`, `agent wait`, `agent merge`) moved from `board/runs.mjs` and `board/commands.mjs` into `board/helpers.mjs`, as both files sat at their size ceilings.
