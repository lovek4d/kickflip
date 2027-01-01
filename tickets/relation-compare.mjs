// [Linear's relations and a board's match, both ways](../docs/adr/2026-12-31-2210-linears-relations-and-a-boards-match-both-ways.md)
// What a board and Linear each lack of the other's relations, by comparing both with the ones they last shared. It reads
// and writes nothing (linear-relations.mjs does).

/**
 * One relation between two tickets (TEAM-n). blocks: from blocks to. parent: from is a sub-issue, or a follow-up, of to.
 * duplicate: from is a duplicate of to. related runs neither way, so its from sorts first (relation).
 * @typedef {{kind: 'related' | 'blocks' | 'parent' | 'duplicate', from: string, to: string}} Relation
 */
/** @typedef {{open: boolean, whole: boolean, parent: string | null, relations: (Relation & {id: string})[]}} Links an issue's, as linear.mjs relationsOf reads them */

/** @template {Relation} R @param {R} r @returns {R} */
export const relation = (r) => (r.kind === 'related' && r.from > r.to ? { ...r, from: r.to, to: r.from } : r);
/** @param {Relation} r */
export const idOf = ({ kind, from, to }) => `${kind} ${from} ${to}`;
/** @param {(Relation & {id?: string})[]} list @returns {Map<string, Relation & {id?: string}>} */
const byId = (list) => new Map(list.map((r) => relation(r)).map((r) => [idOf(r), r]));

/**
 * here: the board's relations between its tasks' tickets. tasks: each ticket a task of the board is on, with whether the
 * task is done, which drops what blocked it, and whether it has a Parent at all. issues: what was read of Linear; an issue
 * not in it is unknown. seen: the relations both sides had when they were last compared.
 * A relation on one side alone was taken off the other when both had it, and is new when they hadn't. Linear's removal
 * counts only where both its issues were read open and whole: one that closed, or was read in part, says nothing of it.
 * An issue has one parent, so a new one waits while the other side's stays. Linear may put a new relation in the place of
 * one between the same two issues, so a related beside a block, and either beside a duplicate, is left as it is on both.
 * @param {{here: Relation[], tasks: Map<string, {done: boolean, parent: boolean}>, issues: Map<string, Links>, seen: Relation[]}} sides
 * → keep: the relations both have, and those nothing yet says to remove; board and linear: what to add to and remove from
 * each, one to remove from Linear with its id there; duplicates: every one Linear marks between two of the tasks
 */
export function compareRelations({ here, tasks, issues, seen }) {
  const ours = byId(here);
  const theirs = byId([...issues].flatMap(([from, i]) => [...i.relations, ...(i.parent ? [/** @type {Relation} */ ({ kind: 'parent', from, to: i.parent })] : [])]));
  const before = byId(seen);
  const between = (side, kind, { from, to }) => side.has(idOf({ kind, from, to })) || side.has(idOf({ kind, from: to, to: from }));
  const leftAlone = (r) => r.kind !== 'parent' && (between(theirs, 'duplicate', r)
    || (r.kind === 'related' && (between(ours, 'blocks', r) || between(theirs, 'blocks', r))));
  const goneInLinear = ({ kind, from, to }) => {
    const [a, b] = [issues.get(from), issues.get(to)];
    if (!a?.open) return false;
    return kind === 'parent' ? Boolean(a.parent || b?.open) : Boolean(b?.open && a.whole && b.whole);
  };

  /** @type {{keep: Relation[], board: {add: Relation[], remove: Relation[]}, linear: {add: Relation[], remove: (Relation & {id?: string})[]}, duplicates: Relation[]}} */
  const out = { keep: [], board: { add: [], remove: [] }, linear: { add: [], remove: [] }, duplicates: [] };
  for (const [id, { kind, from, to }] of new Map([...before, ...ours, ...theirs])) {
    const r = { kind, from, to };
    if (!tasks.has(from) || !tasks.has(to)) continue;
    if (kind === 'duplicate') { if (theirs.has(id)) out.duplicates.push(r); continue; }
    if (leftAlone(r) || (kind === 'blocks' && tasks.get(to)?.done)) continue;
    const had = before.has(id);
    if (ours.has(id) && theirs.has(id)) out.keep.push(r);
    else if (ours.has(id)) (!had ? out.linear.add : goneInLinear(r) ? out.board.remove : out.keep).push(r);
    else if (theirs.has(id)) { if (had) out.linear.remove.push(theirs.get(id)); else out.board.add.push(r); }
  }

  const losesParent = (side, child) => side.remove.some((r) => r.kind === 'parent' && r.from === child);
  out.board.add = out.board.add.filter((r) => r.kind !== 'parent' || !tasks.get(r.from)?.parent || losesParent(out.board, r.from));
  out.linear.add = out.linear.add.filter((r) => {
    const from = issues.get(r.from);
    if (r.kind === 'parent') return Boolean(from && (!from.parent || losesParent(out.linear, r.from)));
    if (!from && !issues.has(r.to)) return false;
    const reverse = idOf({ kind: 'blocks', from: r.to, to: r.from });
    return !theirs.has(reverse) || out.linear.remove.some((gone) => idOf(gone) === reverse);
  });
  return out;
}
