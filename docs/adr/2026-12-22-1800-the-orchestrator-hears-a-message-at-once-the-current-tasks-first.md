# The orchestrator hears a message at once, the current task's first

lovek4d/kickflip#1889. Amends [requests arrive as a signal, and inbox read hands over the words](2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md), [the owner's words reach the orchestrator after its next tool call](2026-11-10-1056-the-owners-words-reach-the-orchestrator-after-its-next-tool-call.md) and [the watcher runs in process on an injected sleep](2026-11-13-2215-the-watcher-runs-in-process-on-an-injected-sleep.md).

Amended by [one check stops the orchestrator acting over what the owner did unseen](2026-12-31-1035-one-check-stops-the-orchestrator-acting-over-what-the-owner-did-unseen.md): `refuseUnread` is gone, an unread message refuses every command that changes the task, and the refusal prints it, which reads it.

## Context

A message to an idle orchestrator read "waiting" for 7 to 49 seconds, median 13. The watcher took about 3 of them: it looked every 2 s, then waited 2 s more in case something else came. The rest was the orchestrator's first step, and what it did before it opened the message. The mid-turn hook also said that every new message came before the work in hand, whichever task it was on, against the rule that a task taken up is answered first.

The owner: "there shouldn't be a watcher buffer, just inform the agent. the agent should get notified first if an incoming message is in the same thread as another message it is working on, and handle it accordingly".

## Decision

- **No buffer.** The watcher (`bin/wait-events.mjs`) looks as one of its logs is written (`logChanges`, `fs.watch` on the logs' folder, heard only for the logs' own files) and exits at the first line that wakes, whoever wrote it. It also looks as it starts. The 2 s look stays for what no log's change tells: the owner, the watcher's own code, the session gone, a lifted pause, and a folder that can't be watched.
- **Half a line is no line.** A look can now land while a line is being written. `shared/retention.mjs` `logParts` leaves out a last line with no newline until it parses, as `board/files.mjs` `readLog` does, so nothing prints it and no cursor moves past it; the write that finishes it starts the next look.
- **A second reading of the session, not a second wait.** The 2 s between two readings that the session is gone used to be the batching wait. A look that would wake now reads it twice in a row, so a watcher whose session just died still leaves its events for the next one.
- **One send, one wake.** The board records the wait a message opens about half a second after the message, in the waits records. The watcher reads past a record whose every wait began at the time of an event that itself wakes for that kind of wait (`bin/event-lines.mjs` `toldAlready`), and never prints it. The field is the wait's `since`, which is the event's `ts`; a `builder-ask` event now carries its thread line's time as `at`, since the server stamps the event a moment later. A record with a reminder (`again`), any other kind of wait, and the kinds a pause holds back still wake.
- **The same task first.** The orchestrator's current task is its topic (`board/topic.mjs`). The hook lists the words on it first, to be read now and answered with what is in hand. Words on another task come after, and can wait until the current one has its answer; with no topic, or one held with `--keep`, they are to be read now. The watcher's wake lists its signals in the same order.
- **Reading comes first after a wake.** A wake with unread words prints `read first: run board.mjs --site <route> inbox read …`, with no key. With no topic held, that read takes the first task it prints ([reading the owner's words takes their task](2026-12-23-2011-reading-the-owners-words-takes-their-task.md), lovek4d/kickflip#1945). "waiting" still ends only when `inbox read` prints the words.
- **An answer doesn't cross an unread message.** The orchestrator's thread line or reply on a card with words it hasn't read is refused before it runs, naming `inbox read <key>` (`refuseUnread`). It covers every message the signal covers, a teammate's from Slack too. A planner's or builder's line, and a line brought in for someone else, are not held.

## Measured

`npm run bench` (`board/watcher.bench.mjs`): the real watcher, waits recorded 550 ms after each event, a 4 s turn before each relaunch, five rounds each. The host was busy (load 7 to 11), so the times are provisional.

| Sent | First wake, before | First wake, after | Wakes, before | Wakes, after |
|---|---|---|---|---|
| One message | 2.1 to 3.8 s, median 2.9 | 20 to 31 ms, median 29 | 1 | 1 |
| One answer tapped | 2.4 to 4.0 s, median 3.3 | 18 to 30 ms, median 21 | 1 | 1 |
| Five answers tapped 0.7 s apart | 2.0 to 3.7 s, median 2.9 | 20 to 31 ms, median 27 | 1 or 2 | 2 |

A burst costs no more than two wakes: the first tap wakes the session, and the rest are there when it relaunches the watcher.

## Consequences

- The board's own news wakes on its first line too, so builds and lands that finish while the orchestrator is idle can make more wakes than they did when 2 s gathered them.
- 2026-12-23: the board's own checks and lands open waits nobody owes, which no longer wake it ([a wait nobody owes wakes nobody](2026-12-23-0300-a-wait-nobody-owes-wakes-nobody.md)).
- A message's wake prints before the board has recorded its wait, so its `waits` line, with the next step, comes on the wake after. `inbox read` says what to do with the message meanwhile.
- `watch()` hears no change unless it is given `hear`; the command passes `logChanges`. Tests turn the watcher by its sleeps as before.
