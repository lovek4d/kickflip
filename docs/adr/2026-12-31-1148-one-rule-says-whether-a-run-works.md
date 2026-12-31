# One rule says whether a run works

Status: accepted, 2026-12-31 (lovek4d/kickflip#2198). Amends [A run works while its card's land or hand-back runs](2026-12-22-1153-a-run-works-while-its-cards-land-or-hand-back-runs.md).

## Context

A land, and a rebase or CI fix run's `builder done`, run in processes of their own, which outlive the session that started them. Each reader of whether a run works looked for itself, and the finishing card was added to them one at a time. Those that looked at the session alone did this:

- The launches due kept a relaunch the board never made, which after 10 minutes became a `launch` wait telling the orchestrator to run `builder resume`.
- That resume marked the open record, and the board started a second session in the worktree being tested.
- A build paused meanwhile resumed as its pause cleared, again with a second session.

## Decision

- **One rule, `runWorks`** (`board/run-alive.mjs`): a run works while its agent is up or its card is finishing. Each reader takes its own look at the agent, by pid, launch claim or `ps`, and asks it.
- **News goes by the agent alone** (`liveRun`). No finish reads news, so words passed for an ended session would wait unread, or be refused over by its `builder done`. So `builder resume` keeps its words while a hand-back runs with no session up, as it does for a land, and the board gives them to the builder once it ends, pushed or refused.
- **A resume or rerun the board holds for a finish is not late.** The launches due mark it `finishing`, so it opens no `launch` wait and no busy-host line, and the rerun pass looks again the next minute.
- **What acts on a process keeps to the process** (`board/stop.mjs`, `board/earlier-run.mjs`), as does `builder done`'s refusal over another open record's run (`board/builder-done.mjs` `finishesCard`): asked from inside its own hand-back, the rule would refuse it.

## Considered

- `liveRun` counting a finishing card. Words would reach a record no session reads, and a hand-back that passed would refuse over them.
- Leaving a finishing card's resume out of the launches due. The pass that starts it reads the same list, and nothing the board writes says a finish ended.
- The words marked for a rerun that the rerun pass holds. A marked resume that lasts becomes a wait telling the orchestrator to resume it, the advice this stops.
