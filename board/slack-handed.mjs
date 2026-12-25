// [A handed Slack task takes its thread with it](../docs/adr/2026-12-22-1215-a-handed-slack-task-takes-its-thread-with-it.md)
// data/slack-threads.json's handed {"<ask event id>": route}: the Slack asks whose task was handed to the board at route
// (handoff.mjs), which alone follows their thread and replies into it. It is keyed on the ask, so a thread handed back,
// which arrives as a new ask, is followed again. The file's other fields are slack-store.mjs's.
import path from 'node:path';
import { editJSON, readEvents, readJSON } from './files.mjs';
import { sureRead } from '../shared/sure-read.mjs';

export const slackThreadsFile = (site) => path.join(site, 'data', 'slack-threads.json');
export const slackThreadId = (t) => `${t.channel}:${t.thread_ts}`;
// The ask a Slack DM naming kickflip filed, whose thread the board follows and replies into.
export const isSlackAsk = (e) => e.kind === 'ask' && e.data?.routed?.via === 'slack' && Boolean(e.data.routed.slack);

// → the Slack threads every ask of which was handed away, {"<channel>:<thread_ts>": route}.
export async function handedSlackThreads(site) {
  const { handed = {} } = await readJSON(slackThreadsFile(site), {});
  if (!Object.keys(handed).length) return {};
  const gone = {};
  const kept = new Set();
  for (const e of (await readEvents(site)).filter(isSlackAsk)) {
    const id = slackThreadId(e.data.routed.slack);
    if (handed[e.id]) gone[id] = handed[e.id];
    else kept.add(id);
  }
  return Object.fromEntries(Object.entries(gone).filter(([id]) => !kept.has(id)));
}

// Hands the Slack thread of ask to the board to, {route, dir}. messages are the ts of the ask and of each reply copied
// onto its task, owed those of the replies still waiting on an answer: the new board reads on from where this one had,
// or from just before the oldest owed one, so that one is owed there. The reactions already on the messages go along, so
// none is added twice.
export async function handSlackThread(site, ask, to, { messages, owed }) {
  const { channel, ts } = ask.data.routed.slack;
  const id = slackThreadId(ask.data.routed.slack);
  const { threads = {}, reactions = {} } = await sureRead("what was heard of the Slack thread isn't known and it wasn't handed over", () => readJSON(slackThreadsFile(site), {}));
  const [oldest] = owed.map(Number).sort((a, b) => a - b);
  const heard = oldest === undefined ? threads[id] || ts : (oldest - 0.000001).toFixed(6);
  const had = Object.fromEntries(messages.map((m) => `${channel}:${m}`).filter((m) => reactions[m]).map((m) => [m, reactions[m]]));
  await editJSON(slackThreadsFile(to.dir), (all) => {
    all.threads = { ...all.threads, [id]: heard };
    all.reactions = { ...all.reactions, ...had };
  });
  await editJSON(slackThreadsFile(site), (all) => { all.handed = { ...all.handed, [ask.id]: to.route }; });
}
