# Every message wakes the orchestrator; only a kickflip message gets LLM words back

Amended by [!kf start and !kf done on a Linear issue are the owner's taps](2026-12-25-1521-kf-start-and-kf-done-on-a-linear-issue-are-the-owners-taps.md): the codeword is kickflip or !kf, and no text offers @kickflip or !kickflip.

The owner (12/08): "ALL automated replies should require a kickflip/@kickflip codeword, PRs included", while "all
items should still be pulled into the thread and inform the orchestrator". Until then a Slack teammate's reply or a
reviewer's PR comment was owed an answer whatever it said, and some messages (a teammate's Slack reply who hadn't
filed the task, the owner's own plain ones, Linear comments without the codeword) were thread lines that woke no one.
The rule covers LLM-written text only: "strictly respond with LLM text only if there is a kickflip/@kickflip/!kickflip".

- **Every message wakes the orchestrator, none is owed a reply.** Every reply in a Slack-filed task's thread
  (`hub/slack-intake.mjs` `followSlackAsks`), every person's comment on a task's Linear issue
  (`tickets/linear-comments.mjs`), every message in a reviewer's day thread (`hub/review-send.mjs`) and every PR
  comment, inline comment and review with words (`hub/github.mjs` `recordOnCard`), anyone's, the owner's and Codex's
  included, lands in the task's thread and wakes the orchestrator. A bot's or an integration's stays a line that wakes
  no one. The `slack` and `pr-comment` waits now mean "handle this message": a fix, a question for the owner, a
  recommendation, or nothing, then `reply <eventId> --no-reply` or `pr skip <task> <id> --why "<what you did>"`. On
  Linear a thread line ends it, as before.
- **The owner's own words without the codeword are a message, not the owner's word.** In a Slack-filed thread, and on
  a Linear issue with the full mirror off, the owner's reply naming kickflip is their word (no sender name, as before);
  any other carries their name, as a teammate's does. On a PR the owner's comment queues like anyone's: "claude" is no
  longer a codeword (`hub/pr-report.mjs` `OWNER_KEYWORD` is gone).
- **The board refuses LLM words back to a message that names no kickflip**, before anything posts, naming the rule:
  `reply <eventId>` to a Slack or Linear message, `slack answer`, `pr reply` (a comment naming kickflip must wait in
  that inline thread), `pr comment --answers` (every comment it names must), and `pr comment` with no `--answers`
  (a comment naming kickflip must wait on that PR). Each message is judged on its own (`hub/codeword.mjs`
  `namesKickflip`): an earlier kickflip in the same thread opens nothing. A PR comment's queue entry carries
  `kickflip: true` when its whole text names the codeword, since it keeps only its first words.
- **Codex's PR comments** get a thread line each, as everyone's do, and feed the fix round; nothing posts back to them.
- **Exempt.** With Mirror Linear issues on, every thread line, a reply included, copies to the issue as before, so a
  reply to a Linear comment isn't refused there. Board posts that aren't replies (a Slack-filed task's end and "Waiting
  on owner" lines, digests, links, reactions, asked-for reviews) keep going out, as templates, and a pushed fix answers
  its PR comment with a fixed line:
  [a board post to the outside is a template](2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md). A board question asked from a message
  is a clarification for the owner; its answer stays on the board.

- **!kf is the codeword too** (the owner, 12/10: "Also add !kickflip and !kf"). `namesKickflip` matches kickflip as a
  word, bare, with @ or with !, or !kf (the bang, then kf as a word), in any case; a bare kf stays plain text. The
  hub's Slack call searches the owner's 1:1 DMs for kickflip or !kf, so a DM saying only !kf is fetched.

Supersedes in part [Every Slack message on a task waits on a reply](2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md)
and [Each PR comment waits until answered or skipped](2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md).
