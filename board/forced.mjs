// [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
// Force run read from what is stored and built: whether it stands, the order it gives, and the line a forced task draws.
// Its writes, and a command's reads of it, are owner-marks.mjs's.
import { builds, plans } from './agent-kinds.mjs';
import { blockSaid } from './block-words.mjs';
import { newestBuild } from './land-records.mjs';
import { adapterOf, providerOf } from '../shared/run-log.mjs';
import { saying } from '../shared/refs.mjs';
import { bumpedFirst } from '../shared/turns.mjs';

// When Force run went on for the stored item, or null while it is off. It ends as the task closes, so a reopened one is off.
/** @param {{force_run?: string, lane?: string, closed_at?: string}} item @returns {string | null} */
export const forceStands = (item) => (item.force_run && item.lane !== 'done' && !(item.closed_at && item.force_run <= item.closed_at) ? item.force_run : null);

// The order the board takes built items in: a function of a list of entries, each naming its card by key, → the list with
// the forced ones' first, then the bumped ones', then the rest, each in the order given. A pass that stops at the first
// launch a hold keeps has then made every forced one.
export function firstIn(items) {
  const keysOf = (on) => new Set(items.filter(on).map((i) => i.key));
  const [forced, bumped] = [keysOf((i) => i.forcedAt), keysOf((i) => i.bumpedAt)];
  return (list) => bumpedFirst(bumpedFirst(list, (e) => bumped.has(e.key)), (e) => forced.has(e.key));
}

const PAST = { pause: 'Running past your pause', usage: 'Running past the usage pause', busy: 'Running past the busy Mac' };
// The line of built card it on Force run, {state: 'runs' | 'limit' | 'blocked', words (a Said), agent?, until?}, or null
// with nothing to say: what it runs past, or what it still waits for. Only a task with work to run has one: a ready
// one, an agent open or due, or a land. A ready one runs past nothing until it starts, so it has a line only while it
// waits. A busy Mac holds only work that builds, so nothing else runs past one. due is the board's launches due
// (domain.mjs launchesDue), runs {<kind>: usage-gate.mjs forceRuns'}. The page words when a limit resets, until, in its own time,
// after the name of its agent.
export function forceLine(it, due, runs) {
  if (!it.forcedAt || !runs) return null;
  const mine = due.filter((d) => d.key === it.key && d.run !== 'pull');
  const open = (it.agents || []).filter((a) => a.started && !a.done);
  const ready = it.lane === 'todo' && it.phase === 'ready';
  const building = mine.some((d) => d.builds) || open.some(builds) || Boolean(it.landLine);
  const running = building || mine.length > 0 || open.some(plans);
  if (!ready && !running) return null;
  const kind = providerOf(newestBuild(it.agents)?.kind) ?? 'claude';
  const { past, until } = runs[kind];
  if (until) return { state: 'limit', words: 'Force run waits', agent: adapterOf(kind).name, until };
  if (it.blocked && (ready || building)) return { state: 'blocked', words: saying(blockSaid(it), (why) => `Force run waits: blocked ${why}`) };
  return past && (past === 'busy' ? building : running) ? { state: 'runs', words: PAST[past] } : null;
}
