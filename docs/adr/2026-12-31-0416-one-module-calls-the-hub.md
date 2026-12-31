# One module calls the hub

lovek4d/kickflip#2256, from the architecture review. Amends [A stopping board takes no new work and has 15 seconds to finish](2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md).

Each command, and the board server, worked out the hub's address and read its answers its own way. So each met a restarting hub differently: `kickflip join`, restarting a session, read the plain-text refusal as JSON and showed a parse error.

## Decision

`shared/hub-call.mjs` is how a command and a board server call the hub.

- **The address** is this host's, at `KICKFLIP_HUB_PORT`, else 4500. Nothing else names the default.
- **An answer that isn't JSON is a failure carrying its words**, `{error}`, the shape of the hub's own refusals, so a caller reads one thing. One with a 2xx status is passed on as a 502, since something other than the hub answered.
- **A change a restarting hub turns away is sent again** once the hub answers, for 45 tries a second apart, as a page's change is (`ui.js` throughRestart). It did nothing the first time, so it is safe to send. After that the refusal's words are the answer. A board server that is stopping passes the refusal on at once, as its stop waits for the call and the hub's waits for its stop.
- **A stopping hub refuses a Build, a Kill and a Pull this way too**, as it does every other change, so `kickflip board build` sends its own again. A Kill names its build, so sent again it ends no other ([A Kill names the build it was tapped on](2026-12-31-1611-a-kill-names-the-build-it-was-tapped-on.md)).
- **Each caller keeps its own time limit and its own words** for a hub that doesn't answer.

The PermissionDenied hook takes only the address: it sends its input on as it came, and a stopping hub takes it.

## Considered

- **Leaving each command to say "run it again".** The words are right, but the page already sends such a change again by itself, and nothing is gained by asking a person to.
- **Sending again only for `join`.** A second rule for the same refusal.

## Consequences

`kickflip poll-now`, `kickflip handoff` and the poll a new board's join runs now wait out a restart too, where they failed or queued.
