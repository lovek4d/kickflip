# A wait's next step can be read again

Amends [a moment's rule lives in its wait's Next text](2026-11-16-0700-a-moments-rule-lives-in-its-waits-next-text.md).

That decision keeps a moment's rule in its wait's Next, not in SKILL.md. The watcher prints an unchanged wait in full once and then only names it, and what it has shown is kept by session id, which a compaction keeps. A session that compacted while a wait stayed open could lose the Next and never be shown it again, so a rule that lives only there could not be relied on.

`board.mjs waits [<file>/<id>…]` prints each open wait in full, or the named tasks' alone, as the watcher's own line. The watcher's `waits still waiting:` line names the command, so the way back is on every wake that collapses a wait and SKILL.md carries none of it.

Considered: a SessionStart hook on compaction that empties the shown waits, so the next wake prints them in full. A wait handled mid-turn would still wait for that wake, and it adds a hook for what the named command already answers.
