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
//               builders branch from the folder's local copy of that branch and land there (`local: true`). Marks the folder trusted for Claude Code, then starts the board's session in
//               the background as `start` does, or with --hub flags the board as the hub board, starts its session in
//               the foreground in tmux and attaches this terminal to it, as `hub` does. Refuses a folder outside git (exit 2), and exits 1 while the hub isn't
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
//               The hub board's session runs in the foreground in tmux (`hub`); every other board's in the background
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
//   kickflip handoff [<route>] (--text <objective> | --file <file>) [--label <name>] [--request grill|prototype|visual|reviewer]
//               with no route and no objective it prints the boards as the router reads them (../hub/router.mjs
//               routingBoards: route, title, description, recent open tasks) for the session to pick from.
//               files a session's objective on the board at route as an ask, which becomes a New task, carrying
//               routed {via: handoff, by: --label (default "a session"), reason "<label> named this board"} for its
//               thread's line, and prints "handed to <link>". With no route it posts the objective to the running hub's
//               /_hub/route, whose router files it on the board it fits at once; when the hub doesn't answer, it queues
//               it on the file (../hub/router.mjs queueRequest) for the hub's next 15-second tick.
//               --request is the agent the task owes, as New task's Grill, Prototype, Visual or Review.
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
//               `claude --resume <id> --bg` for the route's recorded session in its folder, prompting it to rejoin
//               and relaunch its watcher, and records the id it comes back under as the route's owner. Prints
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
//               folder, without its watcher cursors and watcher record; its manifest entry with only EXPORT_KEYS below,
//               dropping its folder, port, command, owner session and restart times; the owner's label;
//               settings.json's EXPORT_SETTINGS; and a README.md of the import steps. No other hub file and no key
//               goes in. Refuses a site that isn't a board, a board whose cards live outside its folder, and a board
//               with an open builder record. Prints {route, file, entry, dropped, settings}
//   kickflip import <file>
//               unpacks an export's board into ~/.claude/kickflip/sites/<route>/, adds its manifest entry with a free
//               port and this host's board server, and writes its settings over this host's for those keys. A hub
//               flag is kept only when no other site has it. Refuses a route this host has open, closed or starting,
//               or whose folder exists. Prints {route, dir, port, settings, hub, join}: `join` is the line a fresh
//               session runs to take the board over
//   kickflip hub [--repo <dir>]
//               attaches this terminal to the hub board's tmux session (tmux attach; switch-client inside tmux).
//               With none running, the hub board's session starts in it first, in the foreground: its recorded
//               session resumed in its recorded folder, or in --repo when no folder is recorded; with no
//               owner, a fresh session in --repo (default cwd) that joins the board with --hub. Points it to
//               docs/hub-session.md. While the tmux session runs, nothing else starts
//               (docs/adr/2026-11-03-0313-boards-run-in-the-background-and-the-hub-board-in-tmux.md).
//               Exit 2 when no board has the hub flag (`set --hub`), 3 while its session is live outside tmux;
//               otherwise keeps tmux's exit code
//   kickflip sessions [--json]
//               one line per board: route, session id, live (background or terminal) or not, folder
//   kickflip handshake <route>
//               tests a board's hub links (../hub/boards.mjs handshake): appends a `ping` event, which the
//               owning session's watcher answers when it sees it. The board shows a setup checklist
//               until the watcher answered and the hub's GitHub check reached it. Prints {route, ping}
//   kickflip set <route> [--icon <key>] [--color <hex>] [--hub | --no-hub]
//               changes an existing site's icon or color without joining; '' clears one. --hub makes the board the
//               hub board, whose session runs in tmux and `hub` attaches to (`hub: true` in its entry), clearing the flag from any other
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
//   kickflip push --kind action|prompt|fault|reminder --title <t> [--body <b>] [--url </route/path>] [--tag <tag>]
//               [--now | --urgent]
//               notify every device that turned on notifications on the Hub page; a tap opens --url.
//               --kind says what waits on the owner (../hub/push.mjs PUSH_KINDS): action, a card's Action needed
//               appearing or changing; prompt, a background session's prompt; fault, something only the owner
//               can fix; reminder, a push the owner asked for in words. A push without one is refused (exit 2):
//               news stays on the board.
//               The push queues, replacing a queued one with the same
//               --tag, and goes out after the hub's next GitHub check, every minute while the owner is here
//               and every 5 while away. --now sends at once unless pushes are held
//               (quiet hours, snoozed or the weekend), and queues if no device takes it; it is for questions,
//               steps only the owner can run and prototypes. --urgent sends at once through
//               those holds, for a production fault. While notifications are off every push is dropped,
//               urgent ones too.
//               Prints "sent", "queued" with the next send time, or "dropped". Exit 3 when no device has turned them on.
//   kickflip remind --at <time> --text "<what>"
//               stores a one-shot reminder in the hub (../hub/reminders.mjs); at its time the hub's 15 s clock sends one `reminder`
//               push carrying only the text, through quiet hours and a snooze (not while notifications are off), then drops it.
//               --at is <n>m, <n>h, <n>d, <n>w or an ISO date and time, at most 30 days on. Prints the id and the time
//   kickflip push log [--json]
//               prints the push log (../hub/push.mjs pushLog), oldest first: each push sent to each device, with the
//               report its service worker posted back on the same line. --json prints the entries as they are stored
//   kickflip quiet
//               prints {quiet, held, held_until, held_why, notifications}: quiet hours {start, end, hold}, whether
//               pushes are held now, until when ("never" while off, "forever" while snoozed until ended) and why
//               (off, snoozed, weekend or overnight), and the notifications settings
//   kickflip notifications [on | off | snooze <length> | unsnooze | weekends on|off]
//               sets the Hub page's Notifications controls and prints them; off drops the queued pushes.
//               A snooze length is a hub/schedule.mjs snoozeEnd choice. Without a change it only prints them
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
//   kickflip audit
//               prints the hub's audit log of the last 30 days (~/.claude/kickflip/audit-<day>.jsonl): each call the hub's code
//               made on its own for no one board (usage-pause, usage-resume, linear-move) as
//               "<at> <call> [<ticket>]: <result>. <reason>" and the inputs it read. A board's own calls are in its
//               data/audit-<day>.jsonl: board.mjs --site <route> audit (docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md)
//   kickflip migrations
//               prints each data migration (../board/migrations.mjs MIGRATIONS) as "<id> (hub|board): ..." with the
//               ledgers that don't list it yet, "the hub" for the manifest or each board's data/migrated.json by route, or
//               "every ledger lists it" once its entry and code can go
//   kickflip poll-now [--keep-queue]
//               asks the hub for one poll now (GitHub check, github-change events,
//               checked.json, then the queue unless --keep-queue) and prints its result
//   kickflip feedback [--type bug|idea|question] [--title <title>] [--print]
//               opens GitHub's new-issue form for kickflip (macOS `open`; elsewhere, or with --print, prints the URL) with the type,
//               title and the kickflip, node and OS versions filled in. You write the details in the browser, under your own GitHub
//               account; nothing from boards, paths or hosts is sent
// Exit codes: 0 ok, 1 error, 2 bad usage, 3 route owned by another session (join/leave), or its recorded session is
// live (start/resume/hub). hub passes through claude's exit code.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ICON_KEYS } from '../hub/icons.mjs';
import { liveSessions } from '../hub/live.mjs';
import { isBoardSite, writeManifest } from '../hub/boards.mjs';
import { currentRoute, joinName, nameProblem, routeFromName, routeRecord, routeTaken, validRoute } from '../hub/routes.mjs';
import { defaultBranch, githubFromOrigin } from '../hub/repos.mjs';
import { askStop, auditUpdate, dropStopAsk } from '../hub/hub-runs.mjs';
import { boardFiles, connects, freePort as findPort } from '../hub/board-site.mjs';
import { uninstallStatusLine, nodeBin, watcherCommand, installPrefix } from './install.mjs';
import { chooseInstall, ghLogin, initFork, ensureForkBoard, runningCheckout, BOARD_BY_CALLER, switchToBase, dropForkLink } from './fork.mjs';
import { caffeinate } from '../hub/awake.mjs';
import { hubService } from '../shared/service.mjs';
import { tailnetOn, localUrl, hubUrl, unserveAll, turnOn, turnOff, tailnetStatus } from '../shared/tailnet.mjs';
import { blockedClients, devicesOf, makePin, pinState, removeDevice, signOutEverywhere, unblock, voidPin } from '../shared/owner-sign-in.mjs';
import { runDoctor } from './doctor.mjs';
import { cloneRoot, reposDir } from '../shared/repos.mjs';
import { FEEDBACK_TYPES, feedbackUrl, versionsLine } from './feedback.mjs';

const SKILL = cloneRoot();
const HOME = path.join(os.homedir(), '.claude', 'kickflip');
const MANIFEST = path.join(HOME, 'manifest.json');
const LOGS = path.join(HOME, 'logs');
const HUB_PORT = Number(process.env.KICKFLIP_HUB_PORT || 4500);
const COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

const [cmd, ...rest] = process.argv.slice(2);
const args = Object.assign(Object.create(null), { _: [] });
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    if (k === 'fix' || k === 'force' || k === 'json' || k === 'urgent' || k === 'now' || k === 'keep-queue' || k === 'hub' || k === 'no-hub' || k === 'dry-run' || k === 'no-restart' || k === 'print' || k === 'fork' || k === 'base') args[k] = true;
    else if (k === 'watch' && (i + 1 >= rest.length || rest[i + 1].startsWith('--'))) args[k] = true;
    else args[k] = rest[++i];
  } else args._.push(a);
}

const out = (o) => console.log(typeof o === 'string' ? o : JSON.stringify(o, null, 2));
// Throwing (not process.exit) lets withLock release the lock on every exit path.
class Exit extends Error { constructor(msg, code) { super(msg); this.code = code; } }
const fail = (msg, code = 1) => { throw new Exit(msg, code); };
function checkLook() {
  if (args.icon && !ICON_KEYS.includes(args.icon)) fail(`--icon takes one of: ${ICON_KEYS.join(', ')}`, 2);
  if (args.color && !COLOR_RE.test(args.color)) fail('--color takes a CSS hex color, such as #3b82f6', 2);
}
function applyLook(site) {
  for (const k of ['icon', 'color']) {
    if (args[k] === '') delete site[k];
    else if (args[k] !== undefined) site[k] = args[k];
  }
}
// At most one site has `hub: true`: ../hub/boards.mjs hubBoard takes the first board that has it.
const checkHub = () => args.hub && args['no-hub'] && fail('pass --hub or --no-hub, not both', 2);
const notBoard = (route) => fail(`/${route} is not a board; only a board can be the hub board`, 2);
function applyHub(m, route, site) {
  if (args['no-hub']) delete site.hub;
  if (!args.hub) return;
  if (!isBoardSite(site)) notBoard(route);
  for (const [other, s] of Object.entries(m.sites)) if (other !== route && s?.hub) delete s.hub;
  site.hub = true;
}

function readManifest() {
  try { const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); m.sites ||= {}; return m; }
  catch (e) { if (e.code === 'ENOENT') return { version: 1, sites: {} }; fail('manifest unreadable: ' + e.message); }
}
const readJSON = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const sessionsModule = () => import(path.join(SKILL, 'hub', 'sessions.mjs'));
// ../hub/sessions.mjs refusals as exits: a live session 3, no hub board 2, nothing recorded or claude failing 1.
// What `attach` added, taken away: the kickflip-hub MCP server at user scope, and the kickflip-tickets skill link when it points into kickflip.
async function detachHost() {
  const { claudeBin } = await import(path.join(SKILL, 'hub', 'sessions.mjs'));
  const { HUB_MCP_NAME } = await import(path.join(SKILL, 'hub', 'mcp-hub.mjs'));
  // None registered is the usual refusal here, so the answer is not read.
  spawnSync(claudeBin(), ['mcp', 'remove', '--scope', 'user', HUB_MCP_NAME], { encoding: 'utf8' });
  const skills = path.join(os.homedir(), '.claude', 'skills');
  const link = path.join(skills, 'kickflip-tickets');
  if (!fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) return;
  const into = path.relative(path.join(skills, 'kickflip'), path.resolve(skills, fs.readlinkSync(link)));
  if (!into.startsWith('..') && !path.isAbsolute(into)) fs.unlinkSync(link);
}

async function sessionCall(fn) {
  const { SessionError } = await sessionsModule();
  try { return await fn(); } catch (e) { if (e instanceof SessionError) fail(e.message, e.reason === 'live' ? 3 : e.reason === 'hub' ? 2 : 1); throw e; }
}
// The board's ping (../hub/boards.mjs handshake). → {route, ping}
async function runHandshake(route) {
  const { handshake } = await import(path.join(SKILL, 'hub', 'boards.mjs'));
  try { return await handshake(route, readManifest()); } catch (e) { return fail(e.message, 2); }
}
// One hub poll that reaches a new board, so its GitHub link passes now rather than at the next slot. A poll already
// running when the board joined started without it, so a miss with no failure polls once more.
async function pollFor(route) {
  for (let tries = 0; tries < 2; tries++) {
    let r;
    try {
      r = await fetch(`http://127.0.0.1:${HUB_PORT}/_hub/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ flush: false }), signal: AbortSignal.timeout(5 * 60_000) });
    } catch (e) { return `not run (${e.message})`; }
    if (!r.ok) return `not run (the hub answered ${r.status})`;
    const res = await r.json();
    if (res.checked?.includes(route)) return 'reached this board';
    if (res.failed?.length) return `missed this board: ${res.failed[0]}`;
  }
  return 'missed this board';
}
async function withLock(fn) {
  const { withManifestLock } = await import(path.join(SKILL, 'hub', 'boards.mjs'));
  try { return await withManifestLock(fn); } catch (e) { if (e.code === 'ELOCKED') fail(e.message); throw e; }
}

// A port for a new site (../hub/board-site.mjs freePort), or a failure when none is free.
const freePort = (m) => findPort(m).catch((e) => fail(e.message));

// A site's address: the tailnet's while it's on and has one (../shared/tailnet.mjs), else loopback.
const siteUrl = (route) => { try { return hubUrl(route, { port: HUB_PORT }); } catch { return localUrl(route, HUB_PORT); } };

// ms → how long ago, as "just now", "4m ago", "5h ago" or "2d ago"
function ageOf(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)}h ago` : `${Math.floor(minutes / (24 * 60))}d ago`;
}

// docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md
// rows: [{id, line}]; name: what the command's argument named, matched against each row's names. → the row named, else
// the row fzf picked (prompt, header), else null for none picked. Fails for a name no row or several rows have, and
// with no name and no fzf.
function pickRow(rows, name, names, { prompt, header }) {
  if (name !== undefined) {
    const found = rows.filter((r) => names(r).includes(name));
    if (found.length !== 1) fail(`${found.length ? 'more than one' : 'nothing'} named ${name}:\n${rows.map((r) => r.line).join('\n')}`, 2);
    return found[0];
  }
  const picked = spawnSync('fzf', ['--delimiter', '\t', '--with-nth', '2..', '--prompt', `${prompt} > `, '--header', header, '--no-sort'], {
    input: rows.map((r) => `${r.id}\t${r.line}`).join('\n'), stdio: ['pipe', 'pipe', 'inherit'], encoding: 'utf8',
  });
  if (picked.error?.code === 'ENOENT') fail(`fzf isn't installed: name one, such as kickflip ${prompt} ${names(rows[0])[0]}`, 2);
  const id = picked.stdout.split('\t')[0];
  return rows.find((r) => r.id === id) || null;
}

// The hub's status, or null when nothing answers on its port. A hub that is down refuses at once, so a slow one is
// waited for (docs/adr/2026-11-13-2230-kickflip-waits-for-a-slow-hub.md).
async function hubStatus() {
  try {
    const r = await fetch(`http://127.0.0.1:${HUB_PORT}/_hub/status.json`);
    return await r.json();
  } catch { return null; }
}

const isFolder = (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } };
const realPath = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

// --name gives a join its title and its route, the name hyphenated (../hub/routes.mjs routeFromName). A name that is
// the route itself keeps the existing site's title, so a board whose title hyphenates elsewhere rejoins by its route
// (../hub/routes.mjs joinName). → {route, title}
function named(existing = (route) => undefined) {
  if (typeof args.name !== 'string' || !args.name.trim()) fail('join needs --name "<name>": the board or page name, which gives its route', 2);
  const name = args.name.trim().replace(/\s+/g, ' ');
  const route = routeFromName(name);
  if (!validRoute(route)) fail(`--name "${name}" needs a letter or digit for its route`, 2);
  const now = currentRoute(route);
  if (now !== route) fail(`/${route} is /${now} now; use --name "${now}"`, 2);
  return { route, title: (name === route && existing(route)?.title) || name };
}
// board and page take the name as their one word, which join reads as --name.
function takeName(command) {
  if (args.name !== undefined) fail(`${command} takes the name as its first word, not --name: kickflip ${command} <name>`, 2);
  if (args._.length !== 1) fail(`${command} needs one name, which gives its route: kickflip ${command} <name>`, 2);
  args.name = args._.shift();
}

// A background session for the route (../hub/sessions.mjs startSession), recorded as its site's owner, or in
// `starting` until a join takes it up when the route has no site yet. → startSession's result
async function startRecorded(route, options) {
  const { startSession, withSessionLock } = await sessionsModule();
  return withSessionLock(route, async () => {
    const r = await sessionCall(() => startSession(route, { manifest: readManifest(), ...options }));
    await withLock(async () => {
      const m = readManifest();
      const owner = { session: r.session, label: r.name, since: new Date().toISOString(), repo: r.repo };
      if (routeRecord(m.sites, route)) { m.sites[route].owner = owner; m.sites[route].updated = owner.since; }
      else m.starting = { ...m.starting, [route]: { ...routeRecord(m.starting, route), ...owner } };
      await writeManifest(m);
    });
    return r;
  });
}

// This terminal attached to the hub board's tmux session (../hub/sessions.mjs hubSession); repo is the folder for a fresh one.
async function openHub(repo) {
  const { hubSession } = await sessionsModule();
  const r = await sessionCall(() => hubSession({ manifest: readManifest(), repo }));
  process.exitCode = r.status;
}

const git = (cwd, ...argv) => { const r = spawnSync('git', ['-C', cwd, ...argv], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
const canAsk = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);
async function ask(question, stopped = 'stopped at the prompt; nothing changed') {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl-D or Ctrl-C at the prompt stops the command with stopped, by default join's: it has changed nothing yet.
  try { return (await rl.question(question)).trim(); } catch (e) { if (e.code === 'ABORT_ERR') fail(stopped); throw e; } finally { rl.close(); }
}
const askReopen = (question) => ask(question, 'stopped at the prompt; the board stays closed');
// After doctor --fix on a host recorded as fork: the kickflip board on the checkout kickflip runs from (./fork.mjs
// ensureForkBoard). With --json, whose stdout is the report, its lines and the join's go to stderr and nothing is asked.
async function forkHostBoard() {
  const dir = runningCheckout(SKILL);
  const log = args.json ? (line) => console.error(line) : out;
  if (!dir) return log(`kickflip runs from ${SKILL}, not a fork's checkout under ${reposDir()}, so no board is made; run kickflip init --fork`);
  try { await ensureForkBoard({ dir, node: nodeBin(), ask: canAsk() && !args.json ? askReopen : undefined, stdio: args.json ? ['ignore', 2, 2] : 'inherit', log }); }
  catch (e) { fail(e.message); }
}
// Bare `kickflip join` (docs/adr/2026-11-03-0248-kickflip-join-adds-the-current-repository-as-a-board.md): adds the git repo the
// cwd is in as a local board, its session starting in the background, or with --hub in tmux, attached to this terminal.
async function joinFolder() {
  const top = git(process.cwd(), 'rev-parse', '--show-toplevel');
  if (!top) fail(`${process.cwd()} is not in a git repo; run kickflip join in the folder of the repo to add as a board`, 2);
  const folder = fs.realpathSync(top);
  if (!(await hubStatus())) fail('the hub is not running; run kickflip init to set it up, then kickflip join here again');
  const had = Object.entries(readManifest().sites).find(([, s]) => isBoardSite(s) && s.owner?.repo && realPath(s.owner.repo) === folder);
  const branch = await defaultBranch(folder);
  if (had) return restartFolderBoard(...had, branch);
  const fallback = path.basename(folder).replace(/[^A-Za-z0-9]+/g, ' ').trim();
  let name = args.name?.trim();
  if (name === undefined && !canAsk()) fail('join needs --name "<Board name>" when it has no terminal to ask in', 2);
  for (;;) {
    if (name === undefined) name = (await ask(`Board name${fallback ? ` (${fallback})` : ''}: `)) || fallback;
    const problem = nameProblem(name, readManifest());
    if (!problem) break;
    if (args.name !== undefined) fail(problem, 2);
    out(problem);
    name = undefined;
  }
  const title = name.replace(/\s+/g, ' ');
  const route = routeFromName(title);
  const origin = git(folder, 'remote', 'get-url', 'origin');
  const github = origin ? githubFromOrigin(origin) : null;
  // Running join in the folder is the owner's consent to Claude Code's workspace trust for it.
  const { trustFolder } = await import('../hub/trust.mjs');
  try { trustFolder(folder); } catch (e) { fail(`Couldn't trust this folder for Claude Code: ${e.message}`); }
  await withLock(async () => {
    const m = readManifest();
    if (routeTaken(m, route)) fail(`/${route} is taken; pick another name`, 2);
    const dir = path.join(HOME, 'sites', route);
    const now = new Date().toISOString();
    const site = {
      dir, port: await freePort(m), cmd: await boardFiles(dir, { title, items: 'data/items.json', repo: folder, ref: branch || 'HEAD' }), watch: ['data/events.jsonl'], title,
      local: true, ...(github ? { github } : {}), ...(branch ? { branch } : {}), owner: { repo: folder }, created: now, updated: now,
    };
    m.sites = { ...m.sites, [route]: site };
    applyHub(m, route, site);
    await writeManifest(m);
  });
  out(`Made ${title} at ${siteUrl(route)}, working in ${folder}${github ? ` (${github})` : ''}.`);
  if (args.hub) {
    out('It is the hub board, so its session runs in tmux, attached here.');
    return openHub(folder);
  }
  try { await startRecorded(route, { repo: folder }); }
  catch (e) { if (e instanceof Exit) fail(`${e.message}\nThe board is made; run kickflip join here again to start its session.`, e.code); throw e; }
  out('Its session is starting in the background, and joins the board shortly.');
}

// A folder that already has a board: names it, records branch (the folder's default branch now) when it changed, and,
// on a yes, restarts its session as the Hub page's Restart does (../hub/restart-board.mjs), then attaches to the hub
// board's tmux session, or starts one when none is recorded.
// Restarts the hub through its service, failing with `what` and the command to run by hand when it doesn't. why is the
// stop's in the hub's audit, left for the SIGTERM the service sends it (../hub/hub-runs.mjs askStop).
function restartHub(what, why) {
  const service = hubService();
  askStop(why);
  const error = service.restart();
  if (error) { dropStopAsk(); fail(`${what}: ${error}; run ${service.restartCommand}`); }
  out('restarted the hub');
}

async function restartFolderBoard(route, site, branch) {
  const title = site.title || route;
  out(`This folder already has a board: ${title} (/${route}).`);
  if (branch && branch !== site.branch) {
    await withLock(async () => {
      const m = readManifest();
      Object.assign(routeRecord(m.sites, route), { branch, updated: new Date().toISOString() });
      await writeManifest(m);
    });
    out(`Its branch is now ${branch}${site.branch ? ` (it was ${site.branch})` : ''}.`);
  }
  if (!canAsk()) fail(site.hub === true ? 'Open its session with kickflip hub.' : 'Run kickflip join in a terminal to restart its session, or tap Restart on its row of the Hub page.');
  const answer = (await ask('Restart its session? (Y/n) ')).toLowerCase();
  if (answer && !'yes'.startsWith(answer)) return;
  if (!site.owner.session) {
    if (site.hub === true) return openHub(site.owner.repo);
    await startRecorded(route, { repo: site.owner.repo });
    return out('Its session is starting in the background.');
  }
  const r = await fetch(`http://127.0.0.1:${HUB_PORT}/_hub/restart-board`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route }), signal: AbortSignal.timeout(5 * 60_000) });
  const body = await r.json();
  if (!r.ok) fail(body.error);
  out(site.hub === true ? `Restarted ${title}.` : `Restarted ${title}; the hub starts its orchestrator when something waits on it.`);
  if (site.hub === true) return openHub(site.owner.repo);
}

// A manifest entry's fields that hold on another host; the rest name this host's paths, port, session or restarts.
const EXPORT_KEYS = ['title', 'description', 'description_source', 'description_at', 'icon', 'color', 'created', 'watch', 'filter', 'hub', 'github', 'remote', 'branch', 'local'];
// The hub settings the owner chose to carry (Notifications, Quiet hours, Codex share); never a key or an integration.
const EXPORT_SETTINGS = ['notifications', 'quiet', 'codexShare'];
const BUNDLE = 'kickflip-board';
// A watcher's cursor and pid record belong to this host's session (./wait-events.mjs).
const SESSION_FILE = /^(\.watch-cursor-.*\.json|watcher\.json)$/;
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const shellQuote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`);
// COPYFILE_DISABLE and --no-xattrs keep macOS's ._ files and extended attributes out, which GNU tar warns about.
function tar(argv) {
  const r = spawnSync('tar', argv[0] === '-czf' ? ['--no-xattrs', ...argv] : argv, { encoding: 'utf8', env: { ...process.env, COPYFILE_DISABLE: '1' } });
  if (r.status !== 0) fail(`tar ${argv[0]} failed: ${(r.stderr || r.error?.message || '').trim()}`);
}
function exportReadme(b, file) {
  const title = b.entry.title || b.route;
  const settings = Object.keys(b.settings).map((k) => ({ notifications: 'Notifications', quiet: 'Quiet hours', codexShare: 'Codex share' })[k]);
  return `# Moving ${title} (/${b.route}) to another machine

Exported from ${b.from} at ${b.exported_at}. This bundle holds the board's folder and manifest entry${settings.length ? `, and the hub's ${settings.length > 1 ? `${settings.slice(0, -1).join(', ')} and ${settings.at(-1)}` : settings[0]} settings, which import writes over the new machine's` : ''}.

## On the new machine

1. Install Git, Node 22+, Claude Code and gh.
2. Run \`npm i -g @lovek4d/kickflip\`, then \`kickflip init\`, and fix what its report marks yours. To reach the hub from your phone, install Tailscale, turn on HTTPS certificates for the tailnet and run \`kickflip tailnet on\`.
3. Run \`kickflip import ${file}\`. It refuses when /${b.route} already exists there.
4. Start a fresh Claude Code session in the folder the board works in, and have it run the \`join\` line the import prints, with its own session id. \`--force\` takes the board over.
5. Once the board answers there, stop its session on the old machine and run \`kickflip leave ${b.route} --force\` there, so only one session acts on its tasks. Its files stay on the old machine.

## Set up again

The bundle carries no secret and nothing tied to the old machine. Set these up on the new machine:

- GitHub sign-in: \`gh auth login\`.
- Linear API key: Hub → Linear.
- Slack: connect Slack in claude.ai and sign in to claude.ai on the new machine; the hub reaches Slack through Claude's Slack connector. Digests follow the hub's Slack timezone, set with \`board.mjs slack set --timezone Area/City\`.
- Codex: \`codex login\`, if Codex builds.
- Notifications: open the Hub page on each phone and tap Turn on.
- Other hub settings, such as the pause line and Rules for every board, stay on the old machine.

Manifest fields left out, which the new machine sets itself: ${b.dropped.length ? b.dropped.join(', ') : 'none'}.
`;
}

// A plain page (docs/adr/2026-11-01-1446-a-page-joins-without-a-session.md): the entry has no owner, watch or filter, so no session
// is woken, nothing is watched and the hub never asks it for needs.
async function joinPage() {
  checkLook();
  const port = args.port === undefined ? undefined : Number(args.port);
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) fail('--port takes a port number', 2);
  if (port === HUB_PORT) fail(`--port ${port} is the hub's own port`, 2);
  let cmd;
  if (args.cmd !== undefined) {
    try { cmd = JSON.parse(args.cmd); } catch { cmd = null; }
    if (!Array.isArray(cmd) || !cmd.length || !cmd.every((a) => typeof a === 'string')) fail('--cmd takes a JSON array of strings, such as \'["/abs/node","/abs/server.mjs"]\'', 2);
  }
  const dir = args.dir === undefined ? undefined : path.resolve(args.dir);
  if (dir !== undefined && !cmd && port === undefined && !isFolder(dir)) fail(`--dir ${dir} is not a folder`, 2);
  const { route, title } = named((r) => routeRecord(readManifest().sites, r));
  const result = await withLock(async () => {
    const m = readManifest();
    if (routeRecord(m.closed, route)) fail('That board is closed; use kickflip reopen ' + route, 2);
    if (routeRecord(m.starting, route)) fail(`/${route} is a board that is starting; pick another route`, 2);
    const existing = routeRecord(m.sites, route);
    if (existing?.owner?.session) {
      out({ error: 'owned', route, owner: existing.owner, hint: 'a session owns this route: pick another route, or that session leaves it first' });
      throw new Exit('', 3);
    }
    const now = new Date().toISOString();
    const site = existing ? { ...existing } : { created: now };
    delete site.watch;
    delete site.filter;
    {
      const served = cmd ? { cmd, dir: dir || existing?.dir || process.cwd(), port: port ?? (existing?.cmd ? existing.port : undefined) ?? await freePort(m) }
        : port !== undefined ? { port, ...(dir ? { dir } : {}) } : { dir };
      for (const k of ['cmd', 'dir', 'port', 'cwd', 'env']) delete site[k];
      Object.assign(site, served);
    }
    site.title = title;
    if (args.description && args.description !== site.description) Object.assign(site, { description: args.description, description_source: 'new-board', description_at: now });
    applyLook(site);
    site.updated = now;
    m.sites = { ...m.sites, [route]: site };
    await writeManifest(m);
    return site;
  });
  const serves = result.cmd ? 'cmd' : result.port ? 'port' : 'files';
  const hub = await hubStatus();
  out({
    route, url: siteUrl(route), serves,
    ...(result.port ? { port: result.port } : {}), ...(result.dir ? { dir: result.dir } : {}),
    ...(serves === 'port' ? { answering: await connects(result.port) } : {}),
    hub: hub ? 'running' : 'NOT running: run `kickflip doctor --fix`',
  });
}

const commands = {
  async doctor() {
    if (args['dry-run'] && !args.fix) fail('--dry-run needs --fix', 2);
    const asking = canAsk() && !args.json ? (question) => ask(question, 'stopped at the prompt; the clones not yet answered are kept') : undefined;
    const { exitCode } = await runDoctor({ fix: Boolean(args.fix), dryRun: Boolean(args['dry-run']), json: Boolean(args.json), ask: asking });
    process.exitCode = exitCode;
    if (!args.fix || args['dry-run'] || process.env[BOARD_BY_CALLER]) return;
    const { readInstall } = await import('../shared/hub-settings.mjs');
    if (readInstall() === 'fork') await forkHostBoard();
  },

  async join() {
    if (args._.length) fail(`join takes no route: --name "<name>" gives the title and the route, as in kickflip join --name ${shellQuote(args._[0])}`, 2);
    if (args.title !== undefined) fail('join takes no --title: --name "<name>" gives the title and the route', 2);
    if (!args.session) {
      const page = ['port', 'dir', 'cmd'].some((k) => args[k] !== undefined);
      const watched = ['watch', 'template', 'filter', 'label', 'repo', 'force', 'items', ...(page ? ['hub'] : [])].find((k) => args[k] !== undefined);
      if (watched) fail(`--${watched} needs --session <id> (this session's id)`, 2);
      return page ? joinPage() : joinFolder();
    }
    const { route, title } = named((r) => routeRecord(readManifest().sites, r));
    if (args.template && args.template !== 'board') fail('--template takes "board"', 2);
    checkLook();
    checkHub();
    const result = await withLock(async () => {
      const m = readManifest();
      if (routeRecord(m.closed, route)) fail('That board is closed; use kickflip reopen ' + route, 2);
      const now = new Date().toISOString();
      const existing = routeRecord(m.sites, route);
      if (existing?.owner?.session && existing.owner.session !== args.session && !args.force) {
        out({ error: 'owned', route, owner: existing.owner, hint: 'ask the user, then rerun with --force to take it over' });
        throw new Exit('', 3);
      }
      if (args.hub && args.template !== 'board' && !isBoardSite({ dir: '', cmd: args.cmd ? JSON.parse(args.cmd) : existing?.cmd })) notBoard(route);
      const site = existing ? { ...existing } : {};
      let created = false;
      // A new page given --dir and no server is its folder's files, which the hub serves, with this session as its owner
      // (a New course's page, ../hub/new-course.mjs).
      const files = !existing && args.template !== 'board' && args.dir !== undefined && args.cmd === undefined && args.port === undefined;
      if (files) {
        site.dir = path.resolve(args.dir);
        if (!isFolder(site.dir)) fail(`--dir ${site.dir} is not a folder`, 2);
        site.created = now;
      } else if (!existing) {
        site.dir = path.resolve(args.dir || path.join(HOME, 'sites', route));
        const empty = !fs.existsSync(site.dir) || fs.readdirSync(site.dir).length === 0;
        if (empty && !args.cmd && !args.template) {
          fs.cpSync(path.join(SKILL, 'starter'), site.dir, { recursive: true });
          created = true;
        }
        site.port = args.port ? Number(args.port) : await freePort(m);
        site.cmd = args.cmd ? JSON.parse(args.cmd) : [nodeBin(), path.join(site.dir, 'server.mjs')];
        site.watch = ['data/events.jsonl'];
        site.created = now;
      }
      if (args.dir && existing) site.dir = path.resolve(args.dir);
      if (args.port && existing) site.port = Number(args.port);
      if (args.cmd && existing) site.cmd = JSON.parse(args.cmd);
      if (args.template === 'board') {
        const repo = args.repo ? path.resolve(args.repo) : liveSessions()?.get(args.session)?.cwd || process.cwd();
        site.cmd = await boardFiles(site.dir, { title, items: args.items, repo, ref: site.branch || 'HEAD' });
        created = !existing;
      }
      site.title = title;
      if (args.description && args.description !== site.description) Object.assign(site, { description: args.description, description_source: 'new-board', description_at: new Date().toISOString() });
      if (typeof args.watch === 'string') site.watch = args.watch.split(',').map((s) => s.trim()).filter(Boolean);
      if (args.filter !== undefined) site.filter = args.filter || undefined;
      applyLook(site);
      applyHub(m, route, site);
      const previous = existing?.owner && existing.owner.session !== args.session ? existing.owner : null;
      const started = routeRecord(m.starting, route)?.session === args.session ? routeRecord(m.starting, route) : null;
      const same = existing?.owner?.session === args.session ? existing.owner : null;
      const kept = same || started || previous;
      // An owner record's model, a board's old orchestrator model, is dropped: every board's session runs on Hub
      // settings' Orchestrators (docs/adr/2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md).
      const { model: _, ...owner } = same || { session: args.session, since: now };
      site.owner = {
        ...owner,
        label: args.label || kept?.label || '',
        repo: args.repo ? path.resolve(args.repo) : ((site.github || site.remote) && kept?.repo) || liveSessions()?.get(args.session)?.cwd || kept?.repo || process.cwd(),
      };
      const landing = routeRecord(m.starting, route);
      if (landing) m.starting[route] = { ...landing, joined_at: landing.joined_at || now };
      site.updated = now;
      m.sites = { ...m.sites, [route]: site };
      await writeManifest(m);
      return { route, created, previousOwner: previous, site };
    });
    const hub = await hubStatus();
    // A session that already answered this board's ping has proved its links; a new board or owner tests them.
    let handshake;
    let poll;
    if (args.template === 'board') {
      const h = readJSON(path.join(result.site.dir, 'data', 'handshake.json'));
      handshake = h?.ack && (h.ping || h.hello)?.session === args.session ? 'answered before' : await runHandshake(route);
      poll = hub ? await pollFor(route) : 'not run (the hub is not running)';
    }
    // docs/adr/2026-11-17-2330-an-idle-orchestrator-restarts-fresh-once-its-prompt-cache-lapses.md: a session the hub
    // started fresh reads the board's brief after it joins.
    const fresh = (await sessionsModule()).freshFor(route, args.session);
    out({
      route, url: siteUrl(route), dir: result.site.dir, port: result.site.port, owner: result.site.owner,
      ...(fresh ? { brief: `kickflip board --site ${route} brief` } : {}),
      createdFromStarter: result.created, previousOwner: result.previousOwner,
      log: path.join(LOGS, route + '.log'),
      watcher: watcherCommand(route, args.session, SKILL),
      runWatcher: "as a background Bash task (run_in_background), never with &: a detached copy takes events no one reads; relaunch it once this wake's events and waits are handled",
      hub: hub ? 'running' : 'NOT running: run `kickflip doctor --fix`',
      ...(handshake ? { handshake } : {}),
      ...(poll ? { poll } : {}),
    });
  },

  // docs/adr/2026-11-15-0014-kickflip-is-handoff-page-and-board.md: the skill's entry points, over join and the router.
  async board() {
    // docs/adr/2026-12-05-0040-the-board-cli-is-one-allowed-command.md: --site first makes this the board CLI, the one
    // form every agent calls it by, so one allow rule covers it.
    if (rest[0] === '--site') {
      const { main } = await import('../board/bin/board.mjs');
      process.exitCode = await main(rest);
      return;
    }
    takeName('board');
    if (!args.session) fail("board needs --session <id> (this session's id)", 2);
    if (args.template !== undefined) fail('board takes no --template: it always joins a board', 2);
    const { route } = named();
    const site = routeRecord(readManifest().sites, route);
    if (site && !isBoardSite(site)) fail(`/${route} is a page; kickflip page ${route} rejoins it`, 2);
    args.template = 'board';
    args.watch ??= true;
    // A new board starts on its own cards, as New board does; a rejoin keeps its board.json's items.
    if (!site) args.items ??= 'data/items.json';
    return commands.join();
  },

  async page() {
    takeName('page');
    if (args.template !== undefined) fail('page takes no --template; kickflip board <name> joins a board', 2);
    if (!args.session && !['port', 'dir', 'cmd'].some((k) => args[k] !== undefined)) {
      fail('page needs --port <n> or --dir <folder> for a plain page, or --session <id> for a page this session answers', 2);
    }
    const { route } = named();
    if (isBoardSite(routeRecord(readManifest().sites, route) || {})) fail(`/${route} is a board; kickflip board ${route} joins it`, 2);
    if (args.session) args.watch ??= true;
    return commands.join();
  },

  async handoff() {
    if (args._.length > 1) fail('handoff takes at most one board: kickflip handoff [<route>] --text "<objective>"', 2);
    const [route] = args._;
    let text = String(args.text ?? '');
    if (args.file !== undefined) {
      try { text = fs.readFileSync(args.file, 'utf8'); } catch (e) { fail(`--file ${args.file}: ${e.message}`, 2); }
    }
    if (!text.trim() && !route) {
      const { routingBoards, boardsListing } = await import(path.join(SKILL, 'hub', 'router.mjs'));
      return out(boardsListing(routingBoards(readManifest())) || 'no boards');
    }
    text = text.trim() || fail('handoff needs the objective, as --text "<objective>" or --file <file>', 2);
    const { ASK_REQUESTS } = await import(path.join(SKILL, 'board', 'domain.mjs'));
    if (args.request !== undefined && !ASK_REQUESTS.includes(args.request)) fail(`--request takes ${ASK_REQUESTS.join(', ')}`, 2);
    const intent = args.request === undefined ? {} : { request: args.request };
    const by = String(args.label ?? '').trim() || 'a session';
    if (!route) {
      const r = await fetch(`http://127.0.0.1:${HUB_PORT}/_hub/route`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, handoff: by, ...intent }), signal: AbortSignal.timeout(10_000) }).catch(() => null);
      if (r?.status === 202) return out("handed to the hub's router, which is filing it now on the board it fits; the Hub page's Routed section shows where");
      const { queueRequest } = await import(path.join(SKILL, 'hub', 'router.mjs'));
      await queueRequest({ text, from: { via: 'handoff', by }, ...(args.request === undefined ? {} : { fields: intent }) });
      return out("queued for the hub's router, which files it on the board it fits within 15 seconds; the Hub page's Routed section shows where");
    }
    const { listBoards, appendEvent } = await import(path.join(SKILL, 'hub', 'boards.mjs'));
    const boards = listBoards(readManifest());
    const board = boards.find((b) => b.route === route) || fail(`no board at /${route}; the boards are ${boards.map((b) => b.route).join(', ') || 'none'}`, 2);
    const id = await appendEvent(board, 'ask', { text, ...intent, routed: { reason: `${by} named this board`, via: 'handoff', by, at: new Date().toISOString() } });
    out(`handed to /${route}/#selectedCard=${encodeURIComponent(`ask:${id}`)}`);
  },

  // [Any session reads the boards and files through the hub's MCP endpoint](../docs/adr/2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md)
  async detach() {
    await detachHost();
    out(`detached: new Claude sessions on this host no longer have the kickflip-hub MCP server or the kickflip-tickets skill`);
  },

  async attach() {
    const { claudeBin } = await import(path.join(SKILL, 'hub', 'sessions.mjs'));
    const { HUB_MCP_NAME } = await import(path.join(SKILL, 'hub', 'mcp-hub.mjs'));
    const claude = (...argv) => spawnSync(claudeBin(), argv, { encoding: 'utf8' });
    // None registered yet is the usual refusal here, so the remove's answer is not read.
    claude('mcp', 'remove', '--scope', 'user', HUB_MCP_NAME);
    const url = `http://127.0.0.1:${HUB_PORT}/_hub/mcp`;
    const added = claude('mcp', 'add', '--scope', 'user', '--transport', 'http', HUB_MCP_NAME, url);
    if (added.status !== 0) fail(`claude mcp add refused: ${(added.stderr || added.stdout || added.error?.message || '').trim()}`);
    // The kickflip-tickets skill, linked through the kickflip skill's link as kickflip-hooks is, so it follows the clone.
    const skills = path.join(os.homedir(), '.claude', 'skills');
    const link = path.join(skills, 'kickflip-tickets');
    const target = path.join(skills, 'kickflip', 'tickets', 'kickflip-tickets');
    const existing = fs.lstatSync(link, { throwIfNoEntry: false });
    if (existing && !(existing.isSymbolicLink() && fs.readlinkSync(link) === target)) fail(`refusing to replace ${link}: move it aside, then run kickflip attach again`);
    if (!existing) { fs.mkdirSync(skills, { recursive: true }); fs.symlinkSync(target, link, 'dir'); }
    out(`attached: every new Claude session on this host has the ${HUB_MCP_NAME} MCP server (${url}), which reads the boards, files new tasks through the hub's router and follows Linear tickets and GitHub issues, and the kickflip-tickets skill`);
  },

  // [Any session subscribes to a Linear project or ticket](../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
  async tickets() {
    const [sub, what] = args._;
    const session = String(args.session ?? process.env.CLAUDE_CODE_SESSION_ID ?? '');
    if (!session) fail('tickets needs the Claude session: run it from a Claude session, or pass --session <id>', 2);
    const target = () => {
      if (!what) fail(`tickets ${sub} takes a Linear ticket (ENG-12) or a team's project (ENG/<project name>), or a GitHub repo (owner/repo) or issue (owner/repo#12)`, 2);
      const slash = what.indexOf('/');
      if (slash < 0 || what.includes('#')) return { ticket: what };
      return /^[A-Z][A-Z0-9]*$/.test(what.slice(0, slash)) ? { team: what.slice(0, slash), project: what.slice(slash + 1) } : { repo: what };
    };
    // A ticket tool on the hub's MCP endpoint, which keeps the record. → its words
    const tool = async (name, input) => {
      const r = await fetch(`http://127.0.0.1:${HUB_PORT}/_hub/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { session, ...input } } }), signal: AbortSignal.timeout(30_000) })
        .catch((e) => fail(`the hub is not running: ${e.message}`));
      const answer = await r.json().catch(() => null);
      if (!answer?.result) fail(answer?.error?.message || `the hub answered ${r.status}`);
      if (answer.result.isError) fail(answer.result.content[0].text);
      return answer.result.content[0].text;
    };
    const { NOT_THE_OWNER, readNews, newsLine, subscriptionsOf, waitNews } = await import(path.join(SKILL, 'tickets', 'subscriptions.mjs'));
    const told = (news) => out([NOT_THE_OWNER, ...news.map((e) => newsLine(e, { words: true }))].join('\n'));
    if (sub === 'subscribe') return out(await tool('tickets_subscribe', target()));
    if (sub === 'unsubscribe') return out(await tool('tickets_unsubscribe', target()));
    if (sub === 'list') return out(await tool('tickets_list', {}));
    if (sub === 'show') return out(await tool('tickets_show', { ticket: target().ticket ?? fail('show takes one ticket, such as ENG-12 or owner/repo#12', 2) }));
    if (sub === 'comment') {
      const text = args.file !== undefined ? fs.readFileSync(args.file, 'utf8') : String(args.text ?? '');
      return out(await tool('ticket_comment', { ticket: target().ticket ?? fail('comment takes one ticket, such as ENG-12 or owner/repo#12', 2), text, ...(args.answers ? { answers: String(args.answers) } : {}) }));
    }
    if (sub === 'read') {
      const news = readNews(session);
      return news.length ? told(news) : out('nothing new');
    }
    if (sub === 'wait') {
      // Run in the background: it exits with the news, once there is some, or when the shell that started it, or that
      // shell's parent, the session, is gone (hub/live.mjs sessionGoneWhy, by its processes alone).
      const { parentOf, sessionGoneWhy } = await import(path.join(SKILL, 'hub', 'live.mjs'));
      const start = [process.ppid, parentOf(process.ppid)];
      const news = await waitNews(session, { pause: () => new Promise((resolve) => setTimeout(resolve, 2000)), gone: () => sessionGoneWhy(session, start, { live: () => null }) !== null });
      if (news.length) return told(news);
      if (!subscriptionsOf(session).length) return out('you follow nothing: subscribe first');
      return;
    }
    fail('tickets takes subscribe, unsubscribe, list, comment, show, read or wait', 2);
  },

  async handshake() {
    const route = args._[0];
    if (!route) fail('handshake needs a route', 2);
    out(await runHandshake(route));
  },

  async leave() {
    const route = args._[0];
    if (!route) fail('leave needs a route', 2);
    await withLock(async () => {
      const m = readManifest();
      const s = routeRecord(m.sites, route);
      if (!s) fail('no site at /' + route);
      if (s.owner?.session && !args.session && !args.force) fail('a session owns /' + route + '; leave needs --session <id>, or --force', 2);
      if (s.owner?.session && s.owner.session !== args.session && !args.force) {
        out({ error: 'owned', route, owner: s.owner }); throw new Exit('', 3);
      }
      delete m.sites[route];
      await writeManifest(m);
      out({ left: route, filesKept: s.dir });
    });
  },

  async start() {
    const route = args._[0];
    if (!validRoute(route)) fail('start needs a route: lowercase letters, digits and dashes', 2);
    const r = await startRecorded(route, { repo: args.repo, prompt: args.prompt });
    out({ route: r.route, session: r.session, confirmed: r.confirmed, repo: r.repo, argv: r.argv, output: r.output });
  },

  async resume() {
    const route = args._[0];
    if (!route) fail('resume needs a route', 2);
    const { resumeSession } = await sessionsModule();
    out(await sessionCall(() => resumeSession(route, { manifest: readManifest() })));
  },

  async close() {
    const { closeBoard } = await import('../hub/close-board.mjs');
    try { out(await closeBoard(args._[0], args.name)); }
    catch (e) { fail(e.message, e.status ? 2 : 1); }
  },

  async reopen() {
    const { reopenBoard } = await import('../hub/close-board.mjs');
    try { out(await sessionCall(() => reopenBoard(args._[0]))); }
    catch (e) { if (e.status) fail(e.message, 2); throw e; }
  },

  async rename() {
    const [route, to] = args._;
    if (!route || !to) fail('rename needs a board\'s route and its new one: kickflip rename <old> <new> [--title "<title>"]', 2);
    if (!(await hubStatus())) fail('the hub is not running, and it stops and starts the board\'s server; start it, then run kickflip rename again');
    const r = await fetch(`http://127.0.0.1:${HUB_PORT}/_hub/rename-board`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route, to, title: args.title }), signal: AbortSignal.timeout(5 * 60_000) });
    const body = await r.json();
    if (!r.ok) fail(body.error, r.status < 500 ? 2 : 1);
    out(body);
  },

  async export() {
    const route = args._[0];
    if (!validRoute(route)) fail('export needs a route: lowercase letters, digits and dashes', 2);
    const file = path.resolve(args.out || `kickflip-${route}.tgz`);
    if (fs.existsSync(file)) fail(`${file} already exists; pass another --out`, 2);
    const site = routeRecord(readManifest().sites, route) || fail('no site at /' + route);
    if (!isBoardSite(site)) fail(`/${route} is not a board; export moves a board`, 2);
    const dir = fs.realpathSync(site.dir);
    const { itemSources, openBoardBuilders } = await import('../board/store.mjs');
    const outside = (await itemSources(dir)).find((s) => path.relative(dir, s.file).startsWith('..'));
    if (outside) fail(`/${route}'s tasks live outside its folder (${outside.file}); export moves only a board whose board.json items is a file in its folder`);
    const builders = await openBoardBuilders(dir);
    if (builders.length) fail(`a builder is open on /${route}: ${builders.map((b) => `${b.key} (${b.label})`).join(', ')}; export once it is done`);
    const { read: readSettingsFile } = await import('../shared/hub-settings.mjs');
    const entry = pick(site, EXPORT_KEYS);
    const bundle = {
      kickflip_export: 1, route, exported_at: new Date().toISOString(), from: os.hostname(),
      entry, owner: pick(site.owner || {}, ['label']), settings: pick(readSettingsFile(), EXPORT_SETTINGS),
      dropped: Object.keys(site).filter((k) => !EXPORT_KEYS.includes(k)),
    };
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'kickflip-export-'));
    try {
      const root = path.join(stage, BUNDLE);
      const data = path.join(dir, 'data');
      fs.cpSync(dir, path.join(root, 'site'), { recursive: true, filter: (src) => !(path.dirname(src) === data && SESSION_FILE.test(path.basename(src))) });
      fs.writeFileSync(path.join(root, 'export.json'), JSON.stringify(bundle, null, 2) + '\n');
      fs.writeFileSync(path.join(root, 'README.md'), exportReadme(bundle, path.basename(file)));
      tar(['-czf', file, '-C', stage, BUNDLE]);
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
    out({ route, file, entry: Object.keys(entry), dropped: bundle.dropped, settings: Object.keys(bundle.settings) });
  },

  async import() {
    if (!args._[0]) fail('import needs the file kickflip export wrote', 2);
    const file = path.resolve(args._[0]);
    if (!fs.existsSync(file)) fail(`no file at ${file}`, 2);
    fs.mkdirSync(HOME, { recursive: true });
    const stage = fs.mkdtempSync(path.join(HOME, '.import-'));
    try {
      tar(['-xzf', file, '-C', stage]);
      const bundle = readJSON(path.join(stage, BUNDLE, 'export.json'));
      if (bundle?.kickflip_export !== 1 || !validRoute(bundle.route) || !isFolder(path.join(stage, BUNDLE, 'site'))) fail(`${file} is not a kickflip export`, 2);
      const { route } = bundle;
      const dir = path.join(HOME, 'sites', route);
      const site = await withLock(async () => {
        const m = readManifest();
        if (routeRecord(m.sites, route) || routeRecord(m.closed, route) || routeRecord(m.starting, route)) fail(`/${route} already exists on this host; import never replaces a board`);
        if (fs.existsSync(dir)) fail(`${dir} already exists; import never replaces a board's folder`);
        const entry = pick(bundle.entry || {}, EXPORT_KEYS);
        if (entry.hub && Object.values(m.sites).some((s) => s?.hub)) delete entry.hub;
        const imported = { ...entry, dir, port: await freePort(m), cmd: [nodeBin(), path.join(SKILL, 'board', 'server.mjs'), dir], updated: new Date().toISOString() };
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        fs.renameSync(path.join(stage, BUNDLE, 'site'), dir);
        m.sites = { ...m.sites, [route]: imported };
        await writeManifest(m);
        return imported;
      });
      const settings = pick(bundle.settings || {}, EXPORT_SETTINGS);
      if (Object.keys(settings).length) {
        const { update } = await import('../shared/hub-settings.mjs');
        await update((file) => ({ ...file, ...settings }));
      }
      const { label } = bundle.owner || {};
      out({
        route, dir, port: site.port, settings: Object.keys(settings), hub: site.hub === true,
        join: `kickflip board ${shellQuote(joinName(route, site.title))} --session <this session's id>${label ? ` --label ${shellQuote(label)}` : ''} --force`,
      });
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  },

  async sessions() {
    const { sessionOf } = await sessionsModule();
    const { listBoards } = await import(path.join(SKILL, 'hub', 'boards.mjs'));
    const m = readManifest();
    const live = liveSessions();
    const routes = [...listBoards(m).map((b) => b.route), ...Object.keys(m.starting || {}).filter((r) => !routeRecord(m.sites, r))];
    const rows = routes.map((route) => {
      const rec = sessionOf(m, route);
      const l = rec && live?.get(rec.session);
      // live is 'unknown' when ps gave no answer.
      const state = !rec ? null : !live ? 'unknown' : l ? (l.kind === 'bg' ? 'background' : 'terminal') : null;
      return { route, session: rec?.session || null, live: state, repo: rec?.repo || null, starting: !routeRecord(m.sites, route) };
    });
    if (args.json) return out(rows);
    if (!rows.length) return out('no boards');
    for (const r of rows) out(`/${r.route}  ${r.session || 'no session'}  ${r.live === 'unknown' ? 'live unknown (ps gave no answer)' : r.live ? `live (${r.live})` : 'not live'}  ${r.repo || 'no folder'}${r.starting ? '  (starting: not joined yet)' : ''}`);
  },

  async hub() {
    await openHub(args.repo);
  },

  async set() {
    const route = args._[0];
    if (!route) fail('set needs a route', 2);
    if (args.icon === undefined && args.color === undefined && !args.hub && !args['no-hub']) fail('set needs --icon, --color, --hub or --no-hub', 2);
    checkLook();
    checkHub();
    await withLock(async () => {
      const m = readManifest();
      const site = routeRecord(m.sites, route) || fail('no site at /' + route);
      applyLook(site);
      applyHub(m, route, site);
      site.updated = new Date().toISOString();
      await writeManifest(m);
      out({ route, icon: site.icon ?? null, color: site.color ?? null, hub: site.hub === true });
    });
  },

  async restart() {
    const route = args._[0];
    if (!route) return restartHub('the hub did not restart', 'kickflip restart');
    await withLock(async () => {
      const m = readManifest();
      if (!routeRecord(m.sites, route)) fail('no site at /' + route);
      m.sites[route].restart_at = Date.now();
      await writeManifest(m);
    });
    out(`restarting /${route}; the hub picks it up within 2 seconds`);
  },

  async url() {
    const route = args._[0];
    if (route && !routeRecord(readManifest().sites, route)) fail('no site at /' + route, 2);
    try { out(hubUrl(route, { port: HUB_PORT })); } catch (e) { fail(e.message); }
  },

  async tailnet() {
    const [word = 'status', ...extra] = args._;
    if (extra.length || !['on', 'off', 'status'].includes(word)) fail('tailnet takes on, off or status', 2);
    try {
      if (word === 'on') out(await turnOn({ port: HUB_PORT }));
      else if (word === 'off') out(await turnOff({ port: HUB_PORT }));
      else out(tailnetStatus({ port: HUB_PORT }));
    } catch (e) { fail(e.message); }
  },

  // docs/adr/2026-11-19-0130-a-device-signs-in-with-a-60-second-pin-and-three-misses-block-it.md
  // docs/adr/2026-11-19-0630-the-pin-page-signs-in-at-the-eighth-digit-and-devices-holds-sign-in-a-device.md
  // The address, then the PIN line. In a terminal the PIN and its countdown redraw in place, a new PIN replacing one
  // that expired or was voided; piped, each PIN prints on a line of its own. Once a device signs in with the PIN, its
  // line reads who and the command exits; Ctrl-C voids it. It reads the PIN's state once a second, or every
  // KICKFLIP_LINK_TICK_MS, which a test sets to 0 (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).
  async link() {
    const LINK_TICK_MS = Number(process.env.KICKFLIP_LINK_TICK_MS ?? 1000);
    out(siteUrl(''));
    const tty = process.stdout.isTTY;
    const spaced = (pin) => `${pin.slice(0, 4)} ${pin.slice(4)}`;
    const line = (text) => (tty ? process.stdout.write(`\r\x1b[2K${text}`) : out(text));
    const end = (text) => { line(text); if (tty) process.stdout.write('\n'); process.exit(0); };
    let live = null;
    const stop = async () => {
      if (!live) process.exit(0);
      await voidPin(live.pin);
      end(`PIN: ${spaced(live.pin)} (voided)`);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    for (;;) {
      live = await makePin();
      for (let state = pinState(live.pin), first = true; state.live; state = pinState(live.pin), first = false) {
        if (tty || first) line(`PIN: ${spaced(live.pin)} (expires in ${Math.ceil((live.until - Date.now()) / 1000)} s)`);
        await new Promise((resolve) => setTimeout(resolve, Math.min(LINK_TICK_MS, Math.max(0, live.until - Date.now()))));
      }
      const state = pinState(live.pin);
      if (state.used) end(`PIN: ${spaced(live.pin)} (used by ${state.used})`);
    }
  },

  async devices() {
    const devices = devicesOf();
    if (!devices.length) { out('No device is signed in. Sign one in with kickflip link.'); return; }
    for (const d of devices) out(`${d.name}  ${d.ip}  signed in ${ageOf(Date.now() - Date.parse(d.at))} · seen ${ageOf(Date.now() - Date.parse(d.seen))}`);
  },

  async unlink() {
    const devices = devicesOf();
    if (!devices.length) { out('No device is signed in.'); return; }
    const rows = devices.map((d) => ({ id: d.id, name: d.name, line: `${d.name}\t${d.ip}\tsigned in ${ageOf(Date.now() - Date.parse(d.at))} · seen ${ageOf(Date.now() - Date.parse(d.seen))}` }));
    const row = pickRow(rows, args._[0], (r) => [r.name, r.id], { prompt: 'unlink', header: 'enter removes the device · esc cancels' });
    if (!row) { out('Nothing removed.'); return; }
    await removeDevice(row.id);
    out(`Removed ${row.name}.`);
  },

  async unblock() {
    const blocked = blockedClients();
    if (!blocked.length) { out('No device is blocked.'); return; }
    const rows = blocked.map((b) => ({ id: b.key, name: b.name || b.ip, ip: b.ip, line: `${b.name || b.ip}\t${b.ip}\tlast attempt ${ageOf(Date.now() - b.at)}` }));
    const row = pickRow(rows, args._[0], (r) => [r.name, r.ip, r.id], { prompt: 'unblock', header: 'enter unblocks · esc cancels' });
    if (!row) { out('Nothing unblocked.'); return; }
    await unblock(row.id);
    out(`Unblocked ${row.name}${row.name === row.ip ? '' : ` (${row.ip})`}.`);
  },

  async 'sign-out'() {
    const n = await signOutEverywhere();
    out(`Signed out ${n === 1 ? '1 device' : `${n} devices`}. Each needs a new PIN from kickflip link.`);
  },

  async logs() {
    const route = args._[0];
    const file = path.join(LOGS, route + '.log');
    if (!fs.existsSync(file)) fail('no log yet for /' + route);
    const n = Number(args.lines || 40);
    out(fs.readFileSync(file, 'utf8').split('\n').slice(-n - 1).join('\n'));
  },

  async init() {
    if (args.fork && args.base) fail('init takes --fork or --base, not both', 2);
    if (args.fork && args['dry-run']) fail('init --fork takes no --dry-run', 2);
    const { readInstall, setInstall } = await import('../shared/hub-settings.mjs');
    const choice = await chooseInstall({
      fork: args.fork, base: args.base, recorded: readInstall(), dryRun: args['dry-run'], login: args.fork || args.base || readInstall() || args['dry-run'] ? null : ghLogin(),
      ask: canAsk() ? (question) => ask(question) : undefined, log: out,
    });
    if (choice === 'fork') {
      try { await initFork({ prefix: installPrefix(), node: nodeBin(), ask: canAsk() ? askReopen : undefined, record: () => setInstall('fork'), log: out }); } catch (e) { fail(e.message); }
      return;
    }
    if (choice === 'base' && !args['dry-run']) {
      if (readInstall() === 'fork') {
        try { switchToBase({ node: nodeBin(), log: out }); } catch (e) { fail(e.message); }
        return;
      }
      setInstall('base');
    }
    args.fix = true;
    return commands.doctor();
  },

  async update() {
    if (fs.existsSync(path.join(SKILL, '.git'))) fail(`${SKILL} is a clone; update it with git pull`, 2);
    const installedVersion = () => JSON.parse(fs.readFileSync(path.join(SKILL, 'package.json'), 'utf8')).version;
    const before = installedVersion();
    const layout = ['lib', 'node_modules', '@lovek4d', 'kickflip'];
    const folders = SKILL.split(path.sep);
    if (layout.some((name, i) => folders.at(i - layout.length) !== name)) fail(`${SKILL} is not under <prefix>/${layout.join('/')}, so the npm prefix that owns it is unknown`);
    const prefix = path.resolve(SKILL, ...layout.map(() => '..'));
    // Each run writes its line in the hub's audit; the hub's pull names its log in KICKFLIP_UPDATE_LOG.
    const audited = (outcome, to, error) => auditUpdate({ from: before, to, outcome, error, log: process.env.KICKFLIP_UPDATE_LOG ?? null });
    const result = spawnSync('npm', ['i', '-g', '--prefix', prefix, '@lovek4d/kickflip@latest'], { stdio: 'inherit' });
    if (result.status !== 0) {
      const error = `npm update failed${result.error ? ': ' + result.error.message : ''}`;
      audited('failed', null, error);
      fail(error);
    }
    const after = installedVersion();
    if (after === before) { audited('left the old version', after); return out('no new version available'); }
    audited('installed', after);
    out(`${before} > ${after}`);
    if (args['no-restart']) return;
    restartHub('update finished but the hub did not restart', 'kickflip update finished');
  },

  async uninstall() {
    const { readInstall } = await import('../shared/hub-settings.mjs');
    await detachHost();
    if (uninstallStatusLine()) out(`removed ${path.join(os.homedir(), '.claude', 'statusline.sh')}`);
    const service = hubService();
    service.remove();
    caffeinate({ log: out }).end();
    // Off leaves the tailnet alone; on unserves / and the try ports (../shared/tailnet.mjs unserveAll).
    const unmapped = tailnetOn() ? await unserveAll() : '';
    out(`hub stopped and removed from ${service.manager ?? 'the host'}${unmapped ? `; ${unmapped}` : ''}. The manifest and sites are kept in ${HOME}`);
    if (readInstall() === 'fork') try { dropForkLink({ log: out }); } catch (e) { fail(e.message); }
  },

  async push() {
    const { deliver, pushKindError, pushLog, pushLogLines } = await import(path.join(SKILL, 'hub', 'push.mjs'));
    if (args._[0] === 'log') {
      const log = pushLog();
      if (args.json) return out(log);
      return out(log.length ? pushLogLines(log).join('\n') : 'no pushes logged yet');
    }
    const refused = pushKindError(args.kind);
    if (refused) fail(refused, 2);
    if (!args.title) fail('push needs --title', 2);
    if (args.url && !args.url.startsWith('/')) fail('--url is a path on the hub, such as /<route>/page.html', 2);
    const { sendWords, holdLine } = await import(path.join(SKILL, 'hub', 'schedule.mjs'));
    if (args.now && args.urgent) fail('pass one of --now or --urgent', 2);
    const r = await deliver({ title: args.title, body: args.body || '', url: args.url || '/', tag: args.tag }, { kind: args.kind, urgent: !!args.urgent, immediate: !!args.now });
    if (r.noDevice) fail('no device has turned on notifications; open Hub → Notifications (/_hub/#notifications) in the Home Screen app and tap Turn on', 3);
    if (r.dropped) return out('dropped (notifications are off on the Hub page)');
    if (r.queued) {
      const { count, replaced, nextFlushAt, hold, sendFailed } = r.queued;
      const why = !args.now ? '' : hold ? `${holdLine(hold)}; ` : sendFailed ? 'no device took it now; ' : '';
      out(`queued (${why}${count} in queue${replaced ? '; replaced the queued push with this tag' : ''}); next send ${sendWords(nextFlushAt)}${nextFlushAt instanceof Date ? ` (${nextFlushAt.toISOString()})` : ''}`);
      if (!(await hubStatus())) out('warning: the hub is not running, so the queue goes out only once it runs');
      return;
    }
    out(r.sent);
    if (!r.sent.some((x) => x.status >= 200 && x.status < 300)) fail('every push was refused', 1);
    out(args.urgent ? 'sent (urgent)' : 'sent');
  },

  async remind() {
    const { addReminder } = await import(path.join(SKILL, 'hub', 'reminders.mjs'));
    const r = await addReminder({ at: args.at, text: args.text });
    if (r.error) fail(r.error, 2);
    out(`reminder ${r.reminder.id} at ${r.reminder.at}: ${r.reminder.text}`);
    if (!(await hubStatus())) out('warning: the hub is not running, so it goes out only once the hub runs');
  },

  async quiet() {
    const { readSettings } = await import(path.join(SKILL, 'hub', 'push.mjs'));
    const { hold } = await import(path.join(SKILL, 'hub', 'schedule.mjs'));
    const s = readSettings();
    const h = hold(new Date(), s);
    out({ quiet: s.quiet, held: h !== null, held_until: h ? (h.until instanceof Date ? h.until.toISOString() : h.until) : null, held_why: h?.why ?? null, notifications: s.notifications });
  },

  async notifications() {
    const { setNotifications, readSettings } = await import(path.join(SKILL, 'hub', 'push.mjs'));
    const [what, value] = args._;
    const onOff = (v, name) => (v === 'on' ? true : v === 'off' ? false : fail(`${name} takes on or off`, 2));
    const change = what === undefined ? null
      : what === 'on' || what === 'off' ? { on: what === 'on' }
      : what === 'weekends' ? { weekends_off: onOff(value, 'weekends') }
      : what === 'snooze' ? { snooze: value || fail('snooze takes a length: <n>m, <n>h, <n>d, <n>w, tonight, morning, monday, forever or a date and time', 2) }
      : what === 'unsnooze' ? { snooze: 'off' }
      : fail('notifications takes on, off, snooze <length>, unsnooze, or weekends on|off', 2);
    if (!change) return out(readSettings().notifications);
    let r;
    try { r = await setNotifications(change); } catch (e) { if (e.status === 400) fail(e.message, 2); throw e; }
    out(r.dropped ? { ...r.notifications, dropped: r.dropped } : r.notifications);
  },

  async 'codex-share'() {
    const bad = 'codex-share takes auto, always, or off';
    if (rest.length > 1 || (rest.length && args._.length !== 1)) fail(bad, 2);
    const { readCodexShare, setCodexShare } = await import(path.join(SKILL, 'shared', 'hub-settings.mjs'));
    if (!rest.length) return out(readCodexShare());
    try { out(await setCodexShare(rest[0])); } catch (e) { if (e.status === 400) fail(e.message, 2); if (e.status === 409) fail(e.message); throw e; }
  },

  async 'usage-gate'() {
    const { readUsageGate, setPauseAt, setKeepGoing } = await import('../shared/usage-gate.mjs');
    try {
      if (rest.length) {
        if (rest[0] === 'pause-at' && rest.length === 2) await setPauseAt(rest[1]);
        else if (rest[0] === 'keep-going' && rest.length === 1) await setKeepGoing('on');
        else if (rest[0] === 'stop' && rest.length === 1) await setKeepGoing('off');
        else fail('usage-gate takes pause-at <50..100>, keep-going, or stop', 2);
      }
      out(readUsageGate());
    } catch (e) { if (e.status) fail(e.message, e.status === 400 ? 2 : 1); throw e; }
  },

  async audit() {
    if (rest.length) fail('audit takes no arguments', 2);
    const { readAudit, auditLines, hubAudit } = await import('../shared/audit.mjs');
    out(auditLines(readAudit(hubAudit())).join('\n'));
  },

  async migrations() {
    if (rest.length) fail('migrations takes no arguments', 2);
    const { migrationsLeft } = await import('../board/migrations.mjs');
    out((await migrationsLeft()).map(({ id, scope, left }) => `${id} (${scope}): ${left.length ? `not yet on ${left.map((r) => (scope === 'hub' ? 'the hub' : `/${r}`)).join(', ')}` : 'every ledger lists it'}`).join('\n'));
  },

  async feedback() {
    if (args._.length) fail('feedback takes --type and --title, no arguments', 2);
    if (args.type !== undefined && !FEEDBACK_TYPES.includes(args.type)) fail(`--type takes one of: ${FEEDBACK_TYPES.join(', ')}`, 2);
    const versions = versionsLine(JSON.parse(fs.readFileSync(path.join(SKILL, 'package.json'), 'utf8')).version);
    const url = feedbackUrl({ type: args.type, title: args.title, versions });
    out(`Versions filled in: ${versions}`);
    const opening = process.platform === 'darwin' && !args.print;
    if (opening) out('Opening GitHub…');
    out(url);
    if (opening) spawnSync('open', [url], { stdio: 'ignore' });
  },

  async 'poll-now'() {
    let r;
    try {
      r = await fetch(`http://127.0.0.1:${HUB_PORT}/_hub/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ flush: !args['keep-queue'] }), signal: AbortSignal.timeout(10 * 60_000) });
    } catch (e) { fail('the hub is not running: ' + e.message); }
    if (!r.ok) fail(`the hub answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    out(await r.json());
  },
};

// The setup and config commands, the ones help lists; the rest are for scripts and the hub.
const LISTED = new Set(['init', 'doctor', 'update', 'uninstall', 'tailnet', 'feedback', 'board', 'page', 'join', 'handoff', 'attach', 'detach', 'tickets']);
if (!commands[cmd]) {
  const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
  const header = lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, ''));
  // A block runs from its "  kickflip <cmd>" line to the next one, its indented paragraphs included; of the
  // unindented lines only the first, naming kickflip, shows.
  let shown = true;
  const help = header.filter((l) => {
    const name = l.match(/^ {2}kickflip (\S+)/)?.[1];
    if (name) shown = LISTED.has(name);
    else if (!l.startsWith(' ')) shown = l.startsWith('kickflip:');
    return shown;
  });
  help.push('kickflip board --site <route> --help lists the board commands, which agents and scripts call; docs/reference.md has the rest.');
  out(help.join('\n'));
  process.exit(!cmd || cmd === '--help' || cmd === '-h' ? 0 : 2);
}
try {
  await commands[cmd]();
} catch (e) {
  if (!(e instanceof Exit)) throw e;
  if (e.message) console.error('kickflip: ' + e.message);
  process.exit(e.code);
}
