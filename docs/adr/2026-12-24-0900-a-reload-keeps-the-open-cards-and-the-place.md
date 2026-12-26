# A reload keeps the open cards and the place

Amended by [A reload closes Done tasks and keeps open sheets](2026-12-25-1110-a-reload-closes-done-tasks-and-keeps-open-sheets.md):
open cards in Done close, open sheets come back, and no archived card is fetched back. And by
[Done starts shut on each load](2026-12-25-1742-done-starts-shut-on-each-load.md): Done and its Show more taps aren't kept.

"Let's go back to keeping the scroll position and open cards through a reload." (owner, 12/24). A reload returns the
owner to the same task with the same cards open. Opening the app anew, or in a new tab, still starts collapsed
([Open cards live only in the page](2026-12-21-0123-open-cards-live-only-in-the-page.md)).

- **Where it is kept.** The tab's `sessionStorage`, one entry for every board the page has shown. It belongs to one tab,
  so a new tab starts collapsed and two tabs never follow each other.
- **What is kept**, of each board's place ([A board's view state lives in its place](2026-12-17-1815-a-boards-view-state-lives-in-its-place.md)):
  the open cards and Auto Review PRs, Done's and the threads' Show more taps (without which a card or lane comes back
  shorter than the owner left it), and the scroll. The search, filters and sheets still start fresh.
- **When.** As the page goes (`pagehide`) and as it hides (`visibilitychange`), since a phone drops a hidden page with
  no `pagehide`.
- **Which loads read it.** Any whose navigation type isn't `navigate` (a reload, a pull to refresh, an update's reload,
  Back or forward into the app from another page), and any of a history entry the save marked in `history.state`. The
  second is iOS reloading a page it dropped: in the Simulator, with Safari's page process killed in the background,
  Safari keeps both `sessionStorage` and the entry's state and calls the load `navigate`. A link, a new tab and the app
  opened anew are `navigate` to an unmarked entry. A home-screen app iOS has quit altogether is opened anew.
- **The place is a card's, not a pixel count.** The cards on screen are saved with how far each starts below the
  screen's top. The first still in its lane goes back there and is the anchor until the owner scrolls or presses, so
  cards that came or went meanwhile, and the live data landing over the saved copy, don't move it. With none left, or
  at the board's top, the saved scroll applies.
- **The address's card.** It names the card opened last, which the owner may have scrolled far from, so the reload of
  that board opens no card from it. A link or notification that names a task is a `navigate` load or a `hashchange`,
  and lands as ever.
- **The browser's own restore** is off for such a load ([The browser's scroll restore is off only for the reload an
  update triggers](2026-11-06-1130-scroll-restore-is-off-only-for-the-update-reload.md)).
- A Done card the archive took meanwhile, left open, is fetched back by its key.
