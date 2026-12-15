# One run holds a card at a time

Status: accepted, 2026-12-15 (#1661)

## Context

[A lander keeps its own record, and a direct land refuses unread news](2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)
put a lander on `agents/<id>@lander.json`, beside the build's main record. A card whose lander handed back now has two
build records, and the lander's started later.

`builder resume` on such a card marks the main record rerun, and the board server's take of the mark (runs.mjs
`takeRerun`) opens that record again, keeping its old `started`; only the resumed agent's own `builder start` moves it.
domain.mjs `handedBackAt` read the card's hand-back off its newest record by `started`, the lander's, closed and handed
back. So from the take until the builder checked in, the card read handed back and verified, and the land pass
(runs.mjs `landable`) launched a Lander beside the resumed builder. Each run's `builder done` then refused on the
other's open record, and the refusal named the main record "", the main record's file name with the card id cut off.

## Decision

- **A card with an open build record is not handed back.** `handedBackAt` answers null while any of the card's build
  records (not an install build, not a helper) is open, whichever started last. `landable`, the card's checking wait
  and `builder verified`'s finish all read it, so no lander, check or land starts beside a running build. The rebase
  and fix runs already wait for the card to have no open run.
- **A done that would finish the card over another live run stops.** `finishesCard` names the other record by its agent,
  main for the main record. When it is the card's other build record (main or lander) and its run still lives (its
  process, or its launch claim), the refusal names the run (its label, agent and pid) and tells this run to stop with
  `builder done --next` and leave the card to it. Any other open record, a helper's or one whose run is gone, is closed
  with its own `builder done --agent <name>`, as before.

## Consequences

A resumed builder lands its own build: its hand-back is the newest build record closed handed back, and the land that
follows goes as usual. A record left open by a run that died without closing it holds the card's land until the
board's relaunch or the orchestrator closes it, as it already held a new build's start.
