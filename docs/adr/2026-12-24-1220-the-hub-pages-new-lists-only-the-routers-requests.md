# The hub page's New lists only the router's requests

The owner (12/24): "Cross board asks don’t need to go in the hub page new, only router tasks land there (slack pretty much, let’s drop new task from hub page)".

Supersedes [the hub's New task box files through the router](2026-11-16-0600-the-hubs-new-task-box-files-through-the-router.md),
and amends [the hub page has one New strip for routed requests and incoming asks](2026-11-16-0900-the-hub-page-has-one-new-strip-for-routed-requests-and-incoming-asks.md):
its incoming asks leave the strip. The rest of that one stands.

## Decision

- **New lists what the router is placing or has placed.** Those are requests from Slack, from `kickflip handoff` with no
  board and from an attached session. A question one board asks another shows in the asking task's thread and at the top
  of the board that answers it.
- **New task is on boards alone.** The hub page has no + button, sheet, `n n`, outbox or saved draft. A task for a board
  is sent on that board.
- **`/_hub/route` takes `kickflip handoff` alone.** It needs the session's label and answers only this host; a page gets
  403. `/_hub/api/upload`, `/_hub/uploads/`, `/_hub/api/drafts` and `/_hub/api/sent` served only the box, so they go.
- **A task the box never sent isn't lost.** A browser that still holds one lists it at the top of the hub page under
  Never sent, with its words, its files' names, Copy and Dismiss, until it is dismissed. The page doesn't send it, since
  the route no longer takes a page's request.
- **What the box already sent stays.** Its rows draw until dismissed, its tasks keep "Routed here from the hub", and one
  still queued is filed with its files.

Considered: sending what a browser still holds once more on the next open. That would keep the route open to pages, and
file a task the owner may have long since sent another way.
