# Blocked by names another board's task or a PR

A card's `--blocked-by` used to take only cards on its own board. Two waits had no home: a task waiting on another
board's task, and a task waiting on a PR outside any card, such as a teammate's. Both were written as a plain
`--blocked-until` condition, which nothing clears on its own.

## Decision

A dep is one of three forms, read by one parser (`board/deps.mjs parseDep`):

- a card on this board, `<id>` or `<file>/<id>`, as before;
- another board's task, `<route>:<file>/<id>`, its route a board site under the hub's sites;
- a PR, `owner/repo#<n>`, with `#<n>` naming one in the board's repo, stored in the full form.

`--blocked-by` checks each one when it is added: the other board and its task must exist (not this board's own
route), and gh must read the PR. A dep the card already has isn't read again on an edit. `--blocks`, `--split-into`
and `item add --ask` still take only this board's cards.

A card waits on a dep outside the board until its end is recorded on the card, in `deps_ended {<dep>: {at, how}}`.
The snapshot reads that field and nothing on another board or GitHub, so a block holds without the other board
being read on every draw. Ends are written by:

- the other board's close (`cards.mjs endOnOtherBoards`), which finds every open card on any board naming
  `<route>:<key>`: `done` when it landed, `closed` when it didn't;
- the hub's GitHub check, which polls each PR an open card is blocked by (`boards.mjs depPRsOf`) beside the PRs the
  cards hold: `merged`, or `closed` when it closed unmerged;
- `--blocked-by` itself, when the task or PR has already ended.

Once nothing else blocks the card, the end goes through the one block-end step (`blockEnded`) with a line:
"Unblocked: <route>:<file>/<id> is done" or "… closed without landing", "Unblocked: owner/repo#n merged" or
"… closed without merging". A task closed without landing and a PR closed unmerged leave the check that the task
still applies, as a board's own blocker closing without landing does. An end is recorded once, so a reopened task
or PR doesn't block again, as with a reopened card on the board.

The card's Blocked by row and its footer link each outside dep: a task to its card on the other board's page, a PR to
GitHub.

## Considered

- **Dropping the PR form.** A PR on a task closes that task when it merges, so waiting on the task covers it. The
  owner kept it: blocking on a teammate's PR, which no card holds, is a real wait.
- **The snapshot reading the other board's card.** It would follow a reopen, but every draw would read every
  board a card names, and a board that is gone would break the draw. The recorded end is read like any other field.

## Limits

- A board on another hub (`<hub>/<route>`) isn't a dep form: the close and the check run on this host's boards.
- The other board must run this code for its close to reach a waiting card; a card whose blocker closed first is
  recorded at once when the dep is added.
