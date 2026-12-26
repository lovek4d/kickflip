// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
import { itemRefs, needsOrchestrator, pushTag, refsIn } from './domain.mjs';
import { standingOf } from './left-idle.mjs';
import { spoken } from '../shared/refs.mjs';

/**
 * A belled task at the last check. busyAt: when work on it was last under way, a wait on the orchestrator opened or its
 * last push went; a summary counts only when written after it. idle: whose it is while it stands idle, since idleAt, told
 * once that stretch has had its push.
 * @typedef {{busyAt: string, idle: 'owner' | 'done' | null, idleAt?: string, told?: boolean}} BellStage
 */

// The belled tasks' pushes at a check, at, for the board's built items, actions (ownerActions) and seen, each one's
// BellStage at the last check. A task pushes once each time it goes idle (left-idle.mjs standingOf): the owner owes its
// next step, or it is Done. The words are the orchestrator's summary written since the last work on it; with none the
// push waits (summaryWaits), unless out says the orchestrator can't write one, when the board's own words go. While the
// orchestrator works on the task (its topic) the push waits too, and that alone starts no new stretch. A task newly
// belled, or stored in an older shape, is recorded as told of the state it is in. A Done task leaves seen with its push,
// or with none, its key in quiet, when the owner's own Done closed it. What needs the owner always pushes; Done goes
// unseen. A body shows the tasks it names by their current refs. → {pushes: [{key, stage, title, body, url, unseen}],
// quiet: [key], seen}
/** @param {any[]} items @param {any[]} actions @param {Record<string, BellStage>} seen @param {{at: string, out?: boolean}} check */
export function bellStep(items, actions, seen, { at, out = false }) {
  const pushes = [];
  const quiet = [];
  /** @type {Record<string, BellStage>} */
  const next = {};
  const refs = itemRefs(items);
  for (const it of items.filter((i) => i.bell)) {
    const done = it.lane === 'done';
    if (done && it.ownerClosed) { quiet.push(it.key); continue; }
    const was = seen[it.key]?.busyAt ? seen[it.key] : null;
    const standing = standingOf(it);
    if (standing !== 'owner' && standing !== 'done') {
      const waits = it.waits.filter(needsOrchestrator).map((w) => String(w.since));
      next[it.key] = { busyAt: [was?.busyAt, standing === 'work' && at, ...waits].filter(Boolean).sort().at(-1) ?? at, idle: null };
      continue;
    }
    const same = was?.idle === standing;
    if (same && was.told) { next[it.key] = was; continue; }
    if (!was && !done) { next[it.key] = { busyAt: at, idle: standing, told: true }; continue; }
    if (!same && it.working && !out) { next[it.key] = { busyAt: was?.busyAt ?? at, idle: null }; continue; }
    // A task that goes from the owner straight to Done was finished by something no summary from before tells.
    const stage = same ? was : { busyAt: was && !was.idle ? was.busyAt : at, idle: standing, idleAt: at };
    const summary = it.bellSummary?.at > stage.busyAt ? refsIn(it.bellSummary.text, refs, it.file) : null;
    if (!summary && !out) { next[it.key] = stage; continue; }
    const title = refsIn(it.title, refs, it.file);
    const card = `#selectedCard=${encodeURIComponent(it.key)}`;
    const action = actions.find((a) => a.tag === pushTag(it.key)) ?? { title: `${it.ref}: ${spoken(it.next)}`, body: title, url: card };
    pushes.push(done ? { key: it.key, stage: standing, title: `${it.ref} ${it.commit ? 'merged' : 'is done'}`, body: summary ?? title, url: card, unseen: true }
      : { key: it.key, stage: standing, title: action.title, body: summary ?? action.body, url: action.url, unseen: false });
    if (!done) next[it.key] = { busyAt: at, idle: standing, told: true };
  }
  return { pushes, quiet, seen: next };
}

// The belled tasks that stand idle with no summary to push, as waits on the orchestrator beside the cards' own
// (domain.mjs orchestratorWaits). Each ends once its summary is written, or once work on the task starts again.
// → [{key, ref, title, kind, since, picked, next, bumpedAt}]
/** @param {any[]} items @param {Record<string, BellStage>} seen */
export const summaryWaits = (items, seen) => items.filter((it) => it.bell && seen[it.key]?.idleAt).map((it) => ({
  key: it.key, ref: it.ref, title: it.title, kind: 'summary', since: seen[it.key].idleAt, picked: null, bumpedAt: it.bumpedAt || null,
  next: `Its bell is on and it ${it.lane === 'done' ? 'is Done' : 'waits on the owner'}: write their one notification with item summary ${it.key} --text "<what they need to do, then what happened since the last one>", one to three short sentences`,
}));
