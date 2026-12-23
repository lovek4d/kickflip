# A bell pushes every change on its task, and little else pushes

Superseded in part by [a board session refuses instead of prompting](2026-12-21-2030-a-board-session-refuses-instead-of-prompting.md): there is no prompt push. And by [a bell pushes one summary each time its task goes idle](2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md): when a bell pushes, and what its push says.

The owner asked for the bell to be thought through again: "i want it for any thread messages, questions, lane changes,
action needed, and done. all should use the same push id though so it updates in place instead of spamming with multiple
updates. but only strictly when bell is on. no other notifications except logged out i think (or explicitly requested
reminders)". It replaces
[A bell on a card pushes at every stage of its task](2026-11-26-2300-a-bell-on-a-card-pushes-at-every-stage-of-its-task.md)
and [The owner's Done ends a bell with no push](2026-12-09-2115-the-owners-done-ends-a-bell-with-no-push.md), and the
pushes and holds of the ADRs that point here.

## The bell

- **It is a field of its own.** A belled item holds `bell: true`, beside `remind_when`, which holds only a "let me know
  when" reminder. Setting either leaves the other, so a reminder on a belled task leaves the bell on. The `bell-field`
  migration turns a stored `remind_when: every-stage` into the bell.
- **Set from the card's "…" menu, taken off by the lit bell.** Notify me and Stop notifying me send `card-bell {key,
  on}`. The lit bell's tap and Stop notifying me take off the bell and any reminder with it, since one bell is drawn for
  both. The owner's bell has no label; a reminder with no bell carries its event as the label.
- **It pushes each thread message, question, lane move, Action needed and Done** (`bell-step.mjs bellStep`). A message is
  one that counts as unread: from Claude, GitHub or a teammate, a fault line of the board's, or a reply to the owner's
  own message. The owner's words and the board's status lines push nothing. Its body is the message.
- **One notification a task.** Every push is tagged `item-<key>`, so a newer one replaces the older on the phone. A check
  sends at most one per task, for the change that asks most of the owner: Done, a question, an action, a message, a lane
  move. Each check diffs the board against `data/bell-stages.json`; a task newly belled is recorded with no push.
- **News goes only unseen.** A message, a lane move and Done are dropped while the owner looks at that board
  ([One nightly time replaces quiet hours, and pushes go only unseen](2026-12-09-0514-one-nightly-time-replaces-quiet-hours-and-pushes-go-only-unseen.md)).
  A question and an action always go.
- **Done ends it**, with its last push, or with none when the owner's own Done closed the task: the board then withdraws
  the notification its earlier push left.

## A reminder

A reminder pushes once, under the same `item-<key>` tag, and is cleared. When the bell's own push at that check already
says so (Done, a question or an action), that push is the reminder's too. A `done` reminder goes even when the owner's
own Done closed the task, since they asked for it.

## What else pushes

- **The login**: logged out, and its token running out tomorrow.
- **A session's pending prompt**
  ([A background session's prompts and questions come to the phone](2026-10-30-1516-background-sessions-prompts-come-to-the-phone.md)).
  It stops that board's work until the owner answers, so it reaches them with the app closed (owner: "Yes, push a
  waiting prompt"). Whether sessions still raise one is for a later audit, which may drop it.

`hub/push.mjs` takes the kinds `login`, `bell`, `reminder` and `prompt` and refuses any other, so a new push needs a
decision. The faults' pushes go: a board that isn't listening, an orchestrator or a server that didn't come back, main's
failed CI, a Slack connector that didn't answer. The hub stores each still (`deaf-state.json`,
`orchestrator-starts.json`, `main-ci.json`, the Slack state), for a board to draw.

## No snooze and no weekend hold

With so little left to push there is nothing to hold (owner: "we can just drop the snooze and weekend logic with this
move"). The Snooze and weekend rows, their settings and `--urgent` and `--now`, which only passed a hold, are gone. Push
notifications stays as the one switch. The queue holds only a push no device took, which goes again at the next check.
A push carries no count of the replies since the last one, and a newer push under its tag replaces a queued one whole.
