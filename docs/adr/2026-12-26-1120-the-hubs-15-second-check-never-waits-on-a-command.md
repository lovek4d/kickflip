# The hub's 15 second check never waits on a command

lovek4d/kickflip#2136. Follows [Every wait on a command is listed, and the list only shrinks](2026-12-26-1040-every-wait-on-a-command-is-listed-and-the-list-only-shrinks.md).

The hub answers every page, every board and every agent from one thread, and its 15 second check ran `ps`, `git`, `sysctl`, `vm_stat` and `security` on that thread, `ps` several times over. While one ran, nobody was answered, and on a loaded Mac one `ps` can take seconds.

## Decision

- **Every command on the hub's clock runs in the background.** So do the same helpers where a board's server calls them. `ps` (`hub/live.mjs`) and all that asks it give a promise.
- **One `ps` answers a whole check.** `hub/one-check.mjs` `sharedPs` asks for the table of every process at the check's first question, and answers the rest of that check from it. The pages redrawn up to 5 seconds after the check began share it.
- **A shared answer calls nothing alive that has ended.** Signal 0 still tells, at each question, whether a process runs. One in the table that has ended is left out, and one that runs and isn't in the table is asked about afresh. What starts or stops a session asks `ps` again just before it does.
- **A `ps` past 3 seconds is killed and is no answer.** As before, no answer means unknown: no session is closed, no outage is recorded and no agent is marked gone.
- **A job that finds its last run still going is skipped, not queued.** This is held for each job of the check, not for the check as a whole: the check also starts boards and builds, which can take minutes, and one slow job must not stop the usage reading or the rest.
- **A board's minute checks run on the clock's minute plus an offset of its own**, under 10 seconds and taken from its folder's name (`board/minute.mjs`). A 09:00 schedule fires within those seconds of 09:00, where it used to fire up to a minute late, and the host's boards don't all run their checks in the same second.

## Measured

The hub before and after ran side by side for the same minute, twice, each time with no other heavy job of the host's line. Each had 8 boards, their sessions and watchers, and one open page, and its health address was asked every 10 ms.

| | Before, run 1 | After, run 1 | Before, run 2 | After, run 2 |
| --- | --- | --- | --- | --- |
| Longest silence | 127.5 ms | 20.7 ms | 87.4 ms | 39.5 ms |
| Answers slower than 50 ms | 22 | 0 | 14 | 0 |
| Commands the hub waited on | 155 | 0 | 155 | 0 |
| Commands the board servers waited on | 96 | 0 | 96 | 0 |

The tailnet was a stand-in and neither copy was a git checkout, so the hub's look at its own code and its `tailscale` calls weren't in it.

## What still waits

What a tap ran, none of it in either minute. It has since stopped too: [A server that would wait on a command throws](2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md).

## Considered

- **A `ps` per question, in the background**: nothing waits, but a check starts several at once on a Mac that is already loaded.
- **Keeping one `ps` answer until the next check**: a page opened between checks would show a session that has since started or ended wrongly for longer than it does now.
- **One offset for all boards, or a random one**: the first moves the pile-up a few seconds along, the second changes a schedule's second at every restart.
