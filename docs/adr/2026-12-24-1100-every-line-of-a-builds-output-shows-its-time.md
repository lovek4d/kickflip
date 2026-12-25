# Every line of a build's output shows its time into the build

Status: accepted, 2026-12-24 (lovek4d/kickflip#1943)

## Context

A build script ran for ten minutes and printed nothing, and the build sheet looked the same as it would for a hung one. Asked what the sheet should say about time, the owner answered "timestamps on each line?", and picked the time into the build over the time of day and over a time only after a pause.

## Decision

- **Each line of a build's output has its time into the build beside it**, 0:03, 6:10 or 1:02:03, in gray, for any script. Main's failure sheet draws the same.
- **While the build runs, the last row counts on**: `building…` with the time so far, `no new output (4m)` once nothing has come for a minute, or `No output yet (2m)`. It is gray and never calls a build stuck, since a quiet compile is normal. The Building… button has no time, and a long silence warns nobody. The row goes when the build ends, and a build waiting its turn has none.
- **The hub times a line by its first byte, as it arrives.** `board/build-output.mjs` makes every write of a build's log. The log stays the script's own words, which the hub reads for a failure's reason. A `.times` file beside it holds the build's start and, for each line, the byte it starts at and when that arrived. A new build starts both afresh, and the retention sweep deletes both.
- **Each write reads the log's size and last byte from the file.** A script's two pipes and the hub's own lines write to one log, so a count kept by one writer would drift. Once a new build of main starts, the old server's output is dropped (lovek4d/kickflip#1986): its pipes are still read, so it never blocks, and nothing shows what it prints after.
- **The start is in the times file**, not taken from `data/try.json`, so output written for a build that never ran, such as a refused one, has a start too.
- **`GET /api/try/log` sends the host's own time with the times**, and the page counts on from there by how long ago it read them. A device whose clock is wrong counts right.
- **The times are drawn from attributes on marks that hold no text**, so a copy has the output's blank lines and no times. Each line is a row of [the timed lines activity shares](2026-12-25-0400-activity-and-build-output-share-timed-lines.md).
- **A build script is asked to show its progress**, in its setup task: a line as each step starts and one at least every 30 seconds in a long step. Nothing checks it, and the board reads no meaning from the lines ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)).

## Consequences

- Output from before this shows without times until the next build.
- A tool that holds its output back when it isn't writing to a terminal gives all its lines the time they came out.
- Scripts that exist already print no more than they did.

## Considered

- **A script sends its step to the board**, to draw "Compiling 120 of 480" or a bar. The owner chose lines in the output.
- **Times written into the log.** Everything that reads the log would have to take them out again, a copy included.
