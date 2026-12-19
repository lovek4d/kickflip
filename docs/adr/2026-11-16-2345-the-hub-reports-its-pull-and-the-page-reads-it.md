# The hub reports its pull and the page reads it

A tap on the hub page's version used to answer `pulling 0.17.2…` and stop there: the pull ends in a hub restart, and nothing told the page the pull was over.

The pull's state is the hub's, so every page draws it, not just the one that tapped. `upgrade.mjs` keeps it, `pull()` → `{state: 'idle' | 'pulling' | 'failed', latest?, error?}`, and the hub page's data carries it as `update.pull` beside `update.latest`. A failure (the update exited non-zero, was killed, threw, or exited OK but left the old version installed) stays until the next pull begins. Nothing is written for the restart: the restart is itself the answer, since the new hub reports its running version as `version`.

A page reads, in this order:

- `update.pull` failed: red `update failed: <reason>`; a tap pulls again.
- `update.pull` pulling: orange `pulling <latest>…`. While it shows, the page reads `/_hub/api/hub` every 2 seconds; the hub being down meanwhile (it restarts) leaves it pulling. Past 330 tries (the 10-minute pull limit plus the restart) it reads red `the hub hasn’t come back. Is the host awake?`.
- otherwise the answer to the page's own tap (`checking…`, `up to date`, a clone's commit, a failed check).

So a page opened or reloaded mid-pull, or on another device, reads what the tapping page does. Once the hub's `version` differs from the one the page read when it began following, the pull is over: the version row shows the new version and the reading stops. The page never asks for a reload, since the version it loaded with is a saved copy's and can be older than the app it runs; the sidebar's New version banner is the one place that asks, when the app's own files changed. (An earlier version of this ADR drew a green `updated, reload` row for that case.)

The note's kind (`info`, `pulling`, `failed`) picks its colour in place of a test on its text.
