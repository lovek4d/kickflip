// [Each task keeps when it waited on the owner](../docs/adr/2026-12-20-2045-each-task-keeps-when-it-waited-on-the-owner.md)
// Where each closed task's time went, from when it was made to when it closed: agents working on it, waiting on the
// owner, and the rest in a queue, for the figures command.
import fs from 'node:fs/promises';
import path from 'node:path';
import { readArchive } from './cards.mjs';
import { itemSources, readJSON } from './files.mjs';
import { localDay } from '../shared/retention.mjs';

/** @typedef {import('./stored.d.ts').Item} Item */
/** @typedef {import('./stored.d.ts').Question} Question */
/** @typedef {import('./stored.d.ts').RunRecord} RunRecord */
/** @typedef {{from?: string | null, to?: string | null}} Span */

// How long spans cover within from to to, in ms, a moment in several of them counted once. A span with no end runs to
// the end, and one with no start is left out.
/** @param {Span[]} spans @param {number} from @param {number} to */
export function covered(spans, from, to) {
  let ms = 0;
  let reached = from;
  const cut = spans.filter((s) => s.from).map((s) => [Date.parse(s.from), s.to ? Date.parse(s.to) : to]).sort((a, b) => a[0] - b[0]);
  for (const [start, end] of cut) {
    const first = Math.max(start, reached);
    const last = Math.min(end, to);
    if (last <= first) continue;
    ms += last - first;
    reached = last;
  }
  return ms;
}

// The time from created to closed, split so its parts add up to it. A moment an agent works is the agents', whatever
// also waits on the owner, since the task moves on.
/** @param {{created: string, closed: string, runs: Span[], waits: Span[]}} task */
export function splitTime({ created, closed, runs, waits }) {
  const [from, to] = [Date.parse(created), Date.parse(closed)];
  const ms = Math.max(0, to - from);
  const agents = covered(runs, from, to);
  const held = covered([...runs, ...waits], from, to);
  return { ms, owner_ms: held - agents, agents_ms: agents, queue_ms: ms - held };
}

// Every agent's record in an item file's folder dir, each {id, record}, id its task's.
export async function agentRecords(dir) {
  const agents = path.join(dir, 'agents');
  const names = (await fs.readdir(agents).catch(() => [])).filter((n) => n.endsWith('.json'));
  return Promise.all(names.map(async (name) => ({ id: name.slice(0, -'.json'.length).split('@')[0],
    record: /** @type {RunRecord | null} */ (await readJSON(path.join(agents, name), null)) })));
}

// When a record's agent worked: each of its runs, or from its start to its done on a record from before runs were kept.
// A run whose end isn't known is left out.
/** @param {RunRecord | null} record @returns {Span[]} */
const workedOn = (record) => (record?.runs?.map((r) => ({ from: r.started, to: r.ended })) ?? [{ from: record?.started, to: record?.done }]).filter((s) => s.to);
// When a question waited for the owner's answer. One resolved at no known time is left out.
/** @param {Question} q @returns {Span[]} */
const askedOn = (q) => (q.resolved && !q.resolved_at ? [] : [{ from: q.asked_at, to: q.resolved_at }]);

// Every task of the board, the ones in archive (readArchive's) among them: each item file's {slug, dir, items}. A task a
// cut-off archive move left in both places is one task.
/** @param {string} site @param {any[]} archive */
export async function tasksBySource(site, archive) {
  return Promise.all((await itemSources(site)).map(async ({ slug, dir, file }) => {
    /** @type {Item[]} */
    const items = [...(await readJSON(file, {})).items ?? [], ...archive.filter((a) => a.file === slug).map((a) => a.item)];
    return { slug, dir, items: [...new Map(items.map((it) => [it.id, it])).values()] };
  }));
}

// Each task of the board that closed, on the local day it did, the ones in the Done archive among them.
/** @param {string} site */
export async function taskRows(site) {
  const archive = await readArchive(site);
  /** @type {Question[]} */
  const questions = [...(await readJSON(path.join(site, 'data', 'owner.json'), {})).items ?? [], ...archive.flatMap((a) => a.questions ?? [])];
  const asked = Map.groupBy(questions, (q) => q.topic);
  const rows = [];
  for (const { slug, dir, items } of await tasksBySource(site, archive)) {
    const records = Map.groupBy(await agentRecords(dir), (r) => r.id);
    for (const item of items) {
      if (item.lane !== 'done' || !item.created || !item.closed_at) continue;
      const key = `${slug}/${item.id}`;
      rows.push({ key, title: item.title, closed: item.closed_at, day: localDay(new Date(item.closed_at)), ...splitTime({
        created: item.created, closed: item.closed_at,
        runs: (records.get(item.id) ?? []).flatMap((r) => workedOn(r.record)),
        waits: [...item.owner_waits ?? [], ...(asked.get(`item:${key}`) ?? []).flatMap(askedOn)],
      }) });
    }
  }
  return rows;
}
