# A moot note ends a prototype round unpicked

Superseded in part by [a prototype of several takes asks which way you lean](2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md): `moot_at` and the chain it ended are gone, as no answer holds a task. `question resolve` still takes a prototype question nobody answered.

The owner asked: "skill note: remember to close questions that are no longer relevant due to thread discussions". On #1360 a prototype round's settings question stayed open after the owner moved to another shape, and `question resolve` refused it because no pick had settled its round.

This supersedes in part [a pick with no note settles a prototype round](2026-11-02-1607-a-pick-with-no-note-settles-a-prototype-round.md), on `question resolve` refusing a question whose round no answer settles.

- **The skill closes moot questions.** Once the thread makes an open question moot, the orchestrator resolves it in the same turn with a note saying why (SKILL.md).
- **`question resolve` takes it.** On a prototype question whose round no answer settles, the resolve records `moot_at` on the question in owner.json (`board/questions.mjs` `resolveQuestion`). The round ends unpicked: no take is chosen, and the topic reads resolved with no round waiting.
- **The chain ends.** `noTakePicked` drops the inputs of the question's chain older than `moot_at`, as it does for an Implement tap's skip, so an earlier no-pick answer or request no longer holds the task unready to build. A later one prototypes again.
- **The task moves on.** A prototyping task the close leaves with nothing open goes back to discussing, as a grilling one moves on.
- **Handed-off questions still refuse.** A question reading requested, on a prototype or the grill, is resolved by that round's `question add`.

Considered: a `--moot` flag. The note is already required, and a resolve on an unsettled round has no other meaning.
