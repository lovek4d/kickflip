# A split refuses before it files anything

A refused `item split` left the slices filed before the refusal, with the Parent still open, so running it again filed them twice. The split checked each slice's title, notes and refs first, and left every other refusal to the add or ask that filed it.

The split now runs each slice's add or ask with `dry` before it files any: the same function, stopping once its last refusal has passed. The checks stay where filing reads them, so a new refusal in either is one the split's pass makes too, as long as it sits above the `dry` return.

Two refusals are the split's own, since a slice's add or ask doesn't raise them ahead of time:

- The close at the end: a Parent already Done, or with an open question, is refused first.
- A slice naming a `T-<n>` no task has yet is refused. It may be the key a sibling slice is about to take, which the slice would then name without linking. An ask already refuses this; a staged split's slices now do too, with `--chain` as well.

A change on the board between the check and the filing can still stop a split partway.
