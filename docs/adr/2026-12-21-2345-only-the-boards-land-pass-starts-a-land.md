# Only the board's land pass starts a land

Status: accepted, 2026-12-21 (#1822). Amends:

- [A land started from a tool call runs as a detached lander](2026-12-10-1100-a-land-started-from-a-tool-call-runs-as-a-detached-lander.md), [A land started from the CLI runs as a detached lander it follows](2026-12-10-1530-a-land-started-from-the-cli-runs-as-a-detached-lander-it-follows.md) and [A land stops with its caller, and the board says so](2026-12-11-0930-a-land-stops-with-its-caller-and-the-board-says-so.md): `builder verified` starts no land and follows none.
- [A failed land resumes its builder](2026-12-04-0900-a-failed-land-resumes-its-builder.md): that now holds for a build with nothing to verify too.
- [One land step decides a verified card's land](2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md): what the step launches is the land itself.
- [A lander keeps its own record, and a direct land refuses unread news](2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md): a build's record closes before its land runs.

## Context

One verified build started two lands. `builder verified` landed the build in a process of its own, and the board server's land pass, which looks for verified builds waiting to land, launched a Claude session to land the same one. The pass knew only the launches it had made. The marker that refuses a second land kept main safe, but the session still ran, spent usage and wrote to the thread.

`builder verified`, `builder done` with nothing to verify, a typed `land` and the pass each started lands. The ones a command started also ended with it: stopping the command with every process under it stopped the land.

## Decision

The land pass (`board/land-pass.mjs`) is the one place a build's land starts.

- `builder verified`, `builder done` with nothing to verify, and `land` store the build as ready to land, with the words its land closes the task with, and end. They print that the board lands it and that `item thread <key>` shows the outcome. Their exit code says whether the build is ready, not whether it landed.
- No command asks for a pass. Each write to a board's data already tells its server, which runs one about a second later.
- The pass runs `land run <key>` as a detached process of the server's. A server restart leaves it running, and so does stopping the command that verified. The pass claims the launch first, as every launch does, so two passes start one land.
- A refused land resumes the build's own builder with the reason, once. A build the board can't resume keeps the reason on its land, says it on the thread, and the pass launches a session to take it up.
- The pass launches a session in one other case: the owner answered an ask the builder deferred after the build was made ready, since the answer may change the work.
- A usage pause or a busy host holds those sessions, not a land: the land uses no model, and its tests wait their own turn.
- `land stop` and `item stall` store the land as failed before they stop its process, so no pass starts it again until the orchestrator's `lander`.
- `builder resume` on a task whose land runs is refused, so its words are never lost. This replaces the direct land's check for unread news.

What still finishes in its own command, because no build waits for the pass there:

- A rebase run's or a CI fix run's `builder done`, which pushes to its open PR.
- `land` for a build outside the board's records (`--repo`, `--dir`, or no worktree recorded).
- The owner's Merge tap. The server starts `merge` for it, and the pass leaves a task held for Merge alone until a newer build is ready.

These commands, and a hand-back whose tests run first, still run in a detached process their caller follows.

## Considered

- Having the pass skip a build whose land already runs, or having `builder verified` record its land as the pass's. Both keep two owners and handle the collision.
- Having `builder verified` call the server to land. The server hears of the write anyway, and a second route in would be one more way to start a land.
- Keeping the session and dropping the process. A land that passes needs no model.
