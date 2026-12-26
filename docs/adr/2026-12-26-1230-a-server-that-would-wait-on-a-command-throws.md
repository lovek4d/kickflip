# A server that would wait on a command throws

lovek4d/kickflip#2137. Completes [Every wait on a command is listed, and the list only shrinks](2026-12-26-1040-every-wait-on-a-command-is-listed-and-the-list-only-shrinks.md) and [The hub's 15 second check never waits on a command](2026-12-26-1120-the-hubs-15-second-check-never-waits-on-a-command.md).

A tap still made a server wait on `git` or `tailscale`: closing, deleting or renaming a board, a sign-in PIN's address, a resumed build's handoff. While the command ran, the server answered nobody. The list of what a server may run had shrunk to these, and a test that reads source can't tell a new one from a file it should allow.

## Decision

- **No command a server runs holds its process.** Each path left on the list runs its commands in the background. So does what the commands' callers share: the host's heavy line, the locks it reads, and the settings file.
- **A server throws where it would wait.** The hub's and the board server's entry scripts call `refuseWaits` (`shared/waiting-command.mjs`) as they start. From then on `spawnAndWait` and `execFileAndWait` throw there, naming the server and the way out. A server started inside a test doesn't call it, since the test waits as it likes in the same process.
- **There is one list, of what runs only in a process of its own.** `shared/own-process-waiting-ceilings.json` stays, and the server's list is gone. A file on neither may not wait at all.
- **The waiting forms of helpers are gone where nothing in a process of its own needs them**: `withFileLockSync`, the settings' `updateSync` and `sleepAndWait`.
- **Two taps on one board still go one after the other**, under the board's session lock, as before.
- **The same tap sent again while the first runs gets the first one's answer**, for a board's close, reopen, delete and rename (`hub/board-routes.mjs`). The hub keeps no send ids ([A failed send retries by itself, and an X takes it back](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)), so a tap is known by its route and body. A different tap on a board that is closing or being renamed is still refused. Once the first has ended, a repeat is judged as a new tap.
- **A delete holds the manifest's lock only to drop the board.** Its git work, which can take long, runs under the board's session lock alone. The look for other boards on the same clone, the removal of that clone and the closed entry's end stay together under the manifest's lock, so no board can start on the clone meanwhile. A delete that stops partway can still be run again.

## What it costs

- A wait someone adds to a server by mistake breaks that one tap with an error, where it used to slow everyone down for a moment. The source test names it before it lands.
- What the heavy line holds is read with an await between two looks, so a caller acts on it under the line's lock, as it did.

## Considered

- **Reading `/proc/locks` on Linux** to ask whether a run is alive without a command: inside a container it leaves out a lock whose holder is outside.
- **An empty server list kept beside the other**: it would hold nothing, and its test would have a case for a file being in both.
- **Send ids for the hub's taps**: the board's taps have them because a phone retries them by itself. The hub's don't retry.
- **Setting the flag wherever a server starts**: the tests' servers share a process with tests that run git as they set up.
