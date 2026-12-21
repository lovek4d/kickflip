// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// Every Slack send the hub owes, each with its exact text and where it goes, and how each is recorded once posted, so
// nothing goes twice: the queued ones (slack-queue.mjs), the replies and status reactions of
// Slack-filed tasks (slack-intake.mjs), and the boards' reviewer digests, links and PR reactions (review-send.mjs).
// A send is {id, what, channel, thread_ts? | thread_of?, text} or {id, what, react: {channel, ts, name}}, as the
// connector takes it (slack-connector.mjs), plus record({channel, ts, thread_ts}) once posted, fail?(error) each time it
// fails and drop?(why) once it is given up. A text ends with the sign-off unless its send says signed: false, as one
// code alone wrote does (a reviewer's digest, a PR's link)
// ([Only a Slack post with a model's words is signed](../docs/adr/2026-12-14-1632-only-a-slack-post-with-a-models-words-is-signed.md));
// slackOwed takes the mark off. `kickflip slack owed` prints them, `kickflip slack sent` records one and `kickflip slack
// skip` gives one up.
// A send that keeps failing is given up and owed no longer (slack-failures.mjs), as is the send that would reply to it
// (docs/adr/2026-12-14-0130-a-failing-slack-send-is-given-up.md).
import { listBoards } from './boards.mjs';
import { signedOff } from './slack.mjs';
import { queuedSlack, dropQueued } from './slack-queue.mjs';
import { countFailure, forgetFailures, givenUp, giveUp } from './slack-failures.mjs';
import { replySends, statusSends } from './slack-intake.mjs';
import { reviewSends } from './review-send.mjs';
import { recordQueuedLink } from '../board/slack-store.mjs';
import { recommendDropped, recommendPosted } from '../board/recommend.mjs';
import { slackPosted, slackPostDropped } from '../board/slack-post.mjs';

// A send as slackOwed hands it out: its record forgets its failures, and its fail counts one when the call reached Slack
// (counts) and gives the send up once it is out of tries or the failure is final. → fail: whether this failure gave it up
const tracked = (send) => ({
  ...send,
  record: async (posted) => { await send.record(posted); await forgetFailures(send.id); },
  fail: async (error, { counts = true, final = false } = {}) => {
    await send.fail?.(error);
    if (!counts || !await countFailure(send.id, final)) return false;
    await send.drop?.(error);
    return true;
  },
});

// boards: listBoards()'s; now: the Slack day's clock; listening(board): whether its session hears events.
// → {sends, failed: [why a board's sends couldn't be read]}
export async function slackOwed({ boards = listBoards(), now = new Date(), listening } = {}) {
  const failed = [];
  const gone = await givenUp();
  const queued = (await queuedSlack()).map((q) => ({
    ...q,
    // A queued slack link records the PR's link once posted (slack-store.mjs recordQueuedLink), and a recommended
    // reply the owner sent reads sent (board/recommend.mjs recommendPosted).
    record: async (posted) => {
      if (q.link) await recordQueuedLink(q.link, posted);
      if (q.recommend) await recommendPosted(q.recommend, posted);
      if (q.post) await slackPosted(q.post, posted);
      await dropQueued(q.id);
    },
    // Out of the queue, it is owed no longer, so nothing remembers it; a recommended reply reads not sent, and the task
    // says a slack post was given up.
    drop: async (why) => {
      await dropQueued(q.id);
      await forgetFailures(q.id);
      if (q.recommend) await recommendDropped(q.recommend, why);
      if (q.post) await slackPostDropped(q.post, why);
    },
  }));
  const tasks = [];
  for (const [what, read] of [['replies', () => replySends(boards, gone)], ['reactions', () => statusSends(boards, listening)]]) {
    try { tasks.push(...await read()); } catch (e) { failed.push(`Slack-filed tasks' ${what}: ${e.message}`); }
  }
  const review = await reviewSends({ boards, now });
  failed.push(...review.failed);
  const sends = [...queued, ...tasks, ...review.sends]
    .filter((s) => !gone.has(s.id) && !gone.has(s.thread_of))
    .map(({ signed = true, ...s }) => tracked(s.react || !signed ? s : { ...s, text: signedOff(s.text) }));
  return { sends, failed };
}

// A send as `slack owed` prints it: no record, fail or drop, and none of what its record reads.
export const sendShape = ({ record: _, fail: __, drop: ______, error: ___, at: ____, link: _____, recommend: _______, post: ________, ...send }) => send;

// `kickflip slack skip <send id>`: gives up one of slackOwed's sends by hand. → the send's what, or an error when
// nothing owed has that id
export async function skipSend(id, options) {
  const send = (await slackOwed(options)).sends.find((s) => s.id === id);
  if (!send) throw new Error(`nothing owed to Slack has id ${id}; kickflip slack owed lists them`);
  await giveUp(id);
  await send.drop?.('skipped by hand');
  return send.what;
}

// `kickflip slack sent <id> --channel C --ts T [--thread-ts T]`: records one of slackOwed's sends as posted.
// → the send's what, or an error when nothing owed has that id
export async function recordSent(id, posted, options) {
  const send = (await slackOwed(options)).sends.find((s) => s.id === id);
  if (!send) throw new Error(`nothing owed to Slack has id ${id}; kickflip slack owed lists them`);
  await send.record(posted);
  return send.what;
}
