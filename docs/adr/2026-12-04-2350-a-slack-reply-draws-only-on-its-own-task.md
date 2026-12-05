# A Slack reply draws only on its own task

Two teammates sent @kickflip DMs minutes apart. The orchestrator's Slack answer to the second named the first's PR, from the other task, so one person's work showed in another's DM. Nothing but task keys was checked ([outside text cites only external refs](2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md)).

## Decision

- **The rule is the skill's.** A reply posted to Slack draws only on its own task: its ask, thread, notes and linked PRs and tickets. It names no other task, PR or person's work.
- **PRs and tickets are checked.** A reply that posts to a task's Slack thread is refused, before anything is written, when it names a PR or ticket that isn't the task's own (`asks.mjs` `refuseOtherRefs`, `cites.mjs` `refsIn`). The forms checked are `#n`, `GH-<n>`, `owner/repo#n`, a GitHub PR or issue URL, a Linear URL, and a bare Linear id whose team key the board's source or a card's ticket uses, so "UTF-8" is no ticket.
- **A task's own** are its ticket, its PRs, its legacy Linear links, and those named in its ask and thread: its messages and the replies to them. The lines the board writes itself (hub, status and command lines) don't count, as they name other tasks. A `#n` is covered by any of the task's own refs with that number.
- **`--allow-ref <ref>`, once per ref,** keeps one other. A task key stays refused whatever is passed.
- **People's names are left to the rule**, as they can't be matched reliably.
- **Only these replies.** A board reply, a reply on a Done task (it posts nothing) and a reviewer's day-thread post are unchecked.
