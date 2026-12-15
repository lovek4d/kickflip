// docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md
// The audit of the orchestrator's waits the event log records: board.mjs waits history's, and the watcher's
// long-waits line for the day's waits the board server names.
import { owedSince, spanWords } from './domain.mjs';

// How long a wait goes unpicked before the audit names it.
const WAIT_AUDIT_AFTER = 15 * 60000;
// The audit of the waits the event log records (waitsStep's opened and cleared, in orchestrator-waits and waits-history
// events), each wait being its key, kind and since, kept when its since is at or after from and before to (ms) and its
// kind is kind, each null for any. A wait still open counts to now, taking its pickup and when it was owed from open,
// the current waits (data/orchestrator-waits.json), since the log records a later pickup or hand-back only when the wait
// clears. Every span runs from when the orchestrator owed the wait (owedSince), never before it; a wait never owed
// (still in another's hands when it cleared) sat unpicked for nobody and adds no span.
// → {kinds: [{kind, count, picked, cleared}], over: [{...wait, unpicked}]}: picked and cleared are {median, longest}
// in ms from when it was owed, over the waits that got there, or null with none; kinds and over put intake first (a task stuck in
// New), then kinds by count and over by unpicked, the longest first; over holds each wait unpicked WAIT_AUDIT_AFTER or more.
export function waitsHistory(log, { from = null, to = null, kind = null, open = [], now }) {
  const id = (w) => `${w.key} ${w.kind} ${w.since}`;
  const current = new Map(open.map((w) => [id(w), w]));
  const waits = new Map();
  for (const e of log) {
    if (e.kind !== 'orchestrator-waits' && e.kind !== 'waits-history') continue;
    for (const w of e.data?.opened || []) {
      const still = current.get(id(w));
      waits.set(id(w), { ...w, picked: w.picked ?? still?.picked ?? null, owed: owedSince(still ?? w), cleared: null });
    }
    for (const w of e.data?.cleared || []) waits.set(id(w), w);
  }
  // From when w was owed to its end, or null for a wait never owed.
  const owedFor = (w, end) => (owedSince(w) === null ? null : Math.max(0, Date.parse(end) - Date.parse(owedSince(w))));
  const rows = [...waits.values()]
    .filter((w) => (from === null || Date.parse(w.since) >= from) && (to === null || Date.parse(w.since) < to) && (kind === null || w.kind === kind))
    .map((w) => ({ ...w, unpicked: owedFor(w, w.picked ?? w.cleared ?? now.toISOString()) ?? 0 }));
  const intakeFirst = (a, b) => Number(b.kind === 'intake') - Number(a.kind === 'intake');
  const stats = (spans) => {
    if (!spans.length) return null;
    const s = spans.sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return { median: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2, longest: s.at(-1) };
  };
  const spans = (of, end) => of.filter((w) => w[end]).map((w) => owedFor(w, w[end])).filter((s) => s !== null);
  const kinds = [...new Set(rows.map((w) => w.kind))].map((k) => {
    const of = rows.filter((w) => w.kind === k);
    return { kind: k, count: of.length, picked: stats(spans(of, 'picked')), cleared: stats(spans(of, 'cleared')) };
  }).sort((a, b) => intakeFirst(a, b) || b.count - a.count);
  const over = rows.filter((w) => w.unpicked >= WAIT_AUDIT_AFTER).sort((a, b) => intakeFirst(a, b) || b.unpicked - a.unpicked);
  return { kinds, over };
}
// The lines board.mjs waits history prints for a waitsHistory audit: one per kind, then the waits over the threshold.
export function waitsHistoryLines({ kinds, over }) {
  if (!kinds.length) return ['no waits recorded'];
  const to = (word, s) => (s ? `${word} in ${spanWords(s.median)} median, ${spanWords(s.longest)} longest` : `none ${word}`);
  return [
    ...kinds.map((k) => `${k.kind}: ${k.count} wait${k.count === 1 ? '' : 's'} · ${to('picked up', k.picked)} · ${to('cleared', k.cleared)}`),
    ...(over.length ? [`over ${spanWords(WAIT_AUDIT_AFTER)} unpicked, worst first:`] : []),
    ...over.map((w) => `${w.kind} ${w.ref} ${spanWords(w.unpicked)} unpicked${w.cleared ? '' : ', still open'}, since ${w.since}: ${w.title}`),
  ];
}
// The watcher's line for a long-waits {day, waits: [{key, ref, kind, since, unpicked}]} event: the day's waits
// WAIT_AUDIT_AFTER or more unpicked, named to the orchestrator.
export function longWaitsLine({ day, waits }) {
  return `waits that sat ${spanWords(WAIT_AUDIT_AFTER)} or more unpicked on ${day}: ${waits.map((w) => `${w.kind} ${w.ref} ${spanWords(w.unpicked)}`).join(' · ')} (the owner audits them with waits history; act on any still in your waits lines)`;
}
