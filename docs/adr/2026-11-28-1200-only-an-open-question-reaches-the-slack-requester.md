# Only an open question reaches the Slack requester, and what we post reads as mrkdwn

Issue #1210: on a Slack-filed task, two things reached the requester's Slack thread that should not have.

- **The owner's own steps posted as a wait.** After the orchestrator answered an ask in Slack and left the task with a
  close mark for the owner's Done, the thread got "Waiting on owner: Tap Done". The wait line and the ✋ reaction both
  counted any owner action on the card (a close or Implement mark, Merge, Run script, a stall, a card waiting on Done)
  as a wait. Those are board signals for the owner and mean nothing to the person who asked.
- **Replies posted raw markdown.** `reply`, `slack answer`, `slack say` and the router's answer to an ask no board took
  posted the words as written, so the thread showed literal `**Boot bench:**` and `[words](url)`.

## Decision

- **Only an open question waits on the owner as the requester sees it.** `slack-store.mjs` `waitsOnOwner` is true only
  while the card has an open question; the wait line posts that question's words, and the ✋ reaction reads the same
  predicate. Every other owner step stays on the board. This narrows
  [a Slack-filed task tells its thread when it waits on the owner](2026-11-22-0100-a-slack-filed-task-tells-its-thread-when-it-waits-on-the-owner.md)
  and the ✋ row of
  [a Slack message on a task shows where it stands as one reaction](2026-11-23-0010-a-slack-message-on-a-task-shows-where-it-stands-as-one-reaction.md).
- **Orchestrator- and model-written words convert to Slack mrkdwn** (`slack.mjs` `slackMrkdwn`) before the client adds
  the sign-off, so the sign-off line, "- :emoji:", is never read as a bullet and every post still reads back as ours.
  It covers the replies posted to a Slack-filed task's thread, the open question's words in the wait line, `slack
  answer`, `slack say` and the router's answer. Bold, italics, strikes, links, images, headings and `-`/`*`/`+` bullets
  convert; code, inline and fenced, stays as written; mrkdwn already there (`<@U1>`, `<url|words>`) passes through. The
  hub's own posts (PR links, the digest, end lines) are already mrkdwn and stay out of it.

## Considered

- **Posting `markdown` blocks.** Slack renders a `markdown` block itself, but the sign-off check (`isSignedOff`) and the
  thread readers read a message's `text`; a converter keeps one plain-text shape for every post.
- **Escaping `&`, `<` and `>`.** Left out: the orchestrator's words may carry mrkdwn on purpose, such as a mention, and
  Slack shows a lone `<` or `&` as written.

Superseded in part by [a board post to the outside is a template](2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md):
the wait line posts fixed words, not the question's.

Superseded in part by [a PR's Slack message is a Markdown quote](2026-12-16-2200-a-prs-slack-message-is-a-markdown-quote.md):
Claude's Slack tool reads Markdown, so posts are written as Markdown (`slackMarkdown`), not converted to mrkdwn.
