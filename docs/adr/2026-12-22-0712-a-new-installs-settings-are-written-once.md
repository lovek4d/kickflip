# A new install's settings are written once, at a host's first init

The owner asked for new installs to start with the settings of their own hub, and picked: "Tailscale off, rest stay."

A new install's `settings.json` starts with these (`STARTING_SETTINGS`, `shared/hub-settings.mjs`):

- Builders' priority and Tests' priority: Normal.
- Keep awake: on. It holds the Mac awake only on AC power, and does nothing off macOS.
- Pull in issues, in Board defaults: Assigned.
- Codex: off.

Every other setting reads its built-in, and the tailnet stays opt-in ([the tailnet is opt-in with kickflip tailnet](2026-11-18-0300-the-tailnet-is-opt-in-with-kickflip-tailnet.md)). The test time limit isn't among them.

## Written, not built in

The built-ins don't change. Keep awake off and Background priority are stored as no value, so new built-ins would turn them on for installs that had turned them off, and boards that never picked Pull in issues would start pulling.

## What a first setup is

`kickflip init` (and `doctor --fix`, the same steps) writes the values before it starts the hub's service, only while `~/.claude/kickflip/hub.log` is missing. The service writes that file as it starts the hub and `uninstall` keeps it, so a host with none has never had a hub set up. `settings.json` being absent says nothing: init records its install choice there first, and the hub writes the file as it starts. A value the file already holds stays.

## A hub moving in

`kickflip import` of a hub export drops these keys from the new host before it writes the exported settings over it, so a setting the moving hub leaves unstored reads its built-in there too. A board export carries only the settings it names, so the new host keeps the rest.
