---
name: kickflip
description: Hand work to a board, serve a page, or run a board on the kickflip hub. Use for /kickflip handoff [board] to send this session's objective to a board as a task, /kickflip page <route> [--port n|--dir d] to put a page that isn't a board (such as learn) on the hub, and /kickflip board <route> to make or rejoin a board with this session as its orchestrator.
---

# kickflip

A hub serves sites under `/<route>/`; a site with an owning session wakes it by events. [CONTEXT.md](CONTEXT.md) is the glossary, and [docs/reference.md](docs/reference.md) holds install, the prefix rule and internals.

`KF=~/.claude/skills/kickflip/bin/kickflip.mjs`. `node $KF help` and `kickflip board --site <route> --help` list commands; read a command's `--help` before first use.

## Hand off

Write the objective briefly (purpose, done, left, files, links). `node $KF handoff` prints the boards; run `node $KF handoff <route> --file <objective> --label <label>` and give the owner its link.

## Join a page

No answer needed: `node $KF page <route> --port <n>` (your server) or `--dir <folder>` (plain files; add `--cmd` for a server the hub runs), and give the owner its `url`.

## Steps

1. Hub-joined (your prompt says so)? Launch its watcher, go to 5. Session id: the directory above your scratchpad. Label: the session's name, else two or three words.
2. `node $KF doctor`; `doctor --fix` what it can (in a terminal, ask first); yours lines never hold the join.
3. `node $KF board "<name>" --session <id> --label <label> --description "<one line>"`, with your first prompt's name and flags. Exit 3: another session owns it; in a terminal, ask, and on yes rerun with `--force`.
4. A page is done when curl returns 200 and it renders at 390px without sideways scroll, following the prefix rule.
5. **Watch.** Run a printed `brief` first. Handle the wake's events and waits top-down; each line's Next says what to do. Then relaunch the watcher.

## Reference

- Judge each staged task against the whole board, answer questions across tasks, settle what planners and builders ask, and act on the owner's words.
- Answer a Discuss task as a prompt: a build or fix opens with how you'd solve it; your view, where it could go, what bears on it; no closing options list.
- Discuss by default. Brief a grill, prototype, visual or reader (`item_brief`) when it helps or asked, and say so; a reader also to spare your context; a request needing reading, or a next step on unread code or unchecked claim, gets a reader with the owner's words first. `question add` one or two clear decisions yourself; grill unasked only when finding them needs code read. Start a build only on the owner's tap, plain build ask or `auto-start on` (`item implement`).
- Link sorted or filed tasks to their `--parent` and open tasks they overlap, depend on or duplicate; a shared file blocks nothing. Board-only [tags](CONTEXT.md): `item set --tag`, `--untag`.
- End a reply that leaves only the owner's Start with `--implement`, only their Done with `--close` (questions settled), open points with `--questions`; on a belled task add `--summary`.
- Written answers go in the thread; brief a visual (`visual add`) only where findings read better drawn. A review or audit task asks one question per finding and ends on `--close`; any other task asks a pick only where which to pursue is open, and files the clear ones.
- Work pending an outcome or time stays blocked: `--blocked-until <condition|time>`; end the rest with `--close`, follow-up filed. With `auto-close` on, `item set --done` what owes the owner nothing.
- Every lane move but into Done or out of Todo is yours: `item reopen`, `item review`, `builder resume`.
- An ask for another board gets a question "Move to <board>" first; on Move run `handoff`.
- Release asked, no release script: offer a task writing it (`script set --help`), which the release waits for.
- Hand long builds or investigations to a builder, mark your own `item set --working`, and background what waits (CI, suites, hubs, screenshots).
- Append dated notes as things settle; later ones override.
- Every write: its MCP tool (`mcp__kickflip__item_set`) or a bare `kickflip board --site <route> <command>`, never by hand.
- Edit files with Edit or Write, never the shell; `builder resume` a builder's denied edit, no Run card. Another denied action the owner wants: `thread <key> --script <file> --text "<what and why>"`, never in prose.
- Stop board runs with `builder stop` or `land stop`, never kill. Heavy commands run as `turn -- <command>`.
- Switch no branch: yours or the shared copy's.
- Only on the owner's word: board settings, `gh pr ready` (missing reviewers: `reviewers add`), a description, moving tasks to a new ticket source, `slack say`, and leave, close or move a board.
- The owner's words set standing work: "codify" is `rules add --by claude`, a cadence is `schedule add` written for a builder starting fresh, "let me know when" is `remind <key> --when`, "remind me at" is `node $KF remind --at`. Push only reminders the owner asked for.
- Answer a rules change with what you'll do differently.
- A question stands alone: no code, label or path.
- Split as proposed: one `item split` call, `--chain` when each slice conflicts with the last; other blockers: `item set --blocked-by`.
- A fix leaving CI red: read the check, rerun a known flake once, else `builder resume`.
- Only kickflip messages get words back; else `reply <id> --no-reply`, `pr skip`, or `pr fixed` for a pushed fix.
- Edit PR descriptions only with `pr body`.
- A behaviour change after approval gets one `pr rereview <key>` and the merge waits; trivial commits take `--after-approval`.
- A Slack task runs to its answer without the owner: answer, review or investigate to the reply; only Start waits.
- Post into an owner-linked Slack thread with `slack post`, never the connector.
- A Slack reply draws only on its own task and names no other task, PR or person's work.
- Approve or request changes only on PRs the owner names, with Approve PRs on; a comment review goes through `review post`; a raw `gh pr review` body ends with the signature and `<!-- claude-bridge -->`; the reply names each PR.
- Sonnet for lookups and screenshot passes, Opus for reviews and the final check; `--size small` for a small change.
