# A thing is new until its line has been on screen

Status: accepted (owner, 12/24). Narrows [An open card's new messages follow the read mark](2026-12-18-1110-an-open-cards-new-messages-follow-the-read-mark.md) and [A thread line reads once it has shown fully on screen](2026-12-09-0830-a-thread-line-reads-once-it-has-shown-fully-on-screen.md).

The owner: "messages that come in while a card is expanded but are not visible when they arrive should also flag the new messages text right away. This should be simpler. We should be removing rules if this is not already the case."

Messages already did. New questions didn't: an open card counted their asks as shown the moment they arrived, wherever the page was scrolled.

- A batch of questions is read by its [Questions added line](2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md), watched as a message's line is, while a question it holds is open. Nothing else about questions moves the read mark.
- The thread's window reaches back to the oldest unread line even when that line is no message, within its cap, so the line is drawn to be seen.
- `question move` writes that line on the task a question arrives on, so every question a task counts has a line to show.

A card never read still starts read at its newest (`markSeen`). The server marks a card new to the board only after the change that brought it, so a page can open one that has no mark yet, and without this its thread would watch no line until the card closed.
