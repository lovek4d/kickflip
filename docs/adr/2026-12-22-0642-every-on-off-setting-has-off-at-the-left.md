# Every on/off setting has Off at the left and On at the right

The owner: "Flip the off to the left and on to the right on all the settings. On to the right always."

A control that offers On and Off draws Off at the left and On at the right: Hub settings' Board defaults and Autonomous switches, Board settings' Overrides (after Hub default), and Codex share (Off, Auto, Always on). The switches that slide already have on at the right.

The order is the order of each entry's words in `shared/model-views.mjs`, `choicesOf` in `board/public/view-settings.js` and `CODEX_CHOICES` in `hub/views.mjs`. Only the order is decided here: stored values and words are unchanged.
