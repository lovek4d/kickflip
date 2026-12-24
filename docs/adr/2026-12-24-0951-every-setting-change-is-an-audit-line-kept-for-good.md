# Every setting change is an audit line, kept for good

Amends [the hub and each board keep an audit log of the calls their code makes](2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md), [every hub log keeps its days from one retention table](2026-12-07-1647-every-hub-log-keeps-its-days-from-one-retention-table.md) and [a hub export is an allowlisted zip](2026-12-09-1630-a-hub-export-is-an-allowlisted-zip-read-under-the-board-locks.md).

Nobody could say who turned a setting off. A Board setting's change told the board's session the new value only, some told nobody, and Hub settings, schedules, scripts, rules and permission switches left no record. A setting is no task's, so its record isn't on a thread. Agreed with the owner (12/23): every setting the owner or an agent can change, the code's own changes too, kept for good in the same audit log.

**The line.** `{at, call: 'setting', setting, old, new, actor}` in the audit log of the board whose setting it is, else the hub's. `actor` is the one thread lines carry ([each thread line names who acted](2026-12-07-2300-each-thread-line-names-who-acted.md)). `old` or `new` is absent where the setting was or is unset: the line says what is stored, not the default that stood in for it. A save that moves nothing writes nothing.

**Written where the file is saved.** `shared/setting-audit.mjs` compares a settings file before and after in the one place that saves it: settings.json, slack.json, reviewers.json, the manifest, and in `editJSON` a board's board.json and scripts-home.json, which covers migrations and renames as well as the settings pages. So a key added later is recorded with nothing to remember. One list there names the keys that are the code's running state (a schedule's next fire, the Tailscale pick, the install choice, a board's home stamp), which get no line. The manifest is the other way round, nearly all running state, so its settings are the ones listed. A rule, schedule or reviewer is a line of its own, by its id.

**A Board default is one line** in the hub's log, with `boards`, the ones that take it, and `from`, the backlog answer. The marks it leaves in those boards' board.json get none.

**Keys are never kept.** The Linear key and the push key are recorded as set, replaced or removed, with the workspace where there is one. Scripts and rules are kept in full, and a script can hold a secret someone typed into it, so every audit file is mode 0600, set on each append, and `kickflip export --hub`, which takes no script, leaves the script lines out. A board's own export carries its scripts already, so it carries the lines.

**Kept for good.** The daily sweep replaces a day file past 30 days by its setting lines, through a rename, and deletes one that has none. An append only ever goes to its own day's file, so nothing is written to a file that old.

**Who.** A POST to `/_hub/settings/` runs as the owner, since only a signed-in device reaches it. The hub's own work over it, the boards it moves off Linear and the Slack poll, runs as the hub. A `kickflip` command with no launch stamp is the orchestrator's in a Claude Code session, told by `CLAUDECODE`, and the owner's in a terminal.

**Read back** with `board.mjs --site <route> audit --settings` and `kickflip audit --settings`, one line each, however old. The plain `audit` shows the last 30 days' among the calls.

Not settings, so not recorded: signed-in devices, reminders and phone subscriptions, which are things the owner adds and removes rather than a value that moves.
