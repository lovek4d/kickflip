import path from 'node:path';
import { existsSync } from 'node:fs';
import { LANDER_AGENT } from './agent-kinds.mjs';
import { replaceJSON } from './files.mjs';

// docs/adr/2026-11-07-2100-a-cards-past-runs-keep-their-records-so-they-fold.md
// A start over a finished main or lander record keeps that run beside it as agents/<id>@past-<started ms>.json, so the
// thread still folds its lines into a section and keeps its Builder message
// (docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md). The copy leaves out its calls, worktree and
// hand-back, which belong to the open record.
export async function keepPastRun(file, before) {
  const [id, agent] = path.basename(file, '.json').split('@');
  if (!before?.started || !before.done || !file.endsWith('.json') || (agent && agent !== LANDER_AGENT)) return;
  const { label, kind, model, effort, started, done, session, summary, notes, told } = before;
  const past = path.join(path.dirname(file), `${id}@past-${Date.parse(started)}.json`);
  // runs.mjs recordSession archived this run before the next launch stamped its session on the record.
  if (existsSync(past)) return;
  await replaceJSON(past, { label, ...(kind ? { kind } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}), started, done, ...(session?.log ? { session: { log: session.log } } : {}), ...(summary ? { summary } : {}), ...(notes ? { notes } : {}), ...(told ? { told } : {}) });
}
