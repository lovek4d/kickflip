# One Action needed count, and a lane's mark is its lane's colour

Superseded in part by [a board session refuses instead of prompting](2026-12-21-2030-a-board-session-refuses-instead-of-prompting.md): the count holds no pending prompts, since there are none. Superseded in part by [Open questions on a task being built or reviewed are Action needed](2026-12-30-2130-open-questions-on-a-task-being-built-or-reviewed-are-action-needed.md): the count holds a task In Progress or In Review with an open question or a pick.

The sidebar said "N need you", "doing" and "review" where the lanes say Action needed, In Progress and In Review, and
its "need you" counted open questions while the pane's Action needed left them out, so the two read different numbers
for one board. The pane headed the In Progress lane "Building", and coloured each lane's mark by the highest colour among
its cards, so a lane changed colour while its own ring did not (lovek4d/kickflip#1795).

**One count.** The board makes it (`board/needs.mjs` `actionNeeded`, the board's `actionNeeded` field):

- each open task whose owner action is anything but its questions or a prototype pick (`ui-enums.js` `needsAction`),
  leaving out Done and the New strip;
- each pending prompt of the board's session;
- each held PR review.

The pane's chip, the board menu's Show row, the sidebar's chip, the Home Screen badge and the logo's screen-reader label
all read it. A tap still sending counts out on the page at once, before the board answers. The number can be higher
than the tasks the Action needed filter shows, since a prompt and a held review are no task: the prompt strip and the
Auto Review lane show those. Open questions have their own chip in the pane and the menu, and no longer count in the
sidebar or the badge.

`GET /_claude/needs` carries it as an optional `actionNeeded`. A site that sends none, as one that isn't a board,
counts its `items` as before.

**One name.** "Need you" and "needs you" as a count or a state read Action needed: the sidebar's chip, the badge's
label, the Auto Review lane's word and a bell's push, "#7: Action needed". A bell pushes it only for an action that isn't
a question; a question has its own push, and one already pushed pushes nothing when an action ends and leaves it.

**The lanes' names.** The sidebar's chips are lowercase, each in its lane's name: "3 action needed", "2 todo",
"1 in progress", "1 in review". Done has none. Todo leaves out the New strip's tasks, as the lane's header does. The
pane's list of In Progress tasks is headed In Progress, and reads "Nothing in progress" when empty.

**The lanes' colours.** A lane's own mark is its lane's colour, whatever its tasks are: Todo grey, In Progress orange,
In Review blue, Done grey (`app-lanes.js` `LANES`). This is an exception to the colour priority (AGENTS.md): the
mark names the lane, and is no status. A fault shows red on its task's row in the pane and on its card. A folded lane's
mark on the board is red while a try to save a tap on a task inside has failed
([A tap moves its task at once and pulses until it's saved](2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md#a-folded-lane-carries-the-state)).

**Red in the sidebar, orange on the board.** The sidebar's Action needed chip is red and first in its row, as "N need
you" was; the owner picked it over orange. On the board itself Action needed stays orange.

Supersedes the marks and the Building block's name in
[the pane landing shows the board at a glance](2026-11-17-1944-the-pane-landing-shows-the-board-at-a-glance.md), and the
chip's words in [red beats orange beats blue](2026-11-07-1400-red-beats-orange-beats-blue-and-need-you-is-a-chip.md).
