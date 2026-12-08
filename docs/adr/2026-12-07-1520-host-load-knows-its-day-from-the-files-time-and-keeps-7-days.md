# Host-load knows its day from the file's time and keeps 7 days

Amends the 14 days in [the load sheet accent follows busy and each tick logs its rows](2026-11-17-0010-the-load-sheet-accent-follows-busy-and-each-tick-logs-its-rows.md).

- `logHostLoad` takes the day file's day from its mtime (one stat) instead of reading the whole file each tick: the read blocked the hub's event loop, and the day files run 16-200 MB. Every line in a day file is one local day's, since the next day's first write moves it aside, so the day of its last write is the day of all of it.
- Rotated host-load files are kept 7 days, not 14.
