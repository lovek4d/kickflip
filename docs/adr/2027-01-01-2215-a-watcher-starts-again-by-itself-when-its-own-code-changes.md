# A watcher starts again by itself when its own code changes

lovek4d/kickflip#2344, 2027-01-01.

Amends [a watcher exits by itself when its own code changes](2026-12-09-1230-a-watcher-exits-by-itself-when-its-own-code-changes.md): it still notices by the same stamp, and exits only when it can't start again.

## Context

A watcher whose code changed exited, and the exit woke its session only to launch it again. On four boards, 417 of 1,635 wakes from 2026-12-29 to 2027-01-01 were this one, about $66 at list price.

## Decision

**The watcher goes on as the new code in its own process.** `process.execve` replaces the program a process runs and keeps the process: its pid, its parent, its command line and its output. So the session's background task never ends, nothing is printed, and `data/watcher.json`, the Stop hook, the "not listening" check and the stop of an older watcher go on naming the right process.

- It starts again once two looks in a row find the same changed code, since a land writes its files one by one. Until then it takes no event.
- It loads the new code in a process of its own first. Code that doesn't load would end the watcher with an error.
- What the new code is told is the stamp it was started for, so a change made while it started is noticed, and the session's processes as the watcher first saw them, so a session that died meanwhile still reads as gone.
- `since` and `last_wake` in `data/watcher.json` stay. They bound the session's turn, and a restart ends none.
- Its place in the logs is its cursor, as for any watcher, so a line written meanwhile wakes the session.

**Where it can't, it exits** with `watcher-updated: …` and the session relaunches it, as before: the new code doesn't load, or node is older than 22.15, which has no `execve`.

## Rejected

- A small outer process that runs the watcher as its child. It would need its own pid in `data/watcher.json`, a stop passed on to the child, the session's death seen through one more process, and a rule that it hardly ever changes.

## Known limits

- Node calls `execve` experimental.
- These wakes kept a quiet session's prompt cache warm. Without them it goes idle after an hour and starts fresh on the next news, as designed.
