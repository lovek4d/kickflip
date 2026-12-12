// `item implement <key> --note "<the owner's words>"`: the orchestrator stages a task as the owner's Implement tap does,
// on their plain words on it asking for a build
// (docs/adr/2026-12-12-0219-the-owners-build-words-stage-a-task.md).
import { HAD_IMPLEMENT, ITEM_EVENTS, markedState, outsideOf } from './domain.mjs';
import { appendRecord, appendStatus, cardName, loadItem, readAskLinks, readOwner } from './cards.mjs';
import { stageImplement } from './questions.mjs';
import { clearStall } from './runs.mjs';
import { readEvents } from './files.mjs';
import { stopAgents } from './headless.mjs';
import { BoardError } from './checks.mjs';

const plain = (words) => String(words ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

// Whether said holds words whole: a quote starts and ends between words.
function quotes(said, words) {
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(said);
}

// The messages the owner wrote on the card, as [{id, text}]: their thread messages, the ask it came from or folded in,
// each as last edited, and their notes on its questions' answers. An agent's ask or message and another person's comment
// brought in from outside are not theirs. A Cancel takes back the Implement, so only what they wrote after their newest
// one counts.
async function ownerMessages(site, key, item) {
  const events = await readEvents(site);
  const moved = Object.entries(await readAskLinks(site)).filter(([, to]) => to === key).map(([id]) => id);
  const asks = new Set([item.from_ask, ...moved].filter(Boolean));
  const keys = new Set([key, ...[...asks].map((id) => `ask:${id}`)]);
  const owner = await readOwner(site, { items: [] });
  const asked = new Set((owner.items || []).filter((q) => q.topic === `item:${key}`).map((q) => q.id));
  const edits = new Map(events.filter((e) => e.kind === 'ask-edited' && typeof e.data?.text === 'string')
    .sort((a, b) => String(a.ts).localeCompare(String(b.ts))).map((e) => [e.data.id, e]));
  const cancelled = events.filter((e) => e.kind === 'card-cancel' && e.data?.key === key).map((e) => String(e.ts)).sort().pop() ?? '';
  const wrote = (e) => !e.data?.asked && e.data?.who !== 'claude' && !outsideOf(e)?.by;
  return events.flatMap((e) => {
    const answer = e.kind === 'owner-answer' && asked.has(e.data?.id);
    const message = (e.kind === 'ask' && asks.has(e.id)) || (ITEM_EVENTS.includes(e.kind) && keys.has(e.data?.key));
    if (!(answer || message) || !wrote(e)) return [];
    const last = (!answer && edits.get(e.id)) || e;
    return String(last.ts) > cancelled ? [{ id: e.id, text: (answer ? last.data.note : last.data.text) ?? '' }] : [];
  });
}

export async function implementOnWords(site, key, note) {
  const words = String(note ?? '').trim();
  if (!words) throw new BoardError('item implement needs --note "<the owner\'s words>": quote their message on the task that asks for the build');
  const { item } = await loadItem(site, key);
  const name = await cardName(site, key);
  const { phase, lane } = markedState(item);
  const had = HAD_IMPLEMENT[lane === 'todo' ? phase : lane];
  if (had) throw new BoardError(`${name} is already ${had}, so it owes no Implement`);
  const quoted = plain(words);
  const message = /[\p{L}\p{N}]/u.test(quoted) && (await ownerMessages(site, key, item)).find((m) => quotes(plain(m.text), quoted));
  if (!message) throw new BoardError(`--note must quote words the owner wrote on ${name}, as item thread ${key} prints them under "love"; their words elsewhere, yours and another person's don't count`);
  await clearStall(site, key);
  // Before the staging, so "Marked as staged" stays the newest line.
  await appendStatus(site, key, 'implement-words', { words });
  stopAgents(await stageImplement(site, key, { text: words }));
  await appendRecord(site, key, { call: 'implement-override', result: 'staged', reason: "the owner's words on the task ask for a build", inputs: { note: words, message: message.id } }, { once: false });
  return { lines: [] };
}
