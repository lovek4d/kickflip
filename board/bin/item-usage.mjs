// The item commands' lines of board.mjs's USAGE, which takes them in place: the commands that edit, add, split,
// note and triage tasks.
export const ITEM_USAGE = `  item set <file>/<id>   edits the item in its item file. A task has no status: it stores its lane, which a build's
      start, a handover and a block move, and the board server moves the rest, each with a thread line; --status is
      refused. Only --done closes a task, and only while the Close switch is on; otherwise Done is the owner's tap, and
      reply --close waits for it
    [--done --text <t>]   marks the task Done with <t> as its closing line, then a line naming the Close switch and a
      record on the task (audit <key>). Takes --ref and no other flag. Only the orchestrator, while the Close switch is
      on (Board settings' Overrides, else Hub settings' Autonomous). Refused on a task already Done, one the owner
      reopened, one with an open question, one waiting on the owner's step or a release, and while an agent runs on it
    [--next <t> | --clear-next]   an empty --next "" clears it, as --clear-next does naming another unfinished task
      requires it in --blocked-by. A close clears it. One set on a landed or closed task is
      what is left: the task waits in In Review on it until the owner's Done or --clear-next, the tasks it blocked
      free; refused once the owner's own Done closed the task, until their Reopen
    [--pr <n> | --pr <owner/repo#n>]...   adds a PR to the task, a bare number in the board's repo; repeatable, and
      never replaces one. Each PR gets its own badge and polling; the least-ready decides the task's lane
    [--unpr <n> | --unpr <owner/repo#n>]   takes a PR off the task, one the hub found on its branch for the wrong
      task; a task left In Review on nothing goes back to Todo. Give a task sharing its ticket one of its own with
      --new-ticket first, or the hub finds the PR on its branch again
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
      thread, which reads backlog until the owner writes on the task. Like --title, --ticket and --new-ticket, refused on an ask edited after you read it, as reply is.
      Refused on a task in another lane, whose phase the board sets, and as --state, its old name. Staging is the
      board's, set by the owner's Start or their Reply on a ready task, so --phase staging is refused. ready
      refuses a task not staging or ready, a Quick build ask's too, which item triage stages; and a task with an open
      question, and a task without --size or a notes file, since a builder starts from it; it resolves the task's
      answered questions. grilling, prototyping or researching on a discussing, staging or ready task owes your
      brief for that round's planner, which the board starts from it. A ready task whose block ended waits on your re-check: ready
      again with --text "<what you re-checked>", which goes into its notes, releases it to the pull
    [--blocked | --unblocked] blocks or unblocks the task on the owner's words; the board server records the
      owner's own Block and Unblock taps, a timed Block included. A later --blocked/--unblocked overrides a tap
    [--ticket <id> | --new-ticket]   links a ticket in the board’s source, or makes one there from the title and
      notes; the key stays. A ticket is one open task's, so one another open task holds is refused; --new-ticket on a
      task sharing its ticket gives it one of its own, part of the shared one
    [--title <t>]   renames the task
    [--owner-step "<step>"]   a step only the owner can do once it lands, which the task then waits on in In Review;
      a task going ready says so in its thread. "" takes it off with its check, and closes a landed task it held
    [--check "<name> <args>"]   adds or changes the code check on the task's owner step, as builder done --check takes
      it, clearing a broken mark; --check "" removes it. Refused on a task with no owner step
    [--size small|large] [--model opus|sonnet]   what builder pick reads while the hub's Claude model is Auto: a small
      task gets Claude Sonnet, any other Opus, and --model wins over --size; "" clears either
    [--blocked-by <id>,<file>/<id>]   replaces its Blocked by list; --blocked-by "" clears it. Also another board's
      task, <route>:<file>/<id>, which its close unblocks, or a PR, #<n> in the board's repo or owner/repo#<n>, which
      its merge or close unblocks
    [--blocked-until "<condition>" | <time>]   blocks it until a condition an agent can check, which the
      orchestrator checks on its passes over the tasks, or until an ISO time such as 2026-11-04T09:00 (the host's
      local time without an offset; a past time is refused), stored as UTC. Within a minute of the time the board
      server ends the block itself, with a thread line and card-unblocked {key, until} once nothing else blocks it.
      --blocked-until "" clears either, which threads and emits card-unblocked {key} once nothing else blocks it
    [--block-reason "<reason>"]   why it is blocked, by its deps or its condition, which goes when the block does;
      --block-reason "" clears it. A block on a task In Progress keeps it there and asks its running build to pause
      at its next stopping point; one In Review stays, unlanded
    [--working "<what>"]   takes it as your topic with the text: its card reads working… with the text where
      thinking shows, until your next thread line, reply or notes on it, or --working "", which releases it
    [--parent <file>/<id>]   sets its Parent, refusing itself or a task below it; --parent "" clears it
    [--related <id>,<file>/<id>]   replaces the tasks it is Related to, which both tasks show; --related "" clears it,
      on both
    [--relate <id>,<file>/<id>]   adds tasks to its Related to, keeping the rest
    [--unrelate <id>,<file>/<id>]   takes tasks off its Related to, on both tasks; neither goes with --related
    [--tag <tag>,<tag>] [--untag <tag>,<tag>]   puts tags on it and takes them off, each a line in its thread; a tag
      is board-only free text, 48 characters at most, the same tag whatever its case
    [--reviewer <name>,<name>] [--unreviewer <name>,<name>]   adds people of the hub's reviewer list to this task
      beside the board's own reviewers and takes them off, by name, Slack member ID or GitHub login, each a line in its
      thread; they get this task's PRs alone, their links and digest. It messages people, so only on the owner's word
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
    A close also prints "related ready: <file>/<id>" for each open ready or staged task it relates to, blocks or is
    blocked by: a ready task never expires, so update its notes with item notes where what landed changes them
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
    [--blocked-until "<condition>" | <time>]   blocks it as item set's
    [--blocked]   blocks it until unblocked, as item set's
    [--size small|large] [--model opus|sonnet]   as item set's
    [--tag <name>]…   as item triage's: live tags only
    A task you file goes to Todo in the phase you give it; look first for one that covers it. A split takes
    --parent <key> --split: --phase staging, with a Marked as staged line, for your judgment, while the Parent is
    staged and stage-splits is on, else --phase discussing. The other form is refused
  item add <file> --ask <request> --by builder|planner --parent <file>/<id> [--relate <ids>] [--blocked-by <ids>]
    [--blocks <ids>] [--request grill|prototype|visual|reviewer|research]
      a request the Parent's builder or planner made, in plain text: filed at once as a Triaging T-<n> task in
      <file>'s Todo, born with the links it carries, which waits for your item triage. --request makes it owe that
      agent's brief, as the owner's New task does. Its thread opens with "From <ref>'s builder". Refuses --title,
      --notes, --phase and the rest triage decides. Prints "<label> added as <key>, Triaging". It links each task the
      request names, as --title's notes do; --blocked-by and --blocks only order it
    [--parent <file>/<id>]   the task it came from: a split, a follow-up, something found while building it. Its
      Parent lists it in Children, and the threads read Created ticket and Created from, blue. A task from the + or
      New task has none
    [--split]   with --parent, a split of that task: copies its gates, the owner's prototype answer, so its grill
      never asks it again
    [--relate <id>,<file>/<id>]   the tasks it touches, worth reading together, neither causing the other; nothing is
      inherited
    [--phase discussing|grilling|prototyping|researching]   files it at once, as item set's --phase, discussing in backlog; the session's
      own form, linking it with --relate in the same call. Never ready: a task goes ready only from staging
    [--text <t>]   with --phase discussing, required: the task's first thread line, after Created from, in the same
      write; it reads the owner's turn
    [--implement]   with --phase discussing and --text: the first message is the Start ask, as thread --implement
      marks it. A --text that asks the owner to tap Start is refused without it
    [--from-ask <eventId> --text <t>]   files the task from that ask in this one command, as item set's --from-ask,
      refusing an ask that is already a task, and a Quick build ask: no grill starts before the ask is on the task,
      which takes the ask's place in Todo. Needs --phase On a board --phase is required, so no task an agent adds
      reads New
    Without /<id>, a task is keyed T-<n>, the next on the board, and a ticketed task takes its ticket's
    id (GH-<n> for issue #n); pass an id only to import a task. Prints "<label> added as <key>": use the key in later commands
  item split <file>/<id> --into "<title>|<notes.md>" [--into …] [--chain]   files a split in one call: each
      --into slice as item add <file> --title … --notes-from … --parent <file>/<id> --split would, staged while the
      split stages (Automatically stage split tickets on and the task staging), else in backlog, then closes the
      task as Done, "Split into" those, each open task waiting on it moving to wait on them. --chain blocks each slice by the one before. Every notes file is
      read before any slice is filed. Prints "<file>/<id> split into <keys>"
  item implement <file>/<id> [--quote <event id>]
      stages a Todo task as the owner's Start tap does, on their words on it plainly asking for a build ("build
      it", "go ahead and implement", a conditional one too: set its block first with item set). --quote names that
      message of theirs on the task, by the id item thread prints after "love", and any other is refused. Writes
      "Start on your words" in the thread. With no --quote,
      only while the owner has Auto start on (settings: auto_implement), stages any task you judge ready, and
      writes a line naming the switch; refused on a task with an open question, or whose Start the owner cancelled
      with nothing written since. Both leave an implement-override record (audit <key>), are refused on a task already
      staged, ready or past Todo, or still New or Triaging, and keep a blocked task's block; open questions don't refuse --quote
  item reopen <file>/<id> --text "<why>"   takes a Done task back to In Review and reopens its ticket, as the owner's
      Reopen does, with the line "Moved to In Review: reopened, <why>". To restart its work, run builder
      resume instead, which takes a Done task straight to In Progress with a new builder on a new branch. Refuses a
      task not in Done, and one whose every PR closed unmerged
  item review <file>/<id> --text "<why>"   sends an In Progress task with no builder running to In Review, where it
      waits for the owner's Done, with the line "Moved to In Review: sent to review, <why>". It clears the task's Next
      and closes the record of a build you stopped; the worktree stays, so builder resume can take the task back.
      Refuses while a build runs or is about to resume, is handed back or waits to land, and a task with a PR or a
      pushed branch. Both moves and builder resume are the orchestrator's own, with no switch
  item thread <file>/<id>   prints the task's thread in order, one line each: the owner's messages, Start and
      Reply words and answers, each "love (<event id>):" for a command that names one, and the board's and agents' lines. The owner's record: notes never copy it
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
      visual, which files as discussing does for the visual's brief) and the links as item set's and item add's, which sorts the New
      or Triaging task and ends its intake wait. Posts nothing in its thread: the owner's message reads thinking until your first
      reply. Investigate after: notes, questions, a reply, ready. A Quick build ask (the owner's Start, from New
      task or on its New card) takes no --phase but staging: it lands staging with a Marked as staged line, the tap
      kept, and you judge it as any staged task Refuses a task already sorted, and an ask edited after you read it, as
      reply does
    [--tag <name>]…   puts one of the board's live tags on it, a Tagged line in its thread: only where the tag
      obviously fits, as the intake wait lists them with cards that carry each; most tasks get none. Refuses a name
      that is no live tag, so it makes none
    [--fold-into <file>/<id> [--text <t>]]   for a duplicate, in place of the rest: merges the task into that one
      as item relate-ask does, the ask's thread naming it and its thread reading "Triaged: folded in <ref> "<title>";
      <text>"
  item relate-ask <eventId> <file>/<id> --summary <t>   folds an ask about an existing item into it: the New task the
      ask became goes, its message and thread show in the item's thread marked Moved, then the summary line, and the
      owner's banner names the task it merged into. Refuses an ask whose task is sorted. Again with another item moves
      it there. Refuses an ask edited after you read it, as reply does
    [--title <t>]   names the merge in the owner's banner`;
