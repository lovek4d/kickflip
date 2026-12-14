# A card marked working reads working until the next write or an hour

Status: superseded by [the orchestrator works on one topic, and its line releases it](2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md) (#1651); was accepted (#1303). Adds to [thinking shows only while the session's turn holds the wait](2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md).

## Context

A card reads thinking… only while the session's turn holds a wait on it. Once the session acknowledges with a thread line and then works on the card for a long while (queries, a page, a report), the line ends the thinking and the card reads idle, though the orchestrator is busy on it.

## Decision

- **`item set <key> --working "<what>"`** marks the card as being worked on. The mark is `{text, at}` under the card's key in data/card-working.json (marks.mjs), beside acted-on.json: it is session state, not part of the card, so it stays out of the item file. `--working ""` deletes it. The MCP tool `item_set` takes `working`.
- **The card reads `working… <what>`** with a live count, in the thinking span (the same place and colour), in both places thinking shows: on a card waiting on the orchestrator and on one with no wait. It reads over thinking, since it says more.
- **The session's next thread line, reply or notes on the card end the mark**, at runCommand's seam (commands.mjs `ENDS_WORKING`), using the cards its `ACTS` names: a line from someone else, brought in with `--via`, keeps it. Its other commands on the card (a tag, a brief) keep it too.
- **An hour with no write ends it.** buildBoard gives a marked card `workingMark {text, since, until}`, `until` an hour after the later of the mark and the session's last command on the card (acted-on.json). withHub reads it against the clock on each request (working-mark.mjs `markHeld`): a held mark sets the card's `working`, `workingSince` and `workingWord` (`working… <what>`), so the page draws it through thinking's own path; one past `until` is dropped, so a crashed session can't hold it. The stale mark stays in the file until the next line or notes on the card delete it.
- The shared build's cache key includes card-working.json's stamp, as it does acted-on.json's.
- **The mark holds whether or not the watcher listens or the session is busy.** The long work it covers is when the watcher isn't listening, and the hour bounds it.

## Consequences

- The thread's live status line doesn't read the mark.
- The page redraws a card's line at `until` only when it next fetches the board.
