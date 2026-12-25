// docs/adr/2026-12-18-1500-a-slack-post-goes-only-into-a-thread-the-owner-linked-on-the-task.md
// `slack post`: the orchestrator's words, signed off by the hub, queued for a Slack thread the owner linked on the task.
import { readSlack, slackMarkdown } from '../hub/slack.mjs';
import { queueSlack } from '../hub/slack-queue.mjs';
import { readEvents } from './files.mjs';
import { appendStatus, readAskLinks, readOwner } from './cards.mjs';
import { readItem } from './done-archive.mjs';
import { recordDropped } from './outside-posts.mjs';
import { BoardError, needSite } from './checks.mjs';
import { needSlack, orchestratorWords } from './slack-store.mjs';
import { slackThreadOf } from './slack-threads.mjs';

const fail = (msg) => { throw new BoardError(msg); };
const same = (a, b) => a.channel === b.channel && a.thread_ts === b.thread_ts;

// The Slack threads the board may post into for task key: those the owner linked in their own words on it, saved with
// them (slack-threads.mjs), in its thread, in an ask it came from or in the note of an answer to its questions, and the thread it was filed from (the ask's routed
// slack). A link in anyone else's message, in the notes or in an agent's line is in none of them.
async function threadsGiven(site, key) {
  const { item } = await readItem(site, key);
  const asks = new Set([item.from_ask, ...Object.entries(await readAskLinks(site)).filter(([, k]) => k === key).map(([id]) => id)].filter(Boolean));
  const asked = new Set(((await readOwner(site, { items: [] })).items || []).filter((q) => q.topic === `item:${key}`).map((q) => q.id));
  const given = [];
  for (const e of await readEvents(site)) {
    const ours = (e.kind === 'ask' && asks.has(e.id)) || (e.kind === 'ask-edited' && asks.has(e.data?.id)) || (e.kind === 'item-message' && e.data?.key === key)
      || (e.kind === 'owner-answer' && asked.has(e.data?.id));
    if (!ours) continue;
    given.push(...e.data?.slackThreads || []);
    if (e.kind === 'ask' && e.data?.routed?.via === 'slack' && e.data.routed.slack) given.push(e.data.routed.slack);
  }
  return given.map(({ channel, thread_ts }) => ({ channel, thread_ts }));
}

// `slack post <task> <thread permalink> --text <t>`: the words queued for the hub's next Slack call into the permalink's
// thread, which must be one threadsGiven names. The task's line comes once the hub has posted it (slackPosted).
export async function slackPost(site, key, link, words) {
  needSite(site);
  const message = orchestratorWords(words);
  const thread = slackThreadOf(link) || fail(`"${link}" is no Slack permalink: give a message's link, https://<workspace>.slack.com/archives/<channel>/p<ts>`);
  if (!(await threadsGiven(site, key)).some((t) => same(t, thread))) {
    fail(`${link} is not a Slack thread the owner linked on ${key}, nor the one it was filed from, so the board posts nothing there. Only a link the owner pasted in their own words on this task counts, saved since the board began storing them: when it was pasted earlier, the owner pastes it again`);
  }
  needSlack();
  await queueSlack({ what: `${key}'s post to its Slack thread`, ...thread, text: slackMarkdown(message), post: { site, key } });
  return { lines: [`queued for ${key}'s Slack thread; the hub posts it within a minute`] };
}

// A queued Slack post of slackPost's, {site, key}, posted at {channel, ts, thread_ts} (hub/slack-out.mjs): a line on the
// task, linking the post when the hub knows the workspace's domain.
export async function slackPosted({ site, key }, { channel, ts, thread_ts }) {
  const domain = readSlack().slack_domain;
  const link = domain ? `https://${domain}.slack.com/archives/${channel}/p${ts.replace('.', '')}?thread_ts=${thread_ts ?? ts}&cid=${channel}` : undefined;
  await appendStatus(site, key, 'slack-posted', {}, link ? { link } : {});
}

// A queued Slack post of slackPost's given up: the task says so.
export const slackPostDropped = ({ site, key }, error) => recordDropped(site, { key, source: 'slack', what: 'a post', error });
