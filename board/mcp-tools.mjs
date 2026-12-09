// docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md
// The board's MCP tools, one per command, each written by hand: its name is the command's words joined by "_", its
// input the command's positionals (args, in order; <file>/<id> is key) and flags under their own names, and its
// description what the command's USAGE says, cut to what an agent needs to call it. A schema generated from argv once
// merged two fields into one and broke builder progress, so none is generated; mcp.test.mjs holds each tool to its
// command's positionals and flags. ROLES lists each role's tools: a headless agent's are the commands its brief names,
// the reader's the reads an attached session gets, and the orchestrator's every tool.
import path from 'node:path';
import { UsageError } from './commands.mjs';

const KEY = { type: 'string', description: 'the task, <file>/<id> (hub/T-12)' };
const AGENT = { type: 'string', description: 'the agent the record is for: main (the default) or a helper\'s name' };
const TEXT = (description) => ({ type: 'string', description });
const FLAG = (description) => ({ type: 'boolean', description });
const LIST = (description) => ({ type: 'array', items: { type: 'string' }, description });
const MINUTES = { type: 'integer', description: 'minutes before the wait gives up (9 by default): call again while it says still waiting' };
const PATH = (description) => ({ type: 'string', description: `${description}; an absolute path` });
// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md
const REF = LIST('each PR, issue or Linear ticket the words name, as JSON: {"type":"pr"|"issue"|"linear","project":"owner/repo"|"ENG","id":12}; the words write {ref1}, {ref2} … where each goes, in this order, and a bare #12 is refused');

// command: its words; description; args: its positionals' input names, in order; properties: every input; required;
// read: whether it only reads (readOnlyHint).
const tool = (command, description, { args = [], properties = {}, required = args, read = false } = {}) => ({
  command, description, args, read,
  input: { type: 'object', properties, required, additionalProperties: false },
});

export const TOOLS = {
  builder_start: tool('builder start', "Checks the agent in on its task: run it first. It takes up the record the board opened at launch and refuses when there is none to take up, so stop if it refuses. A build's start prints the task's ref, its kind and its worktree.", {
    args: ['key'],
    properties: {
      key: KEY, agent: AGENT,
      kind: TEXT('the run: build for a task\'s build (its kind is builder pick\'s), else the planner\'s kind (grill, prototype, research, visual, reviewer)'),
      label: TEXT('who the thread names, such as "Fix CI"'),
      model: TEXT('opus or sonnet: the model running the agent'),
      phase: TEXT('a first progress line\'s phase, as builder_progress takes'),
      progress: TEXT('a first progress line\'s detail, as builder_progress takes'),
      eta: TEXT('an ISO time the agent expects to finish'),
      dir: PATH('an item file\'s folder off the board, instead of the board'),
      worktree: FLAG('make the build its own git worktree and branch'),
      repo: PATH('the clone a --worktree build branches from'),
      dispatch: FLAG('the orchestrator opens the record before it launches an agent'),
    },
  }),
  builder_progress: tool('builder progress', 'One status line on the task: its phase and what the agent is doing now, which the owner reads at a glance on the card. Report at least every 10 minutes.', {
    args: ['key'],
    properties: {
      key: KEY,
      phase: { type: 'string', enum: ['reading', 'building', 'checking', 'landing'], description: 'the board adds this word to the line, so the text never starts with it' },
      text: TEXT('present tense, plain words, 80 characters or fewer: no hashes, test counts or file names'),
      agent: AGENT,
      eta: TEXT('an ISO time the agent expects to finish'),
      'clear-eta': FLAG('drop the ETA'),
      dir: PATH('an item file\'s folder off the board'),
    },
    required: ['key', 'phase', 'text'],
  }),
  builder_call: tool('builder call', 'Records one judgment call on the agent\'s open record, as it makes it, for the orchestrator to verify after the build: "Found: …" for a problem outside the task, "Design: …" for a broader design problem, "Missing: …" for a deliverable it could not produce, "Question: …" for a question left open.', {
    args: ['key', 'text'],
    properties: { key: KEY, text: TEXT('the call, one line'), agent: AGENT, dir: PATH('an item file\'s folder off the board') },
  }),
  builder_notes: tool('builder notes', "Keeps the run's notes log: the whole markdown file, sent again each time it grows, which the owner reads live from the run's row in the thread.", {
    args: ['key'],
    properties: { key: KEY, file: PATH('the notes log, markdown, a file of the agent\'s own outside the repo'), agent: AGENT },
    required: ['key', 'file'],
  }),
  builder_ask: tool('builder ask', "A running builder's one-line question to the board's orchestrator, only when blocked (every way forward would likely be thrown away). Prints its id; then wait with builder_asks and wait: true.", {
    args: ['key', 'text'],
    properties: { key: KEY, text: TEXT('the question'), agent: AGENT },
  }),
  builder_asks: tool('builder asks', "Prints each of the build's asks with its answer, its deferral or \"waiting on the orchestrator\". With wait, blocks until none is waiting, or until news for the builder or a pause.", {
    args: ['key'],
    properties: { key: KEY, wait: FLAG('block until every ask is answered'), timeout: MINUTES },
    read: true,
  }),
  builder_done: tool('builder done', "Ends the agent's record. With unverified calls it hands the task back to the orchestrator; else the main build's done finishes the task: it rebases once, runs the tests the change affects, and lands or opens the draft PR. A refusal says why and leaves the record open. A helper's done takes text, its hand-back; a grill's or prototype's takes none.", {
    args: ['key'],
    properties: {
      key: KEY, agent: AGENT,
      text: TEXT('what you checked: the thread\'s closing line; a helper\'s hand-back'),
      summary: TEXT("what the build built, in a few plain sentences: what changed for the owner and what was left out. The build's done refuses without it"),
      risk: { type: 'string', enum: ['low', 'medium', 'high'], description: 'how likely the change is to break something' },
      title: TEXT('the PR\'s title or the landed commit\'s subject: "<type>(<scope>): <summary>", at most 100 characters'),
      'body-file': PATH("the draft PR's body, markdown, by the repo's PR guide"),
      next: TEXT('stops a build without finishing it, with this as its Next'),
      'owner-step': TEXT('a step only the owner can do once the code lands'),
      check: TEXT('with owner-step: the read-only check that closes the task once the step is done'),
      dir: PATH('an item file\'s folder off the board'),
    },
  }),
  agent_launch: tool('agent launch', "Asks the board for a helper on the task: an agent it launches headless with the task as its brief, on the task's implementer slot. One that writes gets its own worktree off the task's branch. Wait for it with agent_wait.", {
    args: ['key'],
    properties: {
      key: KEY,
      name: TEXT('the helper\'s short name: lowercase and "-", not main, visual-… or reviewer-…'),
      task: TEXT('the whole task: the files, and what to hand back'),
      writes: FLAG('it changes code or runs tests'),
      model: TEXT('opus or sonnet'),
    },
    required: ['key', 'name', 'task'],
  }),
  agent_wait: tool('agent wait', "Blocks until the helper's builder done, then prints its hand-back and, for one that writes, its branch. Says so after the timeout (call again while it still runs) and once its process is gone without done (then do its task yourself).", {
    args: ['key'],
    properties: { key: KEY, name: TEXT('the helper\'s name'), agent: TEXT('your own agent name, when you are a helper'), timeout: MINUTES },
    required: ['key', 'name'],
    read: true,
  }),
  agent_merge: tool('agent merge', "Merges a done helper's branch into the task's worktree and removes its worktree and branch; on a conflict it names the files: resolve, commit and call it again.", {
    args: ['key'],
    properties: { key: KEY, name: TEXT('the helper\'s name') },
    required: ['key', 'name'],
  }),
  test: tool('test', "Runs only the test files the change in the worktree adds or edits since its merge base with base, or the repo's test script whole where it has one, and fails naming each failing test. It waits while the host is busy.", {
    properties: { dir: PATH('the worktree'), base: TEXT('the branch the change is measured from, main by default') },
    required: ['dir'],
  }),
  item_thread: tool('item thread', "Prints the task's thread in order: the owner's messages (who: love), their Implement and Reply words and answers, and the board's and agents' lines. The owner's record, which the notes never copy.", {
    args: ['key'], properties: { key: KEY }, read: true,
  }),
  ask: tool('ask', "Asks another board's orchestrator a one-line question, when this repo doesn't explain why something is the way it is and that board owns it; only boards on this hub. Prints its id: carry on, and read the answer with asks.", {
    args: ['route', 'question'],
    properties: { route: TEXT('the board, from boards'), question: TEXT('the question, one line'), from: KEY },
  }),
  asks: tool('asks', 'Prints each question this board asked another, then its answer or why it waits. With wait, blocks until every one is answered.', {
    properties: { wait: FLAG('block until each is answered'), timeout: MINUTES },
    read: true,
  }),
  boards: tool('boards', "Lists this hub's boards as \"<route>: <title>\": the routes ask takes.", { read: true }),
  question_add: tool('question add', "Asks the owner one question or several, from a JSON file: {id, topic, question, options: [{id, label, recommended?, existing?, detail?}], context?, url?, …}, topic item:<file>/<id> for a task's. A question stands alone, and one about changing today's behaviour has one option with existing: true. kickflip board --site <route> question add --help has every field and refusal.", {
    properties: { file: PATH('the JSON file: one question or an array of them'), ref: REF },
    required: ['file'],
  }),
  item_notes: tool('item notes', "Appends a section to the task's notes, \"## <heading>\" and the draft, or folds another task's notes in with from. The only way to write notes; draft the file outside the board's data.", {
    args: ['key'],
    properties: {
      key: KEY,
      heading: TEXT('the section\'s heading'),
      file: PATH('the draft'),
      from: TEXT('another task, <file>/<id>, whose notes fold in under "Folded from"'),
      section: TEXT('triage: add to the notes\' Orchestrator triage section'),
      ref: REF,
    },
  }),
  prototype_add: tool('prototype add', "Records a prototype the board serves as prototype-<topic>.html: a title, its takes in order, and the task it is for. Prints each take file to write, public/prototypes/<topic>/<K>.js, exporting render(stage, kit). With served, a round framed from the board's base prototype worktree instead.", {
    args: ['topic'],
    properties: {
      topic: TEXT('a-z, 0-9 and "-"'),
      title: TEXT('the page\'s title'),
      take: LIST('each take as "<K>:<label>", K one capital letter in take order; the label never starts "A. "'),
      card: KEY,
      served: TEXT('a served round: the page\'s path in the base prototype worktree'),
      state: LIST('a served round\'s states, each "<key>:<label>"'),
    },
    required: ['topic', 'title', 'take'],
  }),
  prototype_base: tool('prototype base', "Makes the board's base prototype worktree, a detached checkout of its repo's main, or moves it to main's tip; prints its path, whether its build script is there and the listener a page loads.", {}),
  prototype_list: tool('prototype list', 'One line per recorded prototype.', { read: true }),
  artifact_add: tool('artifact add', "Posts an artifact agent's page or Markdown report on the task's thread and prints its link. An .html page must read to its end at 390px and 1280px in headless Chrome (it scrolls, opens no modal, is no wider than the screen and throws nothing), else it is refused naming each fault.", {
    args: ['key'],
    properties: { key: KEY, file: PATH('the page (.html) or report (.md)'), title: TEXT('its title') },
    required: ['key', 'file', 'title'],
  }),
  reviewer_post: tool('reviewer post', "Posts a reviewer's findings as one Reviewer message on the task's thread, most severe first, from a JSON list of {severity: high|medium|low, at?: \"<file>:<line>\", text}.", {
    args: ['key'],
    properties: { key: KEY, file: PATH('the findings JSON') },
    required: ['key', 'file'],
  }),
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
  pr_reply: tool('pr reply', "Replies in a review comment's thread on a PR, as pr_comment posts, and clears that waiting inline comment and the replies in its thread. Refused unless a comment waiting in that thread names kickflip. Prints the post's url.", {
    args: ['pr', 'comment'],
    properties: {
      pr: TEXT("the PR: a number in the board's repo or owner/repo#<n>"),
      comment: TEXT('the review comment\'s id'),
      body: TEXT('what Claude says, markdown'),
    },
    required: ['pr', 'comment', 'body'],
  }),
  pr_fixed: tool('pr fixed', 'Posts "🛹 <verb> in <commit>" on a waiting PR comment, anyone\'s, that a pushed commit fixed, where it was written, and clears its wait. No other words. Refuses a verb other than removed, fixed or added and a commit not on the PR\'s branch.', {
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
  item_recommend: tool('item recommend', "Recommends the owner a reply to a Slack, GitHub or Linear message that names no kickflip but wants their answer: a private line in the thread, never posted, with Copy and Open message, and the task reads Action needed, Reply to <source> message, until the owner answers there or taps Dismiss. Ends the message's wait.", {
    args: ['key', 'message'],
    properties: { key: KEY, message: TEXT("the message's event id, or the PR comment's id, as its wait names it"), text: TEXT('the reply you recommend, markdown'), file: PATH('the reply, markdown, in place of text'), ref: REF },
    required: ['key', 'message'],
  }),
  reply: tool('reply', "Answers the owner: on an ask's event, or on the discussing task an ask became (<file>/<id>), where it goes in the thread and the task reads the owner's turn. A reply goes where the message it answers came from (Slack included), only for a message naming kickflip, and is refused on a task still in New or an ask edited since you read it. Text asking the owner to tap Implement or Done is refused without implement or close; kickflip board --site <route> reply --help has every rule.", {
    args: ['event'],
    properties: {
      event: TEXT('the ask\'s event id, or the task, <file>/<id>'),
      text: TEXT('the reply, markdown'),
      file: PATH('the reply, markdown, in place of text'),
      title: TEXT('retitles the discussing task the ask became'),
      implement: FLAG('the reply ends at "tap Implement": marks the task waiting on the owner\'s Implement'),
      close: FLAG('the reply leaves only the owner\'s Done: marks the task waiting on it'),
      questions: PATH('questions to ask after the message, a JSON file in question_add\'s shape; refused beside implement or close'),
      'no-reply': FLAG('a Slack message handled with no words back (a thanks, or one naming no kickflip): ends its wait and posts nothing'),
      note: LIST('"<question id>: <answer>" for each note in the owner\'s answers it replies to; the first reply under a submission needs one per note'),
      'allow-ref': LIST('a PR or ticket ref a Slack-bound reply may name though the task does not'),
      ref: REF,
    },
    required: ['event'],
  }),
  thread: tool('thread', "Writes one line in the task's thread (ask:<eventId> in place of the key writes in an ask's). With implement or close it marks the task waiting on the owner's Implement or Done, and the tap words need their flag; with script it offers a shell script for the owner to Run or Decline.", {
    args: ['key'],
    properties: {
      key: KEY,
      text: TEXT('the line'),
      link: TEXT('a url the line links'),
      who: TEXT('the author of a comment brought in with via; the owner\'s words go quoted in your own line, never in their name'),
      via: TEXT('github, slack or linear: where a comment brought in was written'),
      implement: FLAG('mark the task waiting on the owner\'s Implement; refused on a task already staged, ready or past Todo'),
      close: FLAG('mark the task waiting on the owner\'s Done'),
      questions: PATH('questions to ask after the line, a JSON file in question_add\'s shape'),
      script: PATH('a shell script the board server runs in the repo on the owner\'s Run; text says what it does and why you couldn\'t'),
      ref: REF,
    },
    required: ['key'],
  }),
  item_brief: tool('item brief', "Writes the orchestrator's brief for the task's next agent of a kind, appended to its notes as \"Brief for <kind> round N\"; the board launches that agent from it alone. A grill, prototype or research brief moves the Todo task to that phase.", {
    args: ['key'],
    properties: {
      key: KEY,
      kind: TEXT('grill, prototype, research, artifact or reviewer'),
      file: PATH('the brief\'s draft: what is settled, what is open, what the round should cover and the files that matter'),
    },
    required: ['key', 'kind', 'file'],
  }),
  topic_add: tool('topic add', 'Adds a question topic to the owner\'s questions.', {
    args: ['id'],
    properties: { id: TEXT('the topic\'s id'), title: TEXT('its title'), summary: TEXT('a line under it') },
    required: ['id', 'title'],
  }),
  question_resolve: tool('question resolve', "Resolves a question with a note; on a prototype question no answer settles, the note says why it is moot and the round ends unpicked. With close or implement, on a card's question, the note goes into its thread and the card waits on the owner's Done or Implement.", {
    args: ['id'],
    properties: {
      id: TEXT('the question\'s id'),
      note: TEXT('why it is resolved'),
      close: FLAG('mark the card waiting on the owner\'s Done'),
      implement: FLAG('mark the card waiting on the owner\'s Implement'),
    },
    required: ['id', 'note'],
  }),
  question_settle: tool('question settle', "Publishes a screened question the board already answers as resolved, \"Settled by the orchestrator: <note>\", and writes the answer into the task's notes. Refuses the prototype question, which is the owner's; screening alone is question_publish.", {
    args: ['id'],
    properties: {
      id: TEXT('the question\'s id'),
      'answered-by': TEXT('what answers it: a task, a commit or a notes heading'),
      note: TEXT('the answer'),
    },
    required: ['id', 'answered-by', 'note'],
  }),
  question_publish: tool('question publish', "Passes the rest of the task's screened questions on to the owner; while a planner of the task runs they stay held, and the output says so.", {
    args: ['key'], properties: { key: KEY },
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
  item_set: tool('item set', "Edits a task: its phase, title, links, blocks, tags, PRs, size and model. It never closes a task: Done is the owner's tap, and reply with close waits for it. A task has no status: the board moves its lane. phase ready refuses a task not staging or ready, one with an open question, and one without size or notes. kickflip board --site <route> item set --help has every flag and refusal.", {
    args: ['key'],
    properties: {
      key: KEY,
      phase: TEXT('a Todo task\'s phase: ready, discussing, grilling, prototyping or researching; never staging'),
      title: TEXT('renames the task'),
      text: TEXT('with phase ready on a re-check, what you re-checked; with from-ask, the item\'s first line'),
      ref: REF,
      next: TEXT('its Next; "" clears it. On a landed task, what is left: it waits In Review on it'),
      'clear-next': FLAG('clear its Next'),
      'clear-status': FLAG('clear an old stored status'),
      pr: LIST('a PR to add, a number in the board\'s repo or owner/repo#<n>; never replaces one'),
      pushed: TEXT('on a plain-git board: the branch already pushed, so it waits In Review'),
      base: TEXT('the branch its PR targets instead of the board\'s; "" clears it'),
      'gh-since': TEXT('the last handled GitHub event, an ISO UTC time'),
      'from-ask': TEXT('the ask event it came from, with text'),
      blocked: FLAG('block it on the owner\'s words'),
      unblocked: FLAG('unblock it on the owner\'s words'),
      'pick-up-at': TEXT('block it until an ISO local time; "" unblocks it'),
      'blocked-by': TEXT('replaces its Blocked by: "<id>,<file>/<id>", <route>:<file>/<id>, #<n> or owner/repo#<n>; "" clears it'),
      'blocked-until': TEXT('block it until a condition an agent can check; "" clears it'),
      'block-reason': TEXT('why it is blocked; "" clears it'),
      parent: TEXT('its Parent, <file>/<id>; "" clears it'),
      related: TEXT('replaces its Related to, "<id>,<file>/<id>"; "" clears it'),
      relate: TEXT('adds tasks to its Related to'),
      unrelate: TEXT('takes tasks off its Related to'),
      tag: TEXT('tags to put on it, "<tag>,<tag>"'),
      untag: TEXT('tags to take off it'),
      install: TEXT('a device build\'s install URL for its Install button'),
      'install-sha': TEXT('the head the install was built from'),
      'install-label': TEXT('the install button\'s label'),
      'clear-install': FLAG('drop its install'),
      size: TEXT('small or large; "" clears it'),
      model: TEXT('opus or sonnet; "" clears it'),
      ticket: TEXT('links a ticket in the board\'s source'),
      'new-ticket': FLAG('make a ticket from its title and notes'),
      'owner-step': TEXT('the owner step it waits on'),
      check: TEXT('the code check "<name> <args>" on its owner step; "" removes it'),
      'reply-on': TEXT('your reply to the owner, written first on a linked card that waits on one'),
    },
    required: ['key'],
  }),
  item_add: tool('item add', "Files a new task, unstarted: with title, notes (or notes-from) and phase, plus relate or parent, it files at once; with ask, your request comes in as an ask in New for your triage, as the owner's do. Prints \"<label> added as <key>\": use that key. Its title and notes must link each task they name.", {
    args: ['key'],
    properties: {
      key: TEXT('the item file, <file>; <file>/<id> only to import a task'),
      title: TEXT('its title, Conventional'),
      notes: TEXT('its triage notes, in place of notes-from'),
      'notes-from': PATH('a draft of its triage notes, outside the board\'s data'),
      phase: TEXT('discussing, grilling, prototyping or researching (staging only for a split while stage-splits is on); never ready'),
      text: TEXT('with phase discussing, its first thread line, required; with from-ask, the item\'s first line'),
      implement: FLAG('with phase discussing and text: the first message is the Implement ask'),
      relate: TEXT('tasks it touches, "<id>,<file>/<id>"'),
      parent: TEXT('the task it came from, <file>/<id>'),
      split: FLAG('with parent, a split of that task'),
      'blocked-by': TEXT('the tasks it waits on, as item_set takes them'),
      blocks: TEXT('the tasks that wait on it'),
      ticket: TEXT('links a ticket in the board\'s source'),
      'new-ticket': FLAG('make a ticket from its title and notes'),
      'pick-up-at': TEXT('block it until an ISO local time'),
      blocked: FLAG('block it until unblocked'),
      size: TEXT('small or large'),
      model: TEXT('opus or sonnet'),
      tag: LIST('live tags to put on it, as item_triage; not with ask'),
      'from-ask': TEXT('the ask event it is filed from, with text and phase'),
      ask: TEXT('your plain-text request, filed as an ask in New; refuses title, notes and phase'),
      request: TEXT('with ask: grill, prototype, artifact or reviewer, the agent whose brief it owes'),
      by: TEXT('with ask: builder or planner, who asked'),
      from: TEXT('with ask: the task it was filed from, <file>/<id>'),
      'reply-on': TEXT('your reply to the owner, written first on a linked card that waits on one'),
      ref: REF,
    },
    required: ['key'],
  }),
  item_split: tool('item split', 'Splits a task in one call: files each slice as a split of it (staged while the split stages, else an ask in New), then closes it as split into them. Prints "<file>/<id> split into <keys>".', {
    args: ['key'],
    properties: {
      key: KEY,
      into: LIST('each slice as "<title>|<notes.md>", the notes an absolute path'),
      chain: FLAG('block each slice by the one before'),
      ref: REF,
    },
    required: ['key', 'into'],
  }),
  item_triage: tool('item triage', "The first move on a task in New, reading no code: one call sets its Conventional title, its phase and links, ending its intake wait; it posts nothing in the thread. A Quick build ask takes no phase and lands staging. fold-into, in place of the rest, merges a duplicate into another task.", {
    args: ['key'],
    properties: {
      key: KEY,
      title: TEXT('its title, Conventional'),
      phase: TEXT('discussing, grilling, prototyping, researching or artifact'),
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
  waits_history: tool('waits history', "Audits the orchestrator's waits: per kind, the count and the median and longest wait to pickup and to clear, then each wait left 15 minutes or more unpicked, worst first.", {
    properties: { since: TEXT('a date (local midnight) or ISO time'), kind: TEXT('one wait kind') },
    read: true,
  }),
  report_timing: tool('report timing', 'Who each task waited on (the owner, the orchestrator, a builder or planner, held or queued, idle): with a task, its totals and each span; without, each day\'s closed tasks with medians.', {
    args: ['key'],
    properties: { key: KEY, since: TEXT('keeps tasks closed from a date (local midnight) or ISO time') },
    required: [], read: true,
  }),
  answer: tool('answer', "Answers a question another board asked this one (its waits line names it), from what this board knows: ends the wait, posts the answer on the asking task and wakes that board.", {
    args: ['ask'],
    properties: { ask: TEXT('the question\'s id'), text: TEXT('the answer, links welcome') },
    required: ['ask', 'text'],
  }),
  handoff: tool('handoff', 'Hands work to another board: a New ask moves as ask_move does; any other task becomes a New task there linking back, and stays here as a pointer. Prints "handed to <link>".', {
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
  slack_signature: tool('slack signature', 'Prints the sign-off line that ends every Slack message the hub posts.', { read: true }),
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
  slack_skip: tool('slack skip', 'Ends the wait on a slack-question that needs no answer, such as a thanks, posting nothing.', {
    args: ['event'], properties: { event: TEXT('the slack-question\'s event id') },
  }),
  slack_say: tool('slack say', "Queues words, signed off, for a reviewer: in their day thread once it is open, else their DM. Only on the owner's explicit ask.", {
    args: ['reviewer'],
    properties: { reviewer: TEXT('the reviewer\'s name'), text: TEXT('the words, 250 characters at most') },
    required: ['reviewer', 'text'],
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
  slack_task: tool('slack task', "Files a request for work in a Slack thread as a new discussing task in an item file, its first thread line the Slack message; ends the wait on the message.", {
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
  integrations: tool('integrations', "Prints the hub's integrations' readiness as one JSON line.", { read: true }),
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
  review_digest: tool('review digest', 'Prints the pending reviews as JSON, one item per PR.', { read: true }),
  review_due: tool('review due', "Prints one JSON line of the review Slack sends the hub owes: each PR's links to reviewers, its reactions, and the digest while due.", { read: true }),
  reviewers_set: tool('reviewers set', "Replaces the board's reviewers from a JSON file: [{name, slack_user, dm, github}].", {
    properties: { file: PATH('the reviewers JSON') }, required: ['file'],
  }),
  reviewers_add: tool('reviewers add', 'Adds one reviewer or an array from a JSON file, replacing one of the same name.', {
    properties: { file: PATH('the reviewer JSON') }, required: ['file'],
  }),
  reviewers_remove: tool('reviewers remove', "Removes reviewers by name; refuses a name the board doesn't have.", {
    args: ['names'], properties: { names: LIST('the reviewers\' names') },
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
  settings_set: tool('settings set', "Sets one board setting: auto-merge, auto-build, auto-review, stage-splits, pull-issues or linear-mirror (on, off or default), or skip-draft, prs, github-login, build-target, pull-issues-since or tickets. Only on the owner's word; kickflip board --site <route> settings set --help says what each does.", {
    args: ['name', 'value'],
    properties: { name: TEXT('the setting'), value: TEXT('its value') },
  }),
  description: tool('description', "Prints the board's description as JSON, which the hub's router routes requests by, with when a triage last checked it and its open proposal.", { read: true }),
  description_checked: tool('description checked', 'Records that a triage judged the description still right.', {}),
  description_set: tool('description set', "Writes the description an overnight triage proposed, 240 characters at most. Only on the owner's Use this on the proposal's question, or their note's words.", {
    args: ['text'], properties: { text: TEXT('the description') },
  }),
  build: tool('build', "Asks the hub to run the task's build script; prints started and exits. Only on the owner's ask, which asked quotes.", {
    args: ['key'],
    properties: { key: KEY, asked: TEXT('the owner\'s words on this board that asked for it, quoted') },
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
  builder_resume: tool('builder resume', "Passes the session's words to the task's builder: a running one reads them at its next command; a handed-back one is resumed in its own session with them and every news since.", {
    args: ['key'],
    properties: { key: KEY, text: TEXT('the words'), quote: TEXT('an owner message\'s event id, put on the task word for word ahead of them'), ref: REF },
  }),
  builder_verified: tool('builder verified', "Marks the record's calls checked; land refuses while a call is newer. On a handed-back build with every call verified it finishes the task as builder_done does; while a question on the task is open it waits.", {
    args: ['key'],
    properties: {
      key: KEY, agent: AGENT,
      note: TEXT('the closing line of a finish'),
      title: TEXT('the PR\'s title or the landed commit\'s subject'),
      'body-file': PATH("the draft PR's body, markdown"),
      dir: PATH('an item file\'s folder off the board'),
    },
  }),
  land: tool('land', "Squashes the task's worktree into one commit, rebases it, runs the node tests the change affects and fast-forwards the board's branch (or pushes its branch and draft PR on a GitHub board), then closes the task. Refuses uncommitted changes, an off-standard subject, failing tests, or a second land on the host, saying why.", {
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
  builder_stop: tool('builder stop', "Stops the task's headless builder, lander or rebase run the board launched, with every process under it; the record stays open, marked stopped, and the task waits on the orchestrator. Refuses a planner or a session's own builder.", {
    args: ['key'], properties: { key: KEY },
  }),
  item_stall: tool('item stall', "Flags a stale task you can't restart: it reads red stalled, an Action needed with one push, its run stopped and its worktree kept. A wait for a condition is item_set's blocked-until instead, which this refuses.", {
    args: ['key'],
    properties: { key: KEY, reason: TEXT('why it is stalled') },
    required: ['key', 'reason'],
  }),
  land_stop: tool('land stop', "Stops the task's land and its suite; refuses while the land fast-forwards main.", {
    args: ['key'], properties: { key: KEY },
  }),
  land_queue: tool('land queue', "Prints the host's land queue in order: the land running, then each waiting, \"(bumped)\" on a bumped one.", { read: true }),
  item_bump: tool('item bump', "Bumps the task's land ahead of every land not bumped, as the owner's Bump does, without stopping the one running.", {
    args: ['key'], properties: { key: KEY },
  }),
  item_unbump: tool('item unbump', "Takes the task's bump off.", {
    args: ['key'], properties: { key: KEY },
  }),
  lander: tool('lander', "Restarts a task's land, as after its lander faulted: the server launches a new lander within a minute. Refused with no open record and no lander.", {
    args: ['key'], properties: { key: KEY },
  }),
  merge: tool('merge', "Merges the task's PRs once each is approved, green and CLEAN, and records it merged; refuses naming each reason. On a task with no PR, rebases, reruns the tests and fast-forwards.", {
    args: ['key'],
    properties: {
      key: KEY,
      'after-approval': TEXT('why commits after the newest approval are trivial'),
      confirmed: TEXT('the owner\'s words, for a task with manual steps'),
    },
  }),
  arch_file: tool('arch file', "Turns an architecture review audit task's answered findings into child tasks, resolving each question; closes the audit task once none waits. Prints a filed, skipped or waiting line each.", {
    args: ['key'], properties: { key: KEY },
  }),
  remind: tool('remind', "A one-shot reminder the owner asked for in words: the board pushes once when the task is Done (done) or needs the owner (needs-you). cancel takes it off.", {
    args: ['key'],
    properties: { key: KEY, when: TEXT('done or needs-you'), cancel: FLAG('take the reminder off') },
  }),
  push: tool('push', "Pushes the owner a fault only they can fix or a reminder they asked for in words; the board pushes everything else, so any other kind is refused.", {
    properties: {
      kind: TEXT('fault or reminder'),
      title: TEXT('the push\'s title'),
      body: TEXT('its body'),
      url: TEXT('the /route/path it opens'),
      tag: TEXT('a tag a later push replaces it by'),
      now: FLAG('send at once unless pushes are held'),
      urgent: FLAG('a production fault only: beats the holds'),
    },
    required: ['kind', 'title'],
  }),
};

// The tools of a headless agent, by the brief it runs: each names the commands its brief tells it to call.
const CHECK_IN = ['builder_start', 'builder_progress', 'builder_notes', 'builder_done', 'builder_call', 'item_thread', 'ask', 'asks', 'boards'];
export const ROLES = {
  builder: [...CHECK_IN, 'builder_ask', 'builder_asks', 'agent_launch', 'agent_wait', 'agent_merge', 'test'],
  planner: [...CHECK_IN, 'question_add', 'item_notes', 'item_set', 'prototype_add', 'prototype_base', 'prototype_list', 'artifact_add'],
  visual: [...CHECK_IN, 'artifact_add'],
  reviewer: [...CHECK_IN, 'reviewer_post'],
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
