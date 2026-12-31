# A blocked-until date with a space, or alone, is a time

`--blocked-until "2027-01-08 17:00"`, with a space where [the time](2026-12-10-0303-blocked-until-takes-a-time-and-ends-by-itself.md) has a T, and a bare `2027-01-08` were stored as conditions in words. The task looked blocked until that time and its block never ended.

- **A value that is nothing but a date is a time** (`hub/duration.mjs` `timeNamed`): spaces may stand for the T, and a date alone is that day at 09:00, both the host's local time. A past one is refused as any past time is. A date among other words stays a condition.
- **`item set` and `item add` print when the block ends,** worded as the board words it, so a wrong reading shows.
- **The owner's words in Blocked by are read the same way,** as an ISO time typed there already is.
- **The migration `dated-blocks` stores each such condition already on a board as its time.** One already past ends within a minute of the server's start, as it was meant to.

No entry in `board/shapes/` is due: a stored block changes value, not shape.
