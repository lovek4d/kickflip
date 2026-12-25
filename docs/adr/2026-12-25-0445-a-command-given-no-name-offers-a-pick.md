# A command given no name offers a pick

The owner: "I would like FZF to be applied generally", and then "should fall back gracefully, only start fzf if no name is provided on commands that expect one". Only the device commands picked with fzf, and failed without it.

## Decision

- **One picker, `bin/pick.mjs`,** used by `attach`, `export`, `leave`, `set`, `logs`, `unlink` and `unblock`.
- **It opens only for a name left out, with a terminal at both ends and fzf installed.** A name given never starts fzf, so an agent or a script never meets a picker.
- **Otherwise the command lists the names it could take,** one a line, shows itself with one, and exits 2. With no fzf it says how to install it.
- **fzf is optional.** `doctor` lists it as optional, and nothing fails without it.
- **Escape does nothing,** says so and exits 0.
- **Commands that already mean something with no name keep that:** `restart` and `url` mean the hub, `handoff` lists the boards. `join`, `board` and `page` take a new name, and `board --site`, `tickets` and `handshake` are run by agents and scripts.
