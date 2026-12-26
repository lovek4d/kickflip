# Noticing new code or lines reads only what moved

The hub hashed its own code and each board server's on every check, and a watcher hashed its code and read today's logs whole every 2 s, nearly always to find nothing new. Making the hash is the cost: it reads every file. This changes how a change is looked for, not what follows it, as decided in [A board server whose code changed on disk restarts once its board has no running builder](2026-11-04-0056-a-board-server-whose-code-changed-restarts-between-builders.md) and [A watcher exits by itself when its own code changes](2026-12-09-1230-a-watcher-exits-by-itself-when-its-own-code-changes.md).

**A file's mark says whether to read it.** `shared/file-mark.mjs` takes its modification and change times to the nanosecond, its size and its inode. The time of the change can't be set back, so an edit of the same size within a second of the last look still shows.

**The hash still decides whether the code changed.** `shared/code-stamp.mjs` `codeOf` is the one check for the hub, each board and each watcher. It reads and hashes the import graph again only once a mark moved, so a file saved again with the same content restarts nothing. A missing import is marked too, so the file is noticed when it appears.

**The marks are taken before the read.** A file saved while the rest are still being read has moved on the next look. They are kept in memory only, so a restarted process reads once.

**A watcher reads its logs again only when one moves.** The rest of its pass runs as before on the lines it kept: a lifted pause, its owner and a session that closed show in no log.

**A failed read is not kept.** A file that is there but couldn't be read is read again on the next look, though nothing moved ([A failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)).

Considered:
- trusting the mark alone, with no hash: a save with the same content, or a checkout that rewrites a file, would restart the server.
- watching the files (`fs.watch`): a watcher per file of the graph, and a lost event would hide new code for good.
