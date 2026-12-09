// How every picker's options sort: A–Z by label, ignoring case and accents, numbers by value (build-2 before build-10).
// The collator is made on the first compare: making one loads ICU's collation data, which a call that sorts nothing
// skips.
let collator;
export const compareAToZ = (a, b) => (collator ??= new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })).compare(a, b);
export const aToZ = (items, label = (item) => item) => [...items].sort((a, b) => compareAToZ(label(a), label(b)));
