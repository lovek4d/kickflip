# Uninstall takes back what init added to Claude Code

`kickflip uninstall` left the watcher Stop hook in `~/.claude/settings.json`, which failed at the end of every turn once the package was gone.

- It takes out what init wrote, each by its exact value: the watcher Stop hook, the `statusLine` command and the board CLI's allow rule. A value that differs is the user's and stays, and so does a status line setting while a file or link of their own is at `~/.claude/statusline.sh`.
- `autoCompactEnabled` goes back to `false` only where init recorded, in `~/.claude/kickflip/auto-compact-was-off`, that it was `false`. With no record, as on a host set up before this, it stays on and the output says so.
- It removes kickflip's skill links, the `kickflip` one only when it names the running clone or package. The skills from `mattpocock/skills` stay and are named: they are not kickflip's, and the user may have had them already.
- Boards and their data stay.
