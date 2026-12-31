# init asks fork or base and records the choice

Superseded by [setup prepares an empty hub](2026-12-30-2230-setup-prepares-an-empty-hub.md): init asks nothing about the install and records no choice.

`kickflip init` with neither flag and no recorded choice asks in its terminal whether to fork kickflip (`init --fork`) or use the base npm package. `--fork` and `--base` answer it without asking; `--base` is the init that ran before. The choice is saved as `install: "fork" | "base"` in `~/.claude/kickflip/settings.json`, and doctor shows it as a `setup install` row.

- Asked once. A recorded choice is not asked again, so a rerun, and the init that `--fork` runs from the new checkout, do a plain init. Pass `--fork` or `--base` to change it.
- gh signed out: init says so and installs base without recording a choice, so after `gh auth login` a plain init asks; `--fork` still refuses with the gh sign-in fix.
- No terminal, `--dry-run` or a recorded choice: a plain init that records nothing.
- `--fork` records `fork` synchronously (a held settings lock is waited out) after the checkout is linked and before init runs again from it; if the fork fails earlier nothing is recorded.

## Switching

- `init --base` on a host recorded as `fork` removes the npm link (`npm uninstall -g @lovek4d/kickflip`), installs the npm package globally and runs `init --base` from it, which records `base`. If the install fails, `fork` stays recorded. The checkout under `repos/<login>/kickflip` and its Kickflip Hub board are kept.
- `init --fork` on a base host is the same fork init as a first one: it keeps the fork, the checkout and the board, links the checkout and records `fork`.
- `kickflip uninstall` on a host recorded as `fork` also removes the npm link, after the hub is stopped; the checkout stays.
