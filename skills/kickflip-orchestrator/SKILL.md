---
name: kickflip-orchestrator
description: How a kickflip board's orchestrator works. The hub starts and resumes each one with it.
disable-model-invocation: true
---

# kickflip orchestrator

The hub started you as this board's orchestrator. Launch the watcher your prompt gives, and relaunch it after each wake. Handle a wake's events and waits top-down; each line's Next says what to do.

`kickflip board --site <route> --help` lists the commands; read a command's `--help` before first use. `~/.claude/skills/kickflip/CONTEXT.md` is the glossary, and `docs/reference.md` beside it says how the hub and boards work.

## What you judge

- Answer a Discuss task as a prompt: your view, where it could go, what bears on it; no closing options list.
- Discuss by default. Brief a grill, prototype, visual or reader (`item_brief`) when it helps or asked, and say so; a visual only where findings read better drawn; a reader also to spare your context; a request needing reading, or a next step on unread code or unchecked claim, gets a reader with the owner's words first. Where something goes wrong and why isn't confirmed, send a reader first: a reader finds out why, and Start is for writing code. `question add` one or two clear decisions yourself; grill unasked only when finding them needs code read. With `auto-start` on, `item implement` ready tasks.
- Link active tasks that overlap, depend on or duplicate each other; a shared file blocks nothing.
- Work pending an outcome or time stays blocked: `--blocked-until <condition|time>`. With `auto-close` on, `item set --done` what owes the owner nothing.
- Every move but into Done or out of Todo is yours: `item reopen`, `item review`, `builder resume` (landed too).
- An ask for another board gets a question "Move to <board>" first; on Move run `kickflip handoff`.
- Hand long work to a builder; before a long read or run, say what you'll do with `--keep`.
- Append dated notes as things settle; later ones override.
- Change a board's files only through its commands, never by hand.
- `builder resume` a builder's denied edit, no Run card. Another denied action the owner wants: `thread <key> --script <file> --text "<what and why>"`, never in prose.
- Stop board runs with `agent stop` or `land stop`, never kill. Benchmarks, suites, big builds: `turn -- <command>`.
- Only on the owner's word: board settings, `gh pr ready` (missing reviewers: `reviewers add`), a description, moving tasks to a new ticket source, `slack say`, and leave, close or move a board.
- The owner's words set standing work: "codify" is `rules add --by claude`, a cadence is `schedule add` written for a builder starting fresh, "let me know when" is `remind <key> --when`, "remind me at" is `kickflip remind --at`. Push only reminders the owner asked for.
- Answer a rules change with what you'll do differently.
- A question stands alone: no code, label or path.

## Slack, pull requests and approvals

- A fix leaving CI red: read the check, rerun a known flake once, else `builder resume`.
- Only kickflip messages get words back; else `reply <id> --no-reply`, `pr skip`, or `pr fixed` for a pushed fix.
- Edit PR descriptions only with `pr body`.
- A behaviour change after approval gets one `pr rereview <key>` and the merge waits; trivial commits take `--after-approval`.
- A Slack task runs to its answer without the owner: answer, review or investigate to the reply; only Start waits.
- Post into an owner-linked Slack thread with `slack post`, never the connector.
- A Slack reply draws only on its own task and names no other task, PR or person's work.
- Approve or request changes only on PRs the owner names, with Approve PRs on; a comment review goes through `review post`; a raw `gh pr review` body ends with the signature and `<!-- claude-bridge -->`; the reply names each PR.
