# A message that wants the owner's answer gets a private recommended reply

Since [Every message wakes the orchestrator; only a kickflip message gets LLM words back](2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md),
a Slack, GitHub or Linear message that names no kickflip gets no words back from the board. Some of them still want the
owner's answer: a teammate's question, a reviewer asking something of the owner. The owner (12/08): the orchestrator
judges each one, and one that warrants a response shows Action needed with Next "Reply to <Slack|GitHub|Linear>
message", linking the message, and a private recommended reply in the thread, never posted and never mirrored (the full
Linear mirror excepted), with Copy and Open message only. It clears when the hub reads the owner's own later message at
that source, or on the owner's Don't send.

- **One command records it.** `item recommend <task> <message id> --text|--file` (`board/recommend.mjs`
  `recommendReply`) takes the message's event id (a Slack or Linear message on the task) or a PR comment id waiting on
  it, and refuses a board message, which the thread answers, and a task key in the reply, which the owner copies off
  the board. It stores `{id, source, url, at, message}` and what the owner's answer there matches (the Slack thread,
  the PR and inline thread, the Linear issue) on the item's `recommends`, writes the reply as the orchestrator's thread
  line carrying `recommend: {id, source, url}`, and ends the message's wait as handling it does: a Slack message's
  no-reply mark, a PR comment off its queue; a Linear message's wait ends at the line itself. A second recommendation
  for the same message replaces the first. The slack and pr-comment waits name the command for a message naming no
  kickflip.
- **Nothing posts it.** It is a plain thread line: no reply file, so no Slack or Linear outbox, and no PR post. With
  Mirror Linear issues on, the mirror copies it as it copies every line. The page draws it as the orchestrator's message
  with a "Private · not posted" footer, Copy (its words) and Open message (the source link). Superseded by
  [The owner's confirmed tap sends a recommended reply](2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md):
  the footer sends it, and Copy and Open message are gone.
- **Action needed.** The card's action is `respond`, labelled "Reply to <source> message" and linking the oldest
  message, opened in a new tab (`domain.mjs` `respondOf`). It comes after every other owner action (a script, Implement,
  Done, steps, Merge) and before open items, so the card's own taps stay first and the open items never hide it
  ([open items come after an owed action](2026-12-07-0100-open-items-come-after-an-owed-action.md)). Next names each
  recommendation in that order, several reading the first with "+N"
  ([a card's Next reads the order of its action](2026-12-07-1200-a-cards-next-reads-the-order-of-its-action.md)). It
  shows on a Done card too, since a PR comment after the merge can want an answer, and it moves no card: like a waiting
  script, the card keeps its lane. It pushes as any Action needed does.
- **Clearing.** The hub's reads clear it when the owner's own message there is newer than the recommendation:
  `hub/slack-intake.mjs` `followSlackAsks`, the owner's reply in the same Slack thread; `hub/github.mjs` `recordOnCard`,
  the owner's comment in the same inline thread, or any of theirs on the PR's conversation, which clears every
  recommendation on that PR; `tickets/linear-comments.mjs`, the owner's comment on the same issue. Each writes a grey
  line, "Reply to <source> message cleared: you answered there". The owner's Don't send, in the reply's footer
  ([The owner's confirmed tap sends a recommended reply](2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md)),
  posts `recommend-dismiss` and writes their grey line, "Dismissed Reply to <source> message"; it records no event.
