# The app makes no browser history

Status: accepted (lovek4d/kickflip#2173). Finishes what [sheets make no browser history](2026-11-19-0110-sheets-make-no-browser-history.md) began. Amends [back follows the page tree](2026-10-30-1125-back-follows-the-page-tree.md), where Back is the browser's, [one app for the whole hub](2026-10-29-2005-one-app-for-the-whole-hub.md) on history entries, `idx` and `pushed`, and [a board's view state lives in its place](2026-12-17-1815-a-boards-view-state-lives-in-its-place.md) on Back and forward.

Every move to another view added an entry to the browser's history. iOS takes a swipe from the left edge as Back whenever there is an entry to go back to, before the page sees the touch, so after one change of board the swipe went back a page and no longer opened the sidebar. The owner: "Need to stop pushing nav events for changing boards, causes swipe back to navigate back instead of opening the sidebar. SPA direction".

## Decision

**The app adds a step only for a page that replaces the whole window.**

- **Every move in the app replaces the URL**: a board, the Hub page, Settings, a framed page, a notification's tap, a card's link. A reload, a shared link and a notification still land where the URL says.
- **A link that only moves the hash** would add an entry by itself, so the router takes the tap, replaces the URL and tells the view with a `hashchange`.
- **A back arrow follows its link.** A page framed in the app never steps back in history, which holds no page of the app to go back to. A page open by itself still goes one step back.
- **A prototype's demo keeps its step** ([a prototype opens full screen from its pill](2026-12-26-0215-a-prototype-opens-full-screen-from-its-pill.md)): it fills the window with nothing of kickflip on it, so going back is the only way out.
- **The router keeps nothing in `history.state`** and doesn't listen for `popstate`: with one entry no Back reaches a view of the app. The mark a reload leaves there stays ([a reload keeps the open cards and the place](2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md)).

## Costs and limits

- In a desktop browser, Back and Forward no longer step between boards: they leave the app.
- A page opened in Safari from another page can still go back to that one. The Home Screen app has nothing before it.
- A page inside a frame that moves to another page adds an entry the app doesn't make: another site's page following its own links, and a visual or prototype whose link opens an outside page in the sheet. Until the app is loaded anew, a swipe from the edge can then take that step first.
