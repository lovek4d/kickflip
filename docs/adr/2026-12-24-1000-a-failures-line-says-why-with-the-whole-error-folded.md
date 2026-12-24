# A failure's line says why, with the whole error folded under it

Status: accepted, 2026-12-24 (lovek4d/kickflip#1967). Amends [a status line shows its full text](2026-12-22-1828-a-status-line-shows-its-full-text.md): a failure's line is one line, and a folded detail is never cut.

## Context

An audit of the status lines (lovek4d/kickflip#1956) found failures that don't say what went wrong. A line kept only its error's first line and dropped the rest. 13 of 22 failed ticket moves said only the `gh` command that failed, 2 of 5 failed pushes said only the address pushed to, and 2 of 3 failed iOS builds pointed at log lines that weren't there.

The "Command failed: gh …" lines were reproduced: a `gh` stopped by a signal or a timeout prints nothing, and Node's message for it is the command.

## Decision

- **A failure's line says the first line that gives a reason, and folds the whole error under it** when the error says more than that. One table entry does both for every kind that gives an error (`failed` in `board/hub-lines.mjs`), so its writers pass the error whole. Nothing is cut at a length.
- **The line stores its reason beside the folded error**, so what reads it later, such as an unpushed land, never takes it out of the words.
- **Which line gives the reason is the caller's to know**, from the tool it ran: git's rejected, `error:` or `fatal:` line for a push (`pushReason` in `board/git.mjs`), npm's words after its code, `gh`'s first line. This picks what to show and decides nothing. Where none fits, the line says so in plain words over the whole error.
- **A `gh` that printed no error reads "GitHub gave no reason"**, with its command folded, and the signal that stopped it. `shared/gh.mjs` knows this where it runs `gh`.
- **A failed build folds the last 20 lines of its log.** The line gives the reason where the hub knows it: a locked keychain, a signal, or its own refusal. A script that just exits reads "Build failed (exit 1)", since its last line can be anything.

A release that failed and a "Resumed" line stay as they were.

## Left open

Lines stored before this keep the words they had. The rest of their errors was never stored.
