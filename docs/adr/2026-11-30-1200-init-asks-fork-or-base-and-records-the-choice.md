# init asks fork or base and records the choice

`kickflip init` with neither flag and no recorded choice asks in its terminal whether to fork kickflip (`init --fork`) or use the base npm package. `--fork` and `--base` answer it without asking; `--base` is the init that ran before. The choice is saved as `install: "fork" | "base"` in `~/.claude/kickflip/settings.json`, and doctor shows it as a `setup install` row.

- Asked once. A recorded choice is not asked again, so a rerun, and the init that `--fork` runs from the new checkout, do a plain init. Pass `--fork` or `--base` to change it.
- gh signed out: init says so and installs base without recording a choice, so after `gh auth login` a plain init asks; `--fork` still refuses with the gh sign-in fix.
- No terminal, `--dry-run` or a recorded choice: a plain init that records nothing.
- `--fork` records `fork` synchronously (a held settings lock is waited out) after the checkout is linked and before init runs again from it; if the fork fails earlier nothing is recorded.
