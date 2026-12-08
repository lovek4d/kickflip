# Board server and try serve logs keep 30 days

Two logs grew without bound: each board server's `~/.claude/kickflip/logs/<route>.log` and each try serve's
`data/try/<key>.log`. Measured on this host they are small (1.7 MB, 1.6 MB and 40 KB; 28 KB and 8 KB), so each takes the
30 days of the other hub logs, as the `board-server` and `try-serve` rows of `shared/retention.mjs` RETENTION.

- A board server's log is held open by the hub, so the daily sweep trims it in place, as hub.log is. The server's own output
  carries no time, so the cut follows the `--- <time> hub starting` line the hub writes at each start: `trimTimedLog` reads
  that header as a timed line, and the untimed lines after it stay with it.
- A try serve's log past its days is deleted, unless its entry in `data/try.json` is running or ready. A live serve's output
  is untimed with no header, so it cannot be trimmed in place; a serve log is rewritten whole at each start, so a live one
  is bounded by that run.
