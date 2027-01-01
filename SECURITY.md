# Security

## Reporting a vulnerability

Report a vulnerability through GitHub's private vulnerability reporting: the repository's Security tab, "Report a vulnerability". Please don't open a public issue for it.

## Threat model

kickflip is a single-owner tool. It runs on the owner's Mac and serves the owner's phone over a tailnet.

**Who is trusted**

- The owner, signed in on a device, is trusted with everything: approving and running a board's scripts, merging, and settings. A device signs in by typing an 8-digit PIN that `kickflip link`, or Hub settings › Devices' Show PIN on a signed-in device, shows; a PIN lasts 60 seconds and signs in one device, which then carries an HttpOnly cookie. The hub, its try ports and every board server check that cookie on every page, read and tap. Three wrong PINs from one device (its tailnet node, else its address) void every live PIN and block it until `kickflip unblock` or Devices' Unblock. `kickflip unlink` signs one device out, and `kickflip sign-out` every device. On a board whose tickets are in Linear, a comment written with the owner's Linear account that begins `!kf start` or `!kf done` is also their Start or Done on that issue's task; the board reads it from Linear itself, so whoever holds that account can give those two taps.
- The agents (Claude Code and Codex sessions the boards launch) run as the owner's OS user. They are trusted to build, not to approve. They write board files through the CLI and need no owner rights over HTTP: without the cookie, a process on this Mac gets only the agent paths (builds, denied calls, status, and the events agents post), never a script's Run, an answer, a card tap or a setting.
- Claude Code agents run in auto mode, where Claude Code's own check judges each action and nobody approves it. A builder reads and edits files in its own worktree, and runs git and the type-check there, without that check. A hook refuses its `git push` and git aimed outside the worktree, but git can run other programs, through an alias or a repository's hooks, so this is a guard and not a sandbox. A Codex build runs in Codex's `workspace-write` sandbox with network access. Adding a board marks its folder as trusted in Claude Code.
- The owner's other hubs get nothing a device doesn't: hubs don't talk to each other, and another hub, holding no cookie, is refused the sign-in like any other client.

**Who is not trusted**

- Any other machine or tailnet identity. Over the tailnet the hub serves only the owner's own Tailscale login and refuses every other; there is no sharing mechanism.
- Web pages in the owner's browser. The previews a board shows (prototypes and visuals) run in a sandboxed frame with an opaque origin, isolated from the app's origin. A site's own public/ files never replace the board's: the board's scripts and styles are looked up first, and the site's files serve only the paths the board doesn't use.
- A file inside a served directory that points outside it (symlinks are refused).

**Who can wake an agent from GitHub**

On a public repo anyone can comment. An agent is woken by a comment or review only when GitHub counts its author as the repo's owner, a member of its organization or a collaborator, when it comes from the account the board reads GitHub with, or from Codex's review bot on a task's pull request. Anyone else's, and anyone's GitHub gives no association for, still shows on the task marked as from outside the repo, or in the feed of a session following the repo, and wakes no one. Its words are still read by an agent that is working on the task, so they are words from a stranger. [Only a repo's owner, members and collaborators wake an agent from GitHub](docs/adr/2027-01-01-1445-only-a-repos-own-people-wake-an-agent-from-github.md) has the rule.

A new issue from a stranger on a board that pulls in open issues still becomes a task, marked from outside the repo, that wakes no one and waits for the owner: no agent is handed it until the owner writes on it or starts it, and it is left out of the overnight work and of the like tasks other agents are shown. Its title is a stranger's words, and an agent reading the whole board can still see it. [A stranger's new issue waits for your tap](docs/adr/2027-01-01-1540-a-strangers-new-issue-waits-for-your-tap.md) has the rule.

**What stays outside the model**

A process running as the same OS user can read anything the hub keeps on disk, and can run `kickflip link` and use its PIN. The sign-in stops a web page, or a one-line request from a builder, acting as the owner; it doesn't stop a process set on doing so. An agent is trusted not to approve, but nothing stops a determined one. If you run an agent you don't trust, run it as another user.

**The supply chain**

CI runs the tests on every push to main and every pull request. Every GitHub Action the workflows use is pinned to a full commit SHA, so a moved tag can't change what runs; update a pin by looking up the new release's commit.
