// The board's MCP tools a headless agent's brief names (mcp-tools.mjs ROLES): a builder's check-in and helpers, and a
// planner's, visual agent's and reviewer's posts. mcp-tools.mjs merges them into TOOLS ahead of the orchestrator's own.
import { CALL } from './land-records.mjs';
import { KEY, AGENT, TEXT, FLAG, LIST, MINUTES, PATH, REF, tool } from './mcp-schema.mjs';

export const AGENT_TOOLS = {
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
  builder_call: tool('builder call', 'Records one judgment call on the agent\'s open record, as it makes it, for the orchestrator to verify after the build: "Found: …" for a problem outside the task, "Design: …" for a broader design problem, "Missing: …" for a deliverable it could not produce. A question left open takes kind question, and a fix run\'s failure the change didn\'t cause takes kind not-caused with each check: the board writes the words those start with.', {
    args: ['key', 'text'],
    properties: {
      key: KEY, text: TEXT('the call, one line'),
      kind: { type: 'string', enum: Object.values(CALL), description: 'question: the text is a question left open, for the orchestrator to answer; not-caused: the text is why the checks fail without the change' },
      check: LIST('with kind not-caused: each failing check of the fix run it is about, by its exact name'),
      agent: AGENT, dir: PATH('an item file\'s folder off the board'),
    },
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
  builder_done: tool('builder done', "Ends the agent's record. With unverified calls it hands the build off and returns, running no test: the board then runs the change's own tests and the repo-wide checks (a repo's own test script whole), and the full suite when the task lands, and brings the builder back if a test fails. A rebase or CI fix run's done runs its tests itself before it hands back or pushes. With none, the main build's done leaves it ready to land and returns, and the board lands it or opens the draft PR. A refusal says why and leaves the record open. One still running its tests after 45 seconds runs on as its own process and the call says so: call it again to wait on it. A helper's done takes text, its hand-back; a grill's or prototype's takes none.", {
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
  agent_launch: tool('agent launch', "Asks the board for a helper on the task: an agent it launches headless with the task as its brief, on the task's slot. One that writes gets its own worktree off the task's branch. Wait for it with agent_wait.", {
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
    properties: { key: KEY, name: TEXT('the helper\'s name'), agent: TEXT('your own agent name, when you are a helper'), timeout: { ...MINUTES, description: 'minutes before the wait gives up (4 by default): call again while it says still running' } },
    required: ['key', 'name'],
    read: true,
    // Well inside the client's tool timeout, which ends the call; the CLI's wait keeps its 9 minutes.
    defaults: { timeout: 4 },
  }),
  agent_merge: tool('agent merge', "Merges a done helper's branch into the task's worktree and removes its worktree and branch; on a conflict it names the files: resolve, commit and call it again.", {
    args: ['key'],
    properties: { key: KEY, name: TEXT('the helper\'s name') },
    required: ['key', 'name'],
  }),
  test: tool('test', "Runs only the test files the change in the worktree adds or edits since its merge base with base, or the repo's test script whole where it has one, and fails naming each failing test. With file, runs those test files instead, such as the ones a failed land names. It waits while the host is busy. A run still going after 45 seconds runs on and the call says so: call it again with the same inputs to wait on it.", {
    properties: { dir: PATH('the worktree'), base: TEXT('the branch the change is measured from, main by default'), file: LIST('each test file to run in place of the change\'s own, an absolute path') },
    required: ['dir'],
  }),
  item_thread: tool('item thread', "Prints the task's thread in order: the owner's messages, their Start and Reply words and answers (each love, with its event id), and the board's and agents' lines. The owner's record, which the notes never copy.", {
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
  question_add: tool('question add', "Asks the owner one question or several, from a JSON file: {id, topic, question, options: [{id, label, recommended?, existing?, detail?}], context?, url?, no_page?, …}, topic item:<file>/<id> for a task's. A question stands alone, and one about changing today's behaviour has one option with existing: true. On a task with a visual or prototype, a question has a url or no_page: true. kickflip board --site <route> question add --help has every field and refusal.", {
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
  prototype_add: tool('prototype add', "Records a prototype the board serves as prototype-<topic>.html: a title, its takes in order, and the task it is for. Prints each take file to write, public/prototypes/<topic>/<K>.js, exporting render(stage, kit).", {
    args: ['topic'],
    properties: {
      topic: TEXT('a-z, 0-9 and "-"'),
      title: TEXT('the page\'s title'),
      take: LIST('each take as "<K>:<label>", K one capital letter in take order; the label never starts "A. "'),
      card: KEY,
    },
    required: ['topic', 'title', 'take'],
  }),
  prototype_show: tool('prototype show', "Shows the task's recorded prototype of one take, once its take renders in headless Chrome: a thread line linking prototype-<topic>.html, and a notes section naming its take as the design the build follows. Each show is a new line; follows names the task's earlier prototype it replaces as the design. Several takes go to the owner as a question instead.", {
    args: ['key'],
    properties: { key: KEY, topic: TEXT('the recorded prototype, of one take'), follows: TEXT("the task's earlier prototype this one replaces as the design") },
    required: ['key', 'topic'],
  }),
  prototype_list: tool('prototype list', 'One line per recorded prototype.', { read: true }),
  visual_add: tool('visual add', "Posts an .html page that draws its answer on the task's thread and prints its link; a written answer is a thread message, not a page. The page must read to its end at 390px and 1280px in headless Chrome (it scrolls, opens no modal, is no wider than the screen and throws nothing), else it is refused naming each fault.", {
    args: ['key'],
    properties: { key: KEY, file: PATH('the page (.html)'), title: TEXT('its title') },
    required: ['key', 'file', 'title'],
  }),
  answer_post: tool('answer post', "Posts a research, reviewer or skill agent's written answer, text or file, on the task it runs on as one thread message under the agent's name, whole at any length.", {
    args: ['key'],
    properties: { key: KEY, text: TEXT('the answer, markdown'), file: PATH('the answer, markdown, in place of text'), ref: REF },
    required: ['key'],
  }),
  reviewer_post: tool('reviewer post', "Posts a reviewer's findings as one Reviewer message on the task's thread, most severe first, from a JSON list of {severity: high|medium|low, at?: \"<file>:<line>\", text}.", {
    args: ['key'],
    properties: { key: KEY, file: PATH('the findings JSON') },
    required: ['key', 'file'],
  }),
};
