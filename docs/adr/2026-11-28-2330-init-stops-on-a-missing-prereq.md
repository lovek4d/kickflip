# Init stops on a missing prereq

`kickflip init` (`doctor --fix`) used to install first and report after, so a host without a signed-in gh or Claude Code got a hub and boards that could not work.

Init now checks the required prereqs before any step: git, Node 22 or newer, gh installed and signed in, git reaching GitHub over https, Claude Code installed and signed in, and git's user.name and user.email. If one is missing it prints each with its fix, installs nothing and exits 1; `--dry-run` runs the check too. Optional items (Tailscale while off, tmux, Codex, the mattpocock skills) never stop init. The owner chose this over "install, then report" so no hub or board goes live without them.
