# Run release script is the one session permission

Amends [Board settings grant a board's session permissions](2026-11-03-1921-board-settings-grant-a-boards-session-permissions.md).

The owner, on the prototype that moved the switches to Hub settings (2026-12-31): "I think we may actually be able to drop all the permissions except release, and make that a single board level checkbox?"

- **One checkbox, per board.** Board settings has no Permissions section. Run release script sits under the Scripts row, writes the allow rule for the release script the board runs, and is what a land reads. While the board has no release script it shows only while it is on, saying why, so it can be turned off. The route is `GET` and `POST /api/run-release {on}`.
- **Open draft PRs, Approve PRs and Update PR branches from base are gone.** kickflip's own draft PRs, `review post` and the branch updates call `gh` from node, so no rule ever covered them. A session that runs one of those `gh` commands itself is judged by auto mode, and one it blocks reaches the owner as a Run card, as other blocked actions do. The orchestrator still approves only PRs the owner names.
- **Their rules are taken out once.** The `pr-permissions` board migration removes those exact rules from each board folder's `.claude/settings.local.json`, which nothing else could turn off. One the owner wrote there by hand in the same words goes too, as their switch showed it as its own.

Considered: the switches in Hub settings, one for every board, which would have let each board release by itself once any needed to.
