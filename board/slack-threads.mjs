// docs/adr/2026-12-18-1500-a-slack-post-goes-only-into-a-thread-the-owner-linked-on-the-task.md
// The Slack threads the owner's words link, stored where the words are made so no workflow logic reads their text:
// each owner message is saved with data.slackThreads [{channel, thread_ts}], one per Slack permalink in it.

// A Slack permalink's thread {channel, thread_ts}, else null. A link to a reply carries its thread's ts in its
// thread_ts query, and a link to a thread's first message is that thread's own ts.
export function slackThreadOf(url) {
  const m = /^https:\/\/[\w-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d+)(\?[^\s]*)?$/.exec(String(url).trim());
  if (!m || m[2].length < 7) return null;
  const message = `${m[2].slice(0, -6)}.${m[2].slice(-6)}`;
  return { channel: m[1], thread_ts: new URLSearchParams(m[3] || '').get('thread_ts') || message };
}

// The threads of the Slack permalinks in words, each once, in the order they appear.
export function slackThreadsIn(words) {
  const found = [];
  for (const [link] of String(words ?? '').matchAll(/https:\/\/[\w-]+\.slack\.com\/archives\/[A-Z0-9]+\/p\d+(?:\?[^\s<>)\]]*)?/g)) {
    const thread = slackThreadOf(link);
    if (thread && !found.some((t) => t.channel === thread.channel && t.thread_ts === thread.thread_ts)) found.push(thread);
  }
  return found;
}

// Whether event kind with data holds the owner's own words: an ask from the board's page, one the owner added on the
// hub page (routed via hub, by love) or the owner's own Slack message (an agent's ask has `asked` or `from`; a handoff,
// an external session and another person's Slack ask have another via or a routed `by`), an edit of an ask, a note on
// an answer, or a message on a task that came from no outside source (hub/slack-intake.mjs and the ticket feeds write
// theirs with one).
function ownerWords(kind, data) {
  if (kind === 'ask') {
    const { routed } = data;
    return !data.asked && !data.from && (!routed || (routed.via === 'slack' && !routed.by) || (routed.via === 'hub' && routed.by === 'love'));
  }
  if (kind === 'ask-edited' || kind === 'owner-answer') return true;
  if (kind === 'item-message') return !data.slack && !data.linear && !data.github;
  return false;
}

// Event data as it is saved: an owner message's data holds slackThreads when its words link a Slack thread, and no
// other data holds the field, whatever it was given.
export function withSlackThreads(kind, data) {
  if (!data || typeof data !== 'object') return data;
  const { slackThreads: _, ...rest } = data;
  const threads = ownerWords(kind, rest) ? slackThreadsIn(kind === 'owner-answer' ? rest.note : rest.text) : [];
  return threads.length ? { ...rest, slackThreads: threads } : rest;
}
