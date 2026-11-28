# A status line is one sentence

A status line the board writes is one sentence, never two joined by a period. Six kinds joined two and now read as one:

- paused: "Paused at usage limit" for the usage pause, "Paused: <words>" for any other cause. The phase and "It resumes once…" are gone; the Resumed line says when it does.
- cant-start-yet is gone: the card's footer already says what blocks it. The bump's own line, "Bumped to top of lane", is the one the Bump tap writes for every lane (domain.mjs COMMANDS bumped).
- check-passed: "Check passed: <found>". The close posts its own "Marked done" line.
- release-published: "Published <version> to <target>". The watch passes npm when it read the package there; a release it can't name a target for reads "Published <version>".
- lander-handoff: "Not merged yet: tests failed" or "Not merged yet: rebase conflicts". The builder's relaunch is immediate, so the line doesn't promise it.
- land-failed: "Not merged: <why>". The Merge button already shows.

hub-lines.test.mjs fails any kind whose words hold ". " at its longest inputs.
