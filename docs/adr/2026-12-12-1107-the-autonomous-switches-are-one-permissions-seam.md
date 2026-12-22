# The Autonomous switches are one permissions seam

Superseded in part by [a task serves only on its button](2026-12-21-1655-a-task-serves-only-on-its-button.md): Auto serve, the `serve` action, is no longer one of them.

The owner wants the board itself to check, per command, whether they have let the orchestrator act on its own, and
refuse otherwise, with every such switch in one "Autonomous" settings section (decided 12/12, on lovek4d/kickflip#1626's
parent). They asked for it behind a single permissions seam, not checks scattered through the commands. This is the
first slice: the section, the switches that already exist, and the seam. Close, File tasks and Implement come later,
each as an entry in the same seam.

## Decision

- **The switches.** Auto serve (`auto_build`), Auto review (`auto_review`), Auto-merge (`auto_merge`) and
  Automatically stage split tickets (`stage_splits`) are the Autonomous switches. `shared/hub-settings.mjs` lists them
  once, as `AUTONOMOUS`, keyed by the action each allows: `serve`, `review`, `merge`, `stage-splits`. They stay Board
  defaults with board overrides, keyed and resolved as before
  ([the Auto settings are hub defaults a board can override](2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md)).
- **The seam.** `board/autonomous.mjs` `allowed(site, action)` answers whether the board may take that action on its
  own: the board's override, else the hub's default (`settings.mjs` settingsOf). An action that isn't a switch is a hard
  error. Every board command one gates asks it: a land's go (`finish.mjs` landCard), `merge` of a PR
  (`hand-merge.mjs`), and a staged split (`cards.mjs`). A new switch is one more entry in `AUTONOMOUS` and one
  `allowed()` call where it gates.
- **Only the owner changes one.** The board's `settings set` refuses every Autonomous key, `on`, `off` and `default`
  alike. Hub settings' Autonomous section (`/_hub/settings/<key>`) and Board settings' Overrides (`POST api/settings`),
  the owner's taps, save them as before.
- **Hub settings.** A new **Autonomous** section sits right under Board defaults, above Capacity, with the four
  switches moved out of Board defaults, drawn and posting as before. Board defaults keeps Builders, Orchestrators,
  Pull in issues and Mirror Linear issues.
- **Board settings.** Overrides draws its Board defaults first, then the Autonomous switches under an "Autonomous"
  head. Its rows move from `view-settings.js` into `board/public/overrides.js`.

## Left out

- The hub's own loops still read the switches from `hub/boards.mjs` listBoards, resolved the same way: the serve tick
  (`hub/try.mjs`) for Auto serve and the incoming PR poll (`hub/incoming.mjs`) for Auto review. They are the hub's
  loops, not board commands.
- The Close, File tasks and Implement switches, and a thread line and audit entry for each autonomous action, are
  their own tasks.
- Board settings' `POST api/settings` is not limited to the page: a session could still call it directly.
