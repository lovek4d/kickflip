# Every hub log keeps its days from one retention table

Amended by [What kickflip leaves is checked as the hub starts, with no daily run](2026-12-31-0250-what-kickflip-leaves-is-checked-as-the-hub-starts-with-no-daily-run.md): the sweep deletes and trims only as the hub starts.

Amended by [every file in the logs folder goes past its days but the named ones](2026-12-30-2253-every-file-in-the-logs-folder-goes-past-its-days.md): run logs are pruned as an agent launches too, and updates' logs share the run logs' row.

Amended by [a run's log is named by logName](2026-12-30-1652-a-runs-log-is-named-by-logname.md): a Merge tap's log keeps 7 days with the agent and land logs.

Amended by [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): limbo-waits is gone, with its row.

Amended by [every setting change is an audit line, kept for good](2026-12-24-0951-every-setting-change-is-an-audit-line-kept-for-good.md): the sweep keeps an old audit day's setting lines.

Extends [run logs and land taps keep 7 days, and a live run keeps its log](2026-12-01-2200-run-logs-and-land-taps-keep-7-days-and-a-live-run-keeps-its-log.md) and [host-load knows its day from the file's time and keeps 7 days](2026-12-07-1520-host-load-knows-its-day-from-the-files-time-and-keeps-7-days.md).

The logs growth audit found logs nobody bounded: limbo-waits, auto-restarts, script logs and pids, and hub.log grew for good, and the audit logs rewrote themselves whole to drop their old lines. Agreed with the owner (12/07): every log keeps 30 days, but host-load (7, for its size) and the agent and land logs (7, as before).

- **One table.** `shared/retention.mjs` `RETENTION` names each log's days; host-load, the audit, auto-restarts, the board server's limbo-waits and the hub's daily sweep (hub/leftovers.mjs) read it.
- **A line log is one file per local day.** The hub's and each board's audit, auto-restarts and limbo-waits append to `<name>-<YYYY-MM-DD>.jsonl` beside the name they had (`audit.jsonl` → `audit-2026-12-07.jsonl`). A read reads the day files its window needs. Nothing is rewritten, so the audit's trim on append (read the whole log, write it back) is gone. The daily sweep deletes each day file past its log's days. The single file a log was before becomes, at the first sweep, the day file of its last write, so its lines stay readable until that day ages out.
- **Per-run logs stay one file per run**, swept by their last write: agent logs and land logs and taps 7 days, a script run's log and pid and the last kickflip update's log 30.
- **hub.log stays one file**, since launchd or systemd opens it to append. The daily sweep trims it in place: the lines before the first timed line within 30 days go, an untimed line going with the timed line before it. The read and write are one synchronous step in the hub, so no line the hub logs meanwhile is lost.
- **Fewer untimed and repeated lines in hub.log.** The hub hands its time-stamping log to the try manager (hub/try.mjs `setTryLog`), and a try port's line repeated each tick, such as its mapping found gone, is written once per change: again only once a tick finds the mapping right, or the line differs.

Not changed: events.jsonl and the waits records, which a later change moves onto the same day files. The board servers' own logs in `~/.claude/kickflip/logs/<route>.log` and the try serves' logs are not swept.
