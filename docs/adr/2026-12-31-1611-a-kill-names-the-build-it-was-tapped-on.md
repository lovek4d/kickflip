# A Kill names the build it was tapped on

lovek4d/kickflip#2275. Amends [One Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md), [One module calls the hub](2026-12-31-0416-one-module-calls-the-hub.md) and [A stopping board takes no new work and has 15 seconds to finish](2026-12-25-1100-a-stopping-board-takes-no-new-work-and-has-15-seconds-to-finish.md).

A Kill said only which task. Every other tap is sent again until it is in, so a Kill tapped with no signal, or turned away by the hub's front door or a stopping board, could end a newer build of the task than the one the owner tapped. A stopping hub refused a Kill for good to narrow that, which left the owner to notice and tap again.

## Decision

- **Each build has a stored name**, `id` on its task's entry in `data/try.json` (`board/task-build.mjs` `buildName`). A finished app build may be only its install link, which then names it. The hub keeps the name when it starts the same build again by itself: after its own restart, or when a served site exits.
- **A Kill says that name**, the one on the sheet as Kill was tapped, not as the confirm was answered.
- **The hub ends only that build.** For one that is over or replaced it does nothing and answers `gone`: no line on the task, and the button shows the build as it is now. So a Kill is safe to send again.
- **A build waiting for the next hub's first tick is killed too.** It has no run yet, and the Kill sent again would otherwise find nothing and the build would start.
- **A stopping hub refuses a Kill as it does every other change**, so it goes again once the next hub answers.

## Considered

- **The build's start time, `since`.** It is set again when a queued build gets its turn, so a Kill tapped while it waited would miss it.
- **The commit.** A rebuild of the same commit is another build.
- **Refusing a late Kill with words.** The owner asked for that build to end, and it has: there is nothing for them to do.
