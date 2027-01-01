# A change sent again runs once and never undoes a newer one

lovek4d/kickflip#2134. Extends [A failed send retries by itself, and an X takes it back](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
to what it left out: the hub page, Hub settings, Board settings, uploads outside a send, Build and Kill, a recommended
reply, and the stop buttons. Its timing, its one clock and what counts as a refusal hold here too.

Extended by [What you start or change with no signal is sent once you're back](2026-12-31-1140-what-you-start-or-change-with-no-signal-is-sent-once-youre-back.md)
to settings opened with no signal, and to the other buttons that start something on the host. Amended by
[A change to a list goes by each entry's own time](2026-12-31-1157-a-change-to-a-list-goes-by-each-entrys-own-time.md):
rules and picked reviewers are ordered one by one. Extended by
[An old tap on a task never undoes a newer one](2026-12-31-1240-an-old-tap-on-a-task-never-undoes-a-newer-one.md) to
every tap on a task.

## A setting

- **It shows at once on its own control,** which pulses in its own colour until the server has it and red from the first
  failed try. The control stays usable, so a second change can follow the first
  (`board/public/changes.js`, one sender for the whole app).
- **A refusal puts the control back** with "Not saved: " and the reason beside it, or in a toast once the control is off
  the screen. Words the owner typed, such as a board's new name or a rule, stay in their box with the reason, since
  putting the old ones back would lose them.
- **A second change to one setting takes the first's place,** and its retry.
- **It goes on once its page is closed or loaded again,** from the device's database
  ([What you change goes straight into the device's copy](2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)).
  A secret, such as Linear's key, is kept in the page alone, so a reload drops it.

## Once, and never backwards

- **Each change names its send id, its setting and when it was made** in the headers `x-kickflip-send`,
  `x-kickflip-setting` and `x-kickflip-made`, which the server reads before any route does (`board/page-changes.mjs`).
- **One already taken answers as sent and changes nothing.** The ids are kept for 30 days in the board's
  `data/page-changes.json` and the hub's `page-changes.json`.
- **One made before the last taken for its setting counts as done and changes nothing,** so a change still retrying on
  one device never undoes a newer one from another. The page then loads what the server holds. The rules for times are
  those of [Every choice is kept before it's confirmed](2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md): a
  time ahead of the server's counts as its now, and a page stamps past the latest time it was shown.
- **A request that names no change waits on no file.** The latest time taken, which every answer tells, is kept in memory
  from the server's start, so a page's stream joins as it is asked for and hears the next change.
- **A change made by a command records its time too**
  ([A command records when it changed a setting](2026-12-26-1227-a-command-records-when-it-changed-a-setting.md)).

## Taps the page alone holds

A script's Run and Decline, a Build, a Kill, a recommended reply's send and skip, and stop on tests or an agent go by
themselves too, but a reload drops them: each acts on the host or outside the board, and one going off long after its
tap would surprise the owner.

- **A script runs once** for its send id, however often the send arrives. The hub keeps a Build's and a Kill's id as well,
  since the board may have lost its answer.
- **A newer tap of the same part takes the older one back,** so a Kill still retrying never stops the Rebuild after it.
- **A tap with a line in the thread pulses there.** Skip, send and stop have none, so each pulses on its own button.

## A recommended reply

Its Retry button is gone. Its send goes again by itself only where the post is known not to have arrived, or can't arrive
twice:

- **Slack** goes through the hub's queue, which holds it once.
- **Linear** takes the comment under an id made from the reply, so the same one twice is one comment.
- **GitHub** has no such id. A post it turned away for its limits goes again. One it never answered may be there, so the
  footer reads "may have been sent" and only a new, confirmed send posts it again.

A send that was refused reads "not sent", and send asks its confirm each time.

## An upload

A composer's file that failed goes again on the same timing, reading "retrying…". One with no progress for 15 seconds has
failed. One the board refuses, over the size limit or lost in a reload says why and stays until it is taken off.

## One limit of 15 seconds

A send and the check of whether it arrived share the 15 seconds, which amends
[A send is not sent only once the board holds nothing under its send id](2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md):
at 12 seconds the board is asked while the send goes on, so red comes at 15 seconds and not at 30.

## Left with a button

A button that runs a failed job again is no retry of a send, and stays: Main's build log, a failed clone, Slack's poll,
Claude's login and Show PIN. So are a restart of the hub and Exit Orchestrator, which a late retry could turn on a
session that just started, and making a new board.

## Considered

- **Settings in a board's outbox.** The hub page has no board, and an outbox keeps every tap in order, where a setting
  wants only its newest.
- **Putting the time inside each request's body.** Every route would have to read it and leave it out of what it saves.
