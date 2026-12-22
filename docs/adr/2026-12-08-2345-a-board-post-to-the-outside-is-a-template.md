# A board post to the outside is a template

Amended by [An agent names the owner's message by its event id](2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md):
the `rereview-asked` line stores its ask, and a PR is skipped by that field.

Amended by [Each inline comment of a review is answered in its own thread](2026-12-22-1201-each-inline-comment-of-a-review-is-answered-in-its-own-thread.md):
a review's inline comment takes its fixed line in its thread, and in the PR's conversation the verb links the comment.

[Every message wakes the orchestrator; only a kickflip message gets LLM words back](2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)
gated the replies. The owner (12/08) wanted the rest of what the board posts to Slack, GitHub and Linear to be
mechanical too: a pushed fix answers its PR comment, but "should be mechanical", and the board's other posts "should all
be mechanical". On the fix line: "removed/fixed/added should be selected by the orchestrator according to the change,
not verbatim. can be just those 3 options though".

- **A pushed fix answers its PR comment with a fixed line.** `pr fixed <task> <comment id> --verb removed|fixed|added
  --commit <sha>` (`board/cards.mjs` `fixPRComment`) posts where the comment was written (an inline one in its thread,
  else the PR's conversation) exactly "🛹 <verb> in <commit>", the commit's short sha linked to it in the PR's commits,
  then the `<!-- claude-bridge -->` marker so the PR poll reads it as ours, and no signature. It takes any waiting
  comment, kickflip or not, since it carries no LLM words, and clears its wait with a green `pr-comment-fixed` line. It
  refuses any other verb and a commit not on the PR's branch (`hub/pr-report.mjs` `commitOnPR`), before posting. The
  orchestrator picks the verb to match the change.
- **An approver is asked to look again with a fixed line.** `pr rereview <task>` (`askRereview`) posts, on each open PR
  of the task whose head moved past its newest approval (the board's rebase alone excepted, as merge reads it), "🛹
  @<approver>, changed after your approval in <commit>: please look again", the head commit linked, with a blue
  `rereview-asked` line naming the head. It asks once per head, as the skill promises one comment and each one
  @-mentions the approver: a PR whose thread already has that line for its head is skipped, and the command is refused
  when every PR that changed was. A push past the asked head asks again. `pr comment` stays gated, so the ask no
  longer needs a kickflip comment on the PR.
- **A Slack-filed task's wait line is fixed words.** It read "Waiting on owner: <the open question>", the
  orchestrator's words in the requester's thread. It now reads "Waiting on owner to answer a question"
  (`board/slack-store.mjs` `WAIT_LINE`); the question stays on the board. A new question still posts the line again: the
  posted wait is recorded by the question's id.
- **The other posts were already templates or the task's own data**, and stay: a Slack-filed task's end line ("Built
  and landed: <title>", "Closed: <title>"), status reactions, the digest header and PR links (the PR's title, size and
  the build's risk word), PR state reactions, and a ticket's "PR opened" and "Landed on <base>" comments. A task's or
  PR's title is its data, not a reply. A PR's title and body, the squash commit and a filed ticket's body are the work
  itself, not posts to anyone's message. A review the owner asked for (`review post`) keeps its body, and the router's
  answer goes only to a DM that named kickflip.

Supersedes in part [Only an open question reaches the Slack requester](2026-11-28-1200-only-an-open-question-reaches-the-slack-requester.md):
the wait line no longer carries the question's words.
