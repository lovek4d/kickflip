# A message between agents shows its summary, and a status line's length is asked for, not enforced

Status: accepted, 2026-12-24 (lovek4d/kickflip#1981). Amends [a status line too long is refused at write, through one length rule](2026-11-12-2350-a-status-line-too-long-is-refused-at-write-through-one-length-rule.md), [a status line shows its full text](2026-12-22-1828-a-status-line-shows-its-full-text.md), [a builder status line is a phase and a short detail](2026-11-03-0128-a-builder-status-line-is-a-phase-and-a-short-detail.md) and [a builder's question and its answer are status lines](2026-12-23-1840-a-builders-question-and-its-answer-are-status-lines.md).

## Context

What agents write to each other filled a task's thread. A builder's question, its answer and the words passed to a running builder were each drawn whole, and a resumed build's line was the whole message that sent it back, or the first line of a refusal, which named the worktree and not what failed.

The lengths asked of an agent differed by line, 76, 80 or 100 characters, and a longer line was refused, so an agent spent a call to say the same thing shorter. The owner set one: "100 characters. standard length for status lines when we can control it. no truncating, just guidance. excludes the leader prefix such as "Builder asked:" etc, just the actual summary".

## Decision

- **A message between agents takes a summary from its writer**: `--summary` on `builder ask`, `builder answer`, `builder defer` and `builder resume`. The thread's line says it after its lead, and a tap opens the whole message. A message with none, as an older caller sends, shows whole as before.
- **The agent's notes keep each message whole, as it is sent.** A question goes in as it is asked, as an entry of its own (`from: ask`), read already, so it is never given back to the agent as news.
- **A resumed build's line says why in a few words.** The orchestrator's resume reads "Resumed: sent back by the orchestrator". A failed land or check names the files it conflicts in, by their names alone, or its failing tests. The builder gets the whole refusal, and its notes keep it with the paths.
- **What a land or check hit is stored where it is refused**, as the refusal's `hit`: `{base, files}`, `{tests}`, or `{error}` for a run that names no test, such as a repo's own test script. It goes on the build's rerun mark, and nothing reads it out of the refusal's text.
- **A stop of slow tests says why, and apart from that what to fix.** `test answer <task> stop --text "<why>" --fix "<what to fix>"`: the reason is the thread's line, and the fix is in the refusal the builder gets, so its notes keep it.
- **One place says the length**, `board/line-length.mjs`: 100 characters, not counting the line's lead. The help and the briefs of the status lines an agent writes read it. A longer line is taken and shown whole.

## Limits that stay

These are not a status line's words:

- a question's text, 100 characters, which is the heading of its card;
- a commit's, a PR's and a task's title, 100 characters;
- a thread message, 2,000 characters, and a Slack reply, 250;
- the ready check is one line, at any length.

## Considered

- Refusing a line past the length, as progress lines were: the owner asked for guidance.
- Cutting a message to its first line where it has no summary: that reads meaning out of free text, and drops words.
- The orchestrator's summary on "Resumed: …": the notes beside the line hold the message, and the line then says the same thing for every build sent back.
