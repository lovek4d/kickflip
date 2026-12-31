// [Every agent resumes where it stopped](../docs/adr/2026-12-26-0019-every-agent-resumes-where-it-stopped.md)
// The migration that gives the planners stopped before their records kept a pause what launches them now.
import path from 'node:path';
import { plans, queuedPlannerCard } from './agent-kinds.mjs';
import { editRecord } from './edit-item.mjs';
import { editJSON, itemSources, readJSON } from './files.mjs';
import { plannerPause } from './planner-runs.mjs';
import { restoreBrief } from './written-briefs.mjs';
import { builderFiles, readRecord } from './runs.mjs';

// A stopped run's brief kept in data/queued-planners.json goes back on its card, for a fresh agent, and a planner the
// owner's block stopped gets its pause, to resume on the Unblock. → a line per file or run changed
export async function pauseStopped(site) {
  const lines = [];
  const open = [];
  for (const { slug, file, dir } of await itemSources(site)) {
    for (const it of (await readJSON(file, { items: [] })).items) if (it.lane !== 'done') open.push({ key: `${slug}/${it.id}`, id: it.id, dir, held: it.held });
  }
  const queue = path.join(site, 'data', 'queued-planners.json');
  for (const [queuedKey, { kept }] of Object.entries(await readJSON(queue, {}))) {
    if (!kept) continue;
    const key = queuedPlannerCard(queuedKey);
    if (open.some((card) => card.key === key)) await restoreBrief(site, key, kept);
    await editJSON(queue, (queued) => { delete queued[queuedKey]; }, { told: false });
    lines.push(`queued-planners.json: ${queuedKey}'s brief is back on its task`);
  }
  const stopped = (record) => record?.hold_stopped && record.done && record.brief && !record.pause && plans(record);
  for (const { id, dir } of open.filter((card) => card.held)) {
    for (const file of await builderFiles(dir, id)) {
      if (!stopped(await readRecord(file))) continue;
      await editRecord(file, (record) => { if (stopped(record)) record.pause = plannerPause('held', {}, record.done); });
      lines.push(`${path.basename(file)}: paused by the owner's block`);
    }
  }
  return lines;
}
