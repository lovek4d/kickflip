// The build commands' lines of board.mjs's USAGE, which takes them in place: the builder, land, test, agent and
// merge commands that run a task's build to its land, with item stall, recommend and bump, then audit, arch,
// remind and push.
export const BUILD_USAGE = `  builder start <file>/<id> [--agent <name>] [--kind <claude|codex|prototype|grill|install|…>] [--label <who>]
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
      board made, or a handed-back build), and one a live headless builder holds. The pull launches a ready task's
      builder; the board restarts an In Progress task with nothing building in place
    [--dispatch]   --dispatch: the session runs this right before it launches an agent of any kind (build, prototype,
      grill) so the record is open at launch and the task reads starting; the agent's own builder start takes it up.
      On a record the tap or pull opened it changes nothing, printing "already open"; it refuses as a start
      does. --agent <other name> refuses while the tap's main record is open and not taken
      up. On a Todo task, every start but a planner's, a reviewer's or a read-only helper's refuses until the task reads
      ready, which follows the owner's Start or Reply, saying what to run instead. A build's start clears the task's Next. A build (--kind build, claude or codex) on a task not done and not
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
      builder's questions" when a call is of kind question, else "Verify the builder's judgment calls"; --next is
      refused there. It runs no test and returns at once: the board then runs the change's own tests and the repo's
      checks, or the repo's own test script whole, and the full suite when the task lands, and brings the builder back
      with the failing tests if one fails. A rebase or CI fix run's done runs its tests first itself. Else, on a
      board, the main build's record that keeps a worktree is made ready to land, as land does, --text its closing
      line, and this returns. The board then lands it, pushes the base branch when the repo has
      an origin, and closes the task and its ticket; on a GitHub board it pushes the task's branch,
      opens a draft PR and moves the task to it, and on a plain git remote pushes the branch for the owner's merge
      (item set --pushed). A refused land resumes the builder. A done that can't be made ready refuses with the reason
      and leaves the record open; one refused while another agent's record is open names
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
      commit subject); refused in any other shape before anything is pushed or squashed. On a task whose PR is open it
      replaces that PR's title; without it the title stays. builder verified takes it too
    [--body-file <path>]   the draft PR's body on a GitHub board, markdown with no length cap, apart from --text, the
      thread's line; the board keeps it until a finish puts it on the task's PR, so a hand-back's verify opens the PR
      with it. On a task whose PR is open it replaces that PR's body (gh pr edit); without it a new PR's body is
      --text and an open one's stays. builder verified takes it too, replacing the build's. Refused empty, with --dir,
      or on a helper's done
    builder takes --dir <dir> for an item file in <dir>; its records go in <dir>/agents
  builder stop <file>/<id> [--skill]   the orchestrator's stop of the task's run the board launched, its headless builder,
      lander or rebase run, with every process under it: the record stays open, marked stopped, so the server
      relaunches nothing and the task stays In Progress reading "build stopped by orchestrator" ("land …" while it
      lands), waiting on the orchestrator; the same words go in its thread. Prints what it stopped, one process a
      line. Refuses a planner, a builder a session started itself, or none running. With --skill it stops the /name the
      owner ran on the task instead and closes its record, leaving a build beside it. A rebase or CI fix run's
      builder done still testing or pushing stops too, its session gone or not, and the words add that a push already
      sent stays sent
  item stall <file>/<id> --reason "<why>"   the orchestrator's flag on a stale task it can't restart: the task stays
      in its lane reading red "stalled", an Action needed "stalled: <why>" with one push, waiting on nobody else; its
      run stops as builder stop stops it (nothing to stop when it is gone), its record stays open and stopped and its
      worktree stays, and it keeps its slot. Its thread reads "stalled by orchestrator: <why>". A message
      on the task clears it. Refuses a reason that names a wait for a condition (waiting for, until, once the host is
      quiet): that is item set <key> --blocked-until "<condition>", which waits on nobody and lights no Reply
  item recommend <file>/<id> <message id> (--text <md> | --file <path>)   a Slack, GitHub or Linear message on the
      task that names no kickflip but wants the owner's answer: the reply you recommend, as a private line in its thread
      (posted only by the owner's confirmed send from its footer), and the task reads Action needed, Reply to <Slack|GitHub|Linear> message,
      linking it; several read the first with +N. The message id is its event's, or the PR comment's its wait names. It
      ends that message's wait as reply --no-reply or pr skip would; a second one for the same message replaces the
      first. It clears when the hub reads the owner's own later message there (the Slack thread, the PR's inline thread
      or conversation, the Linear issue) or on their Dismiss, each with a grey line. A task key in it is refused
  land run <file>/<id>   the board server's own: its land pass runs this for each build ready to land, one land a task
      at a time, as land's steps say, closing the task with the words the build was made ready with. Refuses a task
      with no build waiting to land. A refused land resumes the task's builder. Run land or builder verified instead
  land stop <file>/<id>   the orchestrator's stop of the task's land and its suite: the board lands it no more until
      lander restarts it, and the task reads its land failed; one a headless lander or fix run runs stops that agent
      as builder stop does; the land a held task's Merge tap started stops alone, leaving the
      land queue, and the task's Merge shows again, reading "land stopped by orchestrator". Refuses while the land
      fast-forwards main, or a land in a session the board didn't launch
  land queue   the host's land queue in order: the land running, then each waiting, "(bumped)" on one a bump moved
  test [--dir <dir>] [--base <branch>] [--file <test file> …]   runs only the test files the change in the worktree at --dir (else the
      current folder) adds or edits since its merge base with --base (else main): in its commits, uncommitted edits
      and untracked files, or each --file (from --dir, or absolute) in their place, such as the ones a failed land
      names; the land runs the tests the change affects. A repo's own test script runs whole. Says how many it runs, or that there are none,
      and passes; fails naming each failing test and saving the TAP output under ~/.claude/kickflip/logs. With --site,
      for the task whose open build keeps that worktree, it writes the task's live status: its start and result in the
      status log, its progress every 2 minutes on the live status only. It waits while the host is busy, unless that
      task is bumped.
  test answer <file>/<id>|<run id> normal|leave|stop --text "<why>"   the orchestrator's answer to tests past their repo's
      time limit, by the task or, for the nightly suite's, the run its wait names. normal: they are only slow, so once the
      run ends the limit becomes its length plus 25%; leave: this run goes on and the limit stays; stop: it ends now, and
      its land or hand-back refuses as on a failure. The run waits for one until the orchestrator has been idle 15
      minutes, then stops
  item bump <file>/<id>   the task's bump, as the owner's Bump sends it (card-bump). A bumped task's land goes ahead in the land queue of every land not bumped,
      the bumped ones in the order they were asked for, without stopping the one running; a bump of a queued land says so in its thread ("land
      moved first by orchestrator")
  lander <file>/<id>   restart a task's land, as after one that failed or didn't reach origin: an open record closes as
      handed back, the server forgets its last land, and its next pass lands it with its relaunch to spend again. A
      land its builder was to fix lands as the build is, without that resume. Refused while the task is landing (land
      stop ends that), and with no open record, lander or land due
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
      then. It launches at once, on its task's slot; one with --writes works in its own worktree, branch
      <id>-<name> from the task's, so it needs the task's worktree. --model else builder pick's Claude model. Its
      lines carry its name. Launch board work and code writers this way; an Agent-tool subagent shares your folder,
      so it only reads.
  agent wait <file>/<id> --name <n> [--agent <me>] [--timeout <minutes>]
      blocks until the helper's builder done, then prints its --text and, for one that writes, its branch. Refuses
      after --timeout (9) minutes, saying whether it runs or waits to launch, and once its process is gone without
      done
  agent merge <file>/<id> --name <n>   merges a done helper's branch into the task's worktree and removes the helper's
      worktree and branch; on a conflict it names the files: resolve, commit and run it again
  builder call <file>/<id> <judgment call> [--kind question|not-caused] [--check <check>]… [--agent <name>]
      appends one line to the agent's open builder record: a judgment call as the builder makes it; refused with no
      open record. --kind question makes it a question for the session, read as "Question: …". --kind not-caused, on a
      fix run, says why each --check, a failing check of the run by its exact name, fails without the change; verified,
      those checks start no fix run on that head again. A builder start on a record with unverified calls resumes that
      build, keeping its calls and worktree. The thread shows them, collapsed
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
      thread line, and a call of kind question, "<ask> (deferred to the owner)", on the asking agent's record. After its review
      the session puts it to the owner as a task question with "ask": "<ask>"; builder verified refuses until then
  builder asks <file>/<id> [--wait] [--timeout <min>]   prints each ask, then its answer, its deferral or "waiting on
      the orchestrator"; --wait blocks until none is waiting, and after --timeout (9) minutes says so and fails: run
      it again. News for the builder or a pause ends the wait early
  builder resume <file>/<id> --text <t> [--quote <id>]   the session's words for the task's builder, In Progress
      or In Review; --quote <event id> puts the owner's message, word for word, ahead of them (--text
      optional then). To a running one they are news: its next command (progress, call, ask, asks --wait), its hook
      or its done's refusal prints "New on <key> while you build: …", and the thread reads "Passed to the builder:
      <t>". On a handed-back build, or an In Review one (In Progress until its done pushes to its PR or
      lands), the board server resumes the builder's own Claude session with them and the news since, in the worktree
      it kept. An In Review task with no open PR stops waiting for the owner's Done or Merge. Refuses a landed or
      merged build, one landing, and one whose worktree is gone. Owner messages and item notes reach a running
      builder as news by themselves
  builder verified <file>/<id> [--agent <name>] [--note <t>] [--title <t>] [--body-file <path>]
      the session's mark that it checked the record's calls; land refuses while any record on the task has a call
      after it. On a handed-back build (not done, no builder open, every call verified) the board lands it
      next, --note its closing line (else "Judgment calls verified."), and this returns at once: the outcome comes as
      the task's thread line and event, and a refused land resumes its builder. While a question on the task is open
      it says so and the task waits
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
      text; it refuses first what that close would. With --site it makes the task's build ready and returns: the board
      lands it next, its outcome the task's thread line and event. That land is builder done's finish: the push
      after a land, and on a GitHub or plain-remote board the branch push (and draft PR) instead of the fast-forward.
      --dir is the folder of an item file off the board, whose builder record names the worktree; naming the task's own
      worktree is the same as leaving it out. With --site it lands and closes the task the same way, so with Auto merge
      off it waits for the owner's Merge.
      --owner-step <t>, as builder done takes it, keeps the landed task in In Review on that step until the owner's
      Done, or until its --check passes.
  merge <file>/<id> [--after-approval "<why trivial>"] [--confirmed <event id>]
      merges the task's PRs (gh pr merge --squash) in its order and records it merged, once GitHub reads every open
      one approved, its checks green with none pending and its merge state CLEAN, the test the Merge button uses; a
      merged or closed PR is left as it is. Refuses, naming each reason ("pending: 2 checks"), commits after the
      newest approval unless --after-approval says why they're trivial (its closing line says so), and a task with
      manual steps unless --confirmed names the owner's message saying they're done, by the id item thread prints
      after "love"; its words go in a thread line. A refusal also goes in the thread while the owner's Merge
      waits. On a task with no PR waiting for the owner's Merge, which the board server runs on the tap: rebases onto
      the base as it is now, reruns the tests, fast-forwards, pushes and closes the task; a conflict or
      failing tests launch a headless lander that lands it
  arch file <file>/<id>   turns the architecture review audit task's answered findings into tasks: titled with the
      picked option's label, its detail, practice and the owner's note as notes, each a Child of the audit task and
      after it, its question resolved "Filed as <ref>."; a Skip pick resolves its question alone. Prints "filed: <ref>
      from <id>", "skipped: <id>", and "waiting: <ids>" while any are unanswered; once none is, it closes the audit
      task as done with the board's Close switch on, and otherwise leaves it waiting for the owner's Done
  remind <file>/<id> --when done|needs-you   a one-shot reminder the owner asked for in words ("let me know when it
      lands", "tell me when it needs me"): stored on the task as remind_when, with a Reminder line in its thread,
      replacing one it has; refused on a task already done. The board server pushes it once, when the task
      reaches Done (done, unless the owner sees the board) or gains Action needed or a question (needs-you), then
      clears it; a needs-you one on a task that closes ends with no push. The owner's bell on the task stays on, and
      its push of that same event is the reminder's too
  remind <file>/<id> --cancel   takes the task's reminder off, with a line in its thread
  push --kind reminder --title <t> [--body <b>] [--url </route/path>] [--tag <tag>]
      runs kickflip push with these flags, and exits with its code. A session pushes only a reminder the owner asked
      for in words ("push me when it's all done"): the board server pushes a belled task's changes, and anything else
      goes on the board, so any other --kind is refused. While notifications are off every push is dropped
    KICKFLIP_PUSH_CMD='["<cmd>","<arg>"]' replaces \`node ../../bin/kickflip.mjs push\`; the flags follow it`;
