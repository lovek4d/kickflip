# A start's session is known by its short id until its record shows

Amends [the hub joins a board for the orchestrator it starts](2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md), on a start whose session has no record in time.

`claude --bg` prints a short id and returns. The hub then looked about 10 seconds for a session record with that id. When none showed, it dropped the id and reported the start as failed, while the session went on. The board had no session recorded, so its next start ran a second orchestrator, and both acted on the owner's messages. A stand-in Claude whose record came after 15 seconds reproduced it, through the hub's check and through a start by hand. No start recorded on the owner's Mac had taken over 5 seconds.

## Decision

- **The short id is saved as `pending`** on the board's owner record, or on a course's `starting` record, in place of a session. It is saved as soon as it is printed, so a hub that ends during the look still knows the session.
- **The look is 15 seconds.** The owner: "wait 15 seconds as well". A start with no record by then is still reported as failed.
- **A pending session is taken up once a live record has its id.** The hub's session check looks on each pass: the session becomes the owner, takes the start mark and gets the join handshake, as a start in time does. A failed outage counts as a start under way again, with its 5 minutes to listen.
- **Nothing starts beside a pending session.** A start first takes it up, and is then refused as live, or stops it by its short id. When that stop fails, nothing starts, the id stays and the start's failure says why.
- **An id Claude no longer knows counts as stopped.** `claude stop` exits 1 for it as for any failure, so the hub then reads `claude agents --json --all`: a list without the id means the session is gone. No list means the stop failed.
- **A resume that comes back as a copy is the same case**, on a board and on a course's page. The old session's place in the events becomes the start mark.
- **Exit, close, rename and a course's Dismiss settle a pending session first**, since each would otherwise leave it running with nothing naming it.
- **A wait for a board's session lock lasts 120 seconds**, up from 90, so it outlasts a start with its stop and its longer look. The lock's holder renews it, so a long start isn't taken over.

No time limit decides whether a session exists.

## Checked first

On Claude Code 2.1.358, with one throwaway session: `claude stop <short id>` right after `claude --bg`, before any session record, exits 0 and no record ever shows. A second stop exits 0 too. Once Claude has forgotten the id, stop exits 1 and `claude agents --json --all` leaves it out.

What waits on a start and outlasts it already: `kickflip attach` has no time limit of its own, an outage gets 5 minutes, and a Starting row 15 (a course's 45).

## Considered

- **A longer look alone**: it makes the fault rarer and leaves it there.
- **Counting a start as gone after some time**: a guess, which a slow enough Mac breaks.

## Known gap

`claude --bg` ended at its 60 second limit before it prints an id leaves nothing to name the session by.
