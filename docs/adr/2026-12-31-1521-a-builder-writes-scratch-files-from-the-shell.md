# A builder writes scratch files from the shell

lovek4d/kickflip#2264. Amends [A builder edits with Edit and Write and the guard refuses shell writes](2026-12-13-1340-a-builder-edits-with-edit-and-write-and-the-guard-refuses-shell-writes.md), and where they name it [A builder's brief leaves out what is enforced](2026-12-24-1757-a-builders-brief-leaves-out-what-is-enforced.md) and [A Codex build runs Claude's guards as Codex hooks](2026-12-14-1757-a-codex-build-runs-claudes-guards-as-codex-hooks.md).

Builders kept running into the guard: of 198 refused shell writes over 143 builds, 131 were heredocs and redirects, mostly notes and scripts in `/tmp` and no code. Claude Code's own instructions let an agent write small files from the shell. The owner asked why it needs to be a rule, and to avoid over guiding agents.

Auto mode still objects to a shell edit of the code. On 12/31 (00:04 UTC) a prototype agent, which the guard doesn't cover, edited a prototype file in the board's folder with inline python; auto mode denied it as "Undermining Oversight", and the thread got a red line.

So only scratch files are freed.

- **The shell writes any file outside the worktree:** heredocs, redirects, `echo`, `printf`, `tee`, `sd`, `sed -i`, and inline python or node.
- **A shell edit of a worktree file is still refused** (`board/builder-shell-writes.mjs`): output redirected into it; `sd`, `sed -i`, `perl -i` or `patch` on it; `tee`, `cp`, `mv` or `install` into it; and an inline python or node script that writes it. The refusal is instant, says to use Edit or Write, and records nothing on the thread.
- **An inline script is judged by the target its text says:** a string literal, a `Path()` of one, or a name the script binds to them. A script whose target can't be told that way, such as a joined, formatted or passed-in path, goes through.
- **The briefs drop the rule.** The refusal teaches it when it matters. One line stays, on an edit auto mode denied, which is asked about and not redone ([An instruction is said once, when it matters](2026-12-31-2210-an-instruction-is-said-once-when-it-matters.md)).
- **It guards against habit, not evasion.** A script file run by name, a path the script builds, or a patch written outside and brought in with `git apply` is not seen; auto mode still judges it.

**Checked after a week** (from 1/7): in the `builder-*` run logs in `~/.claude/kickflip/logs`, grouped by the task in each log's name, auto mode's denials of shell writes per build, apart for the worktree and outside it, and the tasks one stopped; and the guard's refusals per build, the tool results that open "Error: PreToolUse:Bash hook error: Change files only with". A denied worktree edit that got past the guard is a gap in what it reads.

Considered: dropping the guard's refusal whole, which would leave auto mode to deny a shell edit of the code, slower and with a red line on the task.
