# The logged-out check reads only what a log gained

The check for a logged-out Claude read up to 2 MB of each open run's log on every look, from the board server's rebuild and job pass and from the hub. The hub's look, every 15 s, also read every agent record and the date of every run log, which was the largest part of its pause. Almost all of it had not changed since the look before.

## Decision

- **A log's answer is kept until the log moves.** `shared/run-log.mjs` `logEnding` keeps what a log ends on by its inode, size and modified date. A log that grew is read from the end of the last whole line read, one that got shorter or was replaced is read whole, and a line counts once its newline is written. A run's log is only ever appended to, so a longer file under the same inode is taken as grown.
- **An agent record is read again only once it changes.** `openRunLogs` keeps the log each record names while open, by the record's stamp ([A file that hasn't changed isn't read again](2026-12-25-0045-a-file-that-hasnt-changed-isnt-read-again.md)), through `keeper().readSync`.
- **A long-unwritten log isn't dated again.** The hub's look for a headless run takes only the folder's `.log` files, dates each until it finds it unwritten for 10 minutes, and no more after that. A log an open run names is dated once more when the run ends, however long it was silent, so a run that logs out and ends between two looks is seen.
- **Kept in memory only.** A restarted hub or board server reads each open log whole once, and the hub dates each log once.

## Measured

On a copy of the real records and run logs of three boards (about 3,960 records and 4,300 run logs, 4 runs open with 8 MB of log), before and after in turn, median of 9 looks. Each run had the host's turn to itself, with agents at work beside it and a load of 8 to 16 on 10 cores. Wall time, then what was read; two runs' times are both given.

| | before | after |
| --- | --- | --- |
| the hub's look, nothing changed | 88 and 142 ms; 3,964 files opened, 14.6 MB | 17 and 24 ms; 3 files, 2 KB |
| the hub's look, each open log 2 KB longer | 120 and 170 ms | 17 and 24 ms; 7 files, 11 KB |
| a board rebuild's check, nothing changed | 13 and 7 ms; 5.5 MB | 0.01 ms; nothing |
| a board rebuild's check, each log 2 KB longer | 15 and 5 ms | 0.06 and 0.08 ms; 8 KB |

A restarted hub's first look reads the open and lately written logs whole, once: 29 MB and 213 ms, against 15 MB and 511 ms for the same run's first look before.

What is left of the hub's look is one `stat` for each agent record, which are never pruned.

Considered:
- looking only at the logs open records name: a run that ends between two looks is no longer open, and a resumed run's earlier log is named by no record, so the headless finding would be lost;
- reading the records asynchronously: a `stat` costs less processor time than a promise for one, and the records are the hub's to read in turn either way.
