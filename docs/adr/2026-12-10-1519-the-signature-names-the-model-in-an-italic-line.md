# The signature names the model in an italic line

Amended by [Linear shows a task's messages, questions and prototypes, each as a comment of its own](2026-12-26-0544-linear-shows-a-tasks-messages-each-as-a-comment-of-its-own.md): what a board posts to a Linear issue says who wrote it in its first line, and has no signature.

The owner asked for the sign-off to read as a plain line in italics that names the model, keeping its dash. It changes the line's words in [posts end with the signature and no longer lead with the robot](2026-11-24-0200-posts-end-with-the-signature-and-no-longer-lead-with-the-robot.md) and [a PR's state is reactions again, and the signature is picked](2026-11-18-0434-a-prs-state-is-reactions-again-and-the-signature-is-picked.md); the picked emoji, where the line goes and the refusals stay as they were.

- **The line.** Every signed post ends with `_- written by Claude <family> <emoji>_`: on Slack the emoji is the Signature pick as `:name:` (`signOffLine`), on GitHub and Linear its character, the skateboard for a custom pick (`githubSignOffLine`). The whole line, dash included, is in italics, so the dash no longer renders as a list dot on GitHub.
- **The model.** It is the family of Hub settings' Orchestrators model (`readOrchestratorModel`): "Claude Opus" or "Claude Sonnet", without a version. It is read on each post, so a change in Hub settings shows on the next one. No send records which session wrote it, and many signed posts come from board code with no session, so the line names the model the board's own sessions run on.
- **Our past posts.** `isSignedOff` reads a Slack post as ours by the new line with any Claude family, so a model change doesn't make earlier posts read as the owner's, and still by the bare `- :emoji:` line from before.
- **Hub › Slack.** The Reactions and signature note quotes the current line; `board.mjs slack signature` prints it.
