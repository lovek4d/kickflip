# Every change the sidebar draws is sent as it is made

Status: accepted (owner, lovek4d/kickflip#2055)

Amends [A busy host shows only on the Hub row and the logo dot](2026-11-06-1305-a-busy-host-shows-only-on-the-hub-row-and-the-logo-dot.md) and [the browser's polls ride the change stream](2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md).

## Context

The owner saw tasks held for a busy host while the sidebar said healthy. The two read one check of the host, but the Hub row waited until it had been busy for a minute, which the owner had asked for in lovek4d/kickflip#613: "maybe we should only show busy if it has been busy for at least 1m". A spell of a minute or less never showed.

The hub's 15-second look also ran beside that beat's checks, so what they wrote waited for the next one, and nothing told a board that the host had eased: its held work waited for the board's own minute pass.

Asked when the sidebar should say busy, the owner picked "At the same moment tasks are held", and: "the sidebar in general should update whenever data is available, or on 15 second heartbeat. everything should ride the same events".

## Decision

- **One rule for busy.** The Hub row and the logo dot read busy from the first reading that holds work, unless a pause is on. The minute is gone.
- **A pass that writes what the sidebar draws reports as it ends** (`hub/hub.mjs` `drawn`, `hub/stream.mjs` `check`). It doesn't say what it changed: the stream reads the sidebar and sends it only if it differs from the last one sent, with the `hub` signal, so an open Hub page follows. Every check of the tick goes through it in one place. Passes ending within 300 ms share one read.
- **The 15-second look is the heartbeat,** for what nothing reports. It runs once its tick's checks have written, or 3 seconds on when one is still running, which reports for itself as it ends.
- **One read of the sidebar at a time.** Asks made during one share the next, so an older answer never lands on a newer one.
- **A gate that turns tells every board** (`hub/gate-checks.mjs`, `tellBoard`): the host turning busy or easing, a usage pause or Pause hub, the near band, Keep going, Codex's line. Each board then redraws and runs its launch checks at once. A figure or a reason that moves turns nothing.
- **No other timer fetches the sidebar.** `sidebar.js` keeps the one that counts its minutes on, which reads nothing. The Host load sheet's own 15-second reading stays, while it is open: it reads the host, not the sidebar.

## What the sidebar draws, and what sends it

| Drawn | Written by | Sent |
|---|---|---|
| A board's status word, chips and Action needed | the board | its change signal |
| Listening | the watcher's file, a session wake, the logged-out check, the GitHub poll's listening check | the file's watch; the end of the tick's session check; the poll's end |
| A site up, starting or down | the hub's reconcile, a server's exit | the pass's end; the exit |
| A server that didn't come back | the hung check | its end |
| Busy | the machine check | its end, seconds later than the others while it names what fills the memory |
| Paused | the usage check; Hub settings | its end; the save |
| Usage bars | the hub's usage reading, a session's status line | the same beat's checks; the heartbeat |
| The moon | the presence check, a tap or key on a page | at once |
| Starting rows | New and Retry, the clone, the settling check | at once; its percent as it moves; the check's end |
| The main CI fault | the GitHub poll | its end |
| The Slack fault | the Slack poll | its end; its ten minutes passing, the heartbeat |
| Notifications | Hub settings | the save |
| A page's lessons, a course's session, a site's icon, title or newest change | files outside the hub | the heartbeat |
| A board's context percent | the session's status line | the heartbeat |

## Considered

- **Each writer comparing what it wrote and calling refresh.** Every check would need its own idea of what the sidebar draws, and one that forgot would be late again. Comparing the sidebar itself needs none.
- **Watching the status line's files.** Every session on the host writes them at each redraw, and a percent up to 15 seconds old misleads nobody.

## Consequences

- The orange dot comes and goes more often: about 16 of a week's 102 busy spells ended too soon to have shown.
- A beat reads the sidebar once or a few times instead of once, only while a page is open.
