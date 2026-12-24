#!/usr/bin/env node
// kickflip: manage the shared site manifest the hub (../hub/hub.mjs) serves.
//   kickflip doctor [--fix [--dry-run]] [--json]
//               one line per prereq, installed piece, the hub, the tailnet (Tailscale / while it's on) and each site (./doctor.mjs): ok,
//               fixable (by --fix), yours (with the command to run), optional or note. Changes nothing.
//               --fix runs init's steps, asks in a terminal whether to remove each board clone left in an old place
//               (outside ~/.claude/kickflip/repos), reports again, and on a fork host sees to the kickflip board (init).
//               --json prints {items:[{group,item,state,detail,fix}]} and asks nothing.
//               Exit 1 when anything is fixable or yours
//   kickflip join [--name <board name>] [--hub]
//               run in a git repo's folder: adds it as a board (docs/adr/2026-11-03-0248-kickflip-join-adds-the-current-repository-as-a-board.md).
//               Asks for the board name, default the folder's name; with no terminal to ask in, --name is needed. The name
//               takes letters, digits and spaces, and gives the route, lowercased with dashes for spaces. Records the
//               folder's origin as `github` and its default branch (origin's, else the checked-out one); the board's
//               builders branch from the folder's local copy of that branch and land there (`local: true`), from the board's
//               own worktree of the folder; a new name in a folder with a board adds another. Marks the folder trusted for Claude Code, then starts the board's session in
//               the background as `start` does; --hub also flags the board as the hub board and attaches this
//               terminal to its session, as `hub` does. Refuses a folder outside git (exit 2), and exits 1 while the hub isn't
//               running. A folder that already has a board names it, records its default branch again when that
//               changed, saying so, and offers to restart its session
//   Every other join names its site with --name <name>, which gives its title and its route as above (any characters,
//   other than letters and digits, become dashes). A name that is the route itself keeps the site's title.
//   kickflip join --name <name> (--port <n> | --dir <folder> [--cmd '<json array>' [--port <n>]])
//               [--description <d>] [--icon <key>] [--color <css hex>]
//               a plain page: no session, owner, watcher or needs (docs/adr/2026-11-01-1446-a-page-joins-without-a-session.md).
//               --port forwards /<route>/ to a server the session already runs, which reads Down while it doesn't
//               answer; --dir alone has the hub serve the folder's files; --cmd has the hub run that command in --dir
//               (default the cwd) on --port or a free one. Prints {route, url, serves, port|dir, answering?, hub}.
//               A rejoin passes --port, --dir or --cmd again. Exit 3 when a session owns the route
//   kickflip join --name <name> --session <id> [--watch [<file,file>]] [--label <name>] [--description <d>]
//               [--dir <path>] [--cmd '<json array>'] [--port <n>]
//               [--filter <regex>] [--template board [--items <waves|file>]] [--force]
//               [--icon <key>] [--color <css hex>] [--repo <dir>] [--hub | --no-hub]
//               a site with an owning session: events, the watcher, Needs you. --watch is optional with --session;
//               with files it watches those (relative to the dir) in place of data/events.jsonl
//               --hub makes this board the hub board, as `set --hub` does; a join without either keeps the flag.
//               --template board runs the shared board (../board/server.mjs) from the site dir,
//               writing its board.json; --items is "waves" (default) or an item file, made with no
//               items when missing.
//               It then runs handshake, unless this session already answered the board's ping, and
//               asks the hub for one poll (as poll-now --keep-queue), so the board's GitHub link passes
//               without waiting for the next slot. Prints poll: "reached this board", or why not
//               --icon names a line icon from ../hub/icons.mjs and --color tints it in the
//               sidebar; without an icon the hub picks one from the route and title, else the
//               title's first letter, on a color picked from the route
//               --repo is the folder the session runs in, which `resume` needs: by default the session's own
//               cwd while it runs (../hub/live.mjs), else the recorded folder, else the cwd of this join. The
//               owner entry records it (../hub/sessions.mjs).
//               A join that leaves out --label or --repo keeps the owner record's, a --force takeover too.
//               A new route's entry records when it joined, `created`, which a later join keeps; the sidebar's
//               switch-mode letters go to sites in that order (../board/public/ui-sidebar.js switchKeys)
//   The skill's entry points, /kickflip board, page and handoff, are these commands
//   (docs/adr/2026-11-15-0014-kickflip-is-handoff-page-and-board.md); board and page take the name as their first word,
//   which join reads as --name, and pass every other flag on to join.
//   kickflip board --site <route> <command> [...]
//               the board CLI (../board/bin/board.mjs), the one form agents call it by; its --help lists the commands
//   kickflip board <name> --session <id> [join's flags]
//               join --template board --watch: makes or rejoins a board with this session as its orchestrator. A new
//               board starts on data/items.json unless --items says otherwise; a rejoin keeps its board.json's items.
//               Exit 2 for a route a page holds
//   kickflip page <name> (--port <n> | --dir <folder> [--cmd …] | --session <id>) [join's flags]
//               join for a site that isn't a board: a plain page with --port, --dir or --cmd, or with --session one this
//               session answers, with --watch. Exit 2 for neither, for --template, and for a route a board holds
//   kickflip handoff [<route>] (--text <objective> | --file <file>) [--label <name>] [--request grill|prototype|visual|reader]
//               with no route and no objective it prints the boards as the router reads them (../hub/router.mjs
//               routingBoards: route, title, description, recent open tasks) for the session to pick from.
//               files a session's objective on the board at route as an ask, which becomes a Triaging task, carrying
//               routed {via: handoff, by: --label (default "a session"), reason "<label> named this board"} for its
//               thread's line, and prints "handed to <link>". With no route it posts the objective to the running hub's
//               /_hub/route, whose router files it on the board it fits at once; when the hub doesn't answer, it queues
//               it on the file (../hub/router.mjs queueRequest) for the hub's next 15-second tick.
//               --request is the agent the task owes, as New task's Grill, Prototype or Visual, or a reader.
//               Exit 2 for a route with no board or another --request
//   kickflip attach
//               gives every new Claude session on this host the hub's boards, read-only, with no flags: it registers the
//               hub's MCP endpoint (/_hub/mcp, ../hub/mcp-hub.mjs) at user scope through `claude mcp add`, as the server
//               kickflip-hub, apart from the kickflip server a board's own sessions carry, dropping an earlier one first.
//               The session reads every board's tasks, threads, notes and waits, and files a new task through the hub's
//               router as an external session's, and follows Linear tickets and GitHub issues (tickets below). It
//               links the kickflip-tickets skill too (../tickets/kickflip-tickets/SKILL.md). This host only. Exit 1
//               when claude refuses the add, or when ~/.claude/skills/kickflip-tickets is something else
//   kickflip detach
//               takes away what attach added: runs `claude mcp remove --scope user kickflip-hub` and removes the
//               kickflip-tickets skill link when it points into the kickflip skill; anything else at that path stays.
//               This host only. Exit 0 when nothing was attached
//   kickflip tickets subscribe|unsubscribe <TEAM-n | TEAM/<project> | owner/repo | owner/repo#n>
//   kickflip tickets list | read | wait
//   kickflip tickets comment <TEAM-n | owner/repo#n> (--text <words> | --file <file>) [--answers <comment id>]
//   kickflip tickets show <TEAM-n | owner/repo#n>
//               the calling Claude session's Linear and GitHub issue subscriptions (../tickets/subscriptions.mjs), by
//               $CLAUDE_CODE_SESSION_ID, else --session <id>: subscribe, unsubscribe, list, comment and show go through
//               the hub's MCP endpoint, which keeps the record; read prints what came in since the last read, the words
//               included; wait, run in the background, blocks until something comes in and prints it. comment posts on
//               a ticket the session follows; --answers names the comment it replies to, which must name kickflip.
//               show prints the ticket as it is now and its history in the feed: comments, new ticket and changes.
//               A word with a slash is a Linear team's project when the part before it is a team key, in capitals
//               (ENG/Web), else a GitHub repo (acme/web)
//   kickflip start <route> [--repo <dir>] [--prompt <text>]
//               starts a background session (`claude --bg`, auto mode, worktree isolation off) in --repo, else
//               the route's recorded folder, else the cwd, named after the board, whose first prompt is
//               `/kickflip board '<board name>'` plus --prompt. Records it as the route's owner, or in `starting` until a
//               join takes it up when the route has no site yet. Prints {route, session, confirmed, repo, argv, output}
//   kickflip resume <route>
//               `claude --resume <id> --bg` for the route's recorded session in its folder, prompting it to relaunch
//               its watcher under its own id, and records the id it comes back under as the route's owner. Prints
//               {route, session, previous, confirmed, repo, argv, output}. Exit 1 when no session or folder is recorded
//   kickflip close <route> --name <board title>
//               stops its session, closes builder records and removes the site; keeps its folder and open PRs.
//               --name must match the board title exactly.
//   kickflip reopen <route>
//               restores the closed board's manifest entry; the hub starts its orchestrator when a wait needs one
//   kickflip rename <old> <new> [--title "<title>"]
//               renames a board: its route, its folder, its worktrees and, with --title, its title; the same route twice
//               changes the title alone. The hub does it (../hub/rename-board.mjs), so it must be running. Refused while
//               a builder of the board is open or a land is queued or landing. /<old>/ leads to the new route.
//   kickflip export <route> [--out <file>]
//               writes one .tgz (default ./kickflip-<route>.tgz, never over an existing file) holding the board's
//               folder, without its watcher cursors and watcher record; its manifest entry with only EXPORT_KEYS
//               (./export.mjs), dropping its folder, port, command, owner session and restart times; the owner's label;
//               settings.json's EXPORT_SETTINGS; and a README.md of the import steps. No other hub file and no key
//               goes in. Refuses a site that isn't a board, a board whose cards live outside its folder, and a board
//               with an open builder record. Prints {route, file, entry, dropped, settings}
//   kickflip export --hub [--lean] [--out <file>]
//               writes one .zip (default ./kickflip-hub.zip, never over an existing file) of the whole hub, allowlisted:
//               the boards' manifest entries as above, settings.json, integrations.json, and each board's board.json,
//               data/, drafts/ and public/, read under its tickets and Done archive locks. Never a sign-in, push key,
//               secret, usage, log, worktree, repo, lock or queue. --lean leaves out the Done archives and day logs.
//               Open builders don't stop it. Prints {file, boards, lean}
//   kickflip import <file>
//               a board's .tgz: unpacks it into ~/.claude/kickflip/sites/<route>/, adds its manifest entry with a free
//               port and this host's board server, and writes its settings over this host's for those keys. A hub
//               flag is kept only when no other site has it. Refuses a route this host has open, closed or starting,
//               or whose folder exists. Prints {route, dir, port, settings, hub, join}: `join` is the line a fresh
//               session runs to take the board over. A hub's .zip: every board the same way, or none when any is
//               taken; its settings over this host's but the tailnet's, a starting setting it holds none of dropped from
//               this host's; its integrations.json where this host has none. Prints {boards: [{route, dir, port, hub, join}], settings, integrations}
//   kickflip hub [--repo <dir>]
//               attaches this terminal to the hub board's background session (claude attach). With none running, it
//               starts first, as the hub starts any board's: its recorded session resumed while its last turn is
//               under an hour old, else a fresh one, in its recorded folder, or in --repo (default cwd) when no
//               folder is recorded
//               (docs/adr/2026-12-18-1130-every-board-runs-in-the-background-the-hub-board-too.md).
//               Exit 2 when no board has the hub flag (`set --hub`), 3 while its session is live in a terminal;
//               otherwise keeps claude attach's exit code
//   kickflip sessions [--json]
//               one line per board: route, session id, live (background or terminal) or not, folder
//   kickflip handshake <route>
//               tests a board's hub links (../hub/boards.mjs handshake): appends a `ping` event, which the
//               owning session's watcher answers when it sees it. The board shows a setup checklist
//               until the watcher answered and the hub's GitHub check reached it. Prints {route, ping}
//   kickflip set <route> [--icon <key>] [--color <hex>] [--hub | --no-hub]
//               changes an existing site's icon or color without joining; '' clears one. --hub makes the board the
//               hub board, whose session `hub` attaches to (`hub: true` in its entry), clearing the flag from any other
//               site; --no-hub clears it. Exit 2 for --hub on a site that isn't a board
//   kickflip leave <route> [--session <id>] [--force]
//               removes the entry and keeps its files; --session (or --force) only for a route a session owns
//   kickflip url [route]
//               prints the hub's address, or with a route that site's (../shared/tailnet.mjs hubUrl): on this host,
//               http://127.0.0.1:<port>/, while the tailnet is off; its HTTPS address on the tailnet, the one to open on
//               the phone, while it's on. Exit 1 when it's on and Tailscale isn't installed or running, or HTTPS isn't on
//               for the tailnet, 2 for a route with no site
//   kickflip tailnet [on | off | status]
//               the opt-in that puts the hub on the tailnet (../shared/tailnet.mjs; off by default). on maps Tailscale / to
//               the hub through init's daemon pick and records on, printing the hub's tailnet address or why it has none
//               yet; exit 1, still off, with no Tailscale or a failed mapping. off unmaps / and the try ports and records
//               off. status (the default) prints which, with the address; exit 1 when it's on with no tailnet address
//   kickflip link | devices | unlink [<name>] | unblock [<name>] | sign-out
//               link prints the hub's address, the tailnet's while it's on, and an 8-digit PIN that signs in one device
//               typed there within 60 seconds, a new one each 60 seconds until one is used, when it names the device
//               and exits 0; Ctrl-C voids the live one. A
//               signed-in device carries a cookie the hub, its try ports and every board check on each request
//               (../shared/owner-sign-in.mjs). devices lists the signed-in devices; unlink signs one out, and unblock
//               lets in again a device its third wrong PIN blocked, each picked with fzf, or named. sign-out signs every
//               device out
//   kickflip restart [route]
//               restarts the site at that route; with no route, restarts the hub through its service
//   kickflip logs <route> [--lines <n>]
//   kickflip init [--dry-run | --fork | --base]
//               init is the first-run name for doctor --fix. It links the running package or clone, hooks plugin
//               and status line, configures Claude settings, starts the hub's service in place of the running one (../shared/service.mjs:
//               a launchd login item on macOS; a systemd user unit on Linux),
//               and, while the tailnet is on (`tailnet`), maps Tailscale / to the hub. Off, it leaves Tailscale alone.
//               Conflicting skill links and real paths are refused. A dangling status-line link can be replaced.
//               On a host whose hub has never run it first writes the starting settings (../shared/hub-settings.mjs).
//               --dry-run prints what init would move, link and start, and changes nothing.
//               --fork (./fork.mjs) forks lovek4d/kickflip under gh's login, or keeps that login's fork (upstream's
//               owner forks nothing), clones it to ~/.claude/kickflip/repos/<login>/kickflip with an upstream remote,
//               npm links it over the global install, runs init from it, then joins it as the background board
//               kickflip. A rerun keeps the fork, the checkout and the board.
//               With neither --fork nor --base and no choice recorded, init asks in its terminal "Clone and fork kickflip
//               repo for personalization?" (y/n): yes is --fork, no is --base, the base npm package; with gh signed out
//               it says so and installs base, recording nothing. The choice is saved as
//               `install` in settings.json and doctor shows it. --base on a fork unlinks it, installs the npm package globally and
//               runs init --base from it (the checkout and board stay); --fork on a base host reuses them.
//               Every init and doctor --fix on a fork host, --fork included, keeps an open board on the checkout, joins
//               it as kickflip when it has none, and asks "Reopen closed kickflip board?" (y/n) when its board is
//               closed; with no terminal a closed board stays closed, and --dry-run changes no board.
//   kickflip uninstall
//               stops the hub and Keep awake's caffeinate and removes its service, kickflip's status-line link and, while the tailnet is on,
//               Tailscale / and the try ports, and on a fork the npm link;
//               the kickflip-hub MCP server and the kickflip-tickets skill link go as `detach` does; other Claude settings and skill links are kept
//   kickflip update [--no-restart]
//               installs @lovek4d/kickflip@latest globally with npm. When the version changed it prints
//               "<old> > <new>" and restarts the hub; otherwise it prints "no new version available" and leaves the hub running.
//               --no-restart leaves the hub running on its old code (the hub pulls this way, then restarts itself).
//               A clone refuses (exit 2); update it with git pull
//   kickflip push --kind bell|login|reminder --title <t> [--body <b>] [--url </route/path>] [--tag <tag>] [--unseen]
//               notify every device that turned on notifications on the Hub page; a tap opens --url.
//               --kind says what the push is (../hub/push.mjs PUSH_KINDS): bell, a task gone idle whose bell is on;
//               login, a login that is out or runs out tomorrow; reminder, a push the owner asked for in words.
//               A push without one is refused (exit 2): news stays on the board.
//               The push goes out at once, replacing on the device one with the same --tag; one no device took
//               queues and goes out again after the hub's next check. --unseen drops it while the owner sees the
//               board --url opens. Off drops every push. Prints "sent", "queued" with the next try's time, "seen"
//               or "dropped". Exit 3: no device.
//   kickflip remind --at <time> --text "<what>"
//               stores a one-shot reminder in the hub (../hub/reminders.mjs); at its time the hub's 15 s clock sends one `reminder`
//               push carrying only the text (none while notifications are off), then drops it.
//               --at is <n>m, <n>h, <n>d, <n>w or an ISO date and time, at most 30 days on. Prints the id and the time
//   kickflip push log [--json]
//               prints the push log (../hub/push.mjs pushLog), oldest first: each push sent to each device, with the
//               report its service worker posted back on the same line. --json prints the entries as they are stored
//   kickflip nightly [HH:MM]
//               sets the nightly time when given; prints {nightly, digest, notifications}
//   kickflip notifications [on | off]
//               sets the Hub page's Push notifications toggle and prints it; off drops the queued pushes.
//               Without a change it only prints it
//   kickflip codex-share [auto|always|off]
//               prints the Codex setting in effect for every board; with a value, saves it and prints it.
//               auto (also when unset): Codex builds and reviews; while Codex is past the pause line or out of usage, Opus
//               builders take over until it resets.
//               always (Always on): the same past the pause line; while Codex is out of usage, that work pauses until a
//               usage-reset check succeeds.
//               off: Claude builds and reviews. While Codex isn't installed or logged in, the setting reads off and a change is refused.
//   kickflip usage-gate [pause-at <50..100> | keep-going | stop]
//               prints {pause_at, state, window, used, resets_at, codex: {past, window, used, resets_at}}; a read exits 0.
//               pause-at saves the line in steps of 5 (default 90, 100 Off); keep-going lifts the current Claude pause
//               until its window resets; stop restores it. Codex hands work to Opus past the same line.
//   kickflip audit [--settings]
//               prints the hub's audit log of the last 30 days (~/.claude/kickflip/audit-<day>.jsonl): each call the hub's code
//               made on its own for no one board (usage-pause, usage-resume, linear-move) as
//               "<at> <call> [<ticket>]: <result>. <reason>" and the inputs it read. A board's own calls are in its
//               data/audit-<day>.jsonl: board.mjs --site <route> audit (docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md).
//               --settings prints every change of a hub setting instead, however old, as "<at> setting by <who>: <setting>:
//               <old> → <new>", a key's only as set, replaced or removed (../shared/setting-audit.mjs); a board's: its audit --settings
//   kickflip migrations
//               prints each data migration (../board/migrations.mjs MIGRATIONS) as "<id> (hub|board): ..." with the
//               ledgers that don't list it yet, "the hub" for the manifest or each board's data/migrated.json by route, or
//               "every ledger lists it" once its entry and code can go; nothing while the list is empty
//   kickflip poll-now [--keep-queue]
//               asks the hub for one poll now (GitHub check, github-change events,
//               checked.json, then the queue unless --keep-queue) and prints its result
//   kickflip feedback [--type bug|idea|question] [--title <title>] [--print]
//               opens GitHub's new-issue form for kickflip (macOS `open`; elsewhere, or with --print, prints the URL) with the type,
//               title and the kickflip, node and OS versions filled in. You write the details in the browser, under your own GitHub
//               account; nothing from boards, paths or hosts is sent
// Exit codes: 0 ok, 1 error, 2 bad usage, 3 route owned by another session (join/leave), or its recorded session is
// live (start/resume/hub). hub passes through claude's exit code.

// The entry ([The board CLI loads only what its command runs](../docs/adr/2026-12-09-2100-the-board-cli-loads-only-what-its-command-runs.md)):
// it turns on Node's compile cache (Node 22.1 and later) before loading anything else, so each module after it loads
// compiled from the cache. `kickflip board --site <route> <command>`, the board CLI every agent calls
// ([The board CLI is one allowed command](../docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md)), runs
// board/bin/board.mjs alone, through board/lander.mjs cli; every other command loads ./kickflip-commands.mjs, whose
// usage is the header above.
import module from 'node:module';

module.enableCompileCache?.();
if (process.argv[2] === 'board' && process.argv[3] === '--site') {
  const board = await import('../board/bin/board.mjs');
  process.exitCode = await (await import('../board/lander.mjs')).cli(process.argv.slice(3), board);
} else {
  // Who a setting it changes is recorded as changed by (../shared/setting-audit.mjs).
  const { actAs, kickflipActor } = await import('../board/actor.mjs');
  actAs(kickflipActor());
  await import('./kickflip-commands.mjs');
}
