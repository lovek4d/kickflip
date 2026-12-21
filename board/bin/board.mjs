#!/usr/bin/env node
// The board CLI: argv into a call of commands.mjs runCommand, its lines printed, and --help from USAGE.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BoardError } from '../checks.mjs';
import { BOOLEAN, UsageError, commandOf, runCommand } from '../commands.mjs';
import { help, linesOf, usageBlocks } from './help.mjs';
import { actorFromEnv, asActor } from '../actor.mjs';
import { PR_USAGE } from './pr-usage.mjs';
import { ITEM_USAGE } from './item-usage.mjs';
import { BUILD_USAGE } from './build-usage.mjs';

export { ITEM_SET_FLAGS, ITEM_SET_SAYS } from '../commands.mjs';
export { intoParts } from '../command-flags.mjs';

const USAGE = `usage: kickflip board --site <route> <command> ...

Writes a kickflip board's data files. --site <route> picks ~/.claude/kickflip/sites/<route>, and its
board.json says where the board's item files live. Without --site, they come from ~/.claude/waves.
Paths resolve under $HOME, so HOME=<dir> points every command at a copy.
A --file argument of - reads stdin.
A new task is keyed T-<n> with no ticket until it goes ready, or until item add or item set --new-ticket makes one or
--ticket links one, in the board's source (GitHub, Linear through Hub's Linear key, or none); a source that can't
make one fails the command. A ticket moves one way, and only one assigned to the owner or made by kickflip: a build's
start → In Progress, --pr, --pushed or a verified build → In Review, the owner's Done → Done. One that can't move prints
"ticket <id>: …" and the change stands. docs/reference.md's Tickets has the rest.

Your words name a PR, issue or Linear ticket only through --ref '<json>', repeated: thread, reply, item notes, item set
--text, item add (--text, --notes, --notes-from, --ask), item split (one set for all its slices' notes), slack task,
item triage (--text, --summary), item reopen, item review, builder resume and question add (and the --questions file of thread and reply) take one for each PR, issue or ticket the words name, {"type":"pr"|"issue"|"linear","project":
"owner/repo"|"ENG","id":12}, with {ref1}, {ref2} … in the words where each goes, in --ref order. The words are refused
with a placeholder no --ref backs, a --ref no placeholder places, or a PR or issue written bare (#12, repo#12,
owner/repo#12) outside fenced code and URLs; the refusal names the --ref to pass. Task keys (T-12) and Linear ids stay
as written. A thread line keeps its refs; notes, replies to an event and questions get each one written out.

Topic: the orchestrator works on one task at a time, its topic, the only one that reads thinking…. Any of your
commands on a task takes it; your answer there releases it in the same write: a thread line or reply (unless --keep), an
item brief, a question, a builder answer, or item set, item reopen or item review with --text; notes alone don't. Until then a
command that would take another task is refused, and your turn's end is held once: "checking T-N first, back after" is
answer enough. With --keep the line answers and you still hold the topic, and commands on other tasks don't take them.

  inbox read [<file>/<id>]   prints the owner's unread words, on that task or on every task, each with its sent time,
      age, plain line and event line, and stamps each picked up; with a task it takes that task as your topic, so it
      reads thinking… until your line on it (Topic, above): the watcher and the
      PostToolUse hook only signal them ("new reply on <task>: inbox read <key>")
  reply <eventId> (--text <md> | --file <path>)   data/replies/<eventId>.md, markdown the board draws. A reply to an
      ask answers the task it became, as reply <file>/<id> does, and resolves that task's answered questions, noting
      "Acted on: replied". A reply to overnight-triage ends that triage
    [--title <t>]   retitles the discussing task the ask became
    [--note "<question id>: <answer>"]…   a reply to the owner's answers goes under their submission, ending its
      answer wait; each --note quotes that question's note above its answer, after the reply's text. The first reply
      under a submission needs one for every note in it, and then --text and --file may be left out
    [--allow-ref <ref>]…   a reply that posts to a Slack thread draws only on its task: it is refused when it names a
      PR or ticket (#n, owner/repo#n, a Linear id or either's URL) that isn't the task's ticket or PR, or named in its
      ask or thread. Each --allow-ref '<ref>' keeps one such ref; no flag lets a task key through
  reply <eventId> --no-reply   marks a Slack message on a task handled with no words back (a thanks, or one naming no
      kickflip once acted on) on its card, ending its slack wait as a reply would and posting nothing. A reply that
      would post to Slack or Linear is refused for a message naming no kickflip (Linear with Mirror Linear issues on
      excepted)
    [--questions <json>]   the questions to ask with the message (thread takes it too), in question add's shape:
      checked first, then the message is posted and the questions asked after it, so the thread reads message then
      questions. Refused beside --implement or --close
  reply <file>/<id> (--text <md> | --file <path>) [--title <t>]   answers the discussing task an ask became: the
      answer goes in its thread and the task stays in its Todo conversation, --title as its title. Refuses a task sorted
      another way or that isn't one an ask became; a New task is refused until item triage sorts it. A reply goes
      where the message it answers came from, so while a Slack message on the task is unanswered, reply <file>/<id>
      is refused and lists each unanswered message's id and source: answer one with reply <eventId> reply, item set
      --phase, --title, --ticket and --new-ticket, and item relate-ask refuse an ask (or the task it became) the
      owner edited after its Working-on-it mark, or edited and never handed over: they print the new text and move
      the mark to now, so a rerun goes through
    [--close]   for a reply that leaves only the owner's Done: marks the task waiting to be closed, so its Done goes
      orange and it reads Action needed until the owner taps Done or writes in its thread (thread <task> --close does
      the same)
    [--implement]   for a reply that ends at "tap Start": marks the task ready to implement, so its Start goes
      orange and it reads Action needed until the owner taps Start or writes in its thread. The mark lasts while
      the task keeps its phase and lane. Text asking the owner to tap Start is refused without --implement, and
      text asking them to tap Done without --close
  thread <file>/<id> --text <t> [--link <url>]   one line in the item's thread
    [--implement | --close]   marks the task waiting on the owner's Start or Done, as reply --implement or --close
      does, for any ticket; --implement is refused on a task already staged, ready or past Todo. The tap words need
      their flag, as for reply
    [--script <file>]   offers the file's shell script on the task for the owner to run: a card with the whole script,
      "Runs on <host> as <user>", and Run (held) and Decline; --text says what it does and why you couldn't. The task
      reads Action needed and pushes until the owner runs or declines it; a newer offer replaces it. The board server
      runs it in the board's repo folder, 10 minutes at most, and a script-result event brings back its exit code and
      output tail
    [--who <name> --via github|slack|linear]   brings in a comment written there, in its author's name. Only a
      comment brought in takes --who: the owner's words go quoted in your own line, never in their name. Each line
      records who ran the command as its actor: the agent the board launched, or the orchestrator
    ask:<eventId> in place of <file>/<id> writes in that ask's thread
    A Claude thread line, or a reply to an ask or item-message, rewrites the body of the thread's
    queued push (tag ask-<eventId> or item-<file>/<id>) to the message's first line, keeping
    "· and N replies", and prints the new body. It never pushes: the thread's unread mark carries it
  visual add <file>/<id> --file <page.html> --title <t>
      an .html page that draws its answer (a written answer goes in the thread as a message): it must read to its end at
      390px and 1280px in headless Chrome (it scrolls, opens no modal dialog, runs no wider than the screen and throws
      nothing), else it is refused naming each fault; copied to public/visuals/<id>/<slug>.html (a new name each time),
      linked by a visual line in the item's thread; prints the page's link. artifact add, its old name, is the same command
  answer post <file>/<id> --file <answer.md> [--ref '<json>' …]   a research or reviewer agent's written answer on the
      task it runs on: one message in the thread under the agent's name, whole at any length
  reviewer post <file>/<id> --file <findings.json>   a reviewer's findings, a JSON list of {severity: high|medium|low,
      at?: "<file>:<line>", text}: one Reviewer message in the task's thread, most severe first
  item brief <file>/<id> --kind grill|prototype|research|visual|reviewer
    --file <draft.md>   MCP only: the CLI refuses it, call the item_brief MCP tool. The orchestrator's brief for the task's next agent of that kind: what the discussion
      settled, what is still open, what the questions, takes, report, page or review should cover and the files that
      matter. Appended to its notes as "Brief for <kind> round N"; the board launches the agent from it, and from
      nothing else. A grill, prototype or research brief moves a Todo task to grilling, prototyping or researching;
      past Todo its agent runs beside the build and moves nothing. A research planner reads and measures, posts its answer on the thread and its findings in the notes, and
      commits nothing; its task goes back to discussing for the owner's Done, another round, or Start
  question add --file <json>   one question or an array of them:
    {id, topic, question, options: [{id, label, recommended?, existing?, detail?, diagram?, practice?}],
    source?, context?, url?, urgent?, round_of?, reask_of?, ask?, suggested?, prototype_gate?}; topic is a task's, item:<file>/<id> (an ask's
    questions go on its task's). A question on a done task reopens it.
    A question posts as it is added, whoever adds it and whatever runs on its task.
    url is http(s), or a site page such as prototype-<topic>.html?q=<id>, stored as given.
    Prototype options keep take order, ids matching take keys; recommended: true tags the recommendation.
    existing: true badges, in grey, the option that keeps today's behaviour unchanged; one per question at most.
    A question about changing behaviour that exists today includes one existing: true option, worded as what happens now.
    suggested: {option, task, answer, reason?} pre-checks the option the owner already chose on an earlier task, with a blue
    line above its description, Orchestrator choice: <reason>; give a reason, your own words for why. Without one the line
    reads Orchestrator choice: you answered this on <task>: "<answer>"; task is that task's ref, answer their words.
    {option, reason} alone pre-checks an option for that reason, such as a script the repo already has.
    The questions sheet shows fitting takes in a grid, or a chooser above one full-width take for a single take or if any
    scrolls or fills the screen.
    diagram, with practice: rows of 1-4 boxes [[{text, tone?, to?}]], tone quiet|info|notice|
    danger|success, to the next row's box indexes (default all); practice: ["<line>", …]
    A prototype url's topic must be recorded (prototype add), its option ids a non-empty subset of the
    take keys in take order, without repeats, and every take file written; a hand-written prototype-*.html
    is refused. Each take is then loaded headlessly at 390px and 1280px, and the question is refused,
    naming the take and width, if one throws, logs a console error or draws an empty stage.
    On an item: topic, each other question answered and still waiting on Claude is
    resolved, noting "Followed by <new id>", and printed as "resolved: <old id>". Any other unresolved
    question on the same topic that links the same prototype is resolved, noting "Replaced by <new id>",
    and printed as "replaced: <old id>". round_of names the question on the same topic whose
    prototype-request this answers; the question needs a prototype url, takes the next round
    number, and resolves that one, noting "Followed by prototype round N".
    No question offers Start: an option with id implement, or labelled just "Start", is
    refused. Start is only the task's tap; end a round with thread <task> --implement.
    prototype_gate: true marks an older task's closing "Prototype round first?" question (options yes,
    no): once no question on the task is left open the board moves it to prototyping on yes, and on no
    returns it to discussing waiting on the task's Start tap. The answer stays on the task as its gates.prototype, so a regrill never asks it again.
    reask_of names a resolved question on the same topic that the owner asked to ask again
    (reask-request): it resolves that one again, noting "Asked again as <new id>", printed as "resolved: <old id>".
    ask names a builder ask the session deferred on the item (builder defer): the question puts it to the
    owner, and while a task's only open questions are such, it waits on them with no Action needed.
    The board server pushes the new open questions itself, under the task's tag (item-<file>/<id>, or
    ask-<eventId>) or topic-<topic> off the tasks
  question resolve <id> --note <text>   sets resolved and resolved_at. On a prototype question whose
    round no answer settles, the note says why it is moot: the round ends unpicked, and a prototyping task
    left with nothing open goes back to discussing. A question already resolved, such as one an
    answer with a note and no option resolved, is left as it is
    [--close | --implement]   for a card's question: in the same write the note goes into the card's thread and the
      card is marked waiting on the owner's Done or Start (as thread --close or --implement does), so no state
      between reads Start
  question settle <id> --answered-by <T-N|commit|notes heading> --note <text>
      a task's open question the board already answers
    resolves "Settled by the orchestrator, answered in <where>: <text>", and the answer goes into the task's
    notes. Refuses the open prototype question, which is the owner's. On a staged task, as one whose block
    ended is staged again, it answers one of the task's questions again the same way, when what landed made
    its answer stale
  question move <id>,<id>,… --to <file>/<id> [--block <file>/<id>,…]
      merges open questions that ask one thing onto
    one task: the first id moves to that task (topic item:<task>), the others resolve "Duplicate of
    <task>'s question <first id>". Each --block task, in order, is blocked by the one before it (the
    first by --to) and related to --to
  prototype add <topic> --title <t> --take <K>:<label>   records a prototype in data/prototypes.json: the board
    [--take <K>:<label> …] [--card <file>/<id>]   serves prototype-<topic>.html from its one template, with the title,
      a back arrow to --card (else the board), the take pill and a stage. topic: a-z, 0-9 and "-"; K: one capital
      letter, in take order; a label never starts with "A. ", since the pill shows it alone. Prints each take file to
      write, public/prototypes/<topic>/<K>.js, which exports render(stage, kit) (board/public/prototype-kit.js lists
      kit). --card starts that task: it leaves Todo
    [--served <path> [--state <key>:<label> …]]   a served round: no take files; the template frames <path> from the
      board's base prototype worktree (prototype base), passing ?variant=<K>&state=<key>, then each switch by message
      (shared/prototype-frame.js). The viewer bar lists the states; key: a-z, 0-9 and "-"
  prototype base   makes the board's base prototype worktree, a detached checkout of its repo's main, or moves it to
      main's tip, keeping the rounds' pages; prints its path, whether its build script is there and the listener a
      page loads. The hub serves it while an open question links a served round
      (docs/adr/2026-11-06-1500-a-prototype-round-is-a-page-in-the-boards-base-worktree.md)
  prototype list   one line per recorded prototype
  prototype rm <topic>   drops the record, keeping its take files; refuses while an open question links it
${PR_USAGE}
${ITEM_USAGE}
  ask unfold <eventId>   moves a folded ask back out to a task of its own
  ask move <eventId> --to <route>   sends a New ask to another board in the hub's manifest: a New task there with the
      owner's text, attachments and "From /<this board>", which wakes its session; here the task the ask became is
      dropped, leaving a line in the ask's thread linking to that task. Refuses an ask whose task is no longer New.
      Refuses a route that isn't another board, and an ask that isn't New
  ask move <eventId> --next <why>   passes a New ask the hub's router filed here, which doesn't fit this board, to the
      next board in Haiku's ranking: a New task there reading "Passed on by /<this board>: <why>" (76 characters at
      most). Past the last board it goes back to the hub, where Haiku answers it. Refuses an ask the router didn't
      file Then sends the queued pushes, each on its own, unless pushes are held (overnight, snoozed, the weekend or
      off)
  handoff (<file>/<id> | <eventId>) --to <route> [--note <t>]
      hands work to another board in the hub's manifest. A New ask, or a task still New from one, moves as ask move
      does. Any other task becomes a New task there: its title and a link to its notes here, "From /<this board> ·
      <ref>" linking back, and --note quoted under it, its thread opening "Handed from". Here it gets a grey "Handed
      to /<route> · <ref>" line linking that task and stays open as a pointer. Prints "handed to <link>"
  ticket file <file>/<id> --to <route> --title <t> [--text <body> | --file <body.md>]
      files a ticket in another board's ticket project (Linear) or repo (GitHub), through that board's ticket source,
      assigned to you: for work this board can't take on, where handoff files a task on another board. The other
      board takes the ticket in as its Pull in issues setting says. The task's thread gets a "Filed <ticket> on
      <source> for /<route>" line linking it; the ticket is named in full, owner/repo#n on GitHub and TEAM-n on
      Linear. Prints "filed <ticket> <url>". Refuses a board with no ticket source, and this board
  ask <route> <question> [--from <file>/<id>]   asks another board in the hub's manifest a one-line question, when
      this repo doesn't explain why something is the way it is and that board owns it. There it shows in the New strip
      and waits on its orchestrator, which answers with answer; while none listens it stays queued. --from names the
      task asking: it gets a quiet "Asked <route>: <question>" line, then the answer as that board's message. Prints
      "asked /<route>: <id>"; carry on. Only boards on this hub are asked: hubs don't talk to each other
  asks [--wait] [--timeout <min>]   prints each question this board asked, then its answer, "waiting on /<route>'s
      orchestrator" or "queued" while none listens there, or "no answer" for one asked of another hub before hubs
      stopped talking. --wait blocks until every one is answered, giving up after --timeout minutes (9)
  boards   lists this hub's boards as "<route>: <title>": the routes ask takes
  brief   what a fresh orchestrator session reads after its join: the cards In Progress with their builder state, the
      cards waiting on the owner, the owner's messages, asks and answers of the last 24 h, and the memory index of the
      board session's folder. The open waits print on the watcher's first wake
  waits [<file>/<id>…]   prints each wait open on the orchestrator in full, as the watcher's waits line, with its next
      step, or those of the named tasks alone (a key or a ref): the watcher prints an unchanged wait in full once, so
      this is how a session that has compacted reads it again
  waits history [--since <date>] [--kind <k>]   audits the waits on the orchestrator the waits records keep (each
      wait's open and clear, 30 days): per kind, its count and the median and longest wait to pickup and to clear, then each wait 15m
      or more unpicked, worst first, intake (a task stuck in New) first. --since keeps the waits from a date (local
      midnight) or ISO time, --kind one kind
  figures [--since <date>] [--until <date>] [--by day|week] [--all] [--json]   prints, by day or by week (from
      Monday), where the time of each task that closed went (waiting on the owner, agents working, in a queue), what
      the board's ended agent runs came to (the count, cost, working time, tokens and how they ended, in all and by
      role), and the orchestrator's own cost, an estimate from its tokens. The last 7 days, or with --by week the last
      4 weeks. --all takes every board and their total, with no --site needed; --json prints the same as JSON.
      Either way it ends with the jumps, slow taps and freezes on the owner's devices, by kind, page and device
  answer <askId> --text <t>   answers a question another board asked this one (its waits line names it), from what
      this board knows, links welcome: it ends the wait and its New strip entry, posts the answer on the asking task,
      and wakes that board; one asked from another hub before hubs stopped talking is answered here alone
  reviewers list   the hub's reviewer list (Hub settings › Reviewers), "picked" marking this board's reviewers
  reviewers set [--name <n>...]   replaces this board's picks from that list with these, each by its name, Slack
      member ID or GitHub login; no --name clears them
  reviewers add --name <n> [--name <n>...]   adds people from that list to this board's picks, named as set names them
  reviewers remove --name <n> [--name <n>...]   drops people from this board's picks, named as set names them
  slack   Slack identity as JSON; imports slack-bridge config once
  slack set [--self-dm D..] [--user U..]   sets hub Slack identity in ~/.claude/kickflip/slack.json
    [--domain x] [--timezone Area/City]
  slack signature   the line that ends each Slack message of Claude's words, "_- written by Claude <model> :<emoji>:_":
      the Orchestrators model and Hub › Slack's emoji (:skateboard: by default). A digest or PR link has none
  slack owed   every Slack send the hub owes, one JSON line each, as its next call to Claude's Slack connector takes
      them: {id, what, channel, thread_ts? | thread_of?, text} with the text exactly as it posts, any sign-off included,
      or {id, what, react: {channel, ts, name}}. Hub-wide; no session posts them
  slack sent <id> --channel C --ts T [--thread-ts T]   records one of slack owed's sends as posted at channel and ts,
      so it never goes twice
  slack thread <eventId>   what the hub heard in a slack-question event's day thread: one message a line, named you or
      the reviewer; → marks the event's message. On a message that expects no reply, ends the orchestrator's wait on
      it
  slack answer <eventId> --text <t>   queues the answer, at most 250 characters, for the hub to post signed off as a
      reply in that thread on its next Slack call, ending the orchestrator's wait on it. Refuses a message, anyone's,
      that names no kickflip
  slack skip <eventId>   ends the orchestrator's wait on a slack-question that needs no answer, such as a thanks,
      posting nothing; given a send's id from slack owed, drops that send so it never posts
  slack say <reviewer> --text <t>   queues the words, signed off, at most 250 characters, for the hub's next Slack
      call: in the reviewer's day thread for today once it is open, else their DM; only on the owner's explicit ask
  slack post <task> <thread permalink> --text <t>   queues the words, signed off, at most 250 characters, for the hub to
      post into that Slack thread; only a thread the owner linked in their own words on the task counts, or the one it
      was filed from, else it refuses naming the thread. The task gets a line, linking the post, once Slack has it
  slack link <pr> --to <reviewer>  queues the PR's message, the one PR layout (ticket, title linking the PR, +N/-M ·
      K files · risk, age), the same way, and records it as the PR's link so the board sends no second; <pr> is
      owner/repo#n, a PR URL or a number in the board's repo, --to the reviewer's name or Slack user
  slack task <eventId> <file> --title <t> (--notes <md> | --notes-from <draft.md>)
      a request for work in that thread: a new task in item file <file>, filed in backlog for the owner's review,
      never ready; the Slack message is its first thread line, by its writer; ends the orchestrator's wait on the
      message
  review overlap <pr>   what a review of a teammate's PR (its link, owner/repo#n or n in the board's repo) reads
      first: the open tasks whose worktree changes its files, the tasks landed on main since it branched that changed
      them, their notes' lines naming those files, every review and comment already on it, the time it was read
      (review post's --read-at), and whether a line-level review is due: not when a bot reviewed or left inline
      comments, wait while CI runs
  review post <pr> --file <review.md> --read-at <time> [--task <file>/<id>]
      posts the session's words as one Comment review (never an approval or a request for changes) on an incoming PR
      at its listed head, as the board's github-login (else gh's account), under "Claude review from the <board title>
      board", ending with the signature and the <!-- claude-bridge --> marker, and records it posted with the review's
      link. Refuses words that carry the header or marker, and a PR that got another review after that time. The PR
      must be one the hub listed in data/incoming.json or reviewed before any PR that task names (a teammate's "take a
      look at <link>" from Slack), as its link, owner/repo#n or n in the board's repo: posted at the head GitHub reads
      now and recorded nowhere; reply to the task's message with the link it prints, which carries it to Slack
  review record <pr> --state posted|needs --text <markdown> | --file <path>
      the session's review of an incoming PR that was not posted through review post, in data/reviews.json: posted for
      a PR it chose to say nothing on, needs while it waits on the owner, which puts it in Needs you and pushes. Same
      PRs as review post
  rules list   the hub rules, then with --site the board's, one "<hub|board> <id> <owner|claude> <text>" line each
  rules add --text <t> [--hub] [--by claude]   a rule in board.json, or with --hub in the hub's settings.json for
      every board; prints its id. --by claude when you codify one on the owner's word
  rules edit <id> --text <t> [--hub]   rewords a rule, keeping who added it
  rules remove <id> [--hub]   refuses an id the list doesn't have
  schedule list   the board's schedules, one "<id> · <cadence> · next <time> · last <task> · <text>" line each
  schedule add <id> --cadence <c> --text <t>   a schedule in board.json: each fire files <t> as a task to build,
      staged for you to judge and size, related to its last fire's task, and skipped while that task isn't Done. <c>
      is "every <n>m|h" (at least 15m; the first fire comes at once) or "at HH:MM [daily|weekdays|mon,wed,…]"
  schedule set <id> [--cadence <c>] [--text <t>]   rewords it or changes its cadence, which counts from now
  schedule rm <id>   refuses an id the board doesn't have
  settings   the board's settings as JSON; auto-merge, auto-build, auto-review, stage-splits, auto-close,
      auto-implement, pull-issues and linear-mirror are the board's override, else Hub settings' Board default; other
      flags default off, optional settings appear when set: {"auto_merge": false, "auto_build": false,
      "auto_review": false, "stage_splits": true, "auto_close": false, "auto_implement": false, "pull_issues": "off",
      "linear_mirror": false, "skip_draft": false, "prs": true,
      "github_login": "owner"}
  description   the board's description as JSON, from the hub's manifest, which the router routes requests by:
      {"description", "source": "new-board"|"triage"|"settings"|"", "at", "checked", "proposal"}: checked is when a
      triage last judged it, proposal the open proposal's task, else null. item add of "chore(board): update
      /<route>'s description" records that task as the proposal and is refused while one is open; it ends when its
      task closes. An overnight triage judges it when it is empty or neither set nor checked in 7 days
  description checked   records that a triage judged the description still right
  description set <text>   writes the description an overnight triage proposed, at most 240 characters, as from
      triage. Only on the owner's Use this on the proposal's question, or their note's words
  settings set pull-issues|linear-mirror default   drops the board's override, so it takes Hub settings' Board
      default; on or off sets an override. Auto-merge, auto-build, auto-review, stage-splits, auto-close and
      auto-implement are Autonomous switches, which only the owner changes in Board or Hub settings: settings set refuses them. Automatically stage
      split tickets, on by default: on, a split of a staged task files into Todo as staging (item add --title …
      --parent --split --phase staging); off, it files in backlog (--phase discussing --text)
  settings set pull-issues off|assigned|all   Pull in issues, off by default: assigned or all, the hub's GitHub poll
      files each open issue (assigned to the owner, or any) on the board's repo, or in its Linear project, that no
      task names as a backlog task, with an issue-pulled event. Only a board whose tickets are GitHub issues or
      Linear pulls
  settings set pull-issues-since now|all   now: Pull in issues skips the issues opened before now; all: it takes every
      open issue
  settings set linear-mirror on|off   Mirror Linear issues, off by default, for a board whose tickets are in Linear:
      on, each open task's thread lines written from then on post to its Linear issue, one comment per task per
      comment read, and every comment on the issue reaches the task as the owner's message does, kickflip named or
      not; a reply to one posts with the other lines. off, only a comment naming kickflip wakes the orchestrator, and
      only its reply to that comment posts back
  settings set skip-draft on|off   on: the hub's poll marks a task's draft PR ready for review once its CI passes. off
      (the default): the draft waits in In Review on the owner's review and Ready
  settings set prs on|off   on (the default): a board on GitHub opens a PR for each task. off: no PR; the task lands
      on main and main is pushed, which needs Push main after a land granted. A local board never opens PRs. Without
      auto-merge, a task with no PR waits in In Review for the owner's Merge
  build <file>/<id> --site <route> --asked <event id>   asks the hub to run this task's build script; prints started
      and exits. install is an alias. Only the owner's Serve / Build and Auto-build start a task run, so --asked names
      the owner's ask, task message or answer note on this board that asked for it, by the id item thread prints after
      "love"; its words go in a thread line on the task. The hub records data/try/<id>.log and writes failures to the thread. Web Visit opens
      https://<host>:<try port>/ at its root
  main set --install <url> [--install-sha <sha>]   publishes main's app install to data/main.json
  settings set github-login <login>   the GitHub account Claude posts as on this board. Its comments carrying <!--
      claude-bridge --> are Claude’s own and dropped; its other comments are the owner’s. Unset, the hub asks gh api
      user. Pass "" to clear it
  settings set build-target <target>|default   the script the hub runs for each task and main: build-<target>, or
      build with default (unset). Board Settings' Build target picks it
  settings set release-status on|off   on: the board's release script, the repo's or kickflip's, has a status step,
      which the hub runs on each check to read a landed release's state, in place of GitHub's tag runs and npm. off
      (the default): it is never run with status. Turn it on only once the script that has status is on main or saved
      with script set, and off when it loses it: a script without the step may take status for ship
  script show <name>   prints the board's kickflip-held script <name>: build, build-<target>, release or test
  script set <name> --file <script>|-   replaces the board's kickflip-held script <name> with the file, mode 0700,
      which from then on runs over the repo's .kickflip/<name>, one copy for every task and main, in the run's
      worktree. No earlier save is kept. A saved build script rebuilds main
  settings set tickets <json>   the board's ticket source, as Board Settings' Tickets row saves it:
      {"source":"none"}, {"source":"github","account":"<gh login>"} or
      {"source":"linear","workspace","team","project"}. A GitHub account runs the board's issue calls as that gh
      login; without one they run as gh's active account. Linear is refused without Hub's Linear key, and removing
      the key moves every Linear board to none
${BUILD_USAGE}`;

// → {flags: {<name>: [value, …] | true}, rest}; main keeps a list only for a flag its command repeats.
export function parse(argv) {
  const flags = Object.create(null);
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { rest.push(a); continue; }
    const name = a.slice(2);
    if (BOOLEAN.has(name)) {
      if (Object.hasOwn(flags, name)) throw new UsageError(`--${name} is given twice`);
      flags[name] = true;
    } else if (i + 1 < argv.length) (flags[name] ||= []).push(argv[++i]);
    else throw new UsageError(`--${name} needs a value`);
  }
  return { flags, rest };
}


// The command words of an argv: the leading words, past --site <route>, and past help.
function wordsOf(argv) {
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--site') i++;
    else if (argv[i].startsWith('-')) break;
    else words.push(argv[i]);
  }
  return words[0] === 'help' ? words.slice(1) : words;
}

const BRIEF_REFUSAL = 'item brief is not a CLI command: call the item_brief MCP tool (key, kind, file). With the tool missing, the brief waits until the MCP server is back.';

export async function main(argv, options = {}) {
  try {
    if (!argv.length || argv[0] === 'help' || argv.includes('--help')) { console.log(help(USAGE, wordsOf(argv))); return 0; }
    const { flags, rest } = parse(argv);
    const name = commandOf(rest);
    if (!name) throw new UsageError(rest.length ? `unknown command "${rest.slice(0, 2).join(' ')}"` : 'no command given');
    const { site: routes, ...given } = flags;
    if (routes?.length > 1) throw new UsageError('--site is given twice');
    // docs/adr/2026-12-07-2300-each-thread-line-names-who-acted.md: the command acts as the agent its launch stamped, or
    // the orchestrator.
    const printed = await asActor(actorFromEnv(), () => runCommand(name, rest.slice(name.split(' ').length), given, { route: routes?.[0], options }));
    for (const line of printed) console.log(line);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) {
      const command = commandOf(wordsOf(argv));
      console.error(command ? `${e.message}\n\n${linesOf(usageBlocks(USAGE).blocks, command)}` : `${e.message} (kickflip board --site <route> --help lists the commands)`);
      return 2;
    }
    if (e instanceof BoardError) { console.error(e.message); return e.exitCode ?? 1; }
    throw e;
  }
}

// The process entry alone refuses item brief: the item_brief MCP tool runs the same command through runCommand.
async function cliMain(argv, options) {
  if (!argv.includes('--help') && wordsOf(argv).slice(0, 2).join(' ') === 'item brief') {
    console.error(BRIEF_REFUSAL);
    return 1;
  }
  return main(argv, options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = await (await import('../lander.mjs')).cli(process.argv.slice(2), { main: cliMain, parse });
}
