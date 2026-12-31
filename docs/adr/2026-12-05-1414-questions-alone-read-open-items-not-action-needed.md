# Questions alone read open items, not Action needed

Superseded in part by [the Open Items button is orange while anything is open](2026-12-15-1655-the-open-items-button-is-orange-while-anything-is-open.md): the button's orange follows the open count, not the task's action. Superseded in part by [Open questions on a task being built or reviewed are Action needed](2026-12-30-2130-open-questions-on-a-task-being-built-or-reviewed-are-action-needed.md): questions alone are Action needed on a task In Progress or In Review.

[The footer reads Action needed, and Next names what's yours](2026-12-05-0249-the-footer-reads-action-needed-and-next-names-whats-yours.md) made the row under a task's time read Action needed for everything of the owner's, open questions included. The owner, on #1434: "No action needed when there are only questions. Just open items. Action needed reserved for workflow blocking single branch decisions to be made by the user like implement or done or script etc."

- **Action needed is one tap that blocks the workflow:** Implement, Done (a close or an owner step), Run the script, the manual steps, Merge, a green draft's Ready, or a stalled task.
- **Questions and a pick are open items.** The row reads blue "N open items" (a pick counts as one), linking to the questions (`actionWords` in board/public/ui-cards.js). Next still names them.
- **The word follows the task's one action.** A script or a stalled task goes ahead of open questions, so it reads Action needed. Open questions came ahead of a Merge, the manual steps and the owner's Done, so the row read open items and Next counted the rest ("2 open items +1"); [Open items come after an owed action](2026-12-07-0100-open-items-come-after-an-owed-action.md) reversed that order. The board filter's Action needed box already read it this way.
- **Needs you's kind follows it too** (`needsOf` in board/domain.mjs): Question for questions alone, Action needed once the task's action is another, its line then naming both.
- **The orange button is unchanged:** it follows the task's action, so Questions stays orange for open items.
