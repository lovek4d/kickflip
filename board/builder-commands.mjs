// The board commands of a task's runs: `builder …`, the agent's own check-in, progress, calls and hand-back and the
// orchestrator's answers to them, and `agent …`, a run's helpers and the orchestrator's stop of any run.
import { boardAt } from '../hub/boards.mjs';
import { fillRefs } from '../shared/refs.mjs';
import { UsageError, readInput, refsWith } from './command-flags.mjs';
import { AGENT, KEY, MINUTES, REF, on, oneOf, path, value, words } from './command-record.mjs';
import { card, onCard, runs, store, worktrees } from './command-store.mjs';
import { CALL } from './land-records.mjs';
import { LINE_WORDS } from './line-length.mjs';

const done = () => import('./builder-done.mjs');
const builderOf = (f) => (f.agent === undefined || f.agent === 'main' ? 'builder' : `builder ${f.agent}`);

const DIR = path("an item file's folder off the board", { value: '<dir>', more: 'Its records go in <dir>/agents.' });
const ETA = value('an ISO time the agent expects to finish', { value: '<ISO time>', more: "It shows as a line under the task's live status." });
/** @type {import('./command-record.mjs').Arg} */
const ASK = { ...value("the ask's id"), name: 'ask' };
// A message to another agent: its line in the thread, over the whole message.
const SUMMARY = words(`the message in ${LINE_WORDS}, which its thread line shows; a tap on it opens the whole message`, { more: "The agent's notes keep the message whole. Without it the line shows the whole message." });
const HELPER = value("the helper's name", { required: true, value: '<name>' });

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const BUILDER_COMMANDS = {
  'builder start': {
    says: "Checks the agent in on its task: run it first. It takes up the record the board opened at launch and refuses when there is none to take up, so stop if it refuses. A build's start prints the task's ref, its kind and its worktree.",
    more: 'There is one record per agent on the task. On a board a build takes up a record the pull or --dispatch opened, a launch the board made, or a handed-back build; it refuses one a live headless builder holds, and a handed-back build that is being checked, waits to land or is landing. The pull launches a ready task\'s builder, and the board restarts an In Progress task with nothing building in place. On a Todo task, every start but a planner\'s or a read-only helper\'s refuses until the task reads ready, which follows the owner\'s Start, saying what to run instead. A build on a task not done and not In Progress moves it to In Progress first, refusing while the owner has blocked it, a task it waits on isn\'t done, or a prototype the owner asked for on one of its questions isn\'t drawn yet. A build\'s start clears the task\'s Next, and prints "ref: <ref>", which commits name in a "Refs: <ref>" trailer. It resolves the task\'s answered questions, noting "Acted on: builder started". A start on a record with unverified calls resumes that build, keeping its calls and worktree.',
    args: [KEY],
    flags: {
      agent: AGENT,
      kind: value("the run: build for a task's build (its kind is builder pick's), else the planner's kind (grill, prototype, reader)", {
        value: '<kind>',
        more: 'build records the pick\'s kind and prints "kind: <kind>. <reason>"; on the open record the pull or --dispatch opened, it keeps that record\'s kind and worktree. claude or codex refuses the one builder pick rules out. install is a build of the task\'s install, whose Install badge reads Building… meanwhile.',
      }),
      label: value('who the thread names, such as "Fix CI"', { value: '<who>', more: 'It carries no model word.' }),
      model: value('opus or sonnet: the model running the agent', {
        value: '<opus|sonnet>',
        more: 'It is recorded and printed as "model: Claude Sonnet", and the thread\'s line reads it: "Claude Sonnet builder · working". Kind claude takes builder pick\'s model; codex prints "model: Codex". A build refuses the model the hub\'s Claude model rules out. A planner or reader defaults to Hub settings\' Agents, sonnet while that is Auto.',
      }),
      phase: value("a first progress line's phase, as builder progress takes", { value: '<phase>' }),
      progress: words("a first progress line's detail, as builder progress takes"),
      eta: ETA,
      dir: { ...DIR, says: "an item file's folder off the board, instead of the board" },
      worktree: on('make the build its own git worktree and branch', {
        more: "It is ~/.claude/kickflip/worktrees/<id>, on a new branch <gh user>/<board>/<ticket> (<id> without a board) from the board's branch of its clone, kept on the record and printed as \"worktree: <path>\". Refuses when that path or branch exists, unless it is a leftover holding no work, which it remakes, or, for the main build of a task that has built before, one on the task's branch holding work, which it re-attaches. A folder there with no .git is moved aside. A build's main record on a board makes it without this flag when it keeps none: a taken-up or resumed record's, or the worktree the task's last record left while it is still there.",
      }),
      repo: path('the clone a --worktree build branches from', { value: '<dir>' }),
      dispatch: on('the orchestrator opens the record before it launches an agent', {
        more: "It goes right before the launch of an agent of any kind, so the task reads starting; the agent's own builder start takes the record up. On a record the pull opened it changes nothing, printing \"already open\", and it refuses as a start does. With another --agent it refuses while the pull's main record is open and not taken up.",
      }),
    },
    refusesCopy: true,
    said: async (site, [key], f, { alreadyOpen }) => `${await card(site, key)}: ${alreadyOpen ? 'already open: the hub opened its record and is starting its headless builder; launch no agent' : `${builderOf(f)} started`}`,
    run: (site, [key], { worktree, repo, dispatch, ...f }) => {
      if (repo !== undefined && !worktree) throw new UsageError('--repo goes with --worktree');
      const make = (opts) => worktrees.boardWorktree(site, key.split('/')[1], { repo, ...opts });
      const onBoard = site && f.dir === undefined && boardAt(site);
      return store.startBuilder(site, key, { ...f, dispatch: dispatch ? 'session' : undefined, worktree: worktree ? make : undefined, ownWorktree: onBoard ? make : undefined });
    },
  },
  'builder progress': {
    says: 'One status line on the task: its phase and what the agent is doing now, which the owner reads at a glance on the card. Report at least every 10 minutes.',
    more: 'The text goes after the task or as --text. The owner reads its phase as a stage: Reading, Working for building and checking, or Verifying for landing. The thread line reads "Working: <text>", "Codex working: <text>" for another agent, and the task "Working · <text>": its live status shows the newest line from an agent still working. Needs --site, and an open record for that agent.',
    args: [KEY, { ...value('the text, in place of --text'), name: 'words', label: 'text', rest: true, optional: true, tool: false }],
    flags: {
      phase: oneOf(['reading', 'building', 'checking', 'landing'], 'the board adds its stage to the line, so the text never starts with it', { required: true }),
      text: words(`present tense, plain words, ${LINE_WORDS}: no hashes, test counts or file names`, { required: true, more: 'The rest goes in the hand-back.' }),
      agent: AGENT,
      eta: ETA,
      'clear-eta': on('drop the ETA'),
      dir: DIR,
    },
    said: async (site, [key]) => `progress line on ${await card(site, key)}`,
    run: (site, [key, detail], f) => {
      if (detail !== undefined && f.text !== undefined) throw new UsageError('builder progress takes its text once: as words or as --text');
      if (detail === undefined && f.text === undefined) throw new UsageError('builder progress needs its text, as words or as --text');
      return store.builderProgress(site, key, f.text ?? detail, { ...f, clearEta: f['clear-eta'] });
    },
  },
  'builder call': {
    says: "Records one judgment call on the agent's open record, as it makes it, for the orchestrator to verify after the build: \"Found: …\" for a problem outside the task, \"Design: …\" for a broader design problem, \"Missing: …\" for a deliverable it could not produce. A question left open takes kind question, and a fix run's failure the change didn't cause takes kind not-caused with each check: the board writes the words those start with.",
    more: 'Refused with no open record; on a build that has handed back, put the call in your last message. The thread shows the calls, collapsed.',
    args: [KEY, { ...value('the call, one line'), name: 'text', rest: true }],
    flags: {
      kind: oneOf(Object.values(CALL), 'question: the text is a question left open, for the orchestrator to answer; not-caused: the text is why the checks fail without the change', { more: 'Once a not-caused call is verified, its checks start no fix run on that head again.' }),
      check: value('with kind not-caused: each failing check of the fix run it is about, by its exact name', { value: '<check>', list: true }),
      agent: AGENT,
      dir: DIR,
    },
    said: async (site, [key]) => `judgment call recorded on ${await card(site, key)}`,
    run: (site, [key, call], f) => store.recordCall(site, key, call, f),
  },
  'builder calls': {
    says: "Prints the record's judgment calls, numbered, then whether they are verified.",
    more: 'The last line reads "verified <time>" or "not verified yet".',
    args: [KEY],
    flags: { agent: AGENT, dir: DIR },
    read: true,
    run: (site, [key], f) => store.listCalls(site, key, f),
  },
  'builder notes': {
    says: "Keeps the run's notes log: the whole markdown file, sent again each time it grows, which the owner reads live from the run's row in the thread.",
    more: 'Refused with no open record.',
    args: [KEY],
    flags: { file: path("the notes log, markdown, a file of the agent's own outside the repo", { required: true, value: '<notes.md>' }), agent: AGENT },
    said: async (site, [key]) => `notes log kept on ${await card(site, key)}`,
    run: (site, [key], f) => {
      if (f.file === undefined) throw new UsageError('builder notes needs --file <notes.md>, or --file - for stdin');
      return store.builderNotes(site, key, readInput(f.file), f);
    },
  },
  'builder ask': {
    says: "A running builder's one-line question to the board's orchestrator, only when blocked (every way forward would likely be thrown away). Prints its id; then call builder asks with wait.",
    more: 'It is a status line in the thread ("Builder asked: <summary>"), never unread, and a builder-ask {key, ask, agent, text} event with the whole question. The id is ask<n>. Needs --site and an open builder record.',
    args: [KEY, { ...value('the question, whole'), name: 'text', label: 'question', rest: true }],
    flags: { summary: SUMMARY, agent: AGENT },
    said: async (site, [key], f, { id }) => `${await card(site, key)}: asked the orchestrator, ${id}`,
    run: (site, [key, question], f) => store.askOrchestrator(site, key, question, f),
  },
  'builder asks': {
    says: "Prints each of the build's asks with its answer, its deferral or \"waiting on the orchestrator\". With wait, blocks until none is waiting, or until news for the builder or a pause.",
    args: [KEY],
    flags: { wait: on('block until every ask is answered'), timeout: { ...MINUTES, more: 'It fails when it gives up.' } },
    read: true,
    run: (site, [key], f) => store.listAsks(site, key, f),
  },
  'builder answer': {
    says: "Answers a builder's ask, as a status line in the thread.",
    more: 'The line leaves the task quiet.',
    args: [KEY, ASK],
    flags: { text: words('the answer, whole', { required: true }), summary: SUMMARY },
    acts: onCard,
    said: async (site, [key, id]) => `${await card(site, key)}: ${id} answered`,
    run: (site, [key, id], f) => store.answerBuilder(site, key, id, f.text, { summary: f.summary }),
  },
  'builder defer': {
    says: "Defers a builder's ask you can't answer confidently to the owner: a thread line and a Question call on its record, which you then put to the owner as a task question; builder verified refuses until then.",
    more: 'The call reads "<ask> (deferred to the owner)" and is on the asking agent\'s record. After your review, ask it with "ask": "<ask>" in question add\'s file.',
    args: [KEY, ASK],
    flags: { text: words('why it goes to the owner', { required: true }), summary: SUMMARY },
    acts: onCard,
    said: async (site, [key, id]) => `${await card(site, key)}: ${id} deferred to the owner`,
    run: (site, [key, id], f) => store.answerBuilder(site, key, id, f.text, { deferred: true, summary: f.summary }),
  },
  'builder done': {
    says: "Ends the agent's record. With unverified calls it hands the build off and returns, running no test: the board then runs the change's own tests and the repo-wide checks (none in a repo with its own test script), and the full suite when the task lands, and brings the builder back if a test fails. A rebase or CI fix run's done runs its tests itself before it hands back or pushes. With none, the main build's done leaves it ready to land and returns, and the board lands it or opens the draft PR. A refusal says why and leaves the record open. One still running its tests after 45 seconds runs on as its own process and the call says so: call it again to wait on it. A helper's done takes text, its hand-back; a grill's or prototype's takes none.",
    more: 'A hand-off closes the task\'s records marked handed back, with Next "Answer the builder\'s questions" when a call is of kind question, else "Verify the builder\'s judgment calls". Made ready, the build lands as land does it: the board pushes the base branch when the repo has an origin, and closes the task and its ticket. On a GitHub board it pushes the task\'s branch, opens a draft PR and moves the task to it, and on a plain git remote pushes the branch for the owner\'s merge (item set --pushed). A refused land resumes the builder. A done refused while another agent\'s record is open names it. Any done of a record that keeps a worktree refuses while a process it started since the build began runs detached there (parent pid 1), naming each to stop. No done posts a line to the thread, which shows when the record started and finished. Closing the last record of a task left In Progress with no Next is refused without --next.',
    args: [KEY],
    flags: {
      agent: AGENT,
      text: words("what you checked: the thread's closing line; a helper's hand-back", { more: "It is what agent wait prints of a helper's." }),
      summary: words("what the build built, in a few plain sentences: what changed for the owner and what was left out. The build's done refuses without it", {
        more: "That is the done that ends a build: the main record, not a lander's, rebase run's, planner's or install's, handing back its calls or finishing its worktree, with no --next. The thread shows it as the Builder's message above its judgment calls. Any other done refuses it.",
      }),
      calls: value("how many judgment calls the build recorded, 0 for none. The build's done refuses without it", {
        value: '<n>',
        more: "It goes where --summary does. A count that isn't the number of unverified calls the record holds is refused, saying both, and the record stays open: record the missing ones and run done again. Run done by itself, after each builder call has answered.",
      }),
      risk: oneOf(['low', 'medium', 'high'], 'how likely the change is to break something', {
        more: "Kept on the task: its PR's Slack link takes a green, orange or red bar and the word, and its card a chip; none reads grey. Any other word is refused before anything else happens.",
      }),
      title: words('the PR\'s title or the landed commit\'s subject: "<type>(<scope>): <summary>", at most 100 characters', {
        to: 'outside',
        more: "It is the draft PR's title on a GitHub board, else the subject of the one commit land squashes the branch into (without it, the branch's first commit subject). A build handed off keeps it for its land. Any other shape is refused before anything is pushed or squashed. On a task whose PR is open it replaces that PR's title, which stays without it.",
      }),
      'body-file': path("the draft PR's body, or the landed commit's detail on a board with no PRs, markdown, by the repo's PR guide", {
        more: "A land with no PR takes its Summary section, or all of it with none, in place of the first commit's detail. It has no length cap, and the board keeps it until a finish puts it on the task's PR, so a hand-back's verify opens the PR with it. On a task whose PR is open it replaces that PR's body; without it a new PR's body is --text and an open one's stays. Refused empty, with --dir, on a helper's done, or, on a board that opens PRs whose repo's guide is its PR template, without every `## ` heading of the template. There the build's done is also refused without it while the task has no open PR and no body is kept, --next aside.",
      }),
      'split-file': path('the split of a big build into PRs, JSON, from the agent the board asked for it', {
        more: '{"parts": [{"title", "body"}, …]}, one for each of its branches from the lowest up, or {"whole": "<why>"} to keep the build one PR. Refused, saying what to fix, unless each part builds on the one before and the last holds the tested build\'s files.',
      }),
      next: words('stops a build without finishing it, with this as its Next', { more: 'Refused on a hand-off.' }),
      'owner-step': value(`a step only the owner can do once the code lands, ${LINE_WORDS}`, {
        value: '<step>',
        more: "The task then waits in In Review with it as its Next, its ticket open, until the owner's Done; refused on a task already done.",
      }),
      check: value('with owner-step: the read-only check that closes the task once the step is done', {
        value: '"<name> <args>"',
        more: "The hub's poll runs it on each check once the code lands: tag <owner/repo> <pattern>, npm <package> <version-or-range>, run <owner/repo> <workflow> (a successful run since it was attached), gh <owner/repo> <api-path> <field>=<value>, or url <address> [<status> | <text>]. An unknown check or bad arguments are refused. Three runs in a row that can't run mark it broken and append owner-check-broken {key, check, error}; fix it with item set --check.",
      }),
      dir: DIR,
    },
    refusesCopy: true,
    said: async (site, [key], f, result) => `${await card(site, key)}: ${result?.said ?? `${builderOf(f)} done${f['owner-step'] === undefined ? '' : `; owner step "${f['owner-step'].trim()}"`}`}`,
    run: async (site, [key], f) => (await done()).builderDone(site, key, f),
  },
  'builder pick': {
    says: 'Prints who builds the task and, for claude, which model: "codex: <reason>" or "claude sonnet: <reason>". Pass that kind to builder start and launch that model.',
    more: "It reads the hub's Codex share and the pause line, and for claude the hub's Claude model and the task's --size and --model.",
    args: [KEY],
    passes: () => true,
    run: (site, [key]) => store.pickBuilder(site, key),
  },
  'builder resume': {
    says: "Sends words to the task's builder: a running one reads them at its next command; any other task In Progress, In Review or Done goes back In Progress with a builder, for any reason. One that hasn't landed goes on in its own session and worktree, or, with no session to resume (a Codex build), with a new builder there. One that landed, or whose every PR closed unmerged, gets a new builder on a new branch, which takes up any work the last worktree holds that never landed. One landing keeps the words until the land ends, landed or failed, and one whose builder done still tests after its session ended keeps them until that ends.",
    more: 'A running builder prints them as "New on <key> while you build: …" on its next progress, call, ask or asks --wait, by its hook or in its done\'s refusal; a board test it runs stops for them, with no result. The thread reads "Passed to the builder: <summary>", or "Goes to a builder once its land ends: <summary>" ("once its last run ends" while a run still goes); more words sent meanwhile join them, and agent stop takes them off. A worktree that is gone is made again on its branch, or from the base when that is gone too. The task stops waiting for the owner\'s Done, Merge or check until the build lands or pushes again, the hold an ask for Done left on it lifts, and it keeps its owner step. Refuses a blocked task and one in Todo. Owner messages and item notes reach a running builder as news by themselves.',
    args: [KEY],
    flags: {
      text: words('the words, whole', { more: 'Optional with --quote.' }),
      summary: SUMMARY,
      quote: value("an owner message's event id, put on the task word for word ahead of them", { value: '<event id>' }),
      ref: REF,
    },
    acts: onCard,
    run: async (site, [key], f, options) => {
      const refs = refsWith(f, [f.text, f.summary]);
      const filled = (said) => (said === undefined ? undefined : fillRefs(said, refs));
      const { running, restarted, carried, anew, waits } = await (await import('./resume.mjs')).builderResume(site, key, filled(f.text), { quote: f.quote, summary: filled(f.summary) }, options);
      const did = waits ? `${waits === 'land' ? 'it is landing' : 'its last run is still going'}, so the board keeps your words and starts its builder with them once that ends`
        : restarted ? `back In Progress, the board starts a new builder ${carried ? 'on the work that never landed' : 'on a branch of its own'}`
        : running ? 'passed to its running builder, which reads it at its next command'
          : anew ? 'its build has no session to resume, so the board starts a new builder in its worktree' : 'the board resumes its builder in its own session';
      return { lines: [`${await card(site, key)}: ${did}`] };
    },
  },
  'builder verified': {
    says: "Marks the record's calls checked; land refuses while a call is newer. A resume not yet started is dropped, the thread saying which words the builder never read. On a handed-back build with every call verified the board lands it next, on its own; this returns at once, and the land's outcome comes as the task's thread line and event. While a question on the task is open it waits. It lifts the hold an ask for Done left on the build, verified already or not.",
    more: "A refused land resumes the task's builder.",
    args: [KEY],
    flags: {
      agent: AGENT,
      note: words('the closing line of a finish', { more: '"Judgment calls verified." without it.' }),
      title: words("the PR's title or the landed commit's subject", { to: 'outside', more: 'As builder done takes it.' }),
      'body-file': path("the draft PR's body, markdown", { more: "As builder done takes it, replacing the build's." }),
      dir: DIR,
    },
    refusesCopy: true,
    acts: onCard,
    said: async (site, [key], f, result) => `${await card(site, key)}: judgment calls verified${result?.said ? `; ${result.said}` : ''}`,
    run: async (site, [key], f) => {
      // The land pass may start the land as soon as the verification is stored, so the body is stored first.
      if (f['body-file'] !== undefined) await (await done()).keepBody(site, key, f['body-file'], f);
      await store.verifyCalls(site, key, f);
      const next = site && !f.dir ? await store.verifiedFinish(site, key) : null;
      if (!next) return {};
      if (next.held) return { said: `${await card(site, key)} didn't land: ${next.held}` };
      if (next.waits.length) return { lines: [`${await card(site, key)} finishes once the owner answers ${next.waits.join(', ')}`] };
      return { said: await (await import('./ready-land.mjs')).queuedWords(site, key) };
    },
  },
  'agent stop': {
    says: "Stops an agent the board launched on the task, with everything it started: its builder, lander or rebase run, a grill, prototype or reader, a helper, or the owner's skill. Whatever runs beside it goes on. With several running it stops none and names each, for agent. Refuses a session's own agent.",
    more: 'A build\'s record stays open, marked stopped, and the task waits on you; its builder done still testing or pushing stops with it. A planner\'s record closes and what it was asked is yours again: brief it again or answer it in the thread, as the board launches nothing from the brief it ran on. A skill\'s or helper\'s record closes, and the agent that asked for the helper reads that it was stopped. The server relaunches nothing. A stopped build\'s task stays In Progress reading "build stopped by orchestrator" ("land …" while it lands); the same words go in its thread, and add that a push already sent stays sent. A done still testing or pushing stops whether its session is gone or not. A build whose builder hasn\'t run yet, its worktree still being made or its launch paused or blocked, goes back to Todo instead, until a new Start or builder pick. Prints what it stopped, one process a line. Refuses when there is nothing to stop.',
    args: [KEY],
    flags: { agent: value("the agent to stop, needed when several run: main for the build, else the name the refusal or the task's wait gives", { value: '<name>' }) },
    needsSite: true,
    run: async (site, [key], f, { ps, grace }) => (await import('./stop.mjs')).stopAgent(site, key, { agent: f.agent, ps, grace }),
  },
  'agent leave': {
    says: "Leaves a quiet agent be, once you have read its log and it still works. Its stale wait ends, and comes back an hour later while it shows no activity, or 30 minutes after it next does.",
    more: "It writes nothing in the thread. A run whose process is gone raises its wait at once, left or not. Refuses an agent that isn't quiet, whose process is gone or that isn't running.",
    args: [KEY],
    flags: { agent: value("the agent the task's wait names: main for the build, else its name", { required: true, value: '<name>' }) },
    needsSite: true,
    run: async (site, [key], f) => (await import('./leave.mjs')).leaveAgent(site, key, f),
  },
  'agent launch': {
    says: "Asks the board for a helper on the task: an agent it launches headless with the task as its brief, on the task's slot. One that writes gets its own worktree off the task's branch. Wait for it with agent wait.",
    more: "Any session may ask, on an active task. Its record is <id>@<name>, requested until the launch, which comes at once. Its worktree's branch is <id>-<name>, so one that writes needs the task's worktree. Its lines carry its name. Launch board work and code writers this way; an Agent-tool subagent shares your folder, so it only reads.",
    args: [KEY],
    flags: {
      name: value('the helper\'s short name: lowercase and "-", not main, grill-…, prototype-… or reader-…', { required: true, value: '<name>' }),
      task: words('the whole task: the files, and what to hand back', { required: true }),
      writes: on('it changes code or runs tests'),
      model: value('opus or sonnet', { value: '<opus|sonnet>', more: "builder pick's Claude model without it." }),
    },
    run: (site, [key], f) => store.requestHelper(site, key, f),
  },
  'agent wait': {
    says: "Blocks until the helper's builder done, then prints its hand-back and, for one that writes, its branch. Says so after the timeout (call again while it still runs) and once its process is gone without done (then do its task yourself).",
    more: 'At the timeout it says whether the helper runs or waits to launch.',
    args: [KEY],
    flags: {
      name: HELPER,
      agent: value('your own agent name, when you are a helper', { value: '<me>' }),
      // Well inside the client's tool timeout, which ends the call; the CLI's wait keeps its 9 minutes.
      timeout: { kind: 'minutes', says: 'minutes before the wait gives up (4 by default): call again while it says still running', more: "The default is the tool's; the CLI's is 9.", toolDefault: 4 },
    },
    read: true,
    run: async (site, [key], f) => store.waitHelper(site, key, { ...f, alive: (await import('./headless.mjs')).pidAlive }),
  },
  'agent merge': {
    says: "Merges a done helper's branch into the task's worktree and removes its worktree and branch; on a conflict it names the files: resolve, commit and call it again.",
    args: [KEY],
    flags: { name: HELPER },
    run: (site, [key], f) => store.mergeHelperWork(site, key, f.name),
  },
};
