# Open cards live only in the page

A freshly loaded board opens with every task collapsed. Which cards are open is view state like the search or a banner:
it lasts while the page does, over a switch to another board and back, in the board's place
([A board's view state lives in its place](2026-12-17-1815-a-boards-view-state-lives-in-its-place.md)). A new tab, or
the app opened anew, starts collapsed (owner ask, 12/20). A reload is not one of those: it keeps them
([A reload keeps the open cards and the place](2026-12-24-0900-a-reload-keeps-the-open-cards-and-the-place.md)).

A link or notification that names a task opens that one, from the URL's `#selectedCard`
([The URL saves the focused card](2026-11-07-2000-the-url-saves-the-focused-card-and-the-open-items-pill.md)).

The board used to keep the open set in localStorage, which brought cards back after a reload and had two tabs follow
each other. Both went with the stored key, which a board deletes as it mounts. With them went the marking of cards open
from before a reload, which kept them from stretching Done past its cap: every open card, one kept over a reload too,
stays shown.
