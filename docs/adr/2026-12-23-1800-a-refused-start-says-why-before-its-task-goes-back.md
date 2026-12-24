# A refused start says why before its task goes back

The pull leaves a ready Todo task alone only while a refusal is its newest line ([a refused start returns the card to ready](2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md)). A start that was stopped, refused or failed to launch moved its task back first and wrote the line after, so a pass between the two writes started it again.

- **The line comes first.** Whatever takes a start back writes its refusal while the task is still out of Todo, then moves it: `abandonLaunch` for a launch that failed or a start that was stopped, and `startInTurn`, through `sayRefusal`, for a tap's or a pull's refused one.
- **Nothing else needs to change.** A refusal is read only on a Todo task, and a task In Progress with nothing building is restarted only once it has sat so for a while, so the line waiting on its move does nothing early.
- **A hold writes no line**, as before: `leaveReady` leaves the task for the pull.
