# A busy-host refusal is not an unfinished lander exit

Superseded by [A busy host holds only heavy work](2026-12-31-2350-a-busy-host-holds-only-heavy-work.md): a busy host refuses no start, so no run is marked for one.

A lander launched just before the host turned busy reached `builder start`, was refused ("Work is held: the host is busy (...)") and exited. landStep counted any exit after a relaunch as a fault, so two such refusals read "Lander exited twice without landing" with nothing wrong.

A lander or rebase run whose start was refused that way is read as `limited` is for a usage-limit exit: it spends no relaunch, so landStep reads `held` while the hold stands and `launch` once it clears.

The refused start marks the run it ran in (`actor.mjs` `actorNow`) in `data/held-starts.json`, `{<key>: when}`, and `held-starts.mjs` `stoppedByHold` counts a mark made since the run's launch (its entry's `at`), so an older mark excuses no later run. The mark has a file of its own because a launch pass writes `landers.json` and `rebases.json` whole and could drop it. It first matched the refusal's words in the run's log ([a command's result is read from its exit code and JSON](2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md)).

The launch gate already holds launches while the host is busy, so this covers only the race where the host turns busy after the launch.
