# Kickflip

An orchestrator console for Claude Code: a board per project, where Claude orchestrates your work and builders build it in worktrees.

Kickflip is made for Claude Code. Codex can build tasks too, but that is experimental and off by default.

Each project gets a board. You hand it tasks; its Claude session plans them with you, asks the questions only you can answer, starts builders that work in their own worktrees, reviews what they build, and lands it. The board tracks the waits, the reviews, the releases and the Slack threads, so you see what needs you and nothing else. One hub on your machine, a Mac or a Linux box, lists every board in a sidebar and sends a push notification for each task whose bell you turn on.

## Before you install

**Agents work on their own.** Each board's session, and every agent it starts, runs in Claude Code's auto mode as your user, with your GitHub sign-in. Nobody approves each command; Claude Code's own check judges it. A builder skips that check in its own worktree to read and edit files, run git and type-check. A hook refuses its `git push` and git aimed elsewhere, but that is a guard, not a sandbox: see [SECURITY.md](SECURITY.md).

**Kickflip changes Claude Code for every session**, not only its own. `kickflip init`:

- adds a Stop hook to `~/.claude/settings.json`, sets a status line if you have none, and turns on auto-compact
- links its skills and hooks into `~/.claude/skills`; the hooks add the Codex setting to each prompt, and refuse new subagents while work is paused
- installs any missing of four skills from [mattpocock/skills](https://github.com/mattpocock/skills), at whatever version is current
- starts the hub as a login service, which keeps a Mac awake while it is on AC power (Keep awake, on the Hub, turns that off)
- asks whether Claude Code may run `kickflip board` commands without asking

`kickflip init --dry-run` prints the links, settings changes and skills without making them. Adding a board marks its folder as trusted in Claude Code, so the repo's own Claude settings and hooks apply there without asking you.

**What it spends** is your Claude plan's usage. By default:

- up to 5 tasks are in progress at once across all boards, and 3 once 80% of a limit is used
- board sessions run on Opus; builders on Opus, or Sonnet for a small task; planning and reading agents on Sonnet unless their brief asks for Opus
- GitHub issues assigned to you become tasks, which the board's session sorts
- overnight, the session merges overlapping questions when two or more tasks wait on you, and the hub runs every board's tests
- new work pauses at 90% of the 5-hour or weekly limit; running steps finish, and the board's session still answers you

A build waits for your Start and a merge for your Merge. On the Hub, turn each down in Capacity (tasks at once), Usage (Pause work at), Board defaults (models, thinking levels, issues) and Overnight work, or stop new work with Pause hub.

## Install

On a Mac, with [Homebrew](https://brew.sh):

```sh
brew install node git gh
brew install --cask claude-code

gh auth login
git config --global user.name "Your Name"
git config --global user.email "you@example.com"

npm i -g @lovek4d/kickflip
kickflip init
```

Kickflip needs Node 22 or newer. On Linux, install the same tools with your package manager, except Node where its package is older, as Debian 12's and Ubuntu 24.04's are: get it from [nodejs.org](https://nodejs.org/en/download). Claude Code installs with `npm i -g @anthropic-ai/claude-code`.

[fzf](https://github.com/junegunn/fzf) is optional (`brew install fzf`): with it, a command that needs a name and got none, such as `kickflip attach`, lets you pick one from a list.

`kickflip init` links kickflip into Claude Code and starts the hub as a login service, on this machine at `http://127.0.0.1:4500/`, with no boards on it yet. Run `kickflip doctor` any time to see what is set up and what is not.

If Claude Code isn't signed in yet, sign in on the hub page: its first row, Claude login, has a Sign in button. `claude auth login` in a terminal does the same. Until then you can make boards, but no Claude runs on them.

The hub opens only on a signed-in device. Run `kickflip link` in a terminal, open the address it prints on the device and type the 8-digit PIN; a PIN lasts 60 seconds and signs in one device, and `kickflip link` prints a new one each minute until one is used, then exits. It is for a person at a terminal: run by a script, or through Claude Code's `!`, it makes no PIN. Hub › Devices › Show PIN on a signed-in device shows the same. The page signs in as the eighth digit is typed or pasted. Three wrong PINs block that device until `kickflip unblock` or Unblock in Hub › Devices, which lists the blocked devices. `kickflip devices` lists the signed-in devices, `kickflip unlink` signs one out, and `kickflip sign-out` signs every device out.

## Your first board

- **From the app:** open the hub, tap New, and pick a GitHub repo, another host's git link, or a folder on this Mac, whose repo the board works in from a worktree of its own (it offers to make a folder a git repo first).
- **From a folder:** in a git repo's folder, run `kickflip join`. It asks for a board name and starts the board's Claude Code session in the background.

A board made from a folder, either way, merges into that folder's repo and opens no pull request by default.

## The loop

1. **Ask.** Give the board a task, or hand over a Claude Code session's objective with `/kickflip handoff`.
2. **Triage and plan.** The board's session reads the task, and where it needs you it asks. Grill and prototype rounds settle what is unclear before anything is built.
3. **Build.** A builder works the task in its own worktree and branch, and reports as it goes.
4. **Review and land.** The session reviews the builder's calls, and the task lands on main or opens a pull request.
5. **Release.** Landed work ships with a release, and the board keeps the record.

## The hub

The hub lists every board, shows which wait on you, and pushes only for a task whose bell you turned on, a reminder you asked for, a login that needs you, and a session waiting on your permission. Pull requests are checked on GitHub, reviewers are tracked on each board, and the board can post to Slack. Hub and board pages are served from your machine, with nothing else exposed.

## Reach it from your phone

Off by default. The hub serves only the machine it runs on until you turn the tailnet on. To reach it from your phone, sign in to [Tailscale](https://tailscale.com) (`brew install --cask tailscale-app`) on the machine and the phone, turn on HTTPS certificates for your tailnet, then run:

```
$ kickflip tailnet on
tailnet on: the hub is at https://mac.tailnet-name.ts.net/
```

Open that address on your phone, and add it to your home screen to get push notifications. `kickflip url` prints it again. `kickflip tailnet off` takes the hub off the tailnet, and `kickflip tailnet status` says which it is.

## Commands

- `kickflip init`: first-time setup
- `kickflip url`: print the hub's address
- `kickflip tailnet on | off | status`: put the hub on your tailnet, take it off, or say which
- `kickflip doctor`: check what is set up, `--fix` repairs it
- `kickflip join`: add this folder as a board, or give an imported board this folder
- `kickflip sessions`: list each board's session
- `kickflip attach [board]`: open a board's session in this terminal, starting it first when none runs
- `kickflip restart [route]` / `logs <route>`: restart a site (the hub with no route) or read its log
- `kickflip export <route>` / `import <file>`: move a board to another host; `export --hub` zips the whole hub without its secrets
- `kickflip notifications`: set push notifications
- `kickflip feedback`: open a GitHub issue form with your versions filled in
- `kickflip update`: install the latest version

Updating from a version older than 0.34.0 takes two steps: `npm i -g @lovek4d/kickflip@0.34.0`, let the hub start once so it and its boards migrate their data, then `kickflip update`. A later version refuses to start a board or hub, or to import a board, whose data 0.34.0 hasn't migrated, and says so.

Run `kickflip --help` for everything.

For prerequisites in detail, development from a clone and how the hub and boards work, see [docs/reference.md](docs/reference.md); [SKILL.md](SKILL.md) is what any Claude session can load, and [skills/kickflip-orchestrator/SKILL.md](skills/kickflip-orchestrator/SKILL.md) what a board's orchestrator starts with.

## Uninstall

Run the command first, while the package is still there, then remove the package:

```sh
kickflip uninstall
npm uninstall -g @lovek4d/kickflip
```

`kickflip uninstall` stops the hub and removes its service, kickflip's skill links and status line, the MCP server, and what `init` added to `~/.claude/settings.json`, and prints what it removed and what it kept. Your boards and their data stay in `~/.claude/kickflip/`, and so do the skills from [mattpocock/skills](https://github.com/mattpocock/skills). Close the Claude Code sessions that are still open: they keep the hooks they started with.

## License

Kickflip is licensed under the [MIT License](LICENSE).

Contributing? See [CONTRIBUTING.md](CONTRIBUTING.md).
