// [Lists of words merge by their entries](../docs/adr/2026-12-22-1102-lists-of-words-merge-by-their-entries.md)
import { isDeepStrictEqual } from 'node:util';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isWord = (e) => typeof e === 'string';
const itself = (e) => e;
// What names an entry of a list: a word itself, a record its id, else its key, else a PR's number.
const NAMES = [
  { of: itself, has: isWord },
  ...['id', 'key', 'number'].map((f) => ({ of: (e) => e[f], has: (e) => isObject(e) && ['string', 'number'].includes(typeof e[f]) })),
];
// The one of NAMES that every entry of each list has, none repeating in its list, or undefined: those lists are one value.
const namingOf = (lists) => (lists.every(Array.isArray)
  ? NAMES.find(({ of, has }) => lists.every((list) => list.every(has) && new Set(list.map(of)).size === list.length)) : undefined);

// Merges three lists by the names of their entries: theirs' order with mine's additions last. Words that mine reordered
// keep mine's order, with theirs' additions last.
function mergeEntries({ of }, base, mine, theirs) {
  const find = (list, entry) => list.find((e) => of(e) === of(entry));
  const kept = [];
  for (const t of theirs) {
    const b = find(base, t);
    const m = find(mine, t);
    if (!m) { if (!b || !isDeepStrictEqual(b, t)) kept.push(t); continue; }
    kept.push(b ? merge3(b, m, t) : m);
  }
  const merged = [...kept, ...mine.filter((m) => !find(theirs, m) && !find(base, m))];
  const reordered = of === itself && !isDeepStrictEqual(mine.filter((m) => base.includes(m)), base.filter((b) => mine.includes(b)));
  return reordered ? [...mine.filter((m) => merged.includes(m)), ...merged.filter((e) => !mine.includes(e))] : merged;
}

// Three-way merge of JSON: base is what a writer read, mine is what it wants written, theirs is what the file holds now.
// Each side's changes to base are kept; where both changed the same value, mine wins. Lists whose entries have names
// (NAMES) merge by entry, one that a side lacks reading as empty; any other list is one value.
export function merge3(base, mine, theirs) {
  if (isDeepStrictEqual(mine, base)) return theirs;
  if (isDeepStrictEqual(theirs, base)) return mine;
  if (isObject(base) && isObject(mine) && isObject(theirs)) {
    const out = {};
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      if (key in mine && key in theirs) { out[key] = merge3(base[key], mine[key], theirs[key]); continue; }
      // One side lacks key: it never had it, or removed it.
      const value = (key in mine ? mine : theirs)[key];
      if (!(key in base)) { out[key] = value; continue; }
      if (isDeepStrictEqual(base[key], value)) continue;
      const lists = [base[key], ...[mine, theirs].map((side) => (key in side ? side[key] : []))];
      const naming = namingOf(lists);
      const entries = naming ? mergeEntries(naming, ...lists) : value;
      if (!naming || entries.length) out[key] = entries;
    }
    return out;
  }
  const lists = [base ?? [], mine, theirs];
  const naming = namingOf(lists);
  return naming ? mergeEntries(naming, ...lists) : mine;
}
