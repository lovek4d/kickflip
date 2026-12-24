# The board filter is the board menu's Show row

Superseded in part by [one Orchestrator row holds its state, joining it and Restart](2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md): the row reads Filters and is the menu's first.

Supersedes the header funnel of [one board filter replaces Waiting on you](2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md) and [the board filter shows only checked boxes and has a banner](2026-11-18-2200-the-board-filter-shows-only-checked-boxes-and-has-a-banner.md); what the filter matches, the banner, `#show=` and the pane's chips stay as they were.

#1380. The owner asked for a header of only search and refresh, a magnifier that lines up with refresh, and a filter that picks what to show instead of unchecking boxes. Of the prototyped takes they picked a Show row in the board menu that opens a second level of the same list.

- **The header keeps search and refresh**, then the pane toggle from 900px. The funnel and its checklist are gone. On a phone that leaves two icons.
- **The magnifier is 20px at stroke 1.8** with 3px padding, in the same 26px button as refresh (44px on a phone). Its circle fills 16 of the 24 units its box has, so at refresh's 18px it inked about 12px against refresh's 13.5px; at 20px it inks about 13.3px.
- **Show is the board menu's second row**, under Active waits, with what the board shows on its right: All, or the shown boxes' names (ui-cards.js `filterWords`), orange while the filter narrows the board.
- **Its second level replaces the menu's contents**: a back row, then All, Action needed, Open questions, Ready and Blocked, one choice each, each with its count in its box's tone. A tap picks and closes the menu; All clears. The one shown is ticked; a filter of several boxes (a `#show=` push) ticks none, and any tap replaces it. Each opening of the menu starts at its rows.
- **While filtered**, the banner at the top of the board ("Showing Ready · 13 hidden", its × clearing it) is the one place the state shows. The header never does: a small orange "Showing · Ready" line under the board's name was drawn at first and dropped, since it said the banner's words twice.
- **The stored filter is still the unchecked boxes** (`state.boardFilter`), so the pane's chips, a questions link of no card and `#show=` keep setting it, and the Show row and the banner read whatever set it.

Considered: one tap per choice inline in the menu, with counts (the prototype's recommendation). The owner picked the second level, which keeps the menu's rows short.
