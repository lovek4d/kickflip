# The External tickets picker is one list

New board and Board settings call a board's ticket source **External tickets**: every task is a board task (T-n) whatever is picked, and the setting only adds a Linear or GitHub issue to it. The stored shape and the word `tickets.source` are unchanged.

The picker is one list of Linear, GitHub issues and None, each row with its mark, name and one line of what it means. The picked row holds its detail (Linear's Team and Project, the repo GitHub issues go to, what None means). On a repo that isn't on GitHub, the GitHub issues row is dimmed and holds its reason, picked or not. The owner chose it over the segmented row and four other drawings: each choice's meaning and reason sit on the row they belong to, and all three stay visible. The cost is that picking moves what is under the list.

The rows are toggle buttons (`aria-pressed`), not ARIA radios: a radio group promises that arrow keys move the pick, and arrowing onto Linear would open Hub's Linear key modal.

The picker lives in `board/public/tickets-control.js` and `tickets-control.css`, apart from `dialogs.js` and `style.css`.

The marks are Linear's from Simple Icons and GitHub's as the board header draws it.
