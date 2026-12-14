# The filter hook knows the watcher's output by its lines

The hook from [The watcher collapses repeat waits, and a hook refuses filtering
them](2026-11-15-1930-the-watcher-collapses-repeat-waits-and-a-hook-refuses-filtering-them.md) took any command naming
`.output` for a read of the watcher's output, so it refused filtered reads of every other background task's output and
searches whose pattern merely held `.output`.

Every background task's output is `<task id>.output`, so the name can't tell them apart, and `data/watcher.json` names
no file. The hook now takes a command for a read of the watcher's output when it uses `$O`, or names a `.output` file
that exists and has a line starting `waits ` or `event `. Any line counts, not just the first, since a wake can open
with the owner's signal lines and print its waits below them.

A path the hook can't read as written (another variable, a glob) passes.
