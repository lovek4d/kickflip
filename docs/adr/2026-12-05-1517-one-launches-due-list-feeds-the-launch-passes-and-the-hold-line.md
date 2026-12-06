# One launches-due list feeds the launch passes and the hold line

Status: accepted (owner, 12/05, with Implement: "Dry seam if possible")

Card #1441, from #1423. The card's busy-host line
([a busy host hold draws as the card's live status line](2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md))
worked out which launches a busy host held on its own, beside the launch passes that held them, so the two could drift,
and fix runs, rebase runs, helpers and stuck-build restarts had no line at all.

- **One list**: `domain.mjs launchesDue(items, state)` lists every launch due on the board, each `{run, key, kind,
  bumped, planner, from}`, run one of planner (queued), brief, rebase, fix, resume, rerun, helper, relaunch, restart
  and pull, each run's in bump order. It selects with the board's existing selectors (briefsDue, rebasesDue, fixesDue,
  pauseWork, pullOf, reviveStep) and nothing else selects.
- **One reader**: `runs.mjs launchState(site)` reads what the list needs beside the cards: queued planners, the
  conflict and red head each rebase and fix run was started for, the tracked builds with whether each lives and ended
  on the usage limit, the pulled cards, the board's cap (`build-turns.mjs boardCap`) and which kinds a pause holds. It
  reads no built card, since the snapshot calls it while building the board: a card stuck In Progress is read from the
  built card's `stuckSince` (it replaced `runs.mjs stuckBuilds`, whose read of the built board would recurse).
- **Who reads it**: the server's Auto check builds it once and hands it to `runs.mjs tick` and the pull; revive's
  restart pass reads its restart entries; the snapshot reads `launchState` and `buildBoard` gives each card whose due
  launch only the busy host holds its line (`busyHolds`). The hold rule is `heldFor` on the entry's kind, bump and
  planner flag in every pass.
- **Revive**: `domain.mjs reviveStep` decides what revive does with each tracked build (drop, stopped, keep, limited,
  handBack, launch); `reviveBuilders` acts on it, and the list's relaunch entries are its launch steps, so a held
  relaunch reads the same rule it launches by.
- **What changed with it**: a resume is held by its own kind's hold (a Codex build's by Codex's), not Claude's; a
  blocked card's rebase run, which launches, now reads the busy line while a busy host holds it. Landers keep their own
  step and grey line (`landStep`).
- **Left as it is**: the triage hold the pull reads is the server's, so the snapshot reads none, and a ready task an
  overnight triage holds reads the busy line while the host is busy.
