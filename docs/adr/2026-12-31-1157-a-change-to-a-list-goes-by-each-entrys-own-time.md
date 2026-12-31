# A change to a list goes by each entry's own time

lovek4d/kickflip#2251. Amends [A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
and [A command records when it changed a setting](2026-12-26-1227-a-command-records-when-it-changed-a-setting.md),
under which a list was one setting with one time. A rule typed at 2:04 with no signal was dropped, its words with it,
when another device changed any rule of that list at 2:08.

- **A list's change always runs, and goes entry by entry.** The lists are a board's rules, the hub's rules and a board's
  picked reviewers (`LISTS`, `board/page-changes.mjs`).
- **An added rule joins,** whatever changed since.
- **An edit, a removal or a tick applies only where its own entry hasn't changed since it was made**
  (`takesEntry`, `board/made.mjs`). A removed rule keeps its time, so an older edit doesn't bring it back and a newer one
  does.
- **Each entry's time is kept beside the settings' own,** in the same file and for the same 30 days, under the list's
  name and the entry's id. A command records the entries it names, moved or not; `reviewers set` names everyone.
- **All the entries in one send share its time,** which is when the last of them was changed. An edit made at 2:04 and
  sent with a rule added at 2:12 counts as made at 2:12.

## Considered

- **The rule's own `at`.** It has no place for a removed rule or for a reviewer, and says when a change arrived.
- **A send per rule and per reviewer.** One Save would become several, each with its own answer, refusal and event.
