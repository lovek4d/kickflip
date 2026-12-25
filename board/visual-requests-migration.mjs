// [Any agent delivers a page, and Visual asks the orchestrator to show it](../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)
// The visual agents' briefs of a board from before a Visual request waited on the orchestrator (migrations.mjs MIGRATIONS).
import fs from 'node:fs/promises';
import path from 'node:path';
import { VISUAL, queuedPlannerCard } from './agent-kinds.mjs';
import { editJSON, itemSources, readEvents } from './files.mjs';
import { asksOf } from './todo-phase.mjs';
import { requestVisual } from './visual-requests.mjs';

const readPlain = async (file) => JSON.parse(await fs.readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return '{}'; throw e; }));

// Each visual agent's brief not launched, owed or written, on a task or in data/queued-planners.json, becomes a request
// on its task: of what the owner sent, else of what the brief says. It has the id of the task's newest Visual tap, or of
// the New task's ask. A Done task's goes. → a line per file changed
/** @param {string} site */
export async function visualRequests(site) {
  const lines = [];
  const events = await readEvents(site);
  const queue = path.join(site, 'data', 'queued-planners.json');
  const queued = Object.entries(await readPlain(queue)).filter(([, { kind }]) => kind === VISUAL);
  // The request entry, a visual's on item of card key, becomes.
  const requestFor = (key, item, entry) => {
    const asks = asksOf(entry);
    const tap = events.findLast((e) => e.kind === 'visual-request' && e.data?.key === key)?.id
      ?? events.find((e) => e.id === item.from_ask && e.data?.request === VISUAL)?.id;
    const text = asks.map((a) => a.text).filter(Boolean).join('\n\n') || (asks.length ? '' : entry.brief?.text);
    const files = asks.flatMap((a) => a.files ?? []);
    const { question, note, choice } = asks.at(-1) ?? {};
    return { id: (entry.tap && tap) || `brief-${Date.parse(entry.at)}`, at: entry.at, ...(text && { text }), ...(files.length && { files }), ...(question && { question }), ...(note && { note }), ...(choice != null && { choice }) };
  };
  for (const { slug, file } of await itemSources(site)) {
    const past = (item) => [...(item.briefs ?? []).filter((b) => b.kind === VISUAL),
      ...queued.filter(([name, { kept }]) => kept && queuedPlannerCard(name) === `${slug}/${item.id}`).map(([, { kept }]) => kept)];
    if (!((await readPlain(file)).items ?? []).some((item) => past(item).length)) continue;
    const moved = await editJSON(file, ({ items }) => items.filter((item) => past(item).length).map((item) => {
      const entries = past(item);
      if (item.lane !== 'done') for (const entry of entries) requestVisual(item, requestFor(`${slug}/${item.id}`, item, entry));
      item.briefs = (item.briefs ?? []).filter((b) => b.kind !== VISUAL);
      if (!item.briefs.length) delete item.briefs;
      return item.id;
    }), { told: false });
    lines.push(`${path.basename(file)}: ${moved.join(', ')}'s visual briefs to requests`);
  }
  if (queued.length) {
    await editJSON(queue, (launches) => { for (const [name] of queued) delete launches[name]; }, { told: false });
    lines.push(`queued-planners.json: dropped ${queued.length} visual launch${queued.length === 1 ? '' : 'es'}`);
  }
  return lines;
}
