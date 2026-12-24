// Adds value to the list map holds under key.
export const add = (map, key, value) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
// list grouped by keyOf, each group in the list's order. → Map
export const groupBy = (list, keyOf) => { const map = new Map(); for (const x of list) add(map, keyOf(x), x); return map; };
