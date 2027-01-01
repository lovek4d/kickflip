# An ask's move is told apart by where it came from

A move between boards is two steps, each board writing its own files: the other board files the ask and answers, then this one writes its `ask-moved` line and drops its card. A stop between them leaves the task on both boards, never on neither, as long as the answer is true. It wasn't: the [skip of an exact repeat](2026-11-13-2045-an-exact-repeat-within-30-seconds-is-skipped.md) compared only the kind, words and task, so an ask moved to another board and straight back read as the first one, and both boards dropped it.

- An ask's origin is the ask or task on another board it came from (`from`), or the hub's routed request with why it is on this board and who passed it (`originOf`). A repeat has the same origin as well as the same words, so a move back is a new ask.
- A move tried again, however long after, looks in the other board's log for an ask of the same origin and takes it rather than filing another. The sender reads the log, so it holds when that board's server is down and the ask was written straight to it.
- A move that stopped after its `ask-moved` line and before the drop is finished by running it again, as `ask move`, `ask move --next` or `handoff`.

No move has an id of its own: `from` already names the board and the ask it left, stored before any move, so a retry after a crash sends the same one. The two boards are not locked and changed together, since a move writes several files on each and a crash partway would still need cleaning up.
