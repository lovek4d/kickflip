# Open items come after an owed action

[Questions alone read open items, not Action needed](2026-12-05-1414-questions-alone-read-open-items-not-action-needed.md) put a card's open questions ahead of its Implement, Done, Merge, draft review and manual steps in `actionOf` (board/domain.mjs). A card with questions still open then hid the Done or Implement it also owed. The owner: "I want open questions alone to not be action needed, but they shouldn't hide action needed present otherwise", and "Live status next priority should be action needed, then open items, then anything else".

- **The card's action is its owed action first:** stalled, script, Implement, Done, Merge, a draft's review, the manual steps. Open questions or a prototype pick are its action only when it owes none of those, and read blue "N open items", not Action needed.
- **Open items still show.** The card's question count, the Questions link, the Next line ("N open items +1") and the sheet name them beside an owed action.
- **The live status reads** an owed action, then open items, then the rest (a builder's progress, a planner's run).
- **A message keeps the Done wait.** An owner message in a card's thread no longer clears the orchestrator's close mark (`tapPlan`, board/domain.mjs): the Done is owed until the owner's Done or a reopen. A message still clears an Implement mark and a stall.
- This supersedes the old order in [Reply close marks a card waiting to be closed](2026-11-12-0800-reply-close-marks-a-card-waiting-to-be-closed.md) and the 12-05 line that open questions go ahead of a Merge, the manual steps and the owner's Done.
