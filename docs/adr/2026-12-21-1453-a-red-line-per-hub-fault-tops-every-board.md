# A red line per hub fault tops every board

Superseded in part by [a board's row says only working, thinking or idle](2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md): a board that is down, a full context and a logged-out Claude have a line too, and the row names no fault.

lovek4d/kickflip#1789. [A bell pushes every change on its task, and little else pushes](2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md) ended the faults' pushes, which left a red word on one sidebar row, or on Hub › Slack, as their only sign. The owner asked to "highlight the others somehow on the board", and picked "A red line at the top of every board", one line per fault.

- **The faults** are the ones that used to push: a board isn't listening while an event has waited, its orchestrator didn't come back, its server didn't come back, a repo's main failed its CI, and Claude's Slack connector has failed every call for 10 minutes. A logged-out Claude still pushes, so it is no fault of its own here; it changes a board's line to say so and offer Reauth.
- **Read from stored state.** `hub/faults.mjs` `hubFaults` reads `deaf-state.json`, `resume-state.json`, `main-ci.json` and `slack-call.json`, and takes the servers that didn't come back from the hub's own hung check. A board's lost orchestrator stands for its not listening, so one outage is one line. A red main is one line however many boards share the repo.
- **Carried by the sidebar's data**, as `faults`, which the shell already holds live beside every board. So a board whose own server is down still shows the lines, and a cleared fault's line goes with the next sidebar event.
- **Each line says what is wrong and holds one tap** (`ui-hub.js` `faultLines`): the board, Reauth on the hub page, the failed run, or Hub › Slack. On the board it is about, the line names Restart in the board's menu in place of a button to the page it is on.
- **Above everything else on the board**, the pause banner included. There is no dismiss: a line goes when its fault clears.
