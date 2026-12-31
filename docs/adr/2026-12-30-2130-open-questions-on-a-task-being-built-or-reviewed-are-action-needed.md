# Open questions on a task being built or reviewed are Action needed

The owner, 12/30: "Actually it should just get an action needed on open questions in in progress (or in review) open questions are only not action needed in todo or done. Open questions itself stays blue".

A question on a task being built or waiting on a review holds up work, so it is something to act on now. In Todo the task is still being defined, and Done is closed.

- **The rule** is `needsAction` (`board/public/ui-enums.js`): a card reads Action needed for any owner action but its questions, in every lane, and for an open question or a prototype pick In Progress or In Review. The filter's Action needed box, the board's count (`board/needs.mjs`), the sidebar, the Home Screen badge and a blocked card's orange all read it.
- **It reads the card's open questions, not only its action.** A builder's deferred asks give a task no action, and In Progress they are open questions like any other.
- **On the task** orange "Action needed" and blue "N open questions" both show, as beside any other owed action, and both open the questions. The task counts once, and stays under Open questions too.
- **Nothing changes colour.** The count and the Questions button stay blue.
- **It follows the lane,** so a question asked in Todo becomes Action needed when its build starts, and stops being so back in Todo.
- **A sent answer** takes the task out of the count on the page at once, as any owed action's tap does.
- **A question still pushes once, as a question.** A push goes by the card's action, which the lane doesn't change (`board/domain.mjs` `ownerActions`).
- **Needs you's line** reads Action needed where the card does (`needsOf`). Its one-line summary still counts questions as questions.
- **A task's kept waits** (`board/owner-waits.mjs`) still leave questions out: `owner.json` keeps a question's own times.

This amends [Questions alone read open items, not Action needed](2026-12-05-1414-questions-alone-read-open-items-not-action-needed.md), [One Action needed count, and a lane's mark is its lane's colour](2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md), and the "no Action needed" of a deferred question in [A builder asks the orchestrator mid-build](2026-11-04-0247-a-builder-asks-the-orchestrator-mid-build.md).

Considered: orange "N open questions" in place of the blue count on a task In Progress, which the owner replaced with the above.
