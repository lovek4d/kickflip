# A Slack post goes only into a thread the owner linked on the task

The owner, 12/10: "actually the sign off would be nice actually, lets set that up". The owner, 12/18: the board may post
into threads linked on that task.

- **Linking is the permission.** `slack post <task> <thread permalink> --text` queues a signed post
  ([Only a Slack post with a model's words is signed](2026-12-14-1632-only-a-slack-post-with-a-models-words-is-signed.md))
  through the hub's one Slack queue, never the connector directly. The words are the orchestrator's: 250 characters, like
  `slack say`.
- **Which threads count.** A Slack thread the owner linked in their own words on the task, in its thread or in the ask it
  came from, and the thread the task was filed from (the ask's `routed.slack`). A link in anyone else's message, in the
  notes or in an agent's line gives no permission.
- **Stored where the words are made.** Workflow logic never reads meaning from free text
  ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)),
  so `files.mjs appendEvents` saves each owner message with `slackThreads` `[{channel, thread_ts}]`, one per Slack
  permalink in it (a link to a reply stores its thread's `thread_ts`), and `slack post` checks that field alone. The
  field is written only for the owner's own words and overwrites any given. Words saved before have no field, so those
  links are refused until the owner pastes them again; there is no migration.
- **A post is recorded once Slack has it.** The queued send carries `post: {site, key}`; `hub/slack-out.mjs` writes the
  task's `slack-posted` line, linking the post, in its `record`, and `post-dropped` in its `drop`. Nothing says posted
  before then.
- **The owner's words** are an ask from the board's page, one added on the hub page (routed via hub, by love) or sent in
  the owner's own Slack message, an edit of an ask, a message on the task, and the note of an answer to a question on the
  task (read from the stored question's topic). A handoff, an external session and another person's Slack message are not.
- **Not here.** The hub follows no replies in a linked thread.
