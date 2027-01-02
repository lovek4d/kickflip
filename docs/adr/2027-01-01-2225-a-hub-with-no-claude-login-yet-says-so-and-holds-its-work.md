# A hub with no Claude login yet says so and holds its work

Amends [Init stops on a missing prereq](2026-11-28-2330-init-stops-on-a-missing-prereq.md) and [Every Claude the hub starts reads kickflip's setup-token](2026-12-16-1400-every-claude-the-hub-starts-reads-kickflips-setup-token.md).

`kickflip init` stopped while Claude Code wasn't signed in, since a hub installed without a login could do nothing and didn't say why. The hub page has since got a login of its own, so the owner asked whether init still needs one. It doesn't, as long as the hub knows that it has none.

- **Init installs, then names the step.** Claude Code installed stays required, as do git, Node, gh and its sign-in. Its own sign-in doesn't: init installs, and its last line says to sign in on the hub page or with `claude auth login`. With only that left it exits 0, since it did all it could. `kickflip doctor` still lists the sign-in as yours and exits 1, and counts a saved setup-token as signed in.
- **The hub page's sign-in is enough.** On an account where Claude Code had never run, `claude --bg` (2.1.358) with `CLAUDE_CODE_OAUTH_TOKEN` set started in a trusted folder, met no first-run screen and called the API. Any `claude` command, `claude auth status` included, makes the `~/.claude.json` the hub marks the folder trusted in.
- **None is told from unread.** `noLogin` (`hub/claude-login.mjs`) says there is none only when there is no setup-token, no Keychain item (`security` exits 44, where a locked or refused Keychain exits with another code), no credentials file, and `claude auth status` itself answers `loggedIn: false`, which covers an API key and the other providers. Anything it can't read is unknown, and leaves what stood. A hub that has read a login before is never "not signed in yet": it is logged out. A login with no expiry to read is kept as `signed_in` in `claude-login.json`, so the hub doesn't ask Claude Code again at each check.
- **One marker.** The hub's check keeps `never_signed_in` alone in `logged-out-state.json`. It is no logged-out episode: nothing is pushed for it and no outage counts.
- **What it holds.** Every orchestrator start, as while logged out, and every Claude run, through the usage gate that boards already ask before a launch. Force run doesn't pass it, as it doesn't pass the usage limit. The hub's router and its Slack connector wait too. Codex runs go on, since they don't use the Claude login. A course is refused with the way to sign in, as its session would start at once; a board can be made, and waits.
- **What it says.** The Claude login row reads "not signed in yet" in red, with an orange Sign in button that runs Reauth's steps. A board reads Logged out, its tooltip and its Orchestrator sheet say to tap Sign in, and the hub names the boards that wait.
- **The first login starts what waits.** It ends every board's outage and drops the marker, so the next check starts each board with something waiting. A setup-token saved on the hub page ends the hold at once.

## Considered

- **No marker, and let the first failed run say it.** Each board would start an orchestrator that fails, push that Claude is logged out to an owner who never logged in, and use up that board's one start per outage.
- **Reading a missing login as none.** Over SSH the Keychain can't be read, so a hub with a working login would have stopped all its work.
