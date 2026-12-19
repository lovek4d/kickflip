# The Hub page lists no boards or pages

lovek4d/kickflip#1764. The Hub page listed every site, which the sidebar beside it already does, each with its status. The owner asked: "Drop the boards list from hub page, sidebar is source of truth. Nothing added, only removed".

This supersedes in part:

- [A sidebar of every board replaces the hub home](2026-10-29-1639-a-sidebar-of-every-board-replaces-the-hub-home.md): `/_hub/` no longer lists each site's health with each board's links and watcher.
- [The hub reads Healthy, Degraded or a site down](2026-11-03-0501-the-hub-reads-healthy-degraded-or-a-site-down.md): the amber "degraded · listening" row with each failing link under it is gone.
- [The hub restarts a session not listening and a server not answering](2026-11-15-0123-the-hub-restarts-a-session-not-listening-and-a-server-not-answering.md): no row says "restarted the session 2m ago".
- [A background session's prompts and questions come to the phone](2026-10-30-1516-background-sessions-prompts-come-to-the-phone.md): the page lists the Always allow rules only of sessions without a board.

## Decision

**The sidebar alone lists the sites.** The Hub page has no Boards and no Pages group, and `/_hub/api/hub` carries no `groups`. The New strip stays where it was, after Integrations, and shows on a hub with no boards too. "No sites yet" stays under Health, and so does Sessions without a board.

**Health still counts.** The Hub row reads each board's links itself (`hub/home.mjs` `hubHealth`), so it still says degraded and how many links fail. Which link fails, and why, is on that board's own header.

**Two things show nowhere now**, which the owner was told before the build: the line for a day after an automatic restart, and the read-only list of a board session's Always allow rules. Each restart is still in the auto-restarts log, and the rules still apply until the session ends.

A copy of the page's data a device saved before this still holds the list. The page ignores it.
