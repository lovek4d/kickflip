# The hub reads usage first each beat, and everything else reads that figure

Status: accepted (lovek4d/kickflip#2004)

Amends [The pause line reads every headless agent's usage, and slows the starts before it](2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md):
the run logs are still read, by the hub alone.

## Context

Every read of the usage gate listed the run-log folder and read the date and size of each log in it, thousands and
growing. A board's server did it on every rebuild and a board's watcher on every look, every 2 seconds: about a quarter
of a server's work, and most of an idle watcher's.

In the 40 newest agent logs, 157 figures followed another in the same run and none repeated it: Claude Code writes a
figure when it hears one that moved. A run hears one only in Claude's own reply, though, while a tool's result writes to
its log too, so a log written last can hold an older figure than another's. Each figure's event carries the time it was
written, `written_at`: all 3,879 in the logs kept on 12/24 did.

## Decision

- **One value.** Claude's usage is `~/.claude/kickflip/usage.json`, where the status line already saved its own. Every
  reader of the gate (boards, watchers, hooks, commands and the hub's pages) reads that file, and opens no log.
- **The hub's beat starts with it.** The `usage-reading` job is the first entry on the hub's 15-second clock in
  `shared/polls.mjs`, and it saves before it returns, so the rest of the beat, the pause check included, uses its figure.
  It also runs once as the hub starts, before the first reconcile. It lists the logs, opens them last written first, and
  stops at the first with a figure in a window still open, after 12 at most.
- **Two writers, one rule** (`shared/usage-file.mjs`), window by window, by whether the reading is dated.
  - A run log's figure is dated by its event's `written_at`. This replaces the plan's "when its log was written after the
    value's `at`": a run last told 89% that logged a tool's result would lower another run's later 90% and end the pause.
  - A dated figure newer than the saved one is the latest thing Claude said, so it replaces it, up or down and whatever
    its window. After a change of Claude account the windows can reset earlier, and the old account's figure would
    otherwise hold a pause for days.
  - A dated figure no newer than a dated one changes nothing.
  - An undated figure only raises: a higher one in the same window, or any in a later window, never an earlier one. A
    status line's is undated, since an idle session redraws an old figure at the time now, and so is a log's whose event
    has no `written_at`. A dated figure older than a status line's raises it in the same way.
  - A figure that changes nothing leaves the reading's time alone.
- **No lock.** Each write is a rename. One that loses to another is put right by the next reading.
- **A reading that fails** is logged, keeps the last value, and lets the rest of the beat run.

A pause starts on the first beat that opens the log reporting the line. That is the next beat, 15 seconds at most, unless
another run's log was written to since. In a replay of 41 real logs over 481 beats, the saved figure was behind the
latest one for 3 beats at the longest and by 2 points at most, and it fell within a window once, where dating by the
log's last write made it fall 28 times.

**With the hub down** the value stands still but for a status line that raises it. A board's server still launches by the
last value: under the line it starts work the true figure might have held, and past it, it holds work until that
window's reset, as before. A builder that then hits the limit itself is still held until the reset, which is read from its
own log. The hub reads usage again as it starts.

## Considered

- **Each reader keeping its own reading for a second, or for 5.** Every process still lists the logs, and each new
  watcher, hook or command pays for its first read.
- **Checking only the logs written in the last six hours.** It keeps the many readers and adds a rule about when a run
  is over.
- **The status line alone.** Headless runs draw none, which is how three builders reached the limit unseen.
- **Opening every recent log for the latest event.** It would close that gap of a few beats, for up to 12 logs opened a
  beat instead of about one.
- **Keeping what a log said until it changes.** The hub opens about one log a beat, and the newest is nearly always one
  being written to, so there is little to keep.
