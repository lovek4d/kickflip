# A slow tap is recorded under its sendId before its work starts

Superseded in part by [only the pull starts a ready task](2026-12-26-0430-only-the-pull-starts-a-ready-task.md): `card-build` is refused, not recorded.

This amends [A send is not sent only once the board holds nothing under its send id](2026-11-30-2305-a-send-is-not-sent-only-once-the-board-holds-nothing-under-its-send-id.md).

A PR's Merge read "not sent" under the line saying the PR had merged. The board recorded nothing under the tap's sendId and ran `gh pr merge` before answering, so the page's check at 15 s found nothing, and no later line could clear the failed entry.

- **A tap is recorded before its work starts.** A PR's Merge writes its "Merge requested" line, with its sendId, before it reads GitHub or merges. The lines a Done, Reopen, Block, Unblock or Cancel writes to the thread carry the sendId too: a Done and a Reopen move the card's ticket, and an Unblock starts its run, before the tap's event is recorded.
- **A Merge that fails after that line says why.** Since [A merge runs in the background, and its task says so while it does](2026-12-22-1403-a-merge-runs-in-the-background-and-its-task-says-so.md) the tap is answered once the line is written, so a failed GitHub read, a title fault or a failed `gh pr merge` on the owner's tap writes a "Not merged" line.
- **A resend is a quiet success** from the moment of the line, so it starts no second merge.
- **A Build tap (`card-build`) writes no line first.** No page button posts it, so nothing checks for it.

Considered: `/api/sent` answering yes for a send the server is still applying. It needs no line, but the failed entry would have nothing to clear it after a restart, and a refusal that writes no line would be lost.
