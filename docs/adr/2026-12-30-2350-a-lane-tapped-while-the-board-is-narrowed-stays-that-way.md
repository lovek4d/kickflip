# A lane tapped while the board is narrowed stays that way

lovek4d/kickflip#2239. While a search, a chain or a tag narrows the board, a lane holding a match is drawn open. A lane the owner shut then stored nothing, so the board's next update drew it open again, seconds later.

## Decision

- **A lane opened or shut while the board is narrowed stays so until the narrowing ends or changes,** then is as the owner had it before. New does too, during a search, which alone narrows it.
- **The tap is held in the page, never in the store** (`board/public/app-lanes.js`), and is kept over a switch of boards, as the search is.
- **A change is new words in the search, another task's chain or another tag.** It drops the tap for good, so a new match is never hidden by an old one, and the same words typed again start afresh. A change to the chain or the tag leaves New's tap, as neither narrows New.
- **A link to a task, or the pane's lane line, still opens its lane,** over a tap that shut it, and stores it open as it does on a board not narrowed.

## Considered

- **Storing the tap as the lane's own.** A lane shut to get past a search's matches would stay shut on the whole board after.
- **Dropping the taps where the search, the chain and the tag change.** Each of their setters would have to remember it. Each tap carries what the board was narrowed by instead, and the next draw drops one that no longer matches.
