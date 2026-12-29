# Board Settings opens the scripts on a page of their own

Status: accepted (lovek4d/kickflip#1980).

Superseded in part by [Board Settings keeps unsaved edits as drafts, with Discard beside Save](2026-12-29-1300-board-settings-keeps-unsaved-edits-with-discard-beside-save.md): leaving the page asks nothing and drops nothing, and Discard takes the place of Cancel.

Board Settings drew every script's code box in one long section, and a script that runs from the repo showed an empty box, since the boxes held only kickflip's copies. The owner asked for "a button in the board settings or the board menu called scripts that has its own experience", and of the drawn versions picked "Board Settings → a page with the list beside the editor".

This amends [Board Settings turns kickflip's copy of a script off](2026-12-16-1432-board-settings-turns-kickflips-copy-of-a-script-off.md) and [onboarding files a task per script missing from both homes](2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md), on where the scripts show. What each control does is unchanged.

- **The row.** Scripts is one row in Board Settings. It names the scripts, counts those missing from both homes, and says which kickflip copies the hub turned back on, since the read that answers it is the only one that says so.
- **The page.** A second settings modal on the one sheet stack, 1080px wide at most: the list at the left, the picked script at the right; below 700px the list is above, and a pick scrolls to the script. Each list row says which copy runs, or Missing, and Not saved while it holds an edit.
- **Every script's box stays drawn**, the picked one shown. An edit, its scroll and a save under way stay with their script as the owner moves.
- **Leaving asks.** Back, Escape and a tap outside return to Board Settings, and ✕ closes both. Each asks first while an edit is unsaved, then drops the edits, so nothing unsaved is left behind a closed page.
- **The repo's text.** `GET /api/scripts` carries `repo_text`, each repo script's text at main. A script that runs from the repo shows it read only. Make a copy for kickflip opens a box that starts from it, and Cancel takes the box back. While kickflip's copy is off, both show: the repo's, which runs, and kickflip's, which can still be edited.
- **Build target stays in Board Settings.** It says the scripts are under Scripts, and the Scripts page says Build target is in Board settings.

Considered:
- A Scripts row in the board menu, opening a sheet that lists the scripts and shows one at a time, or one where each opens in place: drawn, and not picked. The board menu keeps its rows.
- Drawing only the picked script's box: rejected, since a save's answer or failure would land on a box no longer there.
- A read-only text box for the repo's text: rejected for plain preformatted text, which can't be mistaken for one that takes typing.
