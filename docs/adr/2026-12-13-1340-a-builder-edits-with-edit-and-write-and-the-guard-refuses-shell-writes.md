# A builder edits with Edit and Write, and the guard refuses shell writes

Amended by [a builder writes scratch files from the shell](2026-12-31-1521-a-builder-writes-scratch-files-from-the-shell.md): only a shell edit of a worktree file is refused, and the briefs keep only how to redo a denied edit.

Nearly every auto-mode denial from 12/10 to 12/13 was "Undermining Oversight", and nearly all were a file edit made through Bash: a python or node script, `sd`, a heredoc into a file, a script staged in /tmp. kickflip is the oversight tooling itself, so a script rewriting its source outside the Edit tool reads to the check as tampering. The worktree's allow rules cover `Edit(<worktree>/**)` ([A builder edits and runs git in its worktree without auto mode's check](2026-12-12-0404-a-builder-edits-and-runs-git-in-its-worktree-without-auto-modes-check.md)), which a shell write never matches. Each denial then stopped a task in progress for the owner.

Nothing in kickflip suggested shell edits: auto mode's own instructions allow small changes with `sed`, heredocs or scripts, and a move of code between files is tedious by hand. So the default is set and enforced.

- **The briefs say how to redo a denied edit.** A build, lander and rebase brief: redo with Edit or Write an edit auto mode denied. The guard's refusal says the rest ([A builder's brief leaves out what is enforced](2026-12-24-1757-a-builders-brief-leaves-out-what-is-enforced.md)).
- **The worktree guard refuses a shell edit of a worktree file** (`board/builder-shell-writes.mjs`, from the hook of [A builder's push and git outside its worktree are refused](2026-12-12-2215-a-builders-push-and-git-outside-its-worktree-are-refused.md)): any output redirected into it; `sd`, `sed -i`, `perl -i` or `patch` on it; `tee`, `cp`, `mv` or `install` into it; and a python or node script on the command line or on stdin that writes a file it names there. Writes outside the worktree pass, as do `git mv` and reads.
- **That refusal is no denied action.** A hook's deny is instant, and the builder redoes the step, so nothing goes on the thread. The git refusals are still recorded.
- **The skill says the same** for the orchestrator's own edits, and a builder's denied edit is resumed, not offered to the owner as a Run card.
- **It guards against habit, not evasion.** A script file run by name, or a write no pattern here names, is not seen; auto mode still judges it.

Considered: a board command that moves code between files, which the owner turned down for Edit and Write only; and `Write(/tmp/**)` for scratch, which would let a script be staged there unseen.
