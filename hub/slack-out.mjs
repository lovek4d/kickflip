// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// Every Slack send the hub owes, each with its exact text and where it goes, and how each is recorded once posted, so
// nothing goes twice: the queued ones (slack-queue.mjs), the replies, end lines, wait lines and status reactions of
// Slack-filed tasks (slack-intake.mjs), and the boards' reviewer digests, links and PR reactions (review-send.mjs).
// A send is {id, what, channel, thread_ts? | thread_of?, text} or {id, what, react: {channel, ts, name}}, as the
// connector takes it (slack-connector.mjs), plus record({channel, ts, thread_ts}) once posted and fail?(error). Every
// text ends with the sign-off. `kickflip slack owed` prints them and `kickflip slack sent` records one.
import { listBoards } from './boards.mjs';
import { signedOff } from './slack.mjs';
import { queuedSlack, dropQueued, failQueued } from './slack-queue.mjs';
import { replySends, statusSends } from './slack-intake.mjs';
import { reviewSends } from './review-send.mjs';
import { recordQueuedLink } from '../board/slack-store.mjs';

// boards: listBoards()'s; now: the Slack day's clock; listening(board): whether its session hears events.
// → {sends, failed: [why a board's sends couldn't be read]}
export async function slackOwed({ boards = listBoards(), now = new Date(), listening } = {}) {
  const failed = [];
  // A queued slack link records the PR's link once posted (slack-store.mjs recordQueuedLink).
  const queued = (await queuedSlack()).map((q) => ({ ...q, record: async (posted) => { if (q.link) await recordQueuedLink(q.link, posted); await dropQueued(q.id); }, fail: (error) => failQueued(q.id, error) }));
  const tasks = [];
  for (const [what, read] of [['replies', () => replySends(boards)], ['reactions', () => statusSends(boards, listening)]]) {
    try { tasks.push(...await read()); } catch (e) { failed.push(`Slack-filed tasks' ${what}: ${e.message}`); }
  }
  const review = await reviewSends({ boards, now });
  failed.push(...review.failed);
  const sends = [...queued, ...tasks, ...review.sends].map((s) => (s.react ? s : { ...s, text: signedOff(s.text) }));
  return { sends, failed };
}

// A send as `slack owed` prints it and the connector takes it: no record or fail.
export const sendShape = ({ record: _, fail: __, error: ___, at: ____, link: _____, ...send }) => send;

// `kickflip slack sent <id> --channel C --ts T [--thread-ts T]`: records one of slackOwed's sends as posted.
// → the send's what, or an error when nothing owed has that id
export async function recordSent(id, posted, options) {
  const send = (await slackOwed(options)).sends.find((s) => s.id === id);
  if (!send) throw new Error(`nothing owed to Slack has id ${id}; kickflip slack owed lists them`);
  await send.record(posted);
  return send.what;
}
