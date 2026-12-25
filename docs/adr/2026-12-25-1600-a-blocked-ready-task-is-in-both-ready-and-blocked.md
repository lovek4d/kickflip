# A blocked ready task is in both Ready and Blocked

Amends [Ready leaves a staged task out](2026-12-25-0830-ready-leaves-a-staged-task-out.md).

The owner asked for Ready to include blocked tasks: "blocked and ready can share tasks that have both applicable".

- **Ready** matches a Todo task whose phase is ready, blocked or not. A staged task is still left out.
- **Blocked** is unchanged, so a ready task that is blocked matches both, and counts in both boxes and in both of the pane's Todo tally parts. The tally's parts can therefore add up to more than the lane's count.
- What the board starts next does not read the boxes: it still passes over a blocked task.
