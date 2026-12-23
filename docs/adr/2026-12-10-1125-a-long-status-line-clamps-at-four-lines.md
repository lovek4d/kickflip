---
status: superseded by 2026-12-22-1828-a-status-line-shows-its-full-text
---

# A long status line clamps at four lines

A status line in a thread can quote something long: the line `pr skip` writes quotes the skipped comment, and a review
summary comment runs to a screenful. Every status line drawn through the shell (`statusLine` in `ui-threads.js`) whose
words run past `STATUS_CLAMP_CHARS` characters (160) draws them through the same clamp as a message
([A very long message clamps with Show more](2026-11-30-1500-a-very-long-message-clamps-with-show-more.md)), at
`STATUS_CLAMP_LINES` (4), with Show more and Show less by tap. Both constants sit beside the shell.

A shorter line draws unchanged, its markup as before: at the narrowest phone width a 12px status line holds about 40
characters, so 160 cannot pass four lines there, and whether a longer one overflows is still left to `fitClamps`, which
shows Show more only where it does.

A line that folds its body in a `<details>` (judgment calls, a hub fault's error) keeps its summary unclamped: its long
part is already folded, and a toggle inside a summary would also open the details.
