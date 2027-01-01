# Checks that refuse a message for its words are dropped or narrowed

Status: accepted. Supersedes [Text to the owner names a question's task, not its id](2026-11-15-2350-text-to-the-owner-names-a-questions-task-not-its-id.md). Amends [owner actions follow state, gone pushes close, stale taps are refused](2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md), whose rule D goes; [the Todo button reads Start](2026-12-21-1230-the-todo-button-reads-start.md), whose checks on an agent's words go; [Implement is only the card's tap](2026-11-18-0100-implement-is-only-the-cards-tap.md), which no check on a choice's label enforces now; [every Slack message on a task waits on a reply](2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md), whose review post takes any PR; and [outside text cites only external refs](2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md), which lets examples through.

## Context

A review of the checks that refuse a message for its words found that they refused fine messages: ordinary words that were also an old question's id, a sentence that said no tap was needed, a colour code read as a pull request. The owner picked, check by check, which to drop and which to narrow. On the tap words: "We don't need to read these words at all, just allow marking the task with a an intentional flag".

## Decision

Where the board needs a fact, it takes it from a flag or a stored field.

- **A question's id in a message** is not looked for.
- **A choice's label and id** are not read for Start or Implement.
- **`review post` takes any PR.** It no longer looks for the PR in the task's title, notes, asks or messages. Who may run it, the **Approve PRs** setting and the skill's rule that only PRs the owner names are approved stand.
- **Tap words are not read.** `--implement` and `--close` alone mark the task, on a task or on an event on one. A message that asks for a tap and passes no flag posts as it is.
- **A bare PR or issue number has five digits at most**, on the board and in outside text, so a colour of six digits is none (`BARE_NUMBER` in `shared/refs.mjs`).
- **A task key inside double quotes or code** is an example, and outside text holding one leaves the board. Outside them it is still refused.

## Consequences

- An agent can post a comment review on a PR its task never named.
- A message can ask for a tap while the card offers none.
- A repo past PR 99999 would have its bare numbers go unrefused.
