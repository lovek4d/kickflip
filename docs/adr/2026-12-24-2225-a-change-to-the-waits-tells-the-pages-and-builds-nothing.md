# A change to the waits tells the pages and builds nothing

Status: accepted (lovek4d/kickflip#1991)

Amends [Every process writes a board's data through one files module](2026-11-17-0521-every-process-writes-site-data-through-one-files-module.md):
every append of an event tells the board, but one of a waits record doesn't.

## Context

A file saved through `board/files.mjs` tells its board server, which steps the data version, signals the pages and runs
the checks, unless the write says `told: false`. The list of what waits on the orchestrator (`data/orchestrator-waits.json`)
and its log (`data/waits-history-<day>.jsonl`) were saved the ordinary way. So each time the server's own check changed the
list, it rebuilt the whole board and ran every check again, though the build reads neither file: a page's answer adds the
list on each read (`waitsShown` in `board/server.mjs`).

## Decision

- **Both are saved without telling the board.** The list is written with `told: false`, and `appendEvents` tells the
  board of an event but never of a waits record. One of the two told would still cost the rebuild.
- **The check signals the open pages itself** once the list is saved. A page then reads the board as it is already built,
  with the new list. While a change signal is already due, the check sends none: that one brings the new list too, and a
  page reading before it would start a build the pending change makes stale.
- **No table says what each file sets off.** A file no code singles out still counts as the board's, so a new one can't
  leave a page stale.
- **A test fails if a build opens either file** (`board/server-builds.test.mjs`).

## Consequences

- One new wait on a copy of the hub's own board (352 tasks), with a page open, went from two builds to one, and from 741 ms
  of processor time to 484 (medians of four, run alone at a load of about 7). The page still got both signals.
- The orchestrator's watcher wakes as before: it watches the log in `data/` itself.
- The checks no longer run a second time on the waits check's own save. None of them reads the list.
