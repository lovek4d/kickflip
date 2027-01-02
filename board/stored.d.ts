// The shapes a board stores on disk, for the type check (tsconfig.json). JavaScript modules name them in JSDoc:
// /** @typedef {import('./stored.d.ts').Item} Item */
// [Types are checked from JSDoc and .d.ts in plain JavaScript](../docs/adr/2026-12-09-1548-types-are-checked-from-jsdoc-and-d-ts-in-plain-javascript.md).
// A field is optional unless every stored record has it. Times are ISO strings. A value typed unknown has no shape
// written down yet: shape it here when code reads into it.

// A Visual request on a card, by its event's id (a New task's, its ask's), with what the owner sent with it.
export interface VisualRequest {
  id: string;
  at: string;
  text?: string;
  files?: unknown[];
  question?: string;
  note?: string;
  choice?: unknown;
  /** when each reader's brief that takes it was written, the brief's own at */
  readers?: string[];
}

// An owner's request a brief answers: its event's id (a New task's, its ask's), and the question it was tapped on, if any.
// One read from a brief written before events were stored has the question alone (todo-phase.mjs requestsOf).
export interface BriefRequest {
  event?: string;
  question?: string;
}

// A planner's brief on a card, owed (no brief yet, questions.mjs oweBrief) or written (written-briefs.mjs writeBrief), or the
// owner's skill to run (skills.mjs skillEntry), whose words are its ask.
export interface ItemBrief {
  kind: string;
  at: string;
  tap?: boolean;
  skill?: string;
  // The task was filed for this reader, so its report is the task's own work, not a read beside it (agent-kinds.mjs runsBeside).
  own?: boolean;
  ask?: { text?: string; files?: unknown[] };
  asks?: unknown[];
  // The owner's requests its agent answers, which what it hands back ends (hand-back.mjs), oldest first.
  requests?: BriefRequest[];
  // The orchestrator stopped the agent that ran on it, so it is owed again (stopped-brief.mjs giveBack).
  stopped?: boolean;
  // model, and a reader's report and skills, as item brief named them (skills.mjs briefRuns); report page is a report that
  // is a page, and none a markdown one. resume, the earlier run it carries on, by its start, with the model, thinking level
  // and owner's skill that run keeps; or fresh, a new agent chosen over one that could resume (resumable-runs.mjs pickRun).
  brief?: { heading?: string; text?: string; at: string; model?: string; report?: 'page'; skills?: string[]; fresh?: true; resume?: { run: string; model?: string; effort?: string; skill?: string } };
  // Never stored: the runs an owed brief can resume, as the board is read (snapshot.mjs, resumable-runs.mjs withEarlierRuns).
  earlier?: { run: string; says: string }[];
}

// The land of a card's build, which land-state.mjs alone writes: one of LAND_STATES, since when, and what that state
// keeps. A card whose build runs for the first time, waits on the orchestrator's check, or whose work went to review, has
// none.
export interface Land {
  state: string;
  since: string;
  /** checking, and fixing and failed after a check that didn't pass: the hand-off being checked, when it was made and the
   *  commit its check stands for. Any other land has none */
  check?: { at: string; commit: string };
  /** landing: the process that runs the land */
  run?: { pid: number };
  /** fixing: who the builder is at it for, a refused land (land), a check that failed (check) or the orchestrator's builder resume */
  from?: string;
  /** fixing and failed: what the land hit */
  reason?: string;
  /** failed: BY_OWNER when the owner stopped it (stop-words.mjs) */
  stopped_by?: string;
  /** verified: the tasks whose fix of the base branch it waits on, by key (finish.mjs waitOnMainFix) */
  fix?: string[];
  /** verified: why its last land was refused, when the board can't resume its builder with that (landable.mjs) */
  refused?: string;
  /** verified: when GitHub's hourly limit, which refused its last land, resets; the land waits until then */
  limited?: string;
  /** unpushed: the base branch that didn't reach origin, and git's reason */
  base?: string;
  error?: string;
  /** landed: the commit it landed, none when there was nothing to land; landing: that commit once it is on the base branch */
  sha?: string;
  /** any state: the land's test runs in order, kept through each move; none before the first */
  tries?: LandTry[];
  /** any state: each time the build landed or tried to, in order, kept through each move as the tries are */
  times?: LandTimes[];
}

// One run of a card's land from its start to its end (land-state.mjs moveLand, endTimes). Its test runs are the land's
// tries that started in between.
export interface LandTimes {
  asked: string;
  /** each wait for a test turn and a host that isn't busy, before a test run; no to while it waits, or once it stopped waiting */
  waits?: { from: string; to?: string }[];
  /** when the commit was on the base branch, or the land stopped short of it; none while it runs */
  ended?: string;
  /** how it ended, one of LAND_ENDS */
  end?: string;
}

// A test run of a build before it is handed back (finish.mjs testHandBack), which is no land's.
export interface HandBackTests {
  asked: string;
  /** when its tests started, its wait over */
  at: string;
  /** none while it runs or once it was stopped, and so is result: passed or failed */
  ended?: string;
  result?: string;
}

// One test run of a land (land-state.mjs startTry, endTry).
export interface LandTry {
  at: string;
  /** when it passed or failed; none on one stored before ends were kept */
  ended?: string;
  /** first; base-moved (since the last try passed); tests-failed; stopped (the last try never ended); or build-changed */
  why: string;
  /** base-moved: the base branch that moved */
  base?: string;
  /** passed or failed, none while it runs or once it was stopped */
  result?: string;
}

// A test run that ended: when, its whole length, and each test file's seconds (none for a test script's run).
export interface TimedRun {
  at: string;
  seconds: number;
  files: Record<string, number>;
  /** the run's id past its limit (PastRun's key), none for one that stayed within it */
  id?: string;
}

// One of a repo's two test time limits.
export interface TestLimit {
  minutes: number;
  /** the runs it follows, the oldest first (test-limits.mjs KEPT_RUNS) */
  runs: TimedRun[];
  /** its last change: raised by a run called normal, lowered by its runs, or moved from a board's old setting. seconds
   *  is the length it followed, reason the orchestrator's, site and key the PastRun's it was given for, whose board's
   *  tasks its words name */
  changed?: { at: string; from: number; why: 'raised' | 'lowered' | 'moved'; seconds?: number; reason?: string; site?: string; key?: string | null };
}

// What a refused land or check hit (checks.mjs landRefusal), kept where it is refused: the files a rebase onto base
// conflicts in, the names of the failing tests, or why a run that names no test failed.
export type LandHit = { base: string; files: string[]; tests?: undefined; error?: undefined }
  | { tests: string[]; files?: undefined; error?: undefined } | { error: string; files?: undefined; tests?: undefined };

// A test run past its repo's limit, as it stood at the limit.
export interface PastRun {
  repo: string;
  suite: 'land' | 'nightly';
  /** the board's folder, and the task's key when the run is a task's */
  site: string;
  key: string | null;
  name: string;
  /** the limit it ran under */
  minutes: number;
  /** the test files still running */
  running: string[];
  /** the lengths in seconds of the runs before it */
  last: number[];
  grew: { file: string; from: number | null; to: number }[];
  /** the end of its output */
  tail: string;
  at: string;
  /** the process running the tests */
  pid: number;
  /** fix: a stop's, what the builder should fix, for the refusal it gets */
  answer?: { choice: string; reason: string; fix?: string; at: string };
  /** it passed before anybody answered, so it can still be called normal */
  ended?: TimedRun;
}

// ~/.claude/kickflip/test-limits.json (test-limits.mjs): each repo's limits by its key, and the runs past one by id.
export interface TestLimits {
  repos: Record<string, { land?: TestLimit; nightly?: TestLimit }>;
  past: Record<string, PastRun>;
}

// A resume point on a line of a run (resumed-rows.mjs): where a new row of it may begin.
export interface Resume {
  /** land, orchestrator or pr (a builder resume's), a pause's cause, lander, landing (a land's start) or retest */
  from: string;
  /** how many lines the run's notes held then, null where the resumed part keeps none */
  notes_from: number | null;
  /** how many entries of what it was told (Told) came before the resumed part */
  told_from?: number;
  /** retest: its try's why and base (LandTry), and the tasks, by key, whose lands moved that base */
  why?: string;
  base?: string;
  landed?: string[];
}

// data/main-fixes.json (finish.mjs mainFix): each ask filed for tests failing on a base branch, by its event id.
export type MainFixes = Record<string, { base: string; files: string[] }>;

// data/main-fix.json (main-wait.mjs answerMain): by <repo>@<branch>, the task named to fix its failing main, and since
// when the failure it answers had stood.
export type MainAnswers = Record<string, { failed_since: string; task: string }>;

// A stretch a task waited on the owner (owner-waits.mjs): on, the kind of its action (ACTION_KIND), and no to while it
// still waits. A wait on a question's answer is in the question's own times.
export interface OwnerWait {
  on: string;
  from: string;
  to?: string;
}

// A builder resume's words, the orchestrator's summary of them with it.
export interface ResumeWords { at: string; text: string; summary?: string }

// A card in an item file's items[] (cards.mjs loadItemFile, setItem, addItem).
export interface Item {
  id: string;
  title: string;
  /** what its title says it is, stored as the title is given (commit-message.mjs titleType): ask, or a commit type */
  type?: string;
  /** the onboarding task it is (onboarding.mjs): scripts (test and build), test, build or target; older ones release or docs */
  onboarding?: string;
  /** it stays on the board: no ticket is made or linked, and one it holds is neither written to nor heard from */
  no_ticket?: boolean;
  lane: string;
  phase?: string;
  /** the Todo phase a card past Todo left, which it takes back when it returns (lane-of.mjs backInTodo) */
  todo_phase?: string;
  /** since when the task reads discussing in place of backlog: the owner's first message or answer after it was filed, a planner's finished round, or its ticket's move to Todo in Linear (lane-of.mjs talk); its ticket's move back to Backlog clears it (untalk) */
  talked_at?: string;
  ready_at?: string;
  plan?: string;
  created?: string;
  lane_at?: string;
  notes?: string;
  size?: string;
  risk?: string;
  parent?: string;
  /** a split of its Parent (item split, --parent --split): its ticket is part of the Parent's */
  split?: boolean;
  deps?: string[];
  related?: string[];
  /** the tasks the owner chose to keep it beside, by key, when asked if one replaces the other (replace.mjs keepBoth) */
  kept_with?: { key: string; at: string }[];
  tags?: string[];
  /** the card's own reviewers, by their id on the hub's list (review.mjs) */
  extra_reviewers?: string[];
  /** when the board's default reviewers joined them, which happens once (review.mjs fillReviewers) */
  reviewers_filled_at?: string;
  /** when its last reviewer was taken off, which leaves its merge to the owner until one is added (review.mjs keepReviewers) */
  reviewers_removed_at?: string;
  prs?: unknown[];
  ticket?: string;
  ticket_created?: boolean;
  ticket_retry?: unknown;
  /** set with a Done's or Reopen's owed move, until a failed try of it has its thread line */
  ticket_unsaid?: boolean;
  ticket_pulled?: unknown;
  /** filed from an outsider's issue and waiting for the owner's tap (board/outsider.mjs) */
  outsider_wait?: { by: string; url: string };
  /** the task's place and its Linear ticket's, backlog or todo, as the hub's Linear poll last left them (tickets/ticket-phase.mjs) */
  ticket_placed?: { ticket: string; here: string; there: string };
  from_ask?: string;
  /** the board-reported event it was filed from, in place of a parent (task-origin.mjs) */
  from_event?: string;
  /** the overnight triage's own task: its notes name tasks without linking them (addNotes) */
  triage?: boolean;
  /** the investigation it owes, from item triage or item add (reader-waits.mjs investigationOwed) */
  triaged?: { at: string; phase: string; investigated_at?: string };
  sorted_at?: string;
  staged_at?: string;
  /** who or what let it start, one of CAUSES, and when; none while it owes its Start (go-ahead.mjs) */
  go_ahead?: { by: string; at: string };
  /** what the owner did there that the orchestrator hasn't been handed, oldest first (unseen-acts.mjs) */
  owner_acts?: { did: string; at: string }[];
  /** when the owner last cancelled its Start, until their next one (go-ahead.mjs) */
  start_cancelled?: string;
  ready_at?: string;
  ready_first?: string;
  round_at?: string;
  closed_at?: string;
  /** what closed it, one of CLOSES, and when, until it leaves Done (close-cause.mjs). was: each field the owner's Done
   *  changed, as it found it, null for one the task lacked, which taking that Done back restores (undo-done.mjs) */
  closed?: { by: string; at: string; was?: Record<string, unknown> };
  landed_sha?: string;
  nothing_landed_at?: string;
  land?: Land;
  /** the times and tries of each land it had before the one it has, oldest first, kept for good (land-state.mjs) */
  past_lands?: Pick<Land, 'times' | 'tries'>[];
  /** the test runs of its hand-backs, oldest first, kept for good */
  hand_back_tests?: HandBackTests[];
  held?: boolean;
  held_at?: string;
  filed_held?: boolean;
  next?: string;
  next_at?: string;
  next_on_questions?: boolean;
  owner_step?: string;
  owner_check?: { check: string; since: string; broken?: unknown };
  /** the orchestrator's ask for the owner's Start or Done, until the next thing said or done on the task (owner-ask.mjs) */
  waits_on_owner?: { on: string; at: string };
  /** when the owner was last asked for Done on a task with a build to land, which is held until it is sent on (done-ask.mjs) */
  done_asked?: string;
  /** every stretch it waited on the owner, oldest first, kept for good */
  owner_waits?: OwnerWait[];
  /** its own block, one record whoever set it (blocks.mjs): the words to check before it ends, if any */
  blocked_until?: string;
  /** when the block ends, or with words when they are checked: a UTC ISO time, the owner's Block's too */
  block_time?: string;
  /** when --blocked-until or the owner's words set it: a wait open before then was left on purpose (wait-owed.mjs) */
  blocked_until_at?: string;
  /** when its time came with words still to check */
  block_due_at?: string;
  /** a blocker that closed without landing, by name, until the orchestrator has checked the task still applies */
  unblock_check?: string;
  unblocked_at?: string;
  /** the owner's bell: one push each time the task goes idle (bell-step.mjs bellStep) */
  bell?: boolean;
  /** when Force run was put on, an ISO time; absent while it is off (forced.mjs forceStands) */
  force_run?: string;
  /** the orchestrator's words for the bell's next push, when written */
  bell_summary?: { at: string; text: string };
  /** the one event an orchestrator's reminder waits on: done or needs-you */
  remind_when?: string;
  last_reopened_at?: string;
  reopened_at?: string;
  // Reopened with nothing ever built for it, so it delivered nothing and its waiters still wait (lane-moves.mjs).
  reopened_unbuilt?: boolean;
  /** the keys of the tasks it was split into, by its newest item split (split.mjs) */
  split_into?: string[];
  // How many times a landed card reopened, counting its first round, which names its next branch (lane-of.mjs countRework).
  reworks?: number;
  // The builder resume that started a new build, its words in the build's brief, until Done (rework.mjs restartBuild).
  // after: what the build before came to, null for one that never landed. work: how what its worktree held that never
  // landed was taken in (carry-work.mjs).
  rework_run?: { at: string; text: string; after?: 'landed' | 'closed' | null; work?: 'carried' | 'conflicts' | 'left' };
  // The words of builder resumes that wait for the card's land or last run to end, oldest first, and why the last try to
  // take them up was refused (resume.mjs resumeWaiting).
  resume_waits?: { said: ResumeWords[]; failed?: string };
  // The PRs that had all closed unmerged when a new build started, which its lane no longer reads from.
  closed_prs?: unknown[];
  review_since?: string;
  // When a PR or a pushed branch was last handed over (cards.mjs changeItem): a build verified before it went to review.
  handed_over_at?: string;
  pr_comments?: unknown;
  /** no comment on its PRs from this time or before is written on it: on tasks from before each PR kept its own (shared/card-prs.mjs) */
  gh_since?: string;
  /** its PRs are being merged by process pid since at; no pid once that ended at at with its outcome unknown, failed why, or none when gh got no answer from GitHub (merge-card.mjs) */
  merging?: { at: string; pid?: number; failed?: string; tapped?: boolean };
  /** its draft PRs are being marked ready by process pid since at (ready-tap.mjs) */
  readying?: { at: string; pid: number };
  /** repo and dir are its land's --repo and --dir, which the Merge lands from */
  merge_ready?: { branch: string; at: string; repo?: string; tapped?: string; stopped?: string; stopped_by?: string };
  /** what auto merge was refused on its PRs (pr-refused.mjs) */
  pr_refused?: { repo: string; pr: number; head: string; why: 'merge' | 'update'; said: string; state?: string; read?: string | null; base?: string; onto?: string; at: string }[];
  /** the updates of its PRs' branches with their base, from the head it had: those auto merge asked GitHub for
   *  (hub/auto-merge.mjs), and a stack's, which the board pushed itself (stack-tend.mjs): to the commit it made, of what it
   *  took in, fix a change to a lower PR, approved the PR as it was, told its thread says the repo dropped that approval */
  pr_updates?: { repo: string; pr: number; from: string; base: string; onto: string; at: string; to?: string; of?: string; fix?: boolean; approved?: boolean; told?: boolean }[];
  /** its tested build, of, over the hub's Split PRs over, and how agent split it (split-build.mjs): parts from the lowest
   *  up, or whole, why it stays one PR; top the commit its last PR opens on (stack-open.mjs) */
  pr_split?: { of: string; from: string; branch: string; lines: number; limit: number; agent: string; at: string; parts?: { title: string; body: string; sha: string }[]; whole?: string; top?: string };
  /** its PRs as a stack on base, from the lowest up (stack.mjs): on the commit under it that a PR holds, on_base once it
   *  builds on base, away once it was merged by hand into the branch under it, conflict what it can't take in by itself; tap the owner's Merge that covers the rest, and the heads then */
  stack?: { base: string; prs: { number: number; branch: string; on?: string; on_base?: boolean; away?: boolean; conflict?: { head: string; onto: string; of: string } }[]; tap?: { at: string; heads: Record<string, string> } };
  /** when its first PR went up for review, on a board with rules of its own (apply-change.mjs) */
  first_pr_at?: string;
  /** repo is the PR's, for a run in a worktree for that PR alone (pr-run-tree.mjs), as fix_run's is; merge the commit a
   *  stack's PR merges in place of a rebase */
  rebase_run?: { pr: number; base: string; conflict?: string; at: string; repo?: string; merge?: string };
  /** the worktrees its rebase and fix runs had for a PR alone, base the branch each PR targets (pr-run-tree.mjs) */
  repo_worktrees?: { path: string; branch: string; repo: string; base: string }[];
  rebased?: { from: string; to: string; base: string; replayed?: unknown; at: string }[];
  fix_run?: { pr: number; fix: string; failing: string[]; at: string; repo?: string; base?: string };
  // By each PR head a fix run started on, its base's tip then (ci-fix.mjs ranOn).
  ci_ran?: Record<string, string>;
  // By each PR head a verified fix run ran on, the checks it found not caused by the change (ci-fix.mjs excuseChecks).
  ci_excused?: Record<string, string[]>;
  deps_ended?: unknown;
  no_reply?: Record<string, string>;
  branch?: string;
  base?: string;
  pushed?: { branch: string; at: string };
  worktree?: { path: string; branch?: string; repo?: string };
  briefs?: ItemBrief[];
  /** the owner's Visual requests nobody has shown a page or image for, oldest first (visual-requests.mjs) */
  visual_requests?: VisualRequest[];
  /** the task, by key, that meets every Grill, Prototype and Visual request made on this one up to at (covered-requests.mjs) */
  covered?: { by: string; at: string };
  gates?: Record<string, string>;
  release?: { version: string; tag: string; pkg?: string; since: string; state?: string; state_at?: string; url?: string; failure?: string };
  install?: { url: string; sha?: string; label?: string; built_at?: string };
  unfiled?: boolean;
  recommends?: { id: string; message: string; [field: string]: unknown }[];
  stalled?: { reason: string; at: string };
  manual_steps?: unknown[];
}

// An item file: the board.json "items" file, or a waves file.
export interface ItemFile {
  items: Item[];
  title?: string;
  repo?: string;
  reviewers?: unknown;
  last_task?: number;
}

// One of a question's options.
export interface QuestionOption {
  id: string;
  label: string;
  detail?: string;
  recommended?: boolean;
  existing?: unknown;
  diagram?: unknown;
  practice?: unknown;
}

// A question to the owner in data/owner.json's items[] (questions.mjs).
export interface Question {
  id: string;
  topic: string;
  question: string;
  context?: string;
  options: QuestionOption[];
  asked_at?: string;
  asked_by?: { role: string };
  answer?: unknown;
  resolved?: unknown;
  /** how it was resolved, where the board acts on it: the owner's Send or Start tap (domain.mjs RESOLVED_AS) */
  resolved_as?: string;
  /** on a past architecture review's question, the task filed from its answer, by key */
  filed?: string;
  resolved_at?: string;
  resolved_by?: unknown;
  /** what an agent handed back to answer the owner's request on it, a page or a place on the board (hand-back.mjs) */
  resolved_link?: string;
  /** the events of the owner's requests on it whose brief was dropped unanswered (dropped-requests.mjs) */
  withdrawn?: string[];
  round?: number;
  round_of?: string;
  reask_of?: string;
  next_gate?: unknown;
  source?: unknown;
  suggested?: { task?: string; [field: string]: unknown };
  url?: string;
  /** the asker says a question with no url is about none of its task's pages (prototypes.mjs checkPageLinked) */
  no_page?: boolean;
  urgent?: boolean;
  ask?: string;
  prototype_gate?: boolean;
}

// data/owner.json.
export interface OwnerFile {
  topics?: { id: string; title: string; summary?: string }[];
  items?: Question[];
}

// data/reply-times.json (reply-files.mjs): when each reply was written, by its file's name in data/replies.
export interface ReplyTimesFile {
  times?: Record<string, string>;
}

// saved.json in the folder of kickflip's scripts (build-script.mjs scriptsDirOf): when each was last saved, by its name.
export interface ScriptTimesFile {
  saved?: Record<string, string>;
}

// data/messages.json (messages.mjs): each message in a thread the orchestrator read, by its event's id, and when the board
// began to keep them. by is the command that answered it, null on one answered before then.
export interface MessageRecord {
  read: string | null;
  taken: string | null;
  answered: { at: string; by: string | null } | null;
}
export interface MessagesFile {
  since?: string;
  messages?: Record<string, MessageRecord>;
}

// A line of a card's thread, data/threads/<key>.jsonl (cards.mjs appendThreadLine, readThreadLog). A message has who
// and text; a status line kind and phase; a button's line command; an audit record call, result and reason.
export interface ThreadLine {
  /** when the board got it */
  ts: string;
  /** on the owner's: when they wrote it, by their device's clock, earlier than ts (made.mjs) */
  made?: string;
  who?: string;
  /** who acted (actor.mjs) */
  actor?: { role: string; run?: { key: string; agent: string; label: string } };
  text?: string;
  kind?: string;
  command?: string;
  /** a comment brought in that a bot wrote */
  bot?: boolean;
  /** a comment brought in from GitHub whose author is from outside the repo (hub/pr-report.mjs fromOutside) */
  outsider?: boolean;
  /** the images an agent attached to a message, as the owner's files are kept (uploads.mjs saveUpload) */
  files?: { name: string; url: string; path: string; type: string; size: number }[];
  card?: string;
  sendId?: string;
  /** on a line written under a tap's message: that message's sendId */
  saidWith?: string;
  phase?: string;
  run?: string;
  resume?: Resume;
  live?: boolean;
  test?: string;
  failed?: number;
  retry?: boolean;
  line?: string;
  of?: string;
  over?: boolean;
  pid?: number;
  planner?: boolean;
  agent?: string;
  detail?: string;
  // Whether detail says more than text, so the thread folds it (hub-lines.mjs keptDetail); absent on a line written
  // before it was stored.
  fold?: boolean;
  // Why a fault happened, as text gives it, where detail is a folded error that says more (hub-lines.mjs reasonOf).
  reason?: string;
  // A build-refused line's on an older thread: the hold that refused the start, so it stands as no refusal. None is
  // written now.
  hold?: 'manual' | 'usage' | 'busy';
  // A build-refused line's: BY_OWNER when the owner stopped the build before its builder ran (stop-words.mjs).
  stopped_by?: string;
  link?: string;
  log?: string;
  refs?: unknown[];
  questions?: unknown[];
  ticket?: { id: string; url?: string };
  script?: { id: string; [field: string]: unknown };
  implement?: boolean;
  close?: boolean;
  via?: string;
  call?: string;
  result?: string;
  reason?: string;
  inputs?: Record<string, unknown>;
  ask?: string;
  deferred?: boolean;
  // A builder's ask or its answer: what the thread shows of text (builder-asks.mjs).
  summary?: string;
  fault?: boolean;
  findings?: unknown[];
  intake?: Record<string, unknown>;
  into?: string;
  title?: string;
  waitFor?: string;
  recommend?: { id: string; source: string; url?: string };
  /** the triage's own line on a task it folded an ask into (asks.mjs triageItem), which is no work on that task */
  triaged?: boolean;
  /** pr rereview's ask of an approver to look again (pr-comments.mjs askRereview), head the commit asked at */
  rereview?: { repo: string; pr: number; who: string; head: string };
  /** a shown prototype's (prototypes.mjs showPrototype): its recorded topic */
  topic?: string;
  /** a visual's or a shown prototype's: the link of the task's page of its kind it is a new version of (checks.mjs replacedPage) */
  replaces?: string;
  /** a page's, or a message's with images: the Visual requests it answers, by event id; none when it was shown unasked */
  visual_requests?: string[];
}

// A judgment call a builder recorded on its run.
export interface RunCall {
  at: string;
  text: string;
  /** a call the board acts on: a question left open, or failing checks the change didn't cause (land-records.mjs CALL) */
  kind?: string;
  /** not-caused: the fix run's failing checks it excuses */
  checks?: string[];
}

// Tokens by how they are billed.
export interface Tokens {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

// What one agent run came to, kept for good on its record once its process is gone (run-figures.mjs). null is unknown.
export interface RunFigures {
  /** the run's log by name, which names the run */
  log: string;
  /** builder, lander, rebase, fix ci, or a planner's or helper's kind */
  role: string;
  kind: string | null;
  model: string | null;
  /** the thinking level it ran at, "default" for none passed; missing: not kept */
  effort?: string;
  started: string | null;
  ended: string | null;
  /** the time it worked, its waits on background tasks left out */
  ms: number | null;
  /** USD */
  cost: number | null;
  tokens: Tokens | null;
  end: 'finished' | 'failed' | 'stopped' | 'crashed';
  /** failed and crashed: what its log says of it */
  why?: string;
}

// A launched run whose figures aren't kept yet, in data/open-runs.json by its log's name (run-figures.mjs trackRun):
// its record, from the site's folder, and what that record said at the launch.
export interface OpenRun {
  file: string;
  pid: number;
  at: string;
  role: string | null;
  kind: string | null;
  model: string | null;
  effort?: string;
}

// data/orchestrator-usage.json (orchestrator-usage.mjs): the calls of the board's orchestrator by local day, and how far
// each of its sessions' transcripts is read. cost is an estimate in USD of the calls whose model has a price; unpriced
// counts the others. priced is the models that had a price when the file was last written.
export interface OrchestratorUsage {
  days?: Record<string, { calls: number; cost: number; unpriced: number; tokens: Tokens }>;
  sessions?: Record<string, { offset: number; last: string | null; at: string }>;
  priced?: string[];
}

// One message a run was told (run-notes.mjs).
export interface Told {
  id: number;
  at: string;
  /** brief, pause (the words it resumed with once a pause cleared), ask (its own question), orchestrator, owner, notes, land or check */
  from: string;
  text: string;
  /** how many lines the run's own log held then */
  line: number;
  /** when its agent got it; one with none waits for it */
  read?: string;
}

// An agent's run on a card, agents/<id>.json or agents/<id>@<agent>.json beside the item file (runs.mjs builderFile).
export interface RunRecord {
  label: string;
  started: string;
  /** what builder start printed to the agent that opened the record, by which the SubagentStop hook knows it */
  start_id?: string;
  kind?: string;
  model?: string;
  /** the thinking level its session started at, "default" when Claude Code decides (headless.mjs launchLevel) */
  effort?: string;
  done?: string;
  eta?: string;
  session?: { id?: string; pid?: number; log?: string; at?: string };
  worktree?: { path: string; branch: string; repo: string };
  /** when the orchestrator was last woken for a look at it (run-looks.mjs) */
  looked_at?: string;
  /** when the orchestrator left it be while quiet (leave.mjs), and when it was last active then */
  left?: { at: string; silentSince: string };
  brief?: ItemBrief;
  calls?: RunCall[];
  verified?: { at: string; note?: string; title?: string };
  // The finish of a build with no calls to verify, made ready to land (ready-land.mjs readyLand), by whom (actor.mjs).
  finished?: { at: string; text: string; title?: string; by?: Record<string, unknown> };
  summary?: string;
  // builder done's --title, kept with the summary: the landed commit's subject when verified names none (ready-land.mjs).
  title?: string;
  notes?: string;
  note?: string;
  // The file beside the run notes that holds what the run was told (run-notes.mjs tell): {entries: Told[]}.
  told?: string;
  // taken: its resume is under way (build-resume.mjs resumePaused). A planner's stands on its closed record until its run
  // resumes (planner-resume.mjs).
  pause?: { cause?: string; words?: string; at?: string; by?: string; until?: string; paused?: string; phase?: string; taken?: boolean; failed?: { at: string; error: string } };
  // Each pause a planner's run resumed from, oldest first: when it stopped and resumed, and the log of the part it ended.
  pauses?: { cause: string; paused: string; resumed: string; log?: string }[];
  // by: BY_OWNER on the owner's stop, none on the orchestrator's (stop-words.mjs).
  stopped?: { run: string; at: string; by?: string };
  // pr: the open PR an In Review task's build resumes on (resume.mjs goOn). taken: what came off the record as
  // its resume began, while that is under way (build-resume.mjs takeRerun). summary: the orchestrator's of its words.
  // failed: its last try's failure, and when it first failed. waits_on: the pid of the earlier run it waits on (earlier-run.mjs).
  rerun?: { at: string; from: string; text: string; summary?: string; hit?: LandHit; pr?: number; failed?: { at: string; error: string }; waits_on?: number; taken?: Pick<RunRecord, 'done' | 'handed_back' | 'label' | 'stopped'> };
  // The earlier build, by its started, whose place this one takes, until its own builder start; pr: the open PR it goes
  // on with (takeover.mjs takeOver).
  takes_over?: { run: string; pr?: number };
  handed_back?: string;
  // The test or typecheck refusal a rebase run handed back with (finish.mjs testHandBack).
  failing?: string;
  hold_stopped?: boolean;
  // A spawner's record names the helper it waits on (helpers.mjs waitHelper).
  waits?: string;
  dispatched?: string;
  requested?: string;
  // A past reviewer's: the diff or the plan.
  target?: string;
  // A reader's report, a markdown file beside the run notes (thread-posts.mjs postReport).
  report?: string;
  // A reader that ended with none (planner-runs.mjs stopPlanner).
  no_report?: boolean;
  // A grill or prototype launched past Todo, or a reader on a task that wasn't filed for it (agent-kinds.mjs runsBeside).
  beside?: boolean;
  task?: string;
  writes?: boolean;
  // A helper whose process ended without its done, closed by agent wait (helpers.mjs waitHelper).
  exited?: boolean;
  // Each run the board launched on this record that has ended, oldest first: a resume or a restart adds one.
  runs?: RunFigures[];
}

// runs.mjs closeRecord's flags. exited marks a helper whose process ended without its done (helpers.mjs waitHelper).
export interface CloseFlags {
  dir?: string;
  agent?: string;
  startId?: string;
  note?: string;
  next?: string;
  requireNext?: boolean;
  exited?: boolean;
  // What a stop calls the run it closes (stop.mjs stopAgent), by BY_OWNER when the owner asked for it.
  stopped?: string;
  by?: string;
  // A planner's, which resumes (planner-runs.mjs plannerPause).
  pause?: RunRecord['pause'];
}
