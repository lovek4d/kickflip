// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
// The orchestrator's topic: the one card it is working on, the only card that reads thinking…. data/topic.json
// {key, since, text?} holds it, {} when there is none. Only the orchestrator's own commands move it, at runCommand's
// seam (topicAfter): a command on a card takes it, its line there releases it, and a planner's, builder's or reviewer's
// write never touches it. The turn's end keeps it, read as background thinking (domain.mjs topicReading).
import path from 'node:path';
import { editJSON, readJSON, readEvents } from './files.mjs';
import { actorNow } from './actor.mjs';

const topicFile = (site) => path.join(site, 'data', 'topic.json');
export const readTopic = async (site) => {
  const topic = await readJSON(topicFile(site), {});
  return topic.key ? topic : null;
};

// Card key becomes the topic, releasing any other; taking the topic again keeps its since. text says what the
// orchestrator does there (item set --working), read as working… <text>; none keeps what it said.
export function takeTopic(site, key, text) {
  return editJSON(topicFile(site), (topic) => {
    if (topic.key !== key) { for (const k of Object.keys(topic)) delete topic[k]; Object.assign(topic, { key, since: new Date().toISOString() }); }
    if (text) topic.text = text;
  });
}
// Ends the topic when it is one of keys.
export async function releaseTopic(site, keys) {
  if (!keys.includes((await readTopic(site))?.key)) return;
  await editJSON(topicFile(site), (topic) => { for (const k of Object.keys(topic)) delete topic[k]; });
}

// The orchestrator's commands that end its work on the card: its line, reply or notes there (unless --keep), its
// verification, item set --done and --working "".
const RELEASES = new Set(['thread', 'reply', 'item notes', 'builder verified']);
const releases = (name, f) => (RELEASES.has(name) && !f.keep) || (name === 'item set' && (f.done !== undefined || f.working?.trim() === ''));
// After command name ran with args and flags f, acting on the cards actedOn (commands.mjs ACTS): the orchestrator's
// command releases those cards or takes the last of them. Its reply to an event acts on the event's card, and its inbox
// read of a card's words takes that card.
export async function topicAfter(site, name, args, f, actedOn) {
  if (actorNow().role !== 'orchestrator') return;
  const keys = name === 'inbox read' ? args.slice(0, 1)
    : name === 'reply' && !args[0].includes('/') ? [(await readEvents(site)).find((e) => e.id === args[0])?.data?.key].filter((k) => typeof k === 'string')
    : actedOn;
  if (!keys.length) return;
  if (releases(name, f)) await releaseTopic(site, keys);
  else await takeTopic(site, keys.at(-1), name === 'item set' ? f.working?.trim() : undefined);
}
