// [A builder's line starts at its briefing](../docs/adr/2026-12-26-0930-a-builders-line-starts-at-its-briefing.md)
// The line of a builder that hasn't started, last in its task's thread: briefing while the orchestrator prepares the
// staged task, briefed once it is ready, with what keeps the builder from starting. It is drawn from the built task
// alone, so a task put back has none, and the build's own record draws the line from its start (thread.mjs threadOf).
import { builds } from './agent-kinds.mjs';
import { blockSaid } from './block-words.mjs';
import { briefsBuilder } from './page-enums.mjs';
import { ordinal } from '../shared/ordinal.mjs';
import { placed, saying } from '../shared/refs.mjs';

// What a ready task's builder waits for, as the line's fields: waitsFor, its words, with refs, those they place; or held,
// the pause it waits out, {until: ISO or null}, which the page words in its own time.
function waitOf(it, held) {
  const says = (said) => { const { text, refs } = placed(said); return { waitsFor: text, ...(refs.length && { refs }) }; };
  if (it.blocked) return says(saying(blockSaid(it), (why) => `blocked ${why}`));
  if (it.stalled || it.action) return says('waiting for you');
  if (it.refusal) return says('waiting for orchestrator');
  if (held) return { held };
  if (it.busyHold) return says("starts when this Mac isn't busy");
  return says(`${ordinal(it.queuePlace.n)} in line`);
}

function builderLine(it, held) {
  const line = (state, ts, more = {}) => ({ ts, who: 'claude', kind: 'agent', text: `Builder ${state}`, agent: 'Builder', run: `builder ${ts}`, finished: false, running: true, brief: state, ...more });
  if (briefsBuilder(it)) return line('briefing', [it.stagedAt, it.workingSince].filter(Boolean).map(String).sort().at(-1));
  return it.phase === 'ready' ? line('briefed', it.readiedAt ?? it.created, { taskNotes: it.hasNotes ? it.key : null, ...waitOf(it, held) }) : null;
}

// Adds that line to threads, the drawn threads by key, for each of built items in Todo with no build open, once each
// ready one has its queuePlace (pull-queue.mjs placeInQueue). held is snapshot.mjs's plannersHeld: a pause that keeps
// planners from starting keeps builders too.
export function addBuilderLines(items, threads, held = null) {
  for (const it of items) {
    if (it.kind !== 'work' || it.lane !== 'todo' || it.agents.some((a) => builds(a) && a.started && !a.done)) continue;
    const line = builderLine(it, held);
    if (line) threads[it.key] = [...threads[it.key], line];
  }
}
