#!/usr/bin/env node
// The board CLI: argv into a call of commands.mjs runCommand, its lines printed, and --help from USAGE.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { routeRecord } from '../../hub/routes.mjs';
import * as store from '../store.mjs';
import { BOOLEAN, COMMANDS, UsageError, commandOf, runCommand } from '../commands.mjs';
import { actorFromEnv, asActor } from '../actor.mjs';

export { ITEM_SET_FLAGS, ITEM_SET_SAYS, intoParts } from '../commands.mjs';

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
item triage (--text, --summary), builder resume and question add (and the --questions file of thread and reply) take one for each PR, issue or ticket the words name, {"type":"pr"|"issue"|"linear","project":
"owner/repo"|"ENG","id":12}, with {ref1}, {ref2} … in the words where each goes, in --ref order. The words are refused
with a placeholder no --ref backs, a --ref no placeholder places, or a PR or issue written bare (#12, repo#12,
owner/repo#12) outside fenced code and URLs; the refusal names the --ref to pass. Task keys (T-12) and Linear ids stay
as written. A thread line keeps its refs; notes, replies to an event and questions get each one written out.

  inbox read [<file>/<id>]   prints the owner's unread words, on that task or on every task, each with its sent time,
      age, plain line and event line, and stamps each picked up, so it reads thinking…: the watcher and the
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
      answer goes in its thread and the task reads discussing in Todo, --title as its title. Refuses a task sorted
      another way or that isn't one an ask became; a New task is refused until item triage sorts it. A reply goes
      where the message it answers came from, so while a Slack message on the task is unanswered, reply <file>/<id>
      is refused and lists each unanswered message's id and source: answer one with reply <eventId> reply, item set
      --phase, --title, --ticket and --new-ticket, and item relate-ask refuse an ask (or the task it became) the
      owner edited after its Working-on-it mark, or edited and never handed over: they print the new text and move
      the mark to now, so a rerun goes through
    [--close]   for a reply that leaves only the owner's Done: marks the task waiting to be closed, so its Done goes
      orange and it reads Action needed until the owner taps Done or writes in its thread (thread <task> --close does
      the same)
    [--implement]   for a reply that ends at "tap Implement": marks the task ready to implement, so its Implement goes
      orange and it reads Action needed until the owner taps Implement or writes in its thread. The mark lasts while
      the task keeps its phase and lane. Text asking the owner to tap Implement is refused without --implement, and
      text asking them to tap Done without --close
  thread <file>/<id> --text <t> [--link <url>]   one line in the item's thread
    [--implement | --close]   marks the task waiting on the owner's Implement or Done, as reply --implement or --close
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
  visual add <file>/<id> --file <page.html|report.md> --title <t>
      a visual agent's page or a Markdown report: an .html page must read to its end at 390px and 1280px in
      headless Chrome (it scrolls, opens no modal dialog, runs no wider than the screen and throws nothing), else it is
      refused naming each fault; copied to public/visuals/<id>/<slug>.html (a new name each time), linked by a
      visual line in the item's thread; prints the page's link. artifact add, its old name, is the same command
  reviewer post <file>/<id> --file <findings.json>   a reviewer's findings, a JSON list of {severity: high|medium|low,
      at?: "<file>:<line>", text}: one Reviewer message in the task's thread, most severe first
  item brief <file>/<id> --kind grill|prototype|research|visual|reviewer
    --file <draft.md>   the orchestrator's brief for the task's next agent of that kind: what the discussion
      settled, what is still open, what the questions, takes, report, page or review should cover and the files that
      matter. Appended to its notes as "Brief for <kind> round N"; the board launches the agent from it, and from
      nothing else. A grill, prototype or research brief moves the Todo task to grilling, prototyping or researching.
      A research planner reads and measures, posts its report on the thread and its findings in the notes, and
      commits nothing; its task goes back to discussing for the owner's Done, another round, or Implement
  topic add <id> --title <t> [--summary <s>]   a question topic in data/owner.json
  question add --file <json>   one question or an array of them:
    {id, topic, question, options: [{id, label, recommended?, existing?, detail?, diagram?, practice?}],
    source?, context?, url?, urgent?, round_of?, reask_of?, ask?, suggested?, prototype_gate?}; topic is declared, item:<file>/<id> (an ask's
    questions go on its task's). A question on a done task reopens it.
    A question on an item: topic whose task has a grill or prototype planner running is staged, not published,
    whoever adds it: it shows nowhere until the planner finishes, fails or is stopped, when every staged question
    on the task publishes in the order added, with one owner push. The command says "staged" and why.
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
    No question offers Implement: an option with id implement or a label starting "Implement" is
    refused. Implement is only the task's tap; end a round with thread <task> --implement.
    prototype_gate: true marks an older task's closing "Prototype round first?" question (options yes,
    no): once no question on the task is left open the board moves it to prototyping on yes, and on no
    returns it to discussing waiting on the task's Implement tap. The answer stays on the task as its gates.prototype, so a regrill never asks it again.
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
      card is marked waiting on the owner's Done or Implement (as thread --close or --implement does), so no state
      between reads Implement
  question settle <id> --answered-by <T-N|commit|notes heading> --note <text>
      a question the board already answers; screening alone is question publish
    (a screen wait), which the board already answers: it is published resolved "Settled by the
    orchestrator: <text>", and the answer goes into the task's notes. Refuses the prototype question,
    which is the owner's. On a staged task, as one whose block ended is staged again, it answers
    one of the task's questions again the same way, when what landed made its answer stale
  question publish <file>/<id>   passes the rest of the task's screened questions on to the owner.
    While a planner of the task runs they stay held, and the output says so: they publish when it ends,
    or, after a grill, wait to be screened again with its own.
    The board server publishes any left unscreened 15 minutes on, with a thread line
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
  pr <file>/<id>   one JSON line per PR on the task, in its order: the PR's repo, state, checks and new events, using
      the board's github-login and the task's gh_since
  pr comment <pr> --body <text> [--answers <id,…>]   posts Claude's words on PR <pr> through gh, a number in the
      board's repo or owner/repo#<n> for a task's PR in another,
  pr reply <pr> <comment id> --body <text>   or replies in that review comment's thread, as the board's github-login
      (else gh's account), ending them with the signature, a blank line and <!-- claude-bridge -->, the marker pr
      reads as Claude's own. Refuses words that already carry either. Prints the post's url. A reply clears the
      waiting inline comment it answers and the replies in its thread; --answers clears the waiting comments and
      reviews it names, refusing one not waiting before anything posts. Words go back only to a comment naming
      kickflip: a reply needs one waiting in its thread, --answers every one it names, and a comment with no
      --answers one waiting on that PR
  pr fixed <file>/<id> <comment id> --verb removed|fixed|added --commit <sha>   posts on a waiting PR comment, anyone's,
      that a pushed commit fixed, where it was written, only "🛹 <verb> in <commit>", the commit linked, and clears its
      wait. Refuses any other verb and a commit not on the PR's branch
  pr rereview <file>/<id>   on each PR of the task that changed after its newest approval, asks that approver to look
      again in a fixed line naming the head commit, once per head: a PR already asked at its head is skipped. Refused
      when none is left to ask
  pr skip <file>/<id> <comment id> --why <text>   clears a waiting PR comment once handled with no words back (a
      question for the owner, or nothing; a pushed fix takes pr fixed), with a thread line giving what was done
  item set <file>/<id>   edits the item in its item file. A task has no status: it stores its lane, which a build's
      start, a handover and a block move, and the board server moves the rest, each with a thread line; --status is
      refused. No flag closes a task: Done is the owner's tap alone, and reply --close waits for it
    [--next <t> | --clear-next]   an empty --next "" clears it, as --clear-next does naming another unfinished task
      requires it in --blocked-by. A close clears it. One set on a landed or closed task is
      what is left: the task waits in In Review on it until the owner's Done or --clear-next, the tasks it blocked
      free; refused once the owner's own Done closed the task, until their Reopen
    [--pr <n> | --pr <owner/repo#n>]...   adds a PR to the task, a bare number in the board's repo; repeatable, and
      never replaces one. Each PR gets its own badge and polling; the least-ready decides the task's lane
    [--pushed <branch>]   on a board whose repo is a plain git remote (no GitHub): the task's branch is pushed there,
      so it waits In Review on the owner's merge. Push it first (git push origin <branch>). The hub's repo fetch moves
      it to Done once the branch is merged into the board's branch or gone from the remote. Moves it to In Review as
      --pr does
    [--base <branch> | --base ""]   the branch the task's PR targets instead of the board's, on a board whose finish
      pushes (a PR or a remote): its builder branches from origin's copy, the finish opens its PR against it, and a
      rebase run rebases onto it. A build already started keeps the branch it made from the old base; "" clears it
    [--gh-since <ISO time>]   records the last handled GitHub event, an ISO-8601 UTC time such as
      2026-10-23T11:00:00Z, stored as given; refused past a PR comment still waiting on the task
    [--from-ask <eventId> --text <t>]   the ask it came from, for an ask from before asks arrived as tasks: its New
      row gives way to this item, whose thread opens with the ask and its thread, then --text as the item's first
      line; it leaves a task it was folded into; refuses a task from another ask (use item relate-ask), an ask that is
      already a task, naming it (sort that task instead), and one with no phase when --phase is missing, and a Quick
      build ask, whose New task item triage stages
    [--phase ready|discussing|grilling|prototyping|researching] a Todo task's phase: what it does next; a New task is refused
      until item triage sorts it (an answered one leaves In Review for Todo). discussing is a conversation in its
      thread. Like --title, --ticket and --new-ticket, refused on an ask edited after you read it, as reply is.
      Refused on a task in another lane, whose phase the board sets, and as --state, its old name. Staging is the
      board's, set by the owner's Implement or their Reply on a ready task, so --phase staging is refused. ready
      refuses a task not staging or ready, a Quick build ask's too, which item triage stages; and a task with an open
      question, and a task without --size or a notes file, since a builder starts from it; it resolves the task's
      answered questions. grilling, prototyping or researching on a discussing, staging or ready task owes your
      brief for that round's planner, which the board starts from it. A ready task whose block ended waits on your re-check: ready
      again with --text "<what you re-checked>", which goes into its notes, releases it to the pull
    [--blocked | --unblocked | --pick-up-at <time>] blocks or unblocks the task on the owner's words; the board
      server records the owner's own Block and Unblock taps. A later --blocked/--unblocked overrides a tap.
      --pick-up-at blocks it until an ISO time such as 2026-11-04T09:00 (the host's local time without an offset; a
      past time is refused), stored as UTC pick_up_at. Within a minute of it the board server unblocks the task, adds
      a thread line, and appends card-unblocked {key, until} unless a dep is unfinished. --blocked blocks it with no
      time; --pick-up-at "" unblocks it
    [--ticket <id> | --new-ticket]   links a ticket in the board’s source, or makes one there from the title and
      notes; the key stays
    [--title <t>]   renames the task
    [--check "<name> <args>"]   adds or changes the code check on the task's owner step, as builder done --check takes
      it, clearing a broken mark; --check "" removes it. Refused on a task with no owner step
    [--size small|large] [--model opus|sonnet]   what builder pick reads while the hub's Claude model is Auto: a small
      task gets Claude Sonnet, any other Opus, and --model wins over --size; "" clears either
    [--blocked-by <id>,<file>/<id>]   replaces its Blocked by list; --blocked-by "" clears it. Also another board's
      task, <route>:<file>/<id>, which its close unblocks, or a PR, #<n> in the board's repo or owner/repo#<n>, which
      its merge or close unblocks
    [--blocked-until "<condition>"]   blocks it until a condition an agent can check, which the orchestrator checks on
      its passes over the tasks; --blocked-until "" clears it, which threads and emits card-unblocked {key} once
      nothing else blocks it
    [--block-reason "<reason>"]   why it is blocked, by its deps or its condition, which goes when the block does;
      --block-reason "" clears it. A block on a task In Progress keeps it there and asks its running build to pause
      at its next stopping point; one In Review stays, unlanded
    [--parent <file>/<id>]   sets its Parent, refusing itself or a task below it; --parent "" clears it
    [--related <id>,<file>/<id>]   replaces the tasks it is Related to, which both tasks show; --related "" clears it,
      on both
    [--relate <id>,<file>/<id>]   adds tasks to its Related to, keeping the rest
    [--unrelate <id>,<file>/<id>]   takes tasks off its Related to, on both tasks; neither goes with --related
    [--tag <tag>,<tag>] [--untag <tag>,<tag>]   puts tags on it and takes them off, each a line in its thread; a tag
      is board-only free text, 48 characters at most, the same tag whatever its case
    [--install <url> [--install-sha <sha>] [--install-label <text>] | --clear-install]
      a device build the owner installs from the task's Install button, stamped built_at now: itms-services://?action=
      download-manifest&url=https://…/manifest.plist for iOS, an https:// .apk URL for Android. --install-sha is the
      head it was built from: the badge reads "Install (stale)" once the branch moves past it. Hidden once the task is
      Done
    builder start for a build moves the task to In Progress with "Moved to In Progress: a build
    started", resolving its answered questions, noting "Acted on: build started". It refuses while
    the owner has blocked the item or a dep isn't done, and while the newest owner answer to its questions that
    link a prototype-*.html page picks no take, which leaves the task prototyping with Next
    "Prototype again" until the next round's pick; a pick's note is the build's guidance.
    --pr closes ordinary builders and moves the task to In Review; install builders keep running.
    A builder's hand-back of work it couldn't land (builder done with judgment calls) keeps the task
    In Progress, in Orchestrator review, until the owning session lands it; it unblocks nothing.
    The owner's Done, a land or a merge moves the task to Done and its ticket to Done: it resolves each of its
    questions (topic item:<file>/<id>) that has an answer, noting "Closed with the task". A land refuses while one
    has no answer yet; the owner's Done resolves it too.
    A close prints "unblocked: <file>/<id>" and appends card-unblocked {key} once per unblocking,
    including tasks the owner blocked: start each task nothing blocks next
  item add <file>[/<id>] --title <t> [--ticket <id> | --new-ticket]
      a new task, unstarted; never hand-edit the item file to add one. Refuses an id the file has. A task with no
      ticket unless --ticket links one or --new-ticket makes one from the title and notes
    (--notes <t> | --notes-from <draft.md>)   required on a board, except with --from-ask; the board makes the task's
      own notes, <id>-notes.md beside its item file, read-only: "# <title>", Original task (the --from-ask words, an
      imported ticket's link, title and body, else From or Split from the --parent or first --relate task, over the
      words it came with), Orchestrator triage
      holding the draft or --notes text, its title line dropped and headings one level down, and an empty Working
      notes. Refuses a draft that is any task's notes file, live, done or archived, naming that task
    [--relate <id>,<file>/<id>]   the tasks it touches, shown as Related to on both. On a board a task of your own
      needs it or --parent, bar --from-ask and an imported ticket, which are someone's own words. Its title and notes must link each task
      they name (T-<n>, GH-<n>, #<ticket>, <file>/<id>; not inside "quotes"), by any link
    [--blocked-by <id>,<file>/<id>]   the tasks it waits on: its Blocked by, which may name <route>:<file>/<id>, #<n>
      or owner/repo#<n> as item set's
    [--blocks <id>,<file>/<id>]   the tasks that wait on it, each gaining it as Blocked by
    [--pick-up-at <time> | --blocked]   blocks it until then, or until unblocked, as item set's
    [--size small|large] [--model opus|sonnet]   as item set's
    [--tag <name>]…   as item triage's: live tags only; not with --ask, whose task triage tags
    On a board, --parent goes only with --ask: a task filed from another comes in as an ask, bar
    a split of a staged task while stage-splits is on, which takes --parent <key> --split
    --phase staging and no --relate: it files into Todo as staging, with a Marked as staged
    line, for your judgment. Off, or for a Parent not staging, it is refused for the --ask form,
    and --ask --split of a staged task is refused for this one while it is on
  item add <file> --ask <request> [--parent <file>/<id> [--split]] [--relate <ids>] [--blocked-by <ids>] [--blocks
    <ids>] [--by builder|planner] [--from <file>/<id>] [--request grill|prototype|visual|reviewer]
      a task you file comes in as an ask through New, as the owner's do: an ask event, your plain-text request, filed
      at once as a New T-<n> task in <file>, born with the links it carries; it waits in intake for your triage,
      investigation and one reply. --request makes it owe that agent's brief, as the owner's New task does. Its thread
      opens with a blue "Filed from T-<n>", the task --from names, else its --parent, else its first --relate; with
      --by and a --parent, "From <ref>'s builder". Refuses --title, --notes, --phase and the rest triage decides.
      Prints "<label> added as <key>: an ask in New". It names where it came from, --parent or --relate, and links
      each task the request names, as --title's notes do; --blocked-by and --blocks only order it
    [--parent <file>/<id>]   the task it came from: a split, a follow-up, something found while building it. Its
      Parent lists it in Children, and the threads read Created ticket and Created from, blue. A task from the + or
      New task has none
    [--split]   with --parent, a split of that task: copies its gates, the owner's prototype answer, so its grill
      never asks it again
    [--relate <id>,<file>/<id>]   the tasks it touches, worth reading together, neither causing the other; nothing is
      inherited
    [--phase discussing|grilling|prototyping|researching]   files it at once, as item set's --phase; the session's own form,
      linking it with --relate in the same call. Never ready: a task goes ready only from staging
    [--text <t>]   with --phase discussing, required: the task's first thread line, after Created from, in the same
      write; it reads the owner's turn
    [--implement]   with --phase discussing and --text: the first message is the Implement ask, as thread --implement
      marks it. A --text that asks the owner to tap Implement is refused without it
    [--from-ask <eventId> --text <t>]   files the task from that ask in this one command, as item set's --from-ask,
      refusing an ask that is already a task, and a Quick build ask: no grill starts before the ask is on the task,
      which takes the ask's place in Todo. Needs --phase On a board --phase is required, so no task an agent adds
      reads New
    Without /<id>, a task is keyed T-<n>, the next on the board, and a ticketed task takes its ticket's
    id (GH-<n> for issue #n); pass an id only to import a task. Prints "<label> added as <key>": use the key in later commands
  item split <file>/<id> --into "<title>|<notes.md>" [--into …] [--chain]   files a split in one call: each
      --into slice as item add <file> --title … --notes-from … --parent <file>/<id> --split would, staged while the
      split stages (Automatically stage split tickets on and the task staging), else as an ask in New, then closes the
      task as Done, "Split into" those, each open task waiting on it moving to wait on them. --chain blocks each slice by the one before. Every notes file is
      read before any slice is filed. Prints "<file>/<id> split into <keys>"
  item thread <file>/<id>   prints the task's thread in order, one line each: the owner's messages, Implement and
      Reply words and answers, and the board's and agents' lines. The owner's record: notes never copy it
  item notes <file>/<id> --heading <h> (--file <draft.md> | --from <file>/<id>)
      appends "## <h>" and the draft to the task's notes, making its <id>-notes.md when it has none; the only way to
      write notes (--notes-file and --plan are gone). Write the draft outside the board's data; one that is any task's
      notes file, live, done or archived, is refused, naming that task. --from folds that other task's notes in
      instead, headed "Folded from <ref> "<title>"" without --heading. Resolves answered questions still waiting on
      Claude, noting "Recorded in the task's notes", and prints "resolved: <id>" for each. A task the section names
      (T-<n>, GH-<n>, #<ticket>, <file>/<id>; not inside "quotes") that the task has no link with becomes Related to,
      with a line in both threads; prints "related: <key>"
  item triage <file>/<id> --title <t> [--phase <p>] [--relate <id>,<file>/<id>] [--ticket <id>]
      the first move on a new task, from what you know of the board, reading no code: one call sets the title
      (Conventional),
    [--parent <key> [--split]] [--blocked-by <ids>] the phase (discussing, grilling, prototyping, researching, or
      visual, which reads discussing for the visual's brief) and the links as item set's and item add's, which sorts the New
      task and ends its intake wait. Posts nothing in its thread: the owner's message reads thinking until your first
      reply. Investigate after: notes, questions, a reply, ready. A Quick build ask (the owner's Implement, from New
      task or on its New card) takes no --phase but staging: it lands staging with a Marked as staged line, the tap
      kept, and you judge it as any staged task Refuses a task already sorted, and an ask edited after you read it, as
      reply does
    [--tag <name>]…   puts one of the board's live tags on it, a Tagged line in its thread: only where the tag
      obviously fits, as the intake wait lists them with cards that carry each; most tasks get none. Refuses a name
      that is no live tag, so it makes none
    [--fold-into <file>/<id> [--text <t>]]   for a duplicate, in place of the rest: merges the New task into that one
      as item relate-ask does, the ask's thread naming it and its thread reading "Triaged: folded in <ref> "<title>";
      <text>"
  item relate-ask <eventId> <file>/<id> --summary <t>   folds an ask about an existing item into it: the New task the
      ask became goes, its message and thread show in the item's thread marked Moved, then the summary line, and the
      owner's banner names the task it merged into. Refuses an ask whose task is sorted. Again with another item moves
      it there. Refuses an ask edited after you read it, as reply does
    [--title <t>]   names the merge in the owner's banner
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
  report timing [<file>/<id>] [--since <date>]   who each task waited on, from the thread lines and events already
      stored: on you, on the orchestrator, on a builder or planner, held or queued, and idle for the rest. With a
      task, its totals and each span; without, each day's closed tasks, with each wait's median and slowest quarter,
      split between tasks with a builder and without. --since keeps the tasks closed from a date (local midnight) or
      ISO time
  answer <askId> --text <t>   answers a question another board asked this one (its waits line names it), from what
      this board knows, links welcome: it ends the wait and its New strip entry, posts the answer on the asking task,
      and wakes that board; one asked from another hub before hubs stopped talking is answered here alone
  reviewers set --file <json>   the board's reviewers in board.json, replacing them: [{name, slack_user, dm, github}],
      as in an item file. The settings page lists them; new item files copy them
  reviewers add --file <json>   one reviewer or an array; replaces the same name
  reviewers remove <name>...   refuses a name the board doesn't have
  slack   Slack identity as JSON; imports slack-bridge config once
  slack set [--self-dm D..] [--user U..]   sets hub Slack identity in ~/.claude/kickflip/slack.json
    [--domain x] [--timezone Area/City]
  slack signature   the sign-off line that ends every Slack message the hub posts, "- :<emoji>:", its emoji picked in
      Hub › Slack (:skateboard: by default)
  slack owed   every Slack send the hub owes, one JSON line each, as its next call to Claude's Slack connector takes
      them: {id, what, channel, thread_ts? | thread_of?, text} with the text exactly as it posts, sign-off included,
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
      posting nothing
  slack say <reviewer> --text <t>   queues the words, signed off, at most 250 characters, for the hub's next Slack
      call: in the reviewer's day thread for today once it is open, else their DM; only on the owner's explicit ask
  slack link <pr> --to <reviewer>   queues the PR's message, the one PR layout (ticket, title linking the PR, +N/-M ·
      K files · risk, age), the same way, and records it as the PR's link so the board sends no second; <pr> is
      owner/repo#n, a PR URL or a number in the board's repo, --to the reviewer's name or Slack user
  slack task <eventId> <file> --title <t> (--notes <md> | --notes-from <draft.md>)
      a request for work in that thread: a new task in item file <file>, filed discussing for the owner's review,
      never ready; the Slack message is its first thread line, by its writer; ends the orchestrator's wait on the
      message
  integrations   readiness rows as one JSON line
  review due   one JSON line of the review's Slack sends the hub owes, from local state and data/pr-slack.json: {date,
      links: [{pr, key, reviewer, slack_user, text}], reactions: [{pr, reviewer, reply?, channel, ts, kind, emoji?}],
      digest: review digest's answer while due, else null}. links: each open, non-draft PR's link to each reviewer
      without one, in the reviewer's thread for date; no other message about a PR is owed. reactions: on every posted
      link and reply, the PR's state (kind approved, merged or closed, its emoji picked in Hub › Slack), once; none is
      ever removed. The hub sends and records each. While Slack isn't ready: {waiting} and nothing owed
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
  review digest   pending reviews as JSON, one item per PR; a reviewer is owed the day's digest from quiet hours' end
      on a weekday in the Slack identity timezone, or any day a link to them is owed with no thread open, until
      data/review-digests.json has it all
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
  settings   the board's settings as JSON; auto-merge, auto-build, auto-review, stage-splits, pull-issues and
      linear-mirror are the board's override, else Hub settings' Board default; other flags default off, optional
      settings appear when set: {"auto_merge": false, "auto_build": false, "auto_review": false,
      "stage_splits": true, "pull_issues": "off", "linear_mirror": false, "skip_draft": false, "prs": true,
      "github_login": "owner"}
  description   the board's description as JSON, from the hub's manifest, which the router routes requests by:
      {"description", "source": "new-board"|"triage"|"settings"|"", "at", "checked", "proposal"}: checked is when a
      triage last judged it, proposal the open proposal's task, else null. item add of "chore(board): update
      /<route>'s description" records that task as the proposal and is refused while one is open; it ends when its
      task closes. An overnight triage judges it when it is empty or neither set nor checked in 7 days
  description checked   records that a triage judged the description still right
  description set <text>   writes the description an overnight triage proposed, at most 240 characters, as from
      triage. Only on the owner's Use this on the proposal's question, or their note's words
  settings set <auto setting> default   drops the board's override of auto-merge, auto-build, auto-review,
      stage-splits, pull-issues or linear-mirror, so it takes Hub settings' Board default; on or off sets an
      override
  settings set stage-splits on|off   Automatically stage split tickets, on by default: on, a split of a staged task
      files into Todo as staging (item add --title … --parent --split --phase staging); off, it comes in as an ask
      (item add --ask --split)
  settings set pull-issues off|assigned|all   Pull in issues, off by default: assigned or all, the hub's GitHub poll
      files each open issue (assigned to the owner, or any) on the board's repo, or in its Linear project, that no
      task names as a discussing task, with an issue-pulled event. Only a board whose tickets are GitHub issues or
      Linear pulls
  settings set pull-issues-since now|all   now: Pull in issues skips the issues opened before now; all: it takes every
      open issue
  settings set linear-mirror on|off   Mirror Linear issues, off by default, for a board whose tickets are in Linear:
      on, each open task's thread lines written from then on post to its Linear issue, one comment per task per
      comment read, and every comment on the issue reaches the task as the owner's message does, kickflip named or
      not; a reply to one posts with the other lines. off, only a comment naming kickflip wakes the orchestrator, and
      only its reply to that comment posts back
  settings set auto-merge on|off   on: the hub's tick merges an approved PR once CI is green and the merge state is
      CLEAN. off: the task shows the owner a Merge button, and the board server merges when it is tapped. Board
      Settings' toggle writes it too
  settings set skip-draft on|off   on: the hub's poll marks a task's draft PR ready for review once its CI passes. off
      (the default): the draft waits in In Review on the owner's review and Ready
  settings set prs on|off   on (the default): a board on GitHub opens a PR for each task. off: no PR; the task lands
      on main and main is pushed, which needs Push main after a land granted. A local board never opens PRs. Without
      auto-merge, a task with no PR waits in In Review for the owner's Merge
  build <file>/<id> --site <route> --asked "<owner's words>"   asks the hub to run this task's build script; prints
      started and exits. install is an alias. Only the owner's Serve / Build and Auto-build start a task run, so
      --asked must quote the owner's ask, task message or answer note on this board that asked for it; the words go in
      a thread line on the task. The hub records data/try/<id>.log and writes failures to the thread. Web Visit opens
      https://<host>:<try port>/ at its root
  main set --install <url> [--install-sha <sha>]   publishes main's app install to data/main.json
  settings set github-login <login>   the GitHub account Claude posts as on this board. Its comments carrying <!--
      claude-bridge --> are Claude’s own and dropped; its other comments are the owner’s. Unset, the hub asks gh api
      user. Pass "" to clear it
  settings set auto-build on|off   on: each push builds its task. Main builds after every merge either way
  settings set build-target <target>|default   the script the hub runs for each task and main: build-<target>, or
      build with default (unset). Board Settings' Build target picks it
  script show <name>   prints the board's kickflip-held script <name>: build, build-<target>, release or test
  script set <name> --file <script>|-   replaces the board's kickflip-held script <name> with the file, mode 0700,
      which from then on runs over the repo's .kickflip/<name>, one copy for every task and main, in the run's
      worktree. No earlier save is kept. A saved build script rebuilds main
  settings set auto-review on|off   on: while the board is idle and nothing is pulled, the board server sends
      pr-review {pr, head, repo, title, author, url, touches, asked} for one incoming PR at a time that touches this
      board's tasks or asks the owner for review. Only on the owner's word
  settings set tickets <json>   the board's ticket source, as Board Settings' Tickets row saves it:
      {"source":"none"}, {"source":"github","account":"<gh login>"} or
      {"source":"linear","workspace","team","project"}. A GitHub account runs the board's issue calls as that gh
      login; without one they run as gh's active account. Linear is refused without Hub's Linear key, and removing
      the key moves every Linear board to none
  builder start <file>/<id> [--agent <name>] [--kind <claude|codex|prototype|grill|install|…>] [--label <who>]
    [--model <opus|sonnet>]   the Claude model running the builder, recorded and printed as "model: Claude Sonnet"
      (kind claude takes builder pick's model; codex prints "model: Codex"). The thread's agent line reads it: "Claude
      Sonnet builder started"; the label carries no model word. A build refuses the model the hub's Claude model rules
      out. A prototype defaults to sonnet and a grill to opus: "Claude Sonnet prototype started"
    [--phase <phase> --progress <detail>] [--eta <ISO time>]   one record per agent on the item; --agent defaults to
      main. --phase and --progress take what builder progress takes. --kind install: a build of the task's install,
      whose Install badge reads Building… meanwhile. --kind claude or codex refuses the one builder pick rules out;
      --kind build records the pick's kind and prints "kind: <kind>. <reason>"; on the open record a Build tap started
      or --dispatch opened, it keeps that record's kind and worktree. On a board, a build's start is its agent's
      check-in: it refuses with no launch to take up (a record the pull, a tap or --dispatch opened, a launch the
      board made, or a handed-back build). The pull launches a ready task's builder, and the board restarts an In
      Progress task with nothing building in place
    [--dispatch]   --dispatch: the session runs this right before it launches an agent of any kind (build, prototype,
      grill) so the record is open at launch and the task reads starting; the agent's own builder start takes it up.
      On a record the Build tap opened it changes nothing and prints "already open". The record keeps dispatched: tap
      or session, whoever opened it. --agent <other name> refuses while the tap's main record is open and not taken
      up. A build's start clears the task's Next. A build (--kind build, claude or codex) on a task not done and not
      In Progress moves it to In Progress first, refusing what item set's build start refuses; Prints "ref: <ref>",
      the task's label, which commits name in a "Refs: <ref>" trailer. Resolves the task's answered questions, noting
      "Acted on: builder started"
    [--worktree [--repo <dir>]]   --worktree: a git worktree for the builder at ~/.claude/kickflip/worktrees/<id> on a
      new branch <gh user>/<board>/<ticket> (<id> without a board) from the board's branch of its clone (--repo
      overrides the clone), kept on the record and printed as "worktree: <path>". Refuses when that path or branch
      exists, unless it is a leftover holding no work, which it remakes, or, for the main build of a task that has
      built before, one on the task's branch holding work, which it re-attaches. A build's main record on a board makes it
      without --worktree when it keeps none (a taken-up or resumed record's, or the worktree the task's last record
      left while it is still there)
  builder progress <file>/<id> --phase <phase> (<detail> | --text <d>) [--agent <name>]
      one status log line: a phase, reading, building, checking or landing, and a present-tense detail of at most 80
      characters in plain words, which the owner reads at a glance; a longer detail is refused with its length.
      Hashes, test counts and file names go in the hand-back. The thread line reads "Building: <detail>", "Codex
      building: <detail>" for another agent, and the task "Building · <detail>"
    [--eta <ISO time> | --clear-eta]   an ETA shows as a line under the task's live status
    A progress line, --progress included, needs --site: it is a status log line in the item's thread, and
    the task's live status shows the newest one from an agent still working. builder progress refuses
    without an open record for that agent, as builder call does
  builder done <file>/<id> [--agent <name>] [--next <t>] [--text <what you checked>]
      marks that agent's record done; the item's thread shows when it started and finished. On a record with
      unverified judgment calls it hands the task back: its records close marked handed back, with Next "Answer the
      builder's questions" when a call starts "Question:", else "Verify the builder's judgment calls"; --next is
      refused there. Else, on a board, the main build's record that keeps a worktree finishes the task, as land does,
      --text its closing line: lands it, closes the task and its ticket and, with the board's "Push main after a land"
      on, pushes the branch to origin; on a GitHub board it pushes the task's branch, opens a draft PR and moves the
      task to it, and on a plain git remote pushes the branch for the owner's merge (item set --pushed). A finish that
      fails refuses with the reason and leaves the record open; one refused while another agent's record is open names
      it. Any done of a record that keeps a worktree refuses while a process it started since the build began runs
      detached there (parent pid 1), naming each to stop. A helper's done takes --text, its hand-back, which agent
      wait prints. A grill's or prototype's done takes no --text. No done posts a line to the thread. --next stops a
      build without finishing it. Closing the last record of a task left In Progress with no Next is refused without
      --next, which sets it
    [--risk low|medium|high]   the builder's judgment of its change's risk, kept on the task: its PR's Slack link
      takes a green, orange or red bar and the word, and its card a chip; none reads grey. Any other word is refused
      before anything else happens
    [--summary <t>]   what the build built, in a few plain sentences: what changed for the owner and what was left
      out. The done that ends a build (the main record, not a lander's, rebase run's, planner's or install's, handing
      back its calls or finishing its worktree; no --next) refuses without it; its record keeps it, and the thread
      shows it as the Builder's message above its judgment calls. Any other done refuses it
    [--owner-step <t>]   a step only the owner can do once the code lands: the task then waits in In Review with it as
      its Next, its ticket open, until the owner's Done; refused on a task already done. land takes it too
    [--check "<name> <args>"]   with --owner-step: a read-only check on the step's final evidence, which the hub's
      poll runs on each check once the code lands, closing the task when it passes: tag <owner/repo> <pattern>, npm
      <package> <version-or-range>, run <owner/repo> <workflow> (a successful run since it was attached), gh
      <owner/repo> <api-path> <field>=<value>, or url <address> [<status> | <text>]. An unknown check or bad arguments
      are refused. Three runs in a row that can't run mark it broken and append owner-check-broken {key, check,
      error}; fix it with item set --check. land takes it too
    [--title "<type>(<scope>): <summary>"]   the draft PR's title on a GitHub board, else the subject of the one
      commit land squashes the branch into, a Conventional subject of at most 100 characters (else the branch's first
      commit subject); refused in any other shape before anything is pushed or squashed. builder verified takes it too
    [--body-file <path>]   the draft PR's body on a GitHub board, markdown with no length cap, apart from --text, the
      thread's line; the board keeps it until a finish puts it on the task's PR, so a hand-back's verify opens the PR
      with it. On a task whose PR is open it replaces that PR's body (gh pr edit); without it a new PR's body is
      --text and an open one's stays. builder verified takes it too, replacing the build's. Refused empty, with --dir,
      or on a helper's done
    builder takes --dir <dir> for an item file in <dir>; its records go in <dir>/agents
  builder stop <file>/<id>   the orchestrator's stop of the task's run the board launched, its headless builder,
      lander or rebase run, with every process under it: the record stays open, marked stopped, so the server
      relaunches nothing and the task stays In Progress reading "build stopped by orchestrator" ("land …" while it
      lands), waiting on the orchestrator; the same words go in its thread. Prints what it stopped, one process a
      line. Refuses a planner, a builder a session started itself, or none running
  item stall <file>/<id> --reason "<why>"   the orchestrator's flag on a stale task it can't restart: the task stays
      in its lane reading red "stalled", an Action needed "stalled: <why>" with one push, waiting on nobody else; its
      run stops as builder stop stops it (nothing to stop when it is gone), its record stays open and stopped and its
      worktree stays, and it keeps its implementer slot. Its thread reads "stalled by orchestrator: <why>". A message
      on the task clears it. Refuses a reason that names a wait for a condition (waiting for, until, once the host is
      quiet): that is item set <key> --blocked-until "<condition>", which waits on nobody and lights no Reply
  item recommend <file>/<id> <message id> (--text <md> | --file <path>)   a Slack, GitHub or Linear message on the
      task that names no kickflip but wants the owner's answer: the reply you recommend, as a private line in its thread
      (never posted; Copy and Open message), and the task reads Action needed, Reply to <Slack|GitHub|Linear> message,
      linking it; several read the first with +N. The message id is its event's, or the PR comment's its wait names. It
      ends that message's wait as reply --no-reply or pr skip would; a second one for the same message replaces the
      first. It clears when the hub reads the owner's own later message there (the Slack thread, the PR's inline thread
      or conversation, the Linear issue) or on their Dismiss, each with a grey line. A task key in it is refused
  land stop <file>/<id>   the orchestrator's stop of the task's land and its suite: one a headless builder or lander
      runs stops that agent as builder stop does; the land a held task's Merge tap started stops alone, leaving the
      land queue, and the task's Merge shows again, reading "land stopped by orchestrator". Refuses while the land
      fast-forwards main, or a land in a session the board didn't launch
  land queue   the host's land queue in order: the land running, then each waiting, "(bumped)" on one a bump moved
  test [--dir <dir>] [--base <branch>]   runs only the test files the change in the worktree at --dir (else the
      current folder) adds or edits since its merge base with --base (else main): in its commits, uncommitted edits
      and untracked files; the land runs the tests the change affects. Says how many it runs, or that there are none,
      and passes; fails naming each failing test and saving the TAP output under ~/.claude/kickflip/logs. With --site,
      for the task whose open build keeps that worktree, it writes the task's live status: its start and result in the
      status log, its progress every 2 minutes on the live status only. It waits while the host is busy, unless that
      task is bumped.
  item bump <file>/<id>   the task's bump, as the owner's Bump sends it (card-bump;
  item unbump <file>/<id>   card-unbump). A bumped task's land goes ahead in the land queue of every land not bumped,
      the earliest bump first, without stopping the one running; a bump of a queued land says so in its thread ("land
      moved first by orchestrator")
  lander <file>/<id>   restart a task's land, as after its lander faulted: an open record closes as handed back, the
      server forgets the task's lander, and its next pass launches one with its relaunch to spend again; refused with
      no open record and no lander
  builder pick <file>/<id>   who builds the task, from the hub's Codex share and the pause line, and for claude which
      model, from the hub's Claude model and the task's --size and --model: "codex: <reason>" or "claude sonnet:
      <reason>". Pass that kind to builder start --kind, and launch that model
  audit [<file>/<id>]   the board's audit log of the last 30 days, data/audit-<day>.jsonl: each board-wide call the code
      made on its own (triage, pr-review, schedule, session-resume, compact) as "<at> <call>: <result>. <reason>" and
      the inputs it read. With a task, the records on its thread of the calls that named it (builder-pick, pull,
      launch, relaunch, lander, pick-up, push, auto-merge, ready-draft, linear-move, permission-denied), each as
      "<at> <call> by <who acted>: <result>. <reason>". The hub's own: kickflip audit
  agent launch <file>/<id> --name <n> --task <t> [--writes] [--model <opus|sonnet>]
      any session's helper on an open task, an agent the board server launches headless with the task as its brief,
      under its own name (lowercase, "-", not main, visual-… or reviewer-…), its record <id>@<name> requested until
      then. It launches at once, on its task's implementer slot; one with --writes works in its own worktree, branch
      <id>-<name> from the task's, so it needs the task's worktree. --model else builder pick's Claude model. Its
      lines carry its name. Launch board work this way, never as an in-process subagent the board can't see.
  agent wait <file>/<id> --name <n> [--agent <me>] [--timeout <minutes>]
      blocks until the helper's builder done, then prints its --text and, for one that writes, its branch. Refuses
      after --timeout (9) minutes, saying whether it runs or waits to launch, and once its process is gone without
      done
  agent merge <file>/<id> --name <n>   merges a done helper's branch into the task's worktree and removes the helper's
      worktree and branch; on a conflict it names the files: resolve, commit and run it again
  builder call <file>/<id> <judgment call> [--agent <name>]   appends one line to the agent's open builder record: a
      judgment call as the builder makes it, or a "Question: …" for the session; refused with no open record. A
      builder start on a record with unverified calls resumes that build, keeping its calls and worktree. The thread
      shows them, collapsed
  builder notes <file>/<id> --file <notes.md> [--agent <name>]   keeps the open run's notes log: the whole markdown
      file, sent again each time it grows, which the thread's row for the run opens; refused with no open record
  builder calls <file>/<id> [--agent <name>]   prints the record's calls, numbered, then "verified <time>" or "not
      verified yet"
  builder ask <file>/<id> <question> [--agent <name>]   a running builder's one-line question for the board's session,
      which it asks only when blocked (every way forward would likely be wasted work), then waits with builder asks
      --wait: a thread line named by its model ("Claude Opus builder"), never unread, and a builder-ask {key, ask,
      agent, text} event. Prints its id, ask<n>. Needs --site and an open builder record
  builder answer <file>/<id> <ask> --text <t>   the session's answer to that ask, a thread line named Orchestrator
      that leaves the task quiet
  builder defer <file>/<id> <ask> --text <t>   the session's deferral of an ask it can't answer confidently: the same
      thread line, and a "Question: <ask> (deferred to the owner)" call on the asking agent's record. After its review
      the session puts it to the owner as a task question with "ask": "<ask>"; builder verified refuses until then
  builder asks <file>/<id> [--wait] [--timeout <min>]   prints each ask, then its answer, its deferral or "waiting on
      the orchestrator"; --wait blocks until none is waiting, and after --timeout (9) minutes says so and fails: run
      it again. News for the builder or a pause ends the wait early
  builder resume <file>/<id> --text <t> [--quote <id>]   the session's words for the task's builder, In Progress;
      --quote <event id> puts the owner's message on the task, word for word, ahead of them (--text may then be left
      out). To a running one they are news: its next command (progress, call, ask, asks --wait), its tool-call hook or
      its builder done's refusal prints "New on <key> while you build: …", and the thread reads "Passed to the
      builder: <t>". On a handed-back build the board server resumes the builder's own Claude session with them and
      every news since its hand-back, the card building again; its calls come back on its next hand-back. The owner's
      thread message and item notes reach a running builder as news by themselves
  builder verified <file>/<id> [--agent <name>] [--note <t>] [--title <t>] [--body-file <path>]
      the session's mark that it checked the record's calls; land refuses while any record on the task has a call
      after it. On a handed-back build (not done, no builder open, every call verified) it finishes the task in the
      same step, as builder done does, --note its closing line (else "Judgment calls verified."). While a question on
      the task is open it says so and the task waits; a finish that fails keeps the mark, the task handed back, and
      says why
  land <file>/<id> --text <t> [--repo <dir>]   brings the worktree its builder record keeps (else
    [--dir <dir>]   ~/.claude/kickflip/worktrees/<id> of --repo) into the board's branch (the one its builders branch
      from, else main), one line per step: refuses unless the repo has that branch checked out, naming it, or while
      the worktree has uncommitted changes or adds no commit; refuses a new ADR named with a number instead of a
      timestamp; squashes the branch into one commit, the first commit's subject (builder done's --title in its place)
      and detail over Refs: <ref> and each Co-Authored-By once, refusing a subject off the commit standard or a "#
      Conflicts:" note, or commits that change nothing; rebases that commit onto the branch when it moved, refusing on
      a conflict with the rebase undone; refuses unless the node --test files the change affects pass, as test runs
      them, naming each failing test and saving the TAP output under ~/.claude/kickflip/logs; fast-forwards the branch
      in the repo; removes the worktree and its branch. It restarts nothing: the hub restarts what runs new code once
      idle. Without --site it never pushes. One land runs at a time on the host: a second refuses, naming the task
      landing. With --site, --text <what was checked> is required, and once it lands the task closes Done with that
      text; it refuses first what that close would. With --site it is builder done's finish: the push
      after a land, and on a GitHub or plain-remote board the branch push (and draft PR) instead of the fast-forward.
      --owner-step <t>, as builder done takes it, keeps the landed task in In Review on that step until the owner's
      Done, or until its --check passes.
  merge <file>/<id> [--after-approval "<why trivial>"] [--confirmed "<owner's words>"]
      merges the task's PRs (gh pr merge --squash) in its order and records it merged, once GitHub reads every open
      one approved, its checks green with none pending and its merge state CLEAN, the test the Merge button uses; a
      merged or closed PR is left as it is. Refuses, naming each reason ("pending: 2 checks"), commits after the
      newest approval unless --after-approval says why they're trivial (its closing line says so), and a task with
      manual steps unless --confirmed quotes the owner. A refusal also goes in the thread while the owner's Merge
      waits. On a task with no PR waiting for the owner's Merge, which the board server runs on the tap: rebases onto
      the base as it is now, reruns the tests, fast-forwards, closes the task and pushes when Push main is on; a
      conflict or failing tests launch a headless lander that lands it
  arch file <file>/<id>   turns the architecture review audit task's answered findings into tasks: titled with the
      picked option's label, its detail, practice and the owner's note as notes, each a Child of the audit task and
      after it, its question resolved "Filed as <ref>."; a Skip pick resolves its question alone. Prints "filed: <ref>
      from <id>", "skipped: <id>", and "waiting: <ids>" while any are unanswered; once none is, it closes the audit
      task as done
  remind <file>/<id> --when done|needs-you   a one-shot reminder the owner asked for in words ("let me know when it
      lands", "tell me when it needs me"): stored on the task as remind_when, with a Reminder line in its thread,
      replacing one it has; refused on a task already done. The board server pushes it once, as kind reminder through
      quiet hours and a snooze, when the task reaches Done (done) or gains Action needed or a question (needs-you),
      then clears it with a Reminder sent line; a needs-you one on a task that closes ends with no push
  remind <file>/<id> --cancel   takes the task's reminder off, with a line in its thread
  push --kind fault|reminder --title <t> [--body <b>] [--url </route/path>] [--tag <tag>] [--now | --urgent]
      runs kickflip push with these flags, adding "· and N replies" to the body for the replies written since the
      site's last push through this command (none before its first). A session pushes only a fault, what only the
      owner can fix, or a reminder the owner asked for in words ("push me when it's all done"): the board server
      pushes each task's Action needed and the hub a session's prompt, so any other --kind is refused. It records the
      push in data/push-state.json only when kickflip push succeeds, and exits with kickflip push's code. Without
      --now it queues until the hub's next check; --now sends at once unless pushes are held (overnight, snoozed or
      the weekend). --urgent: a production fault only; it beats those holds. While notifications are off every push is
      dropped, urgent too
    KICKFLIP_PUSH_CMD='["<cmd>","<arg>"]' replaces \`node ../../bin/kickflip.mjs push\`; the flags follow it`;

// → {flags: {<name>: [value, …] | true}, rest}; main keeps a list only for a flag its command repeats.
function parse(argv) {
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


// USAGE's command blocks: a line indented two spaces opens one and deeper lines continue it. A block belongs to the
// longest command its words start with; the prose above the first block heads the index.
function usageBlocks() {
  const lines = USAGE.split('\n');
  const first = lines.findIndex((line) => /^  \S/.test(line));
  const blocks = [];
  for (const line of lines.slice(first)) {
    if (!/^  \S/.test(line)) { blocks.at(-1).lines.push(line); continue; }
    const command = commandOf(line.trim().split(/\s+/));
    if (!command) throw new Error(`USAGE line names no command: ${line}`);
    blocks.push({ command, lines: [line] });
  }
  const bare = Object.keys(COMMANDS).filter((name) => !blocks.some((b) => COMMANDS[b.command] === COMMANDS[name]));
  if (bare.length) throw new Error(`USAGE has no lines for ${bare.join(', ')}`);
  return { head: lines.slice(0, first), blocks };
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
// An alias (install) prints the blocks of the command it names.
const linesOf = (blocks, command) => blocks.filter((b) => COMMANDS[b.command] === COMMANDS[command]).flatMap((b) => b.lines).join('\n');
// No words: the head and one signature line per command. A command: its blocks in full, then the signature lines of
// the commands under it (builder → builder start, …).
function help(words) {
  const { head, blocks } = usageBlocks();
  const index = (of) => [...new Map(of.map((b) => [b.command, `  ${b.lines[0].slice(2).split(/ {2,}/)[0]}`])).values()];
  if (!words.length) return [...head, ...index(blocks), '', 'kickflip board --site <route> <command> --help prints one command in full: its flags, limits and what it prints.'].join('\n');
  const target = [3, 2, 1].map((n) => words.slice(0, n).join(' ')).find((key) => routeRecord(COMMANDS, key) || blocks.some((b) => b.command.startsWith(`${key} `)));
  if (!target) throw new UsageError(`unknown command "${words.join(' ')}"`);
  return [linesOf(blocks, target), ...index(blocks.filter((b) => b.command.startsWith(`${target} `)))].filter(Boolean).join('\n');
}

export async function main(argv, options = {}) {
  try {
    if (!argv.length || argv[0] === 'help' || argv.includes('--help')) { console.log(help(wordsOf(argv))); return 0; }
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
      console.error(command ? `${e.message}\n\n${linesOf(usageBlocks().blocks, command)}` : `${e.message} (kickflip board --site <route> --help lists the commands)`);
      return 2;
    }
    if (e instanceof store.BoardError) { console.error(e.message); return e.exitCode ?? 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
