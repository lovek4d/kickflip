# A builder's brief leaves out what is enforced

A builder stopped to ask whether it could bring whole files over with git, because its brief listed the ways not to change a file and never named git. A list in a brief reads as complete, so what it leaves out reads as forbidden. The list also repeated what the worktree guard says when it refuses a write.

So the build, lander and rebase briefs leave out a line that a guard, a hook or a command's own refusal already gives. Cutting one takes the file that enforces it; a line nothing enforces stays.

**Files.** The brief says nothing of how to change files, which the worktree guard's refusal says as it matters ([A builder writes scratch files from the shell](2026-12-31-1521-a-builder-writes-scratch-files-from-the-shell.md)). One sentence stays because nothing else says it: auto mode's denial tells the session not to get the action done with a different tool, and to stop and ask, so the brief says to redo an edit with Edit or Write.

**Cut, and what enforces each:**

- Never push, in the opening and as the last line: `board/builder-git-guard.mjs`, and `hooks-plugin/hooks/builder-guard.mjs` in any worktree.
- The shell commands not to write files with, how to move code, and what to do on the guard's refusal: `board/builder-shell-writes.mjs`.
- What `calls` counts, that a wrong count is refused, that a missing summary is, that done runs once every call has answered, and the shape of a `title`: `recordSummary` in `board/hand-back-calls.mjs`.
- Pick one risk word: `changeItem` in `board/cards.mjs`.
- Cite no task key in the PR's title and body: `refuseCites` in `board/cards.mjs`, which names what to cite instead.
- Done waits for the owner's messages to be handled: `refuseNews` in `board/builder-news.mjs`.
- Done refuses while a detached process runs: `refuseDetached` in `board/runs.mjs`.
- Land refuses a commit off the standard, and a lander rewords one: `squash` in `board/land.mjs`.
- A copied board's Build, Land and Run refuse: `board/settings.mjs`.

**Kept beside their enforcement:** the commit standard, since a land checks only the subject and task keys, and only after the hand-off; and stopping a background process, since the refusal comes only at the end, after it has slowed the host.

**Checked a week on.** From 12/17 to 12/24 (17:55, Pacific) the guard refused 117 shell writes over 316 builds on this Mac, 0.37 a build, and no push. The week after it was over the line set for bringing the list of shell commands back; the guard was narrowed instead. The count is of tool results in the `builder-*` run logs in `~/.claude/kickflip/logs` that open "Error: PreToolUse:Bash hook error: Change files only with", grouped by the task in the log's name, as the refusal is recorded nowhere else.
