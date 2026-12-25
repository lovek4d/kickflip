// The orchestrator's reply to an event (commands.mjs reply), queued to post where its message came from when it came
// from outside the board.

// [One outside-message shape for Slack, Linear and GitHub issue messages](../docs/adr/2026-12-09-0244-one-outside-message-shape.md):
// each outside source's queue of the replies the hub posts there, by source.
const QUEUE_REPLY = {
  // docs/adr/2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md
  slack: async (site, { key, name, thread }) => (await import('./slack-store.mjs')).queueSlackReply(site, key, name, thread),
  // docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
  linear: async (site, queued) => (await import('./linear-store.mjs')).queueLinearReply(site, queued),
  // docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md
  github: async (site, queued) => (await import('./github-issue-store.mjs')).queueGithubIssueReply(site, queued),
};
export async function replyToEvent(site, id, md, title, notes, allowRefs, images) {
  const { queued, ...written } = await (await import('./store.mjs')).writeReply(site, id, md, title, notes, allowRefs, images);
  if (queued) await QUEUE_REPLY[queued.source](site, queued);
  return written;
}
