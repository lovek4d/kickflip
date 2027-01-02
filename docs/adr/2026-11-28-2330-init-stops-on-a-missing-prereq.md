# Init stops on a missing prereq

Amended by [A hub with no Claude login yet says so and holds its work](2027-01-01-2225-a-hub-with-no-claude-login-yet-says-so-and-holds-its-work.md): Claude Code must be installed, but its sign-in can wait for the hub page.

`kickflip init` (`doctor --fix`) used to install first and report after, so a host without a signed-in gh or Claude Code got a hub and boards that could not work.

Init now checks the required prereqs before any step: git, Node 22 or newer, gh installed and signed in, git reaching GitHub over https, Claude Code installed and signed in, and git's user.name and user.email. If one is missing it prints each with its fix, installs nothing and exits 1; `--dry-run` runs the check too. Optional items (Tailscale while off, tmux, Codex, the mattpocock skills) never stop init. The owner chose this over "install, then report" so no hub or board goes live without them.
