# A tap moves its task at once and pulses until it's saved

Amended by [A retrying control turns pale red, and its Save can be taken back](2026-12-31-1612-a-retrying-control-turns-pale-red.md): how red is drawn on each kind of control.

lovek4d/kickflip#2133. The owner (12/24), on the bump: "it just immediately moves. Well rather it still pulses, but it
moves to the new position first and then starts pulsing. And if it fails, it stays there and continues to retry, but it
goes red and it keeps pulsing red", and "I would like to apply that logic to everywhere in the app".

Supersedes [A sending card button spins, and the lane waits for the board](2026-11-17-1335-a-sending-card-button-spins-and-the-lane-waits-for-the-board.md).
Its lanes waited because an earlier move at the tap left the task in Done still reading "Action needed". Here the whole
task draws as the tap leaves it, and a failed send stays put and retries
([A failed send retries by itself, and an X takes it back](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)),
so only a refusal moves it back.

## The task draws as the board will have it

- **One seam.** `ui-snapshot.js` `tapped` draws the board's tasks with this browser's outbox over them: the lane, the
  phase, the block, the bump, the bell, the chips, the Action needed and its Next line. The tasks then sort by the
  board's own order, `BoardUI.laneOrder`.
- **What the page can't know waits for the board's answer:** what a Done unblocks elsewhere, queue places, and where in
  In Review a reopened task goes, which is last until then.
- **A merge moves nothing.** Its "Next: Merge" goes at the tap.
- **A task a tap moves into a folded lane** is inside it at once and counted there
  ([A folded lane carries the state](#a-folded-lane-carries-the-state)). A Done task whose tap the board refused shows
  under the folded Done lane, so its reason is seen.
- **An open task that changes lane closes**, as on any move.

## What pulses

What the tap changed pulses in its place and shape, in its own colour while it saves and in red while it retries.

| Tap | Mark | A tap on the mark |
|---|---|---|
| Done, Reopen, Start, Cancel, Block, Unblock | the lane icon | tries now while it retries, else opens the task |
| Bump, Unbump | the arrow, grey coming off | takes it off, or bumps again |
| Notify me, a reminder, Stop notifying me | the bell, a grey outline coming off, its label kept | takes it off, or keeps it |
| A tag or a reviewer, on or off | its chip, struck through coming off, dashed too while that retries | tries now while it retries |
| Merge, Ready | each open or draft PR's badge | tries now while it retries |

- **Two taps on one mark** show the earlier one's retry, since it holds up the later one.
- **A tap that takes another back** goes through that send's take-back, never as a second send beside it, as the board
  may hold the first.
- **A retrying chip on its way off** has no undo icon, which belongs to a removal the owner can still undo.
- **An agent's dot** pulses on its own line. The lane icon beside it is still unless a tap is on its way.
- **Buttons with words** are disabled while a tap that moves the task is on its way, and never pulse.
- **Touch areas** are 44 by 44 on the lane icon and chips while they retry, and 38 by 44 on the header's icons. They are
  drawn outside the layout, so nothing shifts between saving and retrying.

## A folded lane carries the state

lovek4d/kickflip#2168. The owner (12/26), with the network off: "Also a task on done that is retrying should still wrap
in the done lane when it is collapsed, instead of separating until the lane expands then moving back in."

While a task inside a folded lane has a tap on its way, the lane's mark shows beside its name: the lane's own ring,
pulsing by the one pulse, and red once a try failed. It is no button, so a tap there unfolds the lane as anywhere on its
title. An open lane has no mark, since each task shows its own, so nothing moves between folded and open. A lane with
nothing on its way has none either.

A folded lane's mark in view counts as the line of each send it carries, so those retry as often as
[a send whose line is on screen](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md), and not as
slowly as one nothing shows.

Red there is the one exception to
[a lane's mark being its lane's colour](2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md):
a failed try is a fault, and in a folded lane nothing else on the board says it until
[the banner](2026-12-26-1300-a-send-still-trying-after-15-seconds-is-named-in-a-banner.md) does.

## A refusal

The tap goes back at once, and the task carries a red line saying what didn't happen and the board's reason, such as "Not
done: It moved on.", beside any status line, with an X. A toast says it when the task isn't on screen. The next tap on
the same part takes the line away.

## The page follows the tap, once

lovek4d/kickflip#2154. The owner (12/26): "Bump should still follow the scroll position on tap, since it happens
immediately. When I said to pull that logic out I meant the late follow, but I still want the card to stay in place when
it moves from the bump".

- **The repaint a tap makes holds the tapped task**, after a focused text box, in
  [one order](2026-12-26-0612-one-order-says-what-the-board-holds.md): it stays where it was on screen and the page
  scrolls under it, into any lane. A tap that takes a send back is a tap too.
- **Done is the exception.** The page keeps the tasks around the one that left.
- **Only a task on screen.** A tap from a sheet or the desktop pane on a task that isn't moves no page.
- **A task closed by its move** that would lie whole above the screen, its owner having read far down it, goes to the
  screen's top.
- **A shut lane hides its task**, so the page holds the next thing in the order, and the lane stays shut.
- **Nothing follows later.** No pin outlives that repaint. As the board answers or refuses, or another device moves the
  task, the order passes over the tasks a tap of this device moved and holds what it holds for any other repaint. That
  includes the pin a closing sheet leaves on
  [the task it was opened from](2026-12-26-0300-the-card-a-sheet-was-opened-from-stays-in-place-behind-it.md).

This replaces the pin in
[The page follows a card the owner just acted on](2026-12-09-1340-the-page-follows-a-card-the-owner-just-acted-on.md),
which lasted until a scroll or press. A task a link landed on is still pinned, and a focused text box is still followed.
