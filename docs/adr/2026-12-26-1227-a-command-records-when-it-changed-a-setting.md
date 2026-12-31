# A command records when it changed a setting

lovek4d/kickflip#2148. Amends [A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md),
under which only a page's change carried a time. A phone out of reach could keep retrying a setting, a command could
change the same one meanwhile, and the phone's older change then won. It broke the owner's rule that the last change
wins. Amended by [A change to a list goes by each entry's own time](2026-12-31-1157-a-change-to-a-list-goes-by-each-entrys-own-time.md):
a command that changes a rule or a board's reviewers records each it names as well.

- **Each function that saves a setting records it** (`savedSettings`, `board/page-changes.mjs`), under the name the
  page's change to it sends, in the board's `data/page-changes.json` or the hub's `page-changes.json`. No command records
  anything itself. A board.json setting is recorded where board.json is written, and a hub setting by `update()`
  (`shared/hub-settings.mjs`).
- **It is recorded though the value didn't move.** The page's change never arrived, so the command's "off" often finds
  the setting off already. This is why the audit's lines, which tell only what moved, can't stand for it.
- **A page's own change records the time the page made it,** not the time it arrived, so nothing is recorded again while
  it is being taken.
- **A running server learns of it from the file,** which it reads again once the file has moved. A request that names no
  change looks at the file without giving up its turn, so it still waits on nothing.
- **A board's name for a setting starts at its `api/`.** Board Settings named a change by the whole address it reached
  the board at, which no command knows and which differs between a phone and the host, so their changes never ordered
  against each other.
- **A setting kept outside board.json and settings.json, which only a page changes, records nothing more:** the hub's
  reviewer list, Slack's switch and reactions, and a key. A command that came to change one would need its name added
  where it is saved.

## Considered

- **The command's change going through the server.** A command works with the hub and the board server down.
- **A time read from the audit log.** It has no line for a change that moved nothing, and its time for a page's change is
  when it arrived.
