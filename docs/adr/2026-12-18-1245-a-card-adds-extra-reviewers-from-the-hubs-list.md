# A card adds extra reviewers from the hub's list

Amended by [a board's default reviewers join a task once, and can come off](2026-12-31-1615-a-boards-default-reviewers-join-a-task-once-and-can-come-off.md): `extra_reviewers` holds every reviewer on the task, the board's defaults too, each has a ×, and any of them can be added by hand.

A board's picked reviewers got every PR of the board, so asking one more person to look at one task meant picking them for the whole board or messaging them by hand. A card now takes extra reviewers from the hub's list ([Each hub keeps one reviewer list that boards pick from](2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)), stored on its item as `extra_reviewers: [id]`, so an edit in the list reaches the card too.

- An extra reviews all of the card's PRs beside the board's picks. They get those PRs' links and reactions, and their digest holds only the PRs of the cards they were added to.
- They count as the card's reviewers everywhere a pick does: the review chips, Waiting for PR reviewers and the approval a merge needs. On a board that picks nobody, a card with an extra therefore waits for an approval, and the board's other cards still merge without one.
- The owner adds and removes them in the open card's Reviewers row, which works as Tags does: the board's picks show with no ×, each extra with one, and + Add reviewer searches the hub's list by name or GitHub login. The card's "…" menu has Add reviewer, which opens the card on that search. [Tags and Related to share one search-add chip](2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md) took Tag… out of the menu; the owner asked for this one in it.
- `item set --reviewer` and `--unreviewer` do the same from the CLI, each a comma list of names, Slack member IDs or GitHub logins. Adding someone the board already picks is refused. Each change writes a line in the card's thread and wakes no session.
- A Done card and a card of a board that opens no PRs have no Reviewers row or menu item.
- Removing someone from the hub's list asks first when a board picks them or a card has them, naming each, then takes them off every board and card, closed boards' too. Cards in the Done archive keep the id, which names nobody.
- `slack say` reaches an extra on any of the board's cards, and `slack link` one on a card that holds the PR.
