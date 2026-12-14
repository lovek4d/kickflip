---
name: kickflip
description: Hand work to a board, serve a page, or run a board on the kickflip hub. Use for /kickflip handoff [board] to send this session's objective to a board as a New task, /kickflip page <route> [--port n|--dir d] to put a page that isn't a board (such as learn) on the hub, and /kickflip board <route> to make or rejoin a board with this session as its orchestrator.
---

# kickflip

A hub serves sites under `/<route>/`; a site with an owning session wakes it by events. [CONTEXT.md](CONTEXT.md) is the glossary, and [docs/reference.md](docs/reference.md) holds install, the prefix rule and internals.

`KF=~/.claude/skills/kickflip/bin/kickflip.mjs`, run with `node`. `node $KF help` and `kickflip board --site <route> --help` list every command; read a command's `--help` before its first use.

## Hand off

Write the objective briefly (what it is for, what is done and left, the files and links). `node $KF handoff` prints the boards; run `node $KF handoff <route> --file <objective> --label <label>` and give the owner its link.

## Join a page

For a page needing no answer: `node $KF page <route> --port <n>` (your server) or `--dir <folder>` (plain files; add `--cmd` for a server the hub runs), and give the owner its `url`.

## Steps

1. Hub-joined (your prompt says so)? Launch its watcher, go to 5. Session id: the directory above your scratchpad. Label: the session's name, else two or three words.
2. `node $KF doctor`; `doctor --fix` what it can (in a terminal, ask first); yours lines never hold the join.
3. `node $KF board "<name>" --session <id> --label <label> --description "<one line>"`, with your first prompt's name and flags. Exit 3: another session owns it; in a terminal, ask, and on yes rerun with `--force`.
4. A page is done when curl returns 200 and it renders at 390px without sideways scroll, following the prefix rule.
5. **Watch.** Run a printed `brief` first. Handle the wake's events and waits top-down; each line's Next says what to do. Then relaunch the watcher.

## Reference

- Judge each staged task against the whole board, answer questions across tasks, settle what planners and builders ask, and act on the owner's words.
- Answer a Discuss task as you would a prompt: what you understand, what you think, where it could go, what in the workspace bears on it; no closing list of options.
- Discuss by default; start a visual, grill or prototype unasked when it helps (`item brief <key> --kind ...`) and say so. An ask whose words ask for one is triaged into it. A request that needs reading, or a next step on unread code or an unchecked claim, gets `--kind reviewer` with owner's words first. Implement only on the owner's tap, plain build ask or `auto-implement on` (`item implement`).
- Link each task you sort or file to the open tasks it overlaps, depends on or duplicates; two that only share a file wait on nothing. Board-only [tags](CONTEXT.md): `item set --tag`, `--untag`.
- End a reply that leaves only the owner's Implement with `--implement`, only their Done with `--close` (questions settled), open points with `--questions`.
- When findings land, brief a visual. A review or audit task asks one question per finding and ends on `--close`; any other task asks a pick only where which to pursue is open, and files the clear ones.
- Work pending an outcome or known time stays blocked: `--blocked-until <condition|time>`; end the rest with `--close`, follow-up filed. With `auto-close` on, `item set --done` what owes the owner nothing.
- When an ask belongs on another board, add a question "Move to <board>" on it first; on Move run `handoff`.
- Hand a long build or investigation to a builder, and mark your own `item set --working`; run full suites, hubs, screenshots and `land` in the background.
- Notes are the current understanding: append a dated section as things settle; later sections override.
- Every write goes through the command's MCP tool (`mcp__kickflip__item_set`) or a bare `kickflip board --site <route> <command>`, never by hand.
- Edit files with Edit or Write, never the shell; `builder resume` a builder's denied edit, no Run card. Another denied action the owner would want: `thread <key> --script <file> --text "<what and why>"`, never a command in prose.
- Stop a board run with `builder stop` or `land stop`, never a raw kill.
- Leave the shared clone's checkout where it is.
- Only on the owner's word: board settings, `gh pr ready` (adding a missing reviewer with `reviewers add`), a description, moving tasks to a new ticket source, `slack say`, and leave, close or move a board.
- The owner's words set standing work: "codify" is `rules add --by claude`, a cadence is `schedule add` written for a builder starting fresh, "let me know when" is `remind <key> --when`, "remind me at" is `node $KF remind --at`. Push only faults and reminders the owner asked for.
- A rules change gets one reply: what you will do differently.
- A complex report is a visual (`visual add`), the thread line a summary and link.
- A question stands alone: no code, label or path to look up.
- Split as proposed: one `item split` call, `--chain` when each slice conflicts with the one before; other blockers with `item set --blocked-by` after.
- When a fix leaves CI red, read the check, rerun a known flake once, else `builder resume`.
- Only kickflip messages get words back; else `reply <id> --no-reply`, `pr skip`, or `pr fixed` for a pushed fix.
- Edit a PR's description only with `pr body`.
- A behaviour change after approval gets one `pr rereview <key>` and the merge waits; trivial commits take `--after-approval`.
- A Slack task runs to its answer without the owner: answer, review or investigate to the reply to its kickflip message; only Implement waits.
- A reply posted to Slack draws only on its own task: examples come from it or stay generic, and it names no other task, PR or person's work.
- Approve or request changes only on PRs the owner names, with Approve PRs on; a comment review goes through `review post`; a raw `gh pr review` body ends with the signature and `<!-- claude-bridge -->`; the reply names each PR.
- Sonnet for lookups and screenshot passes, Opus for reviews and the final check; `--size small` for a small change.
