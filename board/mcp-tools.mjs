// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md
// The board's MCP tools, one per command, each written by hand: its name is the command's words joined by "_", its
// input the command's positionals (args, in order; <file>/<id> is key) and flags under their own names, and its
// description what the command's USAGE says, cut to what an agent needs to call it. A schema generated from argv once
// merged two fields into one and broke builder progress, so none is generated; mcp.test.mjs holds each tool to its
// command's positionals and flags. ROLES lists each role's tools: a headless agent's are the commands its brief names,
// the reader's the reads an attached session gets, and the orchestrator's every tool.
import path from 'node:path';
import { UsageError } from './commands.mjs';
import { KEY, AGENT, TEXT, FLAG, LIST, PATH, REF, tool } from './mcp-schema.mjs';
import { AGENT_TOOLS } from './mcp-agent-tools.mjs';

export const TOOLS = {
  ...AGENT_TOOLS,
  pr: tool('pr', "Prints one JSON line per PR on the task, in its order: the PR's repo, state, checks and new events since the task's gh_since.", {
    args: ['key'], properties: { key: KEY }, read: true,
  }),
  pr_comment: tool('pr comment', "Posts Claude's words on a PR through gh, as the board's github-login, signed and marked as Claude's own; prints the post's url. Refuses words that already carry the signature or marker, and words back to a comment naming no kickflip: with answers, each it names must; without, one waiting on that PR must.", {
    args: ['pr'],
    properties: {
      pr: TEXT("the PR: a number in the board's repo or owner/repo#<n>"),
      body: TEXT('what Claude says, markdown'),
      answers: TEXT('the waiting comments and reviews it answers, "<id>,<id>", which it clears; refused for one not waiting'),
    },
    required: ['pr', 'body'],
  }),
  pr_reply: tool('pr reply', "Replies in a review comment's thread on a PR, as pr_comment posts, and clears that waiting inline comment and the replies in its thread, a review\'s one at a time. Refused unless a comment waiting in that thread names kickflip. Prints the post's url.", {
    args: ['pr', 'comment'],
    properties: {
      pr: TEXT("the PR: a number in the board's repo or owner/repo#<n>"),
      comment: TEXT('the review comment\'s id'),
      body: TEXT('what Claude says, markdown'),
    },
    required: ['pr', 'comment', 'body'],
  }),
  pr_body: tool('pr body', "Replaces a PR's description, the only way to edit one. Refuses a blank body, a PR it can't read, and one under half the current length unless force; saves the old body and prints its path; keeps the old body's footer.", {
    args: ['pr'],
    properties: { pr: TEXT("the PR: a number in the board's repo or owner/repo#<n>"), file: PATH('the whole new description, markdown'), force: FLAG('take a body under half the current length') },
    required: ['pr', 'file'],
  }),
  pr_fixed: tool('pr fixed', 'Posts "🛹 <verb> in <commit>" on a waiting PR comment, anyone\'s, that a pushed commit fixed, where it was written, and clears its wait. A review\'s inline comment takes it in its thread, by its own id. No other words. Refuses a verb other than removed, fixed or added and a commit not on the PR\'s branch.', {
    args: ['key', 'comment'],
    properties: { key: KEY, comment: TEXT('the comment\'s id'), verb: { type: 'string', enum: ['removed', 'fixed', 'added'], description: 'what the commit did for the comment' }, commit: TEXT('the commit\'s sha, on the PR\'s branch') },
    required: ['key', 'comment', 'verb', 'commit'],
  }),
  pr_rereview: tool('pr rereview', 'Asks the newest approver of each PR on the task that changed after its approval to look again, in a fixed line naming the head commit, once per head: a PR already asked at its head is skipped. Refused when none is left to ask.', {
    args: ['key'],
    properties: { key: KEY },
    required: ['key'],
  }),
  pr_skip: tool('pr skip', 'Clears a waiting PR comment handled with no words back (a question for the owner, or nothing; a pushed fix is pr_fixed), with a thread line saying what was done.', {
    args: ['key', 'comment'],
    properties: { key: KEY, comment: TEXT('the comment\'s id'), why: TEXT('what you did, or why it needs nothing') },
    required: ['key', 'comment', 'why'],
  }),
  item_recommend: tool('item recommend', "Recommends the owner a reply to a Slack, GitHub or Linear message that names no kickflip but wants their answer: a private line in the thread, posted only when the owner sends it from its footer, and the task reads Action needed, Reply to <source> message, until the owner sends it, answers there or taps Dismiss. Ends the message's wait.", {
    args: ['key', 'message'],
    properties: { key: KEY, message: TEXT("the message's event id, or the PR comment's id, as its wait names it"), text: TEXT('the reply you recommend, markdown'), file: PATH('the reply, markdown, in place of text'), ref: REF },
    required: ['key', 'message'],
  }),
  reply: tool('reply', "Answers the owner: on an ask's event, or on the discussing task an ask became (<file>/<id>), where it goes in the thread and the task reads the owner's turn. A reply goes where the message it answers came from (Slack included), only for a message naming kickflip, and is refused on a task still in New or an ask edited since you read it. Text asking the owner to tap Start or Done is refused without implement or close; kickflip board --site <route> reply --help has every rule.", {
    args: ['event'],
    properties: {
      event: TEXT('the ask\'s event id, or the task, <file>/<id>'),
      text: TEXT('the reply, markdown'),
      file: PATH('the reply, markdown, in place of text'),
      title: TEXT('retitles the discussing task the ask became'),
      implement: FLAG('the reply ends at "tap Start": marks the task waiting on the owner\'s Start'),
      close: FLAG('the reply leaves only the owner\'s Done: marks the task waiting on it'),
      questions: PATH('questions to ask after the message, a JSON file in question_add\'s shape; refused beside implement or close'),
      'no-reply': FLAG('a Slack message handled with no words back (a thanks, or one naming no kickflip): ends its wait and posts nothing'),
      note: LIST('"<question id>: <answer>" for each note in the owner\'s answers it replies to; the first reply under a submission needs one per note'),
      'allow-ref': LIST('a PR or ticket ref a Slack-bound reply may name though the task does not'),
      keep: FLAG('keep the task as your topic, still reading thinking…; without it the reply releases it'),
      ref: REF,
    },
    required: ['event'],
  }),
  thread: tool('thread', "Writes one line in the task's thread (ask:<eventId> in place of the key writes in an ask's). With implement or close it marks the task waiting on the owner's Start or Done, and the tap words need their flag; with script it offers a shell script for the owner to Run or Decline.", {
    args: ['key'],
    properties: {
      key: KEY,
      text: TEXT('the line'),
      link: TEXT('a url the line links'),
      who: TEXT('the author of a comment brought in with via; the owner\'s words go quoted in your own line, never in their name'),
      via: TEXT('github, slack or linear: where a comment brought in was written'),
      implement: FLAG('mark the task waiting on the owner\'s Start; refused on a task already staged, ready or past Todo'),
      close: FLAG('mark the task waiting on the owner\'s Done'),
      questions: PATH('questions to ask after the line, a JSON file in question_add\'s shape'),
      script: PATH('a shell script the board server runs in the repo on the owner\'s Run; text says what it does and why you couldn\'t'),
      keep: FLAG('keep the task as your topic, still reading thinking…, while commands on other tasks go through; without it the line releases it'),
      ref: REF,
    },
    required: ['key'],
  }),
  item_brief: tool('item brief', "Writes the orchestrator's brief for the task's next agent of a kind, appended to its notes as \"Brief for <kind> round N\"; the board launches that agent from it alone. A grill or prototype brief moves a Todo task to that phase; past Todo its agent runs beside the build and moves nothing. A reader brief moves nothing: its agent answers a question or finds the faults in the plan or diff and posts one markdown report, as the task's work while the task is in reading, else beside it.", {
    args: ['key'],
    properties: {
      key: KEY,
      kind: TEXT('grill, prototype, visual or reader'),
      file: PATH('the brief\'s draft: what is settled, what is open, what the round should cover and the files that matter; for a reader, the job and what its report holds'),
      model: TEXT('for a reader, sonnet or opus; opus when left out'),
      skills: TEXT('for a reader, the skills it runs for the job, "<name>,<name>", each one of this board\'s'),
    },
    required: ['key', 'kind', 'file'],
  }),
  question_resolve: tool('question resolve', "Resolves a question with a note; on a prototype question no answer settles, the note says why it is moot and the round ends unpicked. With close or implement, on a card's question, the note goes into its thread and the card waits on the owner's Done or Start.", {
    args: ['id'],
    properties: {
      id: TEXT('the question\'s id'),
      note: TEXT('why it is resolved'),
      close: FLAG('mark the card waiting on the owner\'s Done'),
      implement: FLAG('mark the card waiting on the owner\'s Start'),
    },
    required: ['id', 'note'],
  }),
  question_settle: tool('question settle', "Resolves a task's open question the board already answers, \"Settled by the orchestrator, answered in <answered-by>: <note>\", and writes the answer into the task's notes. Refuses the open prototype question, which is the owner's.", {
    args: ['id'],
    properties: {
      id: TEXT('the question\'s id'),
      'answered-by': TEXT('what answers it: a task, a commit or a notes heading'),
      note: TEXT('the answer'),
    },
    required: ['id', 'answered-by', 'note'],
  }),
  question_move: tool('question move', 'Merges open questions that ask one thing onto one task: the first moves there, the others resolve as its duplicates. Each block task is blocked by the one before it (the first by to).', {
    args: ['ids'],
    properties: {
      ids: TEXT('the questions, "<id>,<id>,…", the one to keep first'),
      to: TEXT('the task they move to, <file>/<id>'),
      block: TEXT('tasks to chain after to, "<file>/<id>,…"'),
    },
    required: ['ids', 'to'],
  }),
  prototype_rm: tool('prototype rm', 'Drops a prototype\'s record, keeping its take files; refuses while an open question links it.', {
    args: ['topic'], properties: { topic: TEXT('the prototype\'s topic') },
  }),
  item_set: tool('item set', "Edits a task: its phase, title, links, blocks, tags, PRs, size and model. With the Close switch on, done marks it Done; off, Done is the owner's tap, and reply with close waits for it. A task has no status: the board moves its lane. phase ready refuses a task not staging or ready, one with an open question, and one without size or notes. kickflip board --site <route> item set --help has every flag and refusal.", {
    args: ['key'],
    properties: {
      key: KEY,
      phase: TEXT('a Todo task\'s phase: ready, discussing (which reads backlog until the owner writes on it), grilling, prototyping or reading; never staging'),
      title: TEXT('renames the task'),
      done: FLAG('mark it Done while the Close switch is on: takes text, and nothing else but ref'),
      text: TEXT('with done, its closing line; with phase ready on a re-check, what you re-checked; with from-ask, the item\'s first line'),
      ref: REF,
      next: TEXT('its Next; "" clears it. On a landed task, what is left: it waits In Review on it'),
      'clear-next': FLAG('clear its Next'),
      'clear-status': FLAG('clear an old stored status'),
      pr: LIST('a PR to add, a number in the board\'s repo or owner/repo#<n>; never replaces one'),
      unpr: TEXT('a PR to take off, one the hub found on its branch for the wrong task'),
      pushed: TEXT('on a plain-git board: the branch already pushed, so it waits In Review'),
      base: TEXT('the branch its PR targets instead of the board\'s; "" clears it'),
      'gh-since': TEXT('the last handled GitHub event, an ISO UTC time'),
      'from-ask': TEXT('the ask event it came from, with text'),
      blocked: FLAG('block it on the owner\'s words'),
      unblocked: FLAG('unblock it on the owner\'s words'),
      'blocked-by': TEXT('replaces its Blocked by: "<id>,<file>/<id>", <route>:<file>/<id>, #<n> or owner/repo#<n>; "" clears it'),
      'blocked-until': TEXT('block it until a condition an agent can check, or an ISO local time, when it ends by itself; "" clears it'),
      'block-reason': TEXT('why it is blocked; "" clears it'),
      parent: TEXT('its Parent, <file>/<id>; "" clears it'),
      related: TEXT('replaces its Related to, "<id>,<file>/<id>"; "" clears it'),
      relate: TEXT('adds tasks to its Related to'),
      unrelate: TEXT('takes tasks off its Related to'),
      tag: TEXT('tags to put on it, "<tag>,<tag>"'),
      untag: TEXT('tags to take off it'),
      reviewer: TEXT('on the owner\'s word, people of the hub\'s reviewer list to add to its PRs, "<name>,<name>"'),
      unreviewer: TEXT('added reviewers to take off it'),
      install: TEXT('a device build\'s install URL for its Install button'),
      'install-sha': TEXT('the head the install was built from'),
      'install-label': TEXT('the install button\'s label'),
      'clear-install': FLAG('drop its install'),
      size: TEXT('small or large; "" clears it'),
      model: TEXT('opus or sonnet; "" clears it'),
      ticket: TEXT('links a ticket in the board\'s source'),
      'new-ticket': FLAG('make a ticket from its title and notes'),
      'owner-step': TEXT('a step only the owner can do once it lands; "" takes it off'),
      check: TEXT('the code check "<name> <args>" on its owner step; "" removes it'),
      'reply-on': TEXT('your reply to the owner, written first on a linked card that waits on one'),
      working: TEXT('takes it as your topic: it reads working… <this> until your answer on it; "" releases it'),
    },
    required: ['key'],
  }),
  item_add: tool('item add', "Files a new task, unstarted: with title, notes (or notes-from) and phase, plus relate or parent, it files at once in that phase. Look first for a task that covers it. ask, by and parent instead file a builder's or planner's request, Triaging until item_triage. Prints \"<label> added as <key>\": use that key. Its title and notes must link each task they name.", {
    args: ['key'],
    properties: {
      key: TEXT('the item file, <file>; <file>/<id> only to import a task'),
      title: TEXT('its title, Conventional'),
      notes: TEXT('its triage notes, in place of notes-from'),
      'notes-from': PATH('a draft of its triage notes, outside the board\'s data'),
      phase: TEXT('discussing, grilling, prototyping or reading (staging only for a split while Auto start is on); never ready'),
      text: TEXT('with phase discussing, its first thread line, required; with from-ask, the item\'s first line'),
      implement: FLAG('with phase discussing and text: the first message is the Start ask'),
      relate: TEXT('tasks it touches, "<id>,<file>/<id>"'),
      parent: TEXT('the task it came from, <file>/<id>'),
      split: FLAG('with parent, a split of that task'),
      'blocked-by': TEXT('the tasks it waits on, as item_set takes them'),
      blocks: TEXT('the tasks that wait on it'),
      ticket: TEXT('links a ticket in the board\'s source'),
      'new-ticket': FLAG('make a ticket from its title and notes'),
      'blocked-until': TEXT('block it until a condition or an ISO local time, as item_set takes it'),
      blocked: FLAG('block it until unblocked'),
      size: TEXT('small or large'),
      model: TEXT('opus or sonnet'),
      tag: LIST('live tags to put on it, as item_triage; not with ask'),
      'from-ask': TEXT('the ask event it is filed from, with text and phase'),
      ask: TEXT('a request the builder or planner of parent made, in plain text; refuses title, notes and phase'),
      request: TEXT('with ask: grill, prototype, visual or reader, the agent whose brief it owes'),
      by: TEXT('with ask, required: builder or planner, who asked'),
      'reply-on': TEXT('your reply to the owner, written first on a linked card that waits on one'),
      ref: REF,
    },
    required: ['key'],
  }),
  item_split: tool('item split', 'Splits a task in one call: files each slice as a split of it (staged while the split stages, else in backlog), then closes it as split into them. Prints "<file>/<id> split into <keys>".', {
    args: ['key'],
    properties: {
      key: KEY,
      into: LIST('each slice as "<title>|<notes.md>", the notes an absolute path'),
      chain: FLAG('block each slice by the one before'),
      ref: REF,
    },
    required: ['key', 'into'],
  }),
  item_triage: tool('item triage', "The first move on a task still New or Triaging, reading no code: one call sets its Conventional title, its phase and links, ending its intake wait; it posts nothing in the thread. A Quick build ask takes no phase and lands staging. fold-into, in place of the rest, merges a duplicate into another task.", {
    args: ['key'],
    properties: {
      key: KEY,
      title: TEXT('its title, Conventional'),
      phase: TEXT('discussing, grilling, prototyping, reading or visual'),
      summary: TEXT('a summary line'),
      relate: TEXT('tasks it touches, "<id>,<file>/<id>"'),
      parent: TEXT('the task it came from, <file>/<id>'),
      split: FLAG('with parent, a split of that task'),
      'blocked-by': TEXT('the tasks it waits on'),
      ticket: TEXT('links a ticket in the board\'s source'),
      tag: LIST('the board\'s live tags that obviously fit it, a Tagged line each; most tasks get none'),
      'fold-into': TEXT('the task a duplicate merges into, <file>/<id>'),
      text: TEXT('with fold-into, a line after the fold'),
      'reply-on': TEXT('your reply to the owner, written first on a linked card that waits on one'),
      ref: REF,
    },
    required: ['key'],
  }),
  item_relate_ask: tool('item relate-ask', "Folds an ask about an existing task into it: the New task the ask became goes, its messages show in the task's thread, then the summary line. Refuses an ask whose task is sorted, or one edited since you read it.", {
    args: ['event', 'key'],
    properties: { event: TEXT('the ask\'s event id'), key: KEY, summary: TEXT('the line after the moved messages') },
    required: ['event', 'key', 'summary'],
  }),
  ask_unfold: tool('ask unfold', 'Moves a folded ask back out to a task of its own.', {
    args: ['event'], properties: { event: TEXT('the ask\'s event id') },
  }),
  ask_move: tool('ask move', "Sends a New ask to another board (to), or passes one the hub's router filed here on to the next board in its ranking (next, with why). Refuses an ask whose task is no longer New.", {
    args: ['event'],
    properties: {
      event: TEXT('the ask\'s event id'),
      to: TEXT('the board\'s route'),
      next: TEXT('why it doesn\'t fit this board, 76 characters at most'),
    },
  }),
  inbox_read: tool('inbox read', "Prints the owner's unread words, on the task or on every task, each with its sent time, age and event line, and stamps each picked up, so it reads thinking.", {
    args: ['key'], properties: { key: KEY }, required: [],
  }),
  brief: tool('brief', "What a fresh orchestrator session reads after its join: the cards In Progress with their builder state, the cards waiting on the owner, the owner's messages, asks and answers of the last 24 h, and the memory index.", { read: true }),
  waits: tool('waits', 'Prints each wait open on the orchestrator in full, with its next step, or those of the named tasks alone: how a session that has compacted reads them again.', {
    args: ['keys'], properties: { keys: LIST('tasks, <file>/<id> or a ref') }, required: [], read: true,
  }),
  test_answer: tool('test answer', "Answers tests past their repo's time limit, which their wait names. normal: they are only slow, so once the run ends the limit becomes its length plus 25%. leave: this run goes on and the limit stays. stop: the run ends now, and its land or hand-back refuses. Look for a bad pattern in what grew first, and file a task for one.", {
    args: ['run', 'choice'],
    properties: { run: TEXT('the task, <file>/<id>, or the run id the wait names'), choice: { type: 'string', enum: ['normal', 'leave', 'stop'] }, text: TEXT('why, in a few words') },
    required: ['run', 'choice', 'text'],
  }),
  waits_history: tool('waits history', "Audits the orchestrator's waits: per kind, the count and the median and longest wait to pickup and to clear, then each wait left 15 minutes or more unpicked, worst first.", {
    properties: { since: TEXT('a date (local midnight) or ISO time'), kind: TEXT('one wait kind') },
    read: true,
  }),
  figures: tool('figures', "Where the time of each task that closed went (waiting on the owner, agents working, in a queue), where each land's went (waiting to test, testing, landing) with its retests by why and how it ended, the hand-backs' own tests, and what the board's agent runs and its orchestrator came to, by day or week: how many runs, their cost, working time, tokens and how they ended, by role, and the orchestrator's cost as an estimate, then the jumps, slow taps and freezes on the owner's devices. The last 7 days by default, or the last 4 weeks by week.", {
    properties: {
      since: TEXT('the first day, YYYY-MM-DD'), until: TEXT('the last day, YYYY-MM-DD; today by default'),
      by: { type: 'string', enum: ['day', 'week'], description: 'day by default; a week starts on Monday' },
      all: FLAG('every board on this hub, and their total'), json: FLAG('the figures as JSON'),
    },
    read: true,
  }),
  answer: tool('answer', "Answers a question another board asked this one (its waits line names it), from what this board knows: ends the wait, posts the answer on the asking task and wakes that board.", {
    args: ['ask'],
    properties: { ask: TEXT('the question\'s id'), text: TEXT('the answer, links welcome') },
    required: ['ask', 'text'],
  }),
  handoff: tool('handoff', 'Hands work to another board: a New ask moves as ask_move does; any other task becomes a Triaging task there linking back, and stays here as a pointer. One a Slack request became goes as that request, New there, and its thread goes with it. Prints "handed to <link>".', {
    args: ['key'],
    properties: {
      key: TEXT('the task, <file>/<id>, or an ask\'s event id'),
      to: TEXT('the board\'s route'),
      note: TEXT('words quoted under it there'),
    },
    required: ['key', 'to'],
  }),
  ticket_file: tool('ticket file', "Files a ticket in another board's ticket project (Linear) or repo (GitHub) for the work on a task, assigned to the owner; the task's thread names it. Prints \"filed <ref> <url>\". For a task on another board, use handoff.", {
    args: ['key'],
    properties: {
      key: KEY,
      to: TEXT('the board\'s route'),
      title: TEXT('the ticket\'s title'),
      text: TEXT('the ticket\'s body'),
      file: PATH('the ticket\'s body as a markdown file, instead of text'),
    },
    required: ['key', 'to', 'title'],
  }),
  slack: tool('slack', "Prints the hub's Slack identity as JSON.", { read: true }),
  slack_signature: tool('slack signature', 'Prints the sign-off line that ends each Slack message of Claude\'s words.', { read: true }),
  slack_set: tool('slack set', "Sets the hub's Slack identity.", {
    properties: {
      'self-dm': TEXT('the owner\'s self-DM channel, D…'),
      user: TEXT('the owner\'s Slack user, U…'),
      domain: TEXT('the workspace\'s domain'),
      timezone: TEXT('Area/City'),
    },
  }),
  slack_thread: tool('slack thread', "Prints what the hub heard in a slack-question event's day thread, one message a line; on a message that expects no reply, ends the wait on it.", {
    args: ['event'], properties: { event: TEXT('the slack-question\'s event id') },
  }),
  slack_answer: tool('slack answer', "Queues an answer for the hub to post, signed off, in that Slack thread, ending the wait on it. Refuses a message, anyone's, that names no kickflip.", {
    args: ['event'],
    properties: { event: TEXT('the slack-question\'s event id'), text: TEXT('the answer, 250 characters at most') },
    required: ['event', 'text'],
  }),
  slack_skip: tool('slack skip', 'Ends the wait on a slack-question that needs no answer, such as a thanks, posting nothing; or drops a stuck send so it never posts.', {
    args: ['event'], properties: { event: TEXT('the slack-question\'s event id, or a send\'s id from slack_owed') },
  }),
  slack_say: tool('slack say', "Queues words, signed off, for a reviewer: in their day thread once it is open, else their DM. Only on the owner's explicit ask.", {
    args: ['reviewer'],
    properties: { reviewer: TEXT('the reviewer\'s name'), text: TEXT('the words, 250 characters at most') },
    required: ['reviewer', 'text'],
  }),
  slack_post: tool('slack post', "Queues words, signed off, for a Slack thread the owner linked on the task (or the one it was filed from); posts through the hub, never the Slack connector. Its task line comes once Slack has it.", {
    args: ['task', 'thread'],
    properties: { task: TEXT('the task, <file>/<id>'), thread: TEXT("the thread's Slack permalink, or a link to a reply in it"), text: TEXT('the words, 250 characters at most') },
    required: ['task', 'thread', 'text'],
  }),
  slack_link: tool('slack link', "Queues a PR's link message for a reviewer and records it as the PR's link, so the board sends no second.", {
    args: ['pr'],
    properties: { pr: TEXT("the PR: owner/repo#<n>, its URL or a number in the board's repo"), to: TEXT('the reviewer\'s name or Slack user') },
    required: ['pr', 'to'],
  }),
  slack_owed: tool('slack owed', 'Prints every Slack send the hub owes, one JSON line each, with the text exactly as it posts.', { read: true }),
  slack_sent: tool('slack sent', "Records one of slack_owed's sends as posted, so it never goes twice.", {
    args: ['id'],
    properties: { id: TEXT('the send\'s id'), channel: TEXT('the channel it posted in'), ts: TEXT('its ts'), 'thread-ts': TEXT('its thread\'s ts') },
    required: ['id', 'channel', 'ts'],
  }),
  slack_task: tool('slack task', "Files a request for work in a Slack thread as a new backlog task in an item file, its first thread line the Slack message; ends the wait on the message.", {
    args: ['event', 'file'],
    properties: {
      event: TEXT('the slack-question\'s event id'),
      file: TEXT('the item file, <file>'),
      title: TEXT('its title'),
      notes: TEXT('its notes'),
      'notes-from': PATH('a draft of its notes'),
      ref: REF,
    },
    required: ['event', 'file', 'title'],
  }),
  review_record: tool('review record', "Records the session's review of an incoming PR not posted through review_post: posted for one it says nothing on, needs while it waits on the owner (which puts it in Needs you).", {
    args: ['pr'],
    properties: {
      pr: TEXT("the PR: owner/repo#<n>, its URL or a number in the board's repo"),
      state: TEXT('posted or needs'),
      text: TEXT('the review, markdown'),
      file: PATH('the review, markdown, in place of text'),
    },
    required: ['pr', 'state'],
  }),
  review_overlap: tool('review overlap', "What a review of a teammate's PR reads first: the open and landed tasks touching its files and their notes' lines on them, the reviews already on it, the read time review_post takes, and whether a line-level review is due.", {
    args: ['pr'],
    properties: { pr: TEXT("the PR: owner/repo#<n>, its URL or a number in the board's repo") },
    read: true,
  }),
  review_post: tool('review post', "Posts the session's words as one Comment review on an incoming PR, signed and marked, and records it posted. Refuses a PR reviewed by someone else after read-at, and words carrying the header or marker; prints the review's link.", {
    args: ['pr'],
    properties: {
      pr: TEXT("the PR: owner/repo#<n>, its URL or a number in the board's repo"),
      file: PATH('the review, markdown'),
      'read-at': TEXT('the time review_overlap printed'),
      task: TEXT('the task that named the PR, <file>/<id>'),
    },
    required: ['pr', 'file', 'read-at'],
  }),
  reviewers_list: tool('reviewers list', 'Prints the hub\'s reviewer list, one "<picked|-> <name> · Slack <member|none> · GitHub <login|none>" line each: picked ones are this board\'s reviewers.', { read: true }),
  reviewers_set: tool('reviewers set', "Replaces the board's reviewers with people picked from the hub's reviewer list; none clears them.", {
    properties: { name: LIST("each reviewer: their name on the hub's list, Slack member ID or GitHub login") }, required: [],
  }),
  reviewers_add: tool('reviewers add', "Picks more of the hub's reviewer list as this board's reviewers.", {
    properties: { name: LIST("each reviewer: their name on the hub's list, Slack member ID or GitHub login") }, required: ['name'],
  }),
  reviewers_remove: tool('reviewers remove', "Drops people from this board's reviewers; they stay on the hub's list.", {
    properties: { name: LIST("each reviewer: their name on the hub's list, Slack member ID or GitHub login") }, required: ['name'],
  }),
  rules_list: tool('rules list', 'Prints the hub\'s rules, then the board\'s, one "<hub|board> <id> <owner|claude> <text>" line each.', { read: true }),
  rules_add: tool('rules add', "Adds a rule to the board, or with hub to every board; prints its id.", {
    properties: { text: TEXT('the rule'), hub: FLAG('a hub rule, for every board'), by: TEXT('claude when you codify one on the owner\'s word') },
    required: ['text'],
  }),
  rules_edit: tool('rules edit', 'Rewords a rule, keeping who added it.', {
    args: ['id'],
    properties: { id: TEXT('the rule\'s id'), text: TEXT('its new words'), hub: FLAG('a hub rule') },
    required: ['id', 'text'],
  }),
  rules_remove: tool('rules remove', "Removes a rule; refuses an id the list doesn't have.", {
    args: ['id'], properties: { id: TEXT('the rule\'s id'), hub: FLAG('a hub rule') },
  }),
  schedule_list: tool('schedule list', 'Prints the board\'s schedules, one "<id> · <cadence> · next <time> · last <task> · <text>" line each.', { read: true }),
  schedule_add: tool('schedule add', "Adds a schedule: each fire files its text as a task to build, staged for you to judge, skipped while the last fire's task isn't Done.", {
    args: ['id'],
    properties: {
      id: TEXT('the schedule\'s id'),
      cadence: TEXT('"every <n>m|h" (15m at least) or "at HH:MM [daily|weekdays|mon,wed,…]"'),
      text: TEXT('the task each fire files'),
    },
    required: ['id', 'cadence', 'text'],
  }),
  schedule_set: tool('schedule set', 'Rewords a schedule or changes its cadence, which counts from now.', {
    args: ['id'],
    properties: { id: TEXT('the schedule\'s id'), cadence: TEXT('as schedule_add takes it'), text: TEXT('the task each fire files') },
  }),
  schedule_rm: tool('schedule rm', "Removes a schedule; refuses an id the board doesn't have.", {
    args: ['id'], properties: { id: TEXT('the schedule\'s id') },
  }),
  settings: tool('settings', "Prints the board's settings as JSON, the auto settings with the hub's Board default filled in.", { read: true }),
  settings_set: tool('settings set', "Sets one board setting: auto-merge, auto-review, pull-issues or linear-mirror (on, off or default), or skip-draft, prs, github-login, build-target, pull-issues-since or tickets. Only on the owner's word, except release-status (on or off), which says whether the board's release script has a status step; kickflip board --site <route> settings set --help says what each does.", {
    args: ['name', 'value'],
    properties: { name: TEXT('the setting'), value: TEXT('its value') },
  }),
  description: tool('description', "Prints the board's description as JSON, which the hub's router routes requests by, with when a triage last checked it and its open proposal.", { read: true }),
  description_checked: tool('description checked', 'Records that a triage judged the description still right.', {}),
  description_set: tool('description set', "Writes the description an overnight triage proposed, 240 characters at most. Only on the owner's Use this on the proposal's question, or their note's words.", {
    args: ['text'], properties: { text: TEXT('the description') },
  }),
  build: tool('build', "Asks the hub to run the task's build script; prints started and exits. Only on the owner's ask, which asked names.", {
    args: ['key'],
    properties: { key: KEY, asked: TEXT('the event id of the owner\'s message on this board that asked for it, as item_thread prints it') },
    required: ['key', 'asked'],
  }),
  main_set: tool('main set', "Publishes main's app install.", {
    properties: { install: TEXT('the install URL'), 'install-sha': TEXT('the head it was built from') },
    required: ['install'],
  }),
  script_show: tool('script show', "Prints the board's kickflip-held script: build, build-<target>, release or test.", {
    args: ['name'], properties: { name: TEXT('the script\'s name') }, read: true,
  }),
  script_set: tool('script set', "Replaces the board's kickflip-held script with a file, which from then on runs over the repo's .kickflip/<name> for every task and main. A saved build script rebuilds main.", {
    args: ['name'],
    properties: { name: TEXT('build, build-<target>, release or test'), file: PATH('the script') },
    required: ['name', 'file'],
  }),
  builder_pick: tool('builder pick', 'Prints who builds the task and, for claude, which model: "codex: <reason>" or "claude sonnet: <reason>". Pass that kind to builder_start and launch that model.', {
    args: ['key'], properties: { key: KEY },
  }),
  audit: tool('audit', "Prints the board's audit log of the last 30 days, each board-wide call the code made on its own with its reason and inputs; with a task, the records on its thread of the calls that named it, each naming who acted.", {
    args: ['key'], properties: { key: KEY }, required: [], read: true,
  }),
  builder_calls: tool('builder calls', "Prints the record's judgment calls, numbered, then whether they are verified.", {
    args: ['key'],
    properties: { key: KEY, agent: AGENT, dir: PATH('an item file\'s folder off the board') },
    read: true,
  }),
  builder_answer: tool('builder answer', "Answers a builder's ask, as a thread line named Orchestrator.", {
    args: ['key', 'ask'],
    properties: { key: KEY, ask: TEXT('the ask\'s id'), text: TEXT('the answer') },
    required: ['key', 'ask', 'text'],
  }),
  builder_defer: tool('builder defer', "Defers a builder's ask you can't answer confidently to the owner: a thread line and a Question call on its record, which you then put to the owner as a task question; builder_verified refuses until then.", {
    args: ['key', 'ask'],
    properties: { key: KEY, ask: TEXT('the ask\'s id'), text: TEXT('why it goes to the owner') },
    required: ['key', 'ask', 'text'],
  }),
  builder_resume: tool('builder resume', "Sends words to the task's builder: a running one reads them at its next command; one handed back, or In Review on an open PR, with nothing landed or waiting for its Merge, goes back In Progress and resumes its own session with them and later news. On a Done task, or a reopened one nothing has built since, it reopens it and a new builder starts on a new branch with them in its brief. Refuses an unreopened task whose build landed or merged, or a worktree that is gone or holds unlanded work.", {
    args: ['key'],
    properties: { key: KEY, text: TEXT('the words'), quote: TEXT('an owner message\'s event id, put on the task word for word ahead of them'), ref: REF },
  }),
  builder_verified: tool('builder verified', "Marks the record's calls checked; land refuses while a call is newer. On a handed-back build with every call verified the board lands it next, on its own; this returns at once, and the land's outcome comes as the task's thread line and event. While a question on the task is open it waits.", {
    args: ['key'],
    properties: {
      key: KEY, agent: AGENT,
      note: TEXT('the closing line of a finish'),
      title: TEXT('the PR\'s title or the landed commit\'s subject'),
      'body-file': PATH("the draft PR's body, markdown"),
      dir: PATH('an item file\'s folder off the board'),
    },
  }),
  land: tool('land', "Makes the task's build ready to land and returns at once; the board lands it next: it squashes the worktree into one commit, rebases it, runs the node tests the change affects and fast-forwards the board's branch (or pushes its branch and draft PR on a GitHub board), then closes the task. The outcome comes as the task's thread line and event; a refused land resumes the task's builder. Refuses uncommitted changes, an off-standard subject, or a task already landing, saying why.", {
    args: ['key'],
    properties: {
      key: KEY,
      text: TEXT('what was checked: the closing line'),
      repo: PATH('the repo, when the builder record keeps no worktree'),
      dir: PATH('the worktree'),
      'owner-step': TEXT('a step only the owner can do once it lands; the task waits In Review on it'),
      check: TEXT('with owner-step: the read-only check that closes the task once the step is done'),
    },
    required: ['key', 'text'],
  }),
  builder_stop: tool('builder stop', "Stops the task's headless builder, lander or rebase run the board launched, with every process under it and a builder done still testing or pushing; the record stays open, marked stopped, and the task waits on the orchestrator. Refuses a planner or a session's own builder. With skill it stops the owner's skill running there instead, and its record closes.", {
    args: ['key'], properties: { key: KEY, skill: FLAG('stop the /name the owner ran on the task, leaving a build beside it') },
  }),
  item_reopen: tool('item reopen', "Takes a Done task back to In Review, yours to do with no switch, and reopens its ticket, as the owner's Reopen does; a thread line says why. To restart its work, use builder_resume instead. Refuses a task not in Done, or whose every PR closed unmerged.", {
    args: ['key'],
    properties: { key: KEY, text: TEXT('why it reopens, which the line gives'), ref: REF },
    required: ['key', 'text'],
  }),
  item_review: tool('item review', "Sends an In Progress task with no builder running to In Review, yours to do with no switch, where it waits for the owner's Done; a thread line says why, and its worktree stays for builder_resume. Refuses while a build runs, is handed back or waits to land, or the task has a PR.", {
    args: ['key'],
    properties: { key: KEY, text: TEXT('why it goes to review, which the line gives'), ref: REF },
    required: ['key', 'text'],
  }),
  item_stall: tool('item stall', "Flags a stale task you can't restart: it reads red stalled, an Action needed with one push, its run stopped and its worktree kept. A wait for a condition is item_set's blocked-until instead, which this refuses.", {
    args: ['key'],
    properties: { key: KEY, reason: TEXT('why it is stalled') },
    required: ['key', 'reason'],
  }),
  land_stop: tool('land stop', "Stops the task's land and its suite, and the board lands it no more until lander restarts it; refuses while the land fast-forwards main.", {
    args: ['key'], properties: { key: KEY },
  }),
  land_queue: tool('land queue', "Prints the host's land queue in order: the land running, then each waiting, \"(bumped)\" on a bumped one.", { read: true }),
  item_implement: tool('item implement', "Stages a Todo task as the owner's Start tap does, on their words on it plainly asking for a build (quote; a conditional one too: set the block first with item_set), or with no quote, only while the owner has Auto start on, any task you judge ready. Writes a thread line and an audit record. Refuses a quote that isn't a message of theirs there, and a task already staged, ready or past Todo; with no quote, also one with an open question.", {
    args: ['key'],
    properties: { key: KEY, quote: TEXT("the event id of the owner's message on the task that asks for the build, as item_thread prints it; leave out to stage on Auto start") },
    required: ['key'],
  }),
  item_bump: tool('item bump',"Bumps the task's land ahead of every land not bumped, as the owner's Bump does, without stopping the one running.", {
    args: ['key'], properties: { key: KEY },
  }),
  lander: tool('lander', "Restarts a task's land, as after its lander faulted: the board lands it within a minute. Refused with no open record and no lander.", {
    args: ['key'], properties: { key: KEY },
  }),
  merge: tool('merge', "Merges the task's PRs once each is approved, green and CLEAN, and records it merged; refuses naming each reason. On a task with no PR, rebases, reruns the tests and fast-forwards.", {
    args: ['key'],
    properties: {
      key: KEY,
      'after-approval': TEXT('why commits after the newest approval are trivial'),
      confirmed: TEXT('for a task with manual steps, the event id of the owner\'s message saying they are done, as item_thread prints it'),
    },
  }),
  arch_file: tool('arch file', "Turns an architecture review audit task's answered findings into child tasks, resolving each question; once none waits, closes the audit task with the Close switch on, else leaves it for the owner's Done. Prints a filed, skipped or waiting line each.", {
    args: ['key'], properties: { key: KEY },
  }),
  remind: tool('remind', "A one-shot reminder the owner asked for in words: the board pushes once when the task is Done (done) or needs the owner (needs-you). cancel takes it off.", {
    args: ['key'],
    properties: { key: KEY, when: TEXT('done or needs-you'), cancel: FLAG('take the reminder off') },
  }),
  push: tool('push', "Pushes the owner a reminder they asked for in words; a belled task's changes push by themselves and anything else goes on the board, so any other kind is refused.", {
    properties: {
      kind: TEXT('reminder'),
      title: TEXT('the push\'s title'),
      body: TEXT('its body'),
      url: TEXT('the /route/path it opens'),
      tag: TEXT('a tag a later push replaces it by'),
    },
    required: ['kind', 'title'],
  }),
};

// The tools of a headless agent, by the brief it runs: each names the commands its brief tells it to call.
const CHECK_IN = ['builder_start', 'builder_progress', 'builder_notes', 'builder_done', 'builder_call', 'item_thread', 'ask', 'asks', 'boards'];
export const ROLES = {
  builder: [...CHECK_IN, 'builder_ask', 'builder_asks', 'agent_launch', 'agent_wait', 'agent_merge', 'test'],
  planner: [...CHECK_IN, 'question_add', 'item_notes', 'item_set', 'prototype_add', 'prototype_show', 'prototype_list', 'visual_add'],
  visual: [...CHECK_IN, 'visual_add'],
  // The board's own reader agent (agent-kinds.mjs READER); reader below is a session's.
  reading: [...CHECK_IN, 'visual_add', 'report_post'],
  // The owner's skill (skill-brief.mjs), whose record is open from its launch.
  skill: ['item_thread', 'question_add', 'answer_post', 'builder_done'],
  // A session the board never launched, through the hub's endpoint (hub/mcp-hub.mjs): reads alone.
  reader: ['item_thread', 'waits'],
  get orchestrator() { return Object.keys(TOOLS); },
};

// The flags a command reads as a file or folder. The server's folder is no agent's, so a relative path is refused.
const PATHS = new Set(['file', 'body-file', 'questions', 'dir', 'notes-from', 'script', 'repo']);

// A tool call as the command runCommand runs: {name, args, flags}, flags as argv gives them ({<flag>: [value, …] | true}).
// A false or absent input is no flag. Refuses an input the tool has no field for.
export function callOf(name, input = {}) {
  const t = TOOLS[name];
  input = { ...t.defaults, ...input };
  const unknown = Object.keys(input).filter((k) => !Object.hasOwn(t.input.properties, k));
  if (unknown.length) throw new UsageError(`${name} takes no ${unknown.join(', ')}`);
  const args = t.args.flatMap((a) => (input[a] === undefined ? [] : [input[a]].flat().map(String)));
  const flags = {};
  for (const [k, v] of Object.entries(input)) {
    if (t.args.includes(k) || v === undefined || v === false) continue;
    if (PATHS.has(k) && !path.isAbsolute(String(v))) throw new UsageError(`--${k} takes an absolute path, not ${JSON.stringify(v)}: the board server runs the command, not your folder`);
    flags[k] = v === true ? true : [v].flat().map(String);
  }
  return { name: t.command, args, flags };
}
