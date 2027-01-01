# A failed send retries by itself, and an X takes it back

Amended by [A retrying control turns pale red, and its Save can be taken back](2026-12-31-1612-a-retrying-control-turns-pale-red.md): a server that takes changes but has no such address refuses it.

A message, tap or answer that didn't reach the board stopped as a red "not sent" until the owner tapped Retry. Offline it
read "waiting for the host". On a phone with a weak link that left work for the owner that the page can do itself, and an
X dropped a send from the page while the board might hold it already.

This covers what goes through a board's outbox: a card's messages and taps, the New strip's tasks, Deletes and Starts, the
questions sheet's answers and requests, and a script's Run and Decline.

## Retrying

- **There is no Retry button.** A send that fails goes again until the board has it or refuses it. The next try starts 1,
  2, 3, 4 and then every 5 seconds after the last one started, while its line is on screen. Off screen, or with the page hidden, the
  gap doubles from 1 second to 60.
- **It goes at once** when its line comes on screen, when the owner taps its red mark, and when the link comes back.
- **One clock.** While the board is out of reach one send at a time tries, on a time all of them share, so ten waiting
  sends don't knock ten times.
- **Slow is not failed.** Red starts at the first try that failed. A try with no answer in 15 seconds has failed only
  once the board says it holds nothing under its send id
  ([a send is not sent only once the board holds nothing under its send id](2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md)).
- **A task's sends go in turn** ([A task's sends go in the order written](2026-12-30-2357-a-tasks-sends-go-in-the-order-written-and-each-line-shows-when.md)),
  and a New task's Start and Delete wait for the task. No send of another task holds it.
- **A repeat applies once**, by its send id, a script's Run included.

## Refusals

A 4xx with the board's reason ends the tries. The tap goes back at once, and its line reads "refused: " and the reason,
with an X; a toast says it when that line isn't on screen. Signed out, too slow, too many at once and an answer from
another board are failures, not refusals. So is a read the board couldn't make: it answers 503 or 500, never 400, so a
busy disk doesn't end a send. A file that can never go up, over the size limit or lost in a reload, refuses its send by
name, and taking the file off sends it. A send that is too long is read to its end before it is refused
(`shared/request-body.mjs`): a refusal partway drops the connection, which the page would take for a failure and retry.

## Taking back

- **An X shows once a try has failed.** It asks nothing. The line reads "deleting…" for a message or answer and
  "undoing…" for a tap, and the take-back retries as any send does.
- **The board decides**, from its log, under the same lock the send takes (`board/sends.mjs takeBack`). It never had the
  send, and refuses it from then on. Or it had it and undid it. Or it is too late, and the line reads "already read,
  stays", or merging, or whatever happened.
- **Nothing is cut from the log.** A `send-withdrawn` event names the send and its events, and every reader of the log
  leaves those out, as `ask-withdrawn` does for an ask. A record in the task's thread leaves out its lines.
- **Words come back only once the board says they are gone.** A message goes back in its box, a New task in the New task
  box, and an answer's questions open again with their picks, notes and files. Before that the owner could send the same
  words twice.
- **A tap is undone by its opposite**: Bump by Unbump, a Start by Cancel, a tag on by the tag off. A Done puts the task
  back in the lane and phase it was in, or reopens it where the board kept neither (`board/undo-done.mjs`). It doesn't
  restart a builder it stopped. A request taken back leaves the others on its task. A tap with no opposite stays: Merge,
  Cancel, Unblock, Mark ready, a skill's run and a script's.

## Looks

- A message reads "sending…" in grey, then "retrying…" in red. A tap's line has no word: its icon pulses in its own
  colour, then in red.
- The icon keeps its place and shape. It pulses every 1.4 seconds and never drops under half strength. With reduced
  motion it is still, at half strength while it saves and red at full strength while it retries.
- A task's footer says where the owner's messages and answers on it are: a red "retrying…" or "refused" first, then
  "sending…", "waiting…" and "thinking…". A tap counts as none of these, since its own mark on the task says it
  ([A tap moves its task at once and pulses until it's saved](2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)). The footer
  leaves out waiting… and thinking… when the task's status line has them.

## Not covered

A chip's removal still in its undo time is no send yet, and becomes an ordinary one after it. Build and Kill, the hub page,
Settings, uploads outside a send and a recommended reply are in
[A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md).

This supersedes Retry, its confirms and "not sent" in
[every reply-box tap shows its line at once and retries in place](2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md) and
[a thread message shows at once](2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md),
"waiting for the host" in [owner taps wait for the host in the outbox](2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md),
and [only a send the owner tapped toasts when it fails](2026-12-01-2200-only-a-send-the-owner-tapped-toasts-when-it-fails.md) for these sends.
