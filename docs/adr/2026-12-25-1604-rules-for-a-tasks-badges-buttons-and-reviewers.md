# Rules for a task's badges, buttons and reviewers

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### Hub links

- The repo fetch link is on every board whose repo the hub fetches, and passes when the hub's last `git fetch` of that repo worked.
- A broken repo fetch link shows git's own error line, then the fix: `gh auth setup-git` when git's github.com login can't see the repo, `git ls-remote <link>` on a plain git remote, and otherwise `git -C <repo> fetch origin`, which shows the whole error.

### Reviewers

- The risk in a PR's Slack message is the builder's judgment: `builder done --risk low|medium|high` keeps it on the task, and the message leaves it out when there is none.
- Neither a PR's Slack message nor a digest mentions the reviewer.

### Ticket source

- A board joined to a folder takes its GitHub repo from that folder's `origin` and keeps it as its manifest entry's `github`, so it can file its tasks as GitHub issues.

### Badge

- A PR's badge links straight to the PR, on a closed task as on an open one.
- A badge sends nothing to the board. It links to what it is about, or opens a dialog about it, as main's "Update failed" opens the build log.

### Ticket actions

- The row holds, in this order and each only when it applies: Block or Unblock, Done, Notes, the Build button, Open questions, Merge. It sits below the open task's details list and above its thread.
- A task blocked until a condition shows Block and Unblock together, since the Block sheet changes the condition too.
- `actions` in `board/public/app-cards.js` builds the row.

### Thread actions

- `sends` in `board/public/app-threads.js` builds Reply and the lane's second button, and `requestRow` in `board/public/ui.js` builds Grill, Prototype and Visual.

### Badge tone

- Every badge is drawn by `BoardUI.badge` in `board/public/ui.js`, which refuses a tone outside its set. No badge has a look of its own, so the same tone looks the same everywhere.
- Buttons and links styled like chips, such as Start and "Review on GitHub", are not badges. The orange of the button that clears Action needed is the same notice color a badge takes.

### Status color

- The status colors are `--color-quiet`, `--color-info`, `--color-notice`, `--color-danger`, `--color-success` and `--color-merged`, in `shared/colors.css`.
