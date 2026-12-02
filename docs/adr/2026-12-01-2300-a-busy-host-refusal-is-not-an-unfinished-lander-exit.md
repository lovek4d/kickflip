# A busy-host refusal is not an unfinished lander exit

A lander launched just before the host turned busy reached `builder start`, was refused ("Work is held: the host is busy (...)") and exited. landStep counted any exit after a relaunch as a fault, so two such refusals read "Lander exited twice without landing" with nothing wrong.

A lander or rebase run whose log holds that refusal (`runHeld` in hub/usage.mjs) is read as `limited` is for a usage-limit exit: it spends no relaunch, so landStep reads `held` while the hold stands and `launch` once it clears.

`runHeld` matches only a user event's `tool_result` whose content is a string that, after an optional "Exit code 1" line, starts "Work is held: the host is busy (". A lander that only read a file quoting the phrase (the usage gate's source, SKILL.md, an ADR) is not matched, so it still faults when it dies unfinished instead of relaunching forever.

The launch gate already holds launches while the host is busy, so this covers only the race where the host turns busy after the launch.
