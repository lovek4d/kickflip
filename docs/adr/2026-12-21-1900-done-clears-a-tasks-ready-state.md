# Done clears a task's ready state

Done and ready or staged are mutually exclusive. A task marked Done kept `todo_phase: "ready"`, `ready_at` and its blockers, so a reopen could bring it back ready, the owner's Implement already given.

Every move to Done (`cards.mjs` `placeIn`: the owner's Done, `item set --done`, a land's close, a merge) clears them (`blockers.mjs` `clearReady`): `todo_phase`, `ready_at`, `staged_at`, `deps`, `deps_ended`, `blocked_until` and `block_reason`. No blocker lines are posted, since a Done task waits on nothing. A close still names the ready tasks it had been waiting on.

A reopened task that returns to Todo reads its conversation phase (discussing, or backlog if the owner never wrote on it) and needs a fresh Implement.

A board migration clears the same on Done cards already stored, the Done archive included.
