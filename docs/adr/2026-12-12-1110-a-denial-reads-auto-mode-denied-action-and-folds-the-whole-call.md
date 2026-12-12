# A denial reads "Auto mode denied action" and folds the whole call

A denial's line read "Auto mode denied <the call, cut to 40 characters>: <reason, cut to fit>". A command opening with a long `cd` filled the cut, so the line showed no part of what was refused. A builder's denial had no detail at all, so the whole command and reason showed nowhere in the thread. The owner asked for a fixed line that expands to the full details without truncating.

- **The line is exactly "Auto mode denied action"**, with no reason or category after it (the owner's words).
- **Its detail is the whole call, then the classifier's whole reason.** A Bash command reads as written, a board MCP tool as its command's words, its task and its flags, and any other tool by its name and its whole input (`board/hub-lines.mjs` `deniedCall`).
- **The detail is never cut.** Other lines' details stop at `MESSAGE_LIMIT`; the `tool-denied` kind is marked `whole`, which `detailOf` leaves uncut.
- **A builder's and the orchestrator's read alike.** `recordDenial` stores the detail on the run's status line, and the thread folds it under the line as it does a hub line's. The run notes sheet keeps an opened fold open while it redraws.

Lines already written keep their words.

Considered: the classifier's short category after the line, to tell refusals apart at a glance (the owner dropped it); cutting the detail at `MESSAGE_LIMIT` like other lines (the owner asked for no truncating).
