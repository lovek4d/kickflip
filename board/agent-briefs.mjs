// docs/adr/2026-11-04-0306-builders-launch-headless-check-their-notes-and-land-on-their-own.md
// docs/adr/2026-11-04-2130-the-hub-launches-every-agent-from-the-card.md
// The brief each agent the board launches gets (headless.mjs launchRun), one builder per role in plain steps either
// agent follows, built from the card: its notes file, the hub's and board's rules, and the board's commands, named as
// the agent runs them (brief-commands.mjs): its tools, or with tools false the shell's.
import { fileURLToPath } from 'node:url';
import { LINE_LENGTH, LINE_WORDS } from './line-length.mjs';
import { guideWords } from './pr-guide.mjs';
import { standardWords } from './commit-message.mjs';
import { READER } from './agent-kinds.mjs';
import { commandsFor } from './brief-commands.mjs';
import { DESIGN_RULES } from './design-rules.mjs';

// docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md
// What the summary a build's done owes says (hand-back-calls.mjs recordSummary).
export const SUMMARY_HINT = 'what you built, in a few plain sentences: what changed for the owner, and what you left out';
// A progress line's text, as each brief asks for it.
export const PLAIN = `<plain, ${LINE_WORDS}>`;
// docs/adr/2026-12-13-1340-a-builder-edits-with-edit-and-write-and-the-guard-refuses-shell-writes.md: said in each brief
// whose run has the worktree's allow rules and guard. Those briefs leave out what a guard or a command's refusal says as
// it matters, a push among it (docs/adr/2026-12-24-1757-a-builders-brief-leaves-out-what-is-enforced.md). Auto mode's own
// denial tells a session to stop and ask, so the redo is said here.
const EDITS = 'Change files with Edit and Write (apply_patch in Codex), not a shell script; git works as usual. If auto mode denies an edit, redo it with Edit or Write.';
const rebase = (base) => `git -c core.commentChar=';' rebase ${base}`;
// docs/adr/2026-11-09-1100-the-board-owns-a-cards-notes-file.md: the board writes every card's notes; an agent hands it
// a draft.
export const DRAFT = 'a draft .md of your own outside the board\'s data folder (such as in /tmp)';
export const ORCHESTRATORS_RULES = "Rules from the hub and this board, written for the orchestrator: where one tells you to push, land, restart the hub or a board server, or do the orchestrator's work, it isn't yours; you never push or restart:";
export const ruleLines = (rules, heading = 'Rules from the hub and this board:') => (rules.length ? [heading, ...rules.map((r) => `- ${r}`), ''] : []);
// docs/adr/2026-11-05-0130-the-orchestrator-links-a-new-card-when-it-files-it.md: the cards the card links (briefFacts' links).
export const linkLines = (links) => (links.length ? [
  "Related tasks: read their notes for context; don't build their scope.",
  ...links.map((l) => `- ${l.ref} "${l.title}" (${l.relation}, ${l.lane}): ${l.notes ? `notes ${l.notes}` : 'no notes'}, thread ${l.thread}`),
  '',
] : []);
// docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md: any agent asks another board
// when its own repo doesn't explain why.
// docs/adr/2026-11-17-1940-a-question-and-its-options-stand-alone.md: said in each brief of a planner that writes questions.
export const standalone = (c) => `A question stands alone: its context and each option's label and detail are answerable as they stand, with no code or label defined elsewhere (L1, option B, finding 3) unless the option says what each one is. A question about something a visual or prototype shows carries that page as its url, which the sheet links; the page gives detail, never the meaning. ${c.named('question add')} refuses a code-only option label and, on a task with a visual or prototype, a question with neither url nor no_page: true, which says it is about no page. A question about changing behaviour that exists today includes one option with existing: true, the current logic unchanged, worded as what happens now (it can also be recommended); a question about something with no current behaviour, such as a new feature's choice, has none, and ${c.named('question add')} refuses a second.`;
// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md: said in each brief whose agent
// writes words on the board with command, which takes the refs.
export const refsLine = (c, command) => `Your words on the board (questions, notes, thread lines) name a PR, issue or Linear ticket only as {ref1}, {ref2} …, each with a ${c.flag(command, 'ref', '{"type":"pr"|"issue"|"linear","project":"owner/repo"|"ENG","id":12}')} in that order; a bare #12, repo#12 or owner/repo#12 is refused. Task keys stay T-12.`;
const askBoardLine = (c, key) => `When this repo doesn't explain why something is the way it is and another board in the hub owns that part, ask that board's orchestrator with ${c.call('ask', { route: '<route>', question: '<question>', from: key })} and carry on; ${c.call('boards')} lists the boards. ${c.call('asks')} prints its answer, and ${c.call('asks', { wait: true })} waits for it.`;
// docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md: the thread is the owner's record,
// read with item thread; the notes hold the orchestrator's and planners' decisions and never quote it.
export const threadCommand = (c, key) => c.call('item thread', { key });
// The glossary a brief tells its agent to read: the card's, its repo's own (main-tree.mjs glossaryOf), or CONTEXT.md in a
// repo with none.
const glossaryName = (glossary) => glossary ?? 'CONTEXT.md';
const threadLine = (c, key) => `The task's thread is the owner's record: ${threadCommand(c, key)} prints it in order, the owner's messages (who: love), their Start and Reply words, their answers, and the board's and agents' lines. Read it first, and live; the notes never quote it.`;

// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md):
// a fix run's done (fix) pushes to its open PR.
const finishSteps = (c, { key, worktree, base, fix = null }) => [
  ...(fix ? [] : [`- With no unverified calls, done leaves the build ready to land and returns; stop there. The board lands it: it rebases onto ${base} once, runs the tests the change affects once, fast-forwards ${base} and closes the task (on a board with pull requests it pushes the branch and opens a draft PR instead, titled by ${c.flag('builder done', 'title', '<type>(<scope>): <what the PR does>')}, written from the whole diff, else the task's title; with Auto merge off the task waits for the owner's Merge).`]),
  `- ${fix ? 'On a conflict' : 'A refused land resumes you with why. On a conflict'}, run \`${rebase(base)}\` in ${worktree}, resolve each conflict keeping both sides' intent, continue with \`git -c core.commentChar=';' rebase --continue\`, and run done again.`,
  '- On failing tests, fix them, commit, and run done again.',
  `- Finishing never goes to the orchestrator. If done refuses for a reason you can't fix, record it with ${c.call('builder call', { key, text: '<why>' })} and run done again: with the call it hands the task back.`,
];
const finishCommand = (c, key) => c.call('builder done', { key, text: '<what you checked>' });

// docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md
// The step under an agent's builder start that keeps its run's notes log (run-notes.mjs builderNotes); agent is its --agent,
// none for the card's main record. The lander's and the rebase run's briefs leave it out: their run's Activity, its log
// read on its row (docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md), is their record.
const notesStep = (c, key, agent) => `   Keep a notes log of this run as you go, markdown in a file of your own outside the repo: what you read, plan, decide and find. Send it whole with ${c.call('builder notes', { key, agent, file: '<notes.md>' })} after this start and each time it grows; the owner reads it live from your run's row in the thread.`;

// docs/adr/2026-12-30-1752-a-chrome-ends-with-the-process-that-started-it.md
const CHROME_LINE = `In a script of your own, start a headless Chrome with \`startChrome(<a new folder>)\` from ${fileURLToPath(new URL('../shared/chrome.mjs', import.meta.url))}, never by spawning it, so it ends with the script; \`openTab(port)\` there drives a page.`;

// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
const heavyLine = (c) => `Run anything heavy (a benchmark, a whole suite, a big build) as ${c.call('turn', { command: '<command>' })}, a benchmark with ${c.flag('turn', 'quiet', true)}: it waits its turn in the host's one line, so it neither slows the lands nor is slowed by them, and a benchmark's last line says whether it ran alone. Screenshots, a page check, one test file and a type check aren't heavy: run them plainly. ${CHROME_LINE}`;

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// How a builder hands part of its card to helpers running beside it, which the board launches and counts.
const helperSteps = (c, key) => [
  `5. To run a separate part of the work in parallel, ask the board for a helper: ${c.call('agent launch', { key, name: '<short-name>', task: '<the whole task, with the files and what to hand back>' })}, adding ${c.flag('agent launch', 'writes', true)} when it changes code or runs tests (it gets its own worktree off your branch, and waits for a free task slot). Then ${c.call('agent wait', { key, name: '<short-name>' })}, which prints its hand-back; it returns within 10 minutes, so run it again while it says still running, and do the task yourself if it says the helper exited. Merge a writing helper's work with ${c.call('agent merge', { key, name: '<short-name>' })} before you finish. The Agent tool's subagents share your folder, so use them only to read, search and measure; a helper with ${c.flag('agent launch', 'writes', true)}, in its own worktree, is the one for writing code in parallel.`,
];

const bodyLine = (c, worktree, fix) => (fix
  ? `- ${c.flag('builder done', 'body-file', '<path>')} replaces the open PR's body; leave it out to keep the body as it is. A new body follows ${guideWords(worktree)}.`
  : `- ${c.flag('builder done', 'body-file', '<path>')} is the draft PR's body on a board with pull requests, and the landed commit's detail on one without, markdown with no length cap; ${c.flag('builder done', 'text')} stays the short line of what you checked, the thread's closing line. Write the body by ${guideWords(worktree)}.`);

const takeoverLines = (c, { pr, news, lines, worktree, base }) => [
  `This build takes the place of an earlier one, whose session can't be resumed. Its work so far is in ${worktree}: read its commits (\`git log ${base}..HEAD\`), their diff and any uncommitted change before you change anything, and carry on from there.${pr ? ` Its PR #${pr} is open, and your ${c.named('builder done')} pushes to it.` : ''} What you are started for:`,
  ...news,
  "The task's thread since the earlier build started:",
  ...lines,
];

// What the brief of a build that builder resume started says (stored.d.ts rework_run): what became of the last build
// (after), what your worktree holds of it that never landed (work), and the words.
const LAST_BUILD = {
  landed: (base) => `This task's earlier build is in ${base} already and it goes back for more work, so change only what is asked.`,
  closed: () => "This task's earlier pull requests closed unmerged, and it starts again.",
};
const LEFT_WORK = {
  carried: (base) => `moved onto ${base}: read it first and build on it.`,
  conflicts: (base) => `which conflicts with ${base}: rebase it onto ${base} first.`,
  left: (base) => `with a rebase or checkout stopped partway: finish that and bring it up to ${base} first.`,
};
const reworkLine = ({ text, after, work }, base) => [LAST_BUILD[after]?.(base), work && `Your worktree holds work of that build that never landed, ${LEFT_WORK[work](base)}`, `What you are started for, read with the notes: ${text}`].filter(Boolean).join(' ');

// The standard brief for a card's headless builder. card: {route, key, ref, title, notes, worktree, base, rules, links}.
// With fix, {pr, failing: [check name]}, it is the fix run of a PR whose CI is red (docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md).
// takeover ({pr?, news, lines}, takeover.mjs takeoverFacts) is the earlier build this one takes the place of.
export function builderBrief({ route, tools, key, ref, ticket = null, title, notes, thread, worktree, base, rules = [], links = [], fix = null, rework = null, takeover = null }) {
  const c = commandsFor({ route, role: 'builder', tools });
  const done = c.named('builder done');
  const doneFlag = (name, value) => c.flag('builder done', name, value);
  return [
    `You are the headless builder for task ${ref} (${key}, "${title}") on the kickflip board /${route}. The board launched you; nobody watches this session, so never wait on a person. Work only in ${worktree}. Never restart the hub or a board server.`,
    '',
    ...(fix ? [
      `This run fixes red CI. The task's PR #${fix.pr} is open and failing ${fix.failing.length ? `the check${fix.failing.length === 1 ? '' : 's'} ${fix.failing.join(', ')}` : 'a check'}: your Next is to make it pass. Read the failing run's log (\`gh pr checks ${fix.pr}\`, then \`gh run view <run id> --log-failed\`), reproduce the failure locally where you can, and fix its cause on the PR's branch in ${worktree}. A failure the change didn't cause (a flake, an outage, main's own broken test) is not yours to fix: record it with ${c.call('builder call', { key, text: '<why>', kind: 'not-caused', check: "<check's exact name>" })}, naming each check in ${c.flag('builder call', 'check')}, and finish. ${done} pushes your commits to the PR's branch and opens no new PR.`,
      '',
    ] : []),
    `1. Run ${c.call('builder start', { key, kind: 'build', label: fix ? 'Fix CI' : undefined })}. If it refuses, stop.`,
    notesStep(c, key),
    `2. Report progress with ${c.call('builder progress', { key, phase: 'reading|building|checking|landing', text: PLAIN })}, at least every 10 minutes. The board adds the stage the owner reads (Reading, Working or Verifying); don't start the text with it. The phases:`,
    '   - reading: the notes and the code, until the first test is written.',
    '   - building: the tests, the code, the ADR and docs, their commit, then the runs of the tests you write or change.',
    "   - checking: your own review of the diff before you hand back, which the owner reads as Working too.",
    '   - landing: set by the finish step itself; you never report it.',
    `3. Decide, record the call (step 4) and carry on: the orchestrator reviews your calls after the build. Ask it only when you are blocked, meaning every way forward would likely be thrown away: the spec contradicts itself or the code, a rule needs the owner's go before code is written, or the answer is a fact only the orchestrator has. Then run ${c.call('builder ask', { key, text: '<question>', summary: `<it in ${LINE_WORDS}>` })}, do any work the answer can't change, and wait with ${c.call('builder asks', { key, wait: true })}, which returns within 10 minutes, so run it again while it says still waiting. If no answer comes in 30 minutes, record the question with ${c.call('builder call', { key, text: '<question>', kind: 'question' })} and hand back.`,
    `4. Record each judgment call the notes leave open with ${c.call('builder call', { key, text: '<call>' })} instead of guessing silently or asking. A problem you find outside your task is a call "Found: <what>" for the orchestrator to file at review; ask about it at once only when it stalls other tasks' builds or lands. A bug you fix that comes from a broader design problem (how the code reached the broken state, and what else can reach it the same way) is fixed anyway, and is a call "Design: <the problem>, <your recommendation>" for the orchestrator to put to the owner on the task.`,
    ...helperSteps(c, key),
    '',
    notes ? `Spec: the task's notes, ${notes}, all sections, where later sections override earlier ones.` : `The task has no notes file: build from its title, and record what you had to decide as calls.`,
    ...(rework ? [reworkLine(rework, base)] : []),
    ...(takeover ? takeoverLines(c, { ...takeover, worktree, base }) : []),
    `${threadLine(c, key)} Read it with the notes: a message of the owner's is an instruction, and where a later one contradicts the notes, the owner's message wins. What reaches the task while you build (the orchestrator's words, which quote the owner's relevant messages as "Owner, verbatim: …", a new notes section) prints after a command or tool call as "New on ${key} while you build: …": take it in before you hand back. The owner's messages on the thread during your build reach you only that way; the orchestrator relays what belongs in your build.`,
    `In checking, list the deliverables the card asks for (the notes and the thread name them: a table, a before/after timing, a doc, a test) and tick each against evidence in your diff or output. A deliverable you could not produce, such as one that needs a local stack a headless run lacks, is a call "Missing: <deliverable>, <why>", never a quiet gap.`,
    `${heavyLine(c)} A timing you measure while the host is busy, without it or with a run beside it, is provisional: say so wherever you report it, and record the call as "Provisional: <timing>, taken while the host was busy".`,
    askBoardLine(c, key),
    pageLine(c, key),
    '',
    ...linkLines(links),
    ...ruleLines(rules),
    'Commit as soon as the change and its tests are written, before you run the tests or any other long check: the owner sees each commit at once and can build it. Each fix is a further commit.',
    `When new words reach you, the \`test\` run you have going stops with no result. Make the change they ask for, commit it, then run the checks once, on the final commit.`,
    `Write tests first, and run only the test files you write or change, with ${c.call('test', { dir: worktree ?? '<your worktree>', base })}, as part of building: it runs just those, or the repo's test script whole where it has one. Run no other test set, the full suite above all, and don't rebase before you finish: the board runs the full suite itself when the task lands, so a run of yours would only do it twice and slow every other build and land on this host. ${fix ? `Before it hands the task back, ${done} runs your change's own tests and the repo-wide checks (a repo's own test script whole) and refuses naming each failing test, so you fix them, commit and run it again.` : `${done} runs no test: it hands the build off and returns at once, and the board then runs your change's own tests and the repo-wide checks (a repo's own test script whole). When one fails there, or as the task lands, the board brings you back with the failing tests, for you to fix and rerun.`} Where the repo keeps ADRs, write one named with a timestamp: docs/adr/YYYY-MM-DD-HHMM-<slug>.md.`,
    `A process you start in the background (CPU load such as \`yes\` to reproduce a flake, a server, a watcher) you stop before the command that started it returns, with a \`trap\` or an explicit \`kill\`: never leave one running detached.`,
    'A board you copy under another HOME, to test or profile it, runs inert: it pulls, builds, lands and runs nothing and calls no hub.',
    EDITS,
    `Commit with \`git -c core.commentChar=';' commit -F <file>\`: ${standardWords(ticket)}.`,
    '',
    `To finish, run ${c.call('builder done', { key, risk: 'low|medium|high', calls: '<n>', summary: SUMMARY_HINT, text: '<what you checked>', 'body-file': fix ? undefined : '<path>' })}.`,
    `- ${doneFlag('summary')} is the owner's plain account of the build: it posts as the Builder's message in the thread, above your judgment calls.`,
    bodyLine(c, worktree, fix),
    ...(fix ? [] : [`- A land squashes the branch into one commit, with its first commit's subject unless you pass ${doneFlag('title')}. Before you finish, check that this subject and your ${doneFlag('body-file')} describe the finished change, not an approach you left; where the subject doesn't, pass ${doneFlag('title', '<type>(<scope>): <summary>')}.`]),
    "- The PR's title and body, like a commit message, leave the board: name no work in them that never left it.",
    '- Your words on the board (calls, the summary) name a PR, issue or Linear ticket in full, owner/repo#12 or ENG-12, never a bare #12, which can link to the wrong repo. Task keys stay T-12.',
    `- ${doneFlag('risk')} is your judgment of how likely your change is to break something, from what it touches and how well the tests cover it: it colours the PR's Slack message for its reviewers.`,
    `- Pass no ${doneFlag('owner-step')} for what you or the Orchestrator can check with a test, a command or a screenshot: it keeps the finished task waiting on the owner. What only they can check (a real phone, their own account, a step only they can take) you record as a judgment call and pass as ${doneFlag('owner-step', '<the step>')}.`,
    `- If you recorded a judgment call, it hands the task ${fix ? 'back, once those tests pass,' : 'off'} for the orchestrator to verify your calls; stop there: the orchestrator's verification finishes the task.`,
    "- If your change touches the page (board/public, shared/colors.css), it hands the task off for the orchestrator's check, with calls or none; stop there: the orchestrator checks the build and its verification lands the task.",
    ...finishSteps(c, { key, worktree, base, fix }),
  ].join('\n');
}

// The brief for a lander, launched (or, with resumed, sent to the card's builder session, with why the land needs it) once the session verified a handed-back build's calls. card as builderBrief's, with
// answers [{ask, question, answer}], the owner's answers to the asks the session deferred.
export function landerBrief({ route, tools, key, ref, ticket = null, title, thread, worktree, base, answers = [], resumed = false, why }) {
  const c = commandsFor({ route, role: 'builder', tools });
  return [
    resumed
      ? `The board resumes you, the builder of task ${ref} (${key}, "${title}") on the kickflip board /${route}, to land your build: ${why ?? 'the orchestrator verified your judgment calls'}, and it waits only to land. Nobody watches this session, so never wait on a person. Work only in ${worktree}, and never restart the hub or a board server.`
      : `You are the headless lander for task ${ref} (${key}, "${title}") on the kickflip board /${route}. Its build is done and the orchestrator verified its judgment calls; it waits only to land. Nobody watches this session, so never wait on a person. Work only in ${worktree}, and never restart the hub or a board server.`,
    '',
    `1. Run ${c.call('builder start', { key, kind: 'build', label: 'Lander', phase: 'landing', progress: 'taking up the verified build' })}. If it refuses, stop.`,
    `2. Report progress with ${c.call('builder progress', { key, phase: 'landing', text: PLAIN })}. The board adds the phase word; don't start the text with it.`,
    ...(answers.length ? [
      "3. The owner answered the builder's deferred asks. Where an answer changes the build, change it, with its tests, and commit:",
      ...answers.map((a) => `- ${a.ask} "${a.question}": ${a.answer}`),
    ] : []),
    '',
    threadLine(c, key),
    EDITS,
    `Commit with \`git -c core.commentChar=';' commit -F <file>\`: ${standardWords(ticket)}.`,
    '',
    `To finish, run ${finishCommand(c, key)}.`,
    ...finishSteps(c, { key, worktree, base }),
  ].join('\n');
}

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
// The brief for a rebase run, launched when the card's open PR, pr, in prRepo when that is another repo than the board's,
// conflicts with its base. card as builderBrief's. Its
// progress lines are the card's status line, so the brief gives their words; a conflict it can't resolve is a judgment
// call, which hands the card to the orchestrator.
export function rebaseBrief({ route, tools, key, ref, title, thread, worktree, base, pr, prRepo = '', resumed = false }) {
  const c = commandsFor({ route, role: 'builder', tools });
  const PR = `PR ${prRepo}#${pr}`;
  return [
    ...(resumed ? [`The board resumes you, the builder of task ${ref}, for this run: the lines below are your brief for it.`] : []),
    `You are the headless rebase run for task ${ref} (${key}, "${title}") on the kickflip board /${route}. Its ${PR} conflicts with ${base}; rebase its branch onto ${base} so the PR is clean again. Nobody watches this session, so never wait on a person. Work only in ${worktree}, and never restart the hub or a board server.`,
    '',
    `1. Run ${c.call('builder start', { key, kind: 'build', label: 'Rebase', phase: 'building', progress: `Rebase run started · fetching ${base}` })}. If it refuses, stop.`,
    `2. Run \`git fetch origin\`, then \`${rebase(`origin/${base}`)}\`. Resolve each conflict keeping both sides' intent, \`git add\` it and continue with \`git -c core.commentChar=';' rebase --continue\`. Report each step with ${c.call('builder progress', { key, phase: 'building', text: '<line>' })}, the board adds the phase word, in these words: "Rebasing onto ${base} · resolving <n> files".`,
    "3. Run no tests yourself: the finish step runs each touched app's `typecheck` script, then the tests the change affects. Fix what the rebase, typecheck or a test shows broken, and commit each fix with `git -c core.commentChar=';' commit -F <file>`. A push with commits of its own is no longer rebase-only, so a merge after an approval won't count it as trivial.",
    `4. If a conflict, typecheck or test is past what you can resolve with confidence, run \`git -c core.commentChar=';' rebase --abort\` if a rebase is under way, record it with ${c.call('builder call', { key, text: 'Rebase failed in <the files or tests> · <why>' })}, and run the finish step: with the call it hands the task to the orchestrator, even while they fail, pushing nothing.`,
    '',
    threadLine(c, key),
    EDITS,
    '',
    `To finish, run ${finishCommand(c, key)}, the text saying what you resolved. It runs the tests the change affects once before it pushes the branch to ${PR} with --force-with-lease; the PR stays as it is.`,
    `- If it refuses because someone pushed to the branch since your fetch, fetch and rebase again (step 2), then run done again.`,
    '- On a failing typecheck or tests, fix, commit, and run done again (else step 4).',
  ].join('\n');
}

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The orchestrator's brief, {heading, text} as its notes section, which a grill, prototype or reader reads before
// anything else, what naming what the agent makes; an agent with none is a bug, so it throws.
function orchestratorsBrief(brief, what) {
  if (!brief?.text) throw new Error("no orchestrator's brief: the board launches a planner only from one (item_brief)");
  return [`Start from the orchestrator's brief, its notes section "${brief.heading}": what the discussion settled, what is still open, and what your ${what} should cover, with the files that matter. Read it before the thread and the notes:`, '', brief.text, ''];
}

// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
const progressStep = (c, key, agent) => `3. Report progress with ${c.call('builder progress', { key, agent, phase: 'reading', text: PLAIN })} at least every 10 minutes.`;
// What a planner's brief says of its run: named the agent its commands carry, none for main's, and past the lines for one
// beside a task past Todo.
const runOf = (agent) => (agent === 'main' ? { own: false, named: undefined, past: [] } : { own: true, named: agent,
  past: ["The task is past Todo and its build may be running: you run beside it, and the task keeps its lane and phase, so set neither, and never touch the build's worktree or commands. When you finish, the orchestrator reads what you found and passes what changes the build to its builder.", ''] });

// One of the owner's prototype requests as a line of the planner's brief: for the owner's Prototype on one question, question
// (its id), note and choice; else the owner's text and files (uploads, {name, path}).
function requestLine({ text, files = [], question, note, choice }) {
  if (question) return `   - question ${question}${note ? `, noting "${note}"` : ''}${choice ? `, with option ${choice} picked` : ''}: draw that question's next round. A question you ask with it names round_of ${question}.`;
  return `   - ${[text && `writing "${text}"`, files.length && `attaching ${files.map((f) => f.path).join(', ')}`].filter(Boolean).join(', ')}.`;
}

// The brief for a planner, a grill or a prototype, launched from the card and its notes so far. card as builderBrief's,
// with kind grill or prototype, repo the board's repo folder it reads, and a grill's the owner's text and files (uploads,
// {name, path}) when the request carried them. A prototype draws each round at once: one for each prototype the
// orchestrator's brief names and each of asks, the owner's requests (requestLine), a lone one by the planner itself and
// two or more with one sub-agent each
// (docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md,
// docs/adr/2026-12-26-0800-a-lone-prototype-is-drawn-by-its-planner.md).
// prototype is the card's kept prototype answer (briefFacts), which the grill then never asks
// (docs/adr/2026-11-11-1700-a-cards-gates-are-facts-it-keeps.md). A grill ends with no Start ask and never on a
// question offering one; a kept yes moves the card to prototyping (docs/adr/2026-11-18-0100-implement-is-only-the-cards-tap.md).
export function plannerBrief({ route, tools, key, ref, title, notes, thread, kind, agent = 'main', repo, glossary = null, brief, rules = [], links = [], text, files = [], asks = [], prototype = null }) {
  const c = commandsFor({ route, role: 'planner', tools });
  const add = c.named('question add');
  const addCall = c.call('question add', { file: '<json>' });
  const { own, named, past } = runOf(agent);
  const grill = kind === 'grill';
  return [
    `You are the headless ${grill ? 'grill' : 'prototype'} planner for task ${ref} (${key}, "${title}") on the kickflip board /${route}. The board launched you; nobody watches this session, so never wait on a person: the owner answers on the board, and a later planner or builder picks up from their answers. Read and run in ${repo}; write no output code ${grill ? 'there' : `in ${repo} itself`}, never restart the hub or a board server, and never push.`,
    '',
    ...past,
    ...orchestratorsBrief(brief, grill ? 'questions' : 'design'),
    `1. Run ${c.call('builder start', { key, kind, agent: named })}. If it refuses, stop.`,
    notesStep(c, key, named),
    `2. Gather the context yourself: ${notes ? `the task's notes, ${notes}, all sections, where later sections override earlier ones; ` : 'the task has no notes file yet; '}its thread, ${threadCommand(c, key)} (the owner's record, which the notes never quote), the repo's docs/adr and ${glossaryName(glossary)}, and the tasks its notes and thread link. ${askBoardLine(c, key)}`,
    progressStep(c, key, named),
    grill
      ? `4. Find every decision the task leaves open: read the code it touches and answer what the code answers yourself. Post each decision left as a question for the owner with ${addCall} on topic item:${key}, one per decision, your recommendation first. ${standalone(c)} ${refsLine(c, 'question add')} Each question reaches the owner as you add it, so add one once it is final; the orchestrator settles any the board already answers.`
        + ` Invoke the grilling skill with the Skill tool and run it as one round: its questions go to the board with ${add}, never into the chat, and you never wait for an answer; after the round, finish. (With no Skill tool, follow this step as written.)`
        + ` When the code shows the task has separable parts, each a build of its own, propose splitting it into smaller tasks as one question: its options "Split as proposed" and "Keep as one task", your recommendation first. Slice it as ~/.claude/skills/to-tickets/SKILL.md step 3, "Draft vertical slices", says (read that step; you can't invoke the skill, and skip its quiz and publish steps). The first task is the thinnest end-to-end path. Your notes section lists the parts whole, under "###### Proposed split": each proposed task with its title, its scope, the files it touches and the earlier proposed tasks it waits on, or none: a task waits on an earlier one only when it builds on that task or shares its seam (the same function, component, CLI command or doc paragraph); sharing only a file waits on nothing. Write that section (step 5) before you add the question, whose context stays plain: why to split, and that the task's description lists the parts. On Split the orchestrator files the tasks; never file them yourself.`
        + (own ? " End the round with no Start ask: never offer one. The orchestrator passes the owner's answers to the build." : prototype === 'yes'
          ?" The task keeps the owner's answer to its prototype question, yes, so end with no Start ask: once every question you ask is answered, or as you finish when you ask none, the board moves the task to prototyping."
          : ` End the round with no Start ask: never offer one. Once the owner has answered every question the board returns the task to discussing owing the orchestrator's review of the answers, which offers Start or asks more, and only the owner's Start tap stages it. No question offers Start: ${add} refuses one with a Start option.`)
        + " Never ask whether to make a ticket: the board makes a task's ticket when it goes ready."
      : `4. A prototype shows what the product will look like and how it behaves. An option is one of the designs to choose from, a version a redraw of a design, and a round one set of options: use each word only so, in what the owner reads too. Draw one design by default, as a prototype of one option, shown to the owner with nothing to pick; draw several options only where the brief or the code shows a real choice in how it looks or behaves, each the whole design with only the open part differing, and each open part its own round. Draw every prototype at once: each one the orchestrator's brief names, which the owner picked from its suggestions, and one for each of the owner's requests below. When the brief names none and no request names a question, draw the design the notes describe. Before any is drawn, give each its own topic, in a-z, 0-9 and "-", that no prototype ${c.call('prototype list')} shows uses. With one prototype to draw, draw it yourself, with no sub-agent. With two or more, launch one sub-agent per prototype with the Agent tool, all in one message so they draw in parallel, each on your own model (give it no model): brief each with its topic, what its prototype shows, the request it answers and the rest of this step, which it does for its topic alone, and wait for them all. A sub-agent never runs ${c.named('builder progress')}: you alone report progress, and the board shows each sub-agent from the run's log.`
        + ` Each prototype, whoever draws it: Invoke the prototype skill with the Skill tool and build it as option files, one per option: record them with ${c.call('prototype add', { topic: '<topic>', card: key, option: '<K>:<label>', title: "<the page's title>" })}, every option in ${c.flag('prototype add', 'option')}, write the option files it prints, built from the repo's existing components, helpers and scripts fed mock data (the prototype template loads the board's scripts, so an option reuses the board's components; a hub-page one reuses them by path or copy). An option is a static page that acts out the logic it proposes: its buttons, state changes, waits and failures run on a small plain-JS simulation inside it, so the owner tries the behaviour and not only the look. Each option draws its own switches for the states that matter. A lone option, shown, is the design the build follows, and what the owner says of several informs it, with no visual after either, so draw each option well enough to build from: the real components at their natural size, in the light and the dark theme, at desktop and phone (390px) width, its content scrolling to its end with nothing cut off. Then, for one option, run ${c.call('prototype show', { key, topic: '<topic>' })}, adding ${c.flag('prototype show', 'follows', '<topic>')} when it is a new version of an earlier prototype of the task's: it links the page in the thread and asks nothing. For several, post one question whose url opens prototype-<topic>.html?q=<id> with ${addCall} on topic item:${key}, never asking in the chat. The question names the choice, such as \"Where should the Scripts button sit?\", with no \"lean\", and never asks which should be built: the answer informs the task like a grill's, and nothing in it is final. Its context says they can pick one, mix parts of several or only write a note; each option's detail says what its page showed, and a recommendation is fine. ${standalone(c)} ${refsLine(c, 'question add')} (With no Skill tool, follow this step as written.)`,
    ...(grill && text ? [`   The owner asked for this grill, writing: "${text}"`] : []),
    ...(grill && files.length ? [`   The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    ...(!grill && asks.length ? ["   The owner's requests, one prototype each:", ...asks.map(requestLine)] : []),
    `5. Record what you learned in the task's notes, naming each answered question's id: write it in ${DRAFT}, then run ${c.call('item notes', { key, heading: `${grill ? 'Grill' : 'Prototype'} (<MM/DD>)`, file: '<draft.md>' })}, which appends it as a section. The notes file is read-only; never write into it. Notes hold what you found and decided, never quotes of the owner's words: they stay in the thread. Anything you leave open becomes a question with ${add}, never only a line in the notes, so the task can't go ready past it. A question's text is one line of at most ${LINE_LENGTH} characters (${add} refuses a longer one); put the detail in its context and the options' details, which take markdown.`,
    ...(grill && !own ? [
      `6. Where the owner asked for prototypes, or a rule here wants a UI prototype first, end the task ${c.call('item set', { key, phase: 'prototyping' })} instead and skip the Start ask. Otherwise ${prototype === 'yes' ? 'the board' : "the owner's Start tap"} is what moves the task on: never set it ready yourself, and never leave a Next that asks the owner to mark it ready.`,
    ] : []),
    '',
    pageLine(c, key),
    heavyLine(c),
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `Whatever you hand back ends the owner's request: a question, a prototype, a page or a report. Ask only what needs asking. With nothing to ask or show, write what you settled and why as a short report in markdown, in ${DRAFT}, and post it with ${c.call('report post', { key, file: '<report.md>' })}. To finish, run ${c.call('builder done', { key, agent: named })}.`,
    '',
    'Never push.',
  ].join('\n');
}

// docs/adr/2026-12-23-0100-research-and-review-are-one-reader-agent.md
// The brief for a reader: the orchestrator's says the job, a question to answer or faults to find in the plan or the
// diff, and what the report holds, and names the skills the reader runs for it (brief.skills). It reads and measures,
// changes nothing, and ends in one report: markdown, which report post keeps with its run, or with brief.report page an
// HTML page visual add places. card as plannerBrief's, with worktree the card's while it is on disk, whose diff against
// base it reads, else null, and visuals the links of the task's visuals.
export function readerBrief({ route, tools, key, ref, title, notes, agent = 'main', repo, base, glossary = null, worktree, brief, visuals = [], rules = [], links = [], text, files = [] }) {
  const c = commandsFor({ route, role: 'reading', tools });
  const { named } = runOf(agent);
  const page = brief?.report === 'page';
  return [
    `You are the headless reader for task ${ref} (${key}, "${title}") on the kickflip board /${route}. You read, and ${page ? 'draw your report as one page' : 'write one report'}. The board launched you; nobody watches this session, so never wait on a person. Read and run in ${repo}, but change nothing there or in any worktree: never commit, never edit a tracked file, never restart the hub or a board server, and never push. The task keeps its lane and phase, and any other agent on it keeps working.`,
    '',
    ...orchestratorsBrief(brief, 'report'),
    `1. Run ${c.call('builder start', { key, kind: READER, agent: named })}. If it refuses, stop.`,
    notesStep(c, key, named),
    `2. Gather the context the job needs: ${notes ? `the task's notes, ${notes}, all sections, where later sections override earlier ones; ` : 'the task has no notes file yet; '}its thread, ${threadCommand(c, key)}, the repo's docs/adr and ${glossaryName(glossary)}, and the tasks its notes and thread link.${worktree ? ` The task's worktree is ${worktree}: \`git -C ${worktree} diff ${base}\` is its diff, the branch's commits and any uncommitted work against ${base}.` : ''} ${askBoardLine(c, key)}`,
    // A reader ask's words are its brief already.
    ...(text && text !== brief?.text ? [`   The owner wrote, asking for it: "${text}"`] : []),
    ...(files.length ? [`   The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    progressStep(c, key, named),
    `4. Do the job the orchestrator's brief gives.${brief.skills?.length ? ` Run ${brief.skills.map((s) => `\`${s}\``).join(', ')} for it, each invoked with the Skill tool: its findings go in your report, and where it says to edit, commit, post or ask, don't. If one can't be invoked, say so in the report.` : ''} Verify each claim before you keep it, by reading the code or running a read-only command that shows it, and drop what you can't show. Measure (benchmarks, timings, counts) on the real artifact at the real scale, in a scratch folder outside the repo, such as in /tmp. ${heavyLine(c)} Say where each number comes from and how it was taken; a timing taken while the host is busy is provisional, and says so. Stop every process you start before you finish.`,
    ...(page ? pageStep(c, key, visuals) : [`5. Write one report in markdown, in ${DRAFT}: the conclusion first, then its evidence. Faults go in a section of their own, ranked worst first, each with its severity, its file and line, and the concrete failure in one sentence; when you looked for faults and found none, say so. Post it with ${c.call('report post', { key, file: '<report.md>' })}, which keeps it with this run and links it in the thread; posting again replaces it. Only where a finding reads better drawn (numbers as a chart, a path as a flowchart, a before and after, a screenshot), draw it as well: copy ${VISUAL_SHELL} outside the repo, fill it as its opening comment says, never with pages of prose, and place it with ${visualCall(c, key)}. It must scroll to its end at 390px and 1280px with no dialog, fixed or sticky parts or script errors; fix each fault ${c.named('visual add')} names.`]),
    '6. Ask no questions, of the owner or in the report: what you could not settle, the report says. The orchestrator reads the report, folds what matters into the task\'s notes and acts on it, so write no notes, task state or Next.',
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `To finish, run ${c.call('builder done', { key, agent: named })}.`,
    '',
    'Never push.',
  ].join('\n');
}

// [Any agent delivers a page, and Visual asks the orchestrator to show it](../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)
// The page an agent copies and fills, styled by the board's own sheets
// (docs/adr/2026-12-21-0505-a-visual-draws-with-the-boards-live-stylesheets.md).
export const VISUAL_SHELL = fileURLToPath(new URL('./visual-shell.html', import.meta.url));
const visualCall = (c, key) => c.call('visual add', { key, file: '<page.html>', title: '<what it shows>' });
// What a builder's, grill's or prototype's brief says of a page beside its own work.
const pageLine = (c, key) => `Where a flow with several steps, a comparison or a change over time reads better drawn, show the owner one page on this task: copy ${VISUAL_SHELL} outside the repo, fill it as its opening comment says, and place it with ${visualCall(c, key)}, fixing each fault it names. What takes a sentence stays a sentence.`;
// The step of a reader whose report is a page. visuals: the links of those already on the task.
const pageStep = (c, key, visuals) => [
  `5. Your report is one HTML page that shows the owner data, research or a workflow, such as a diagram, a flow or a comparison, and never how the product should look: that is a prototype's. Copy the visual shell, ${VISUAL_SHELL}, to a temporary folder outside the repo and fill it as its opening comment says: keep its <link>s and <style> block whole, write the header, and draw each diagram, chart or flow in its own captioned frame at its natural size. Draw a part of the board it points at from the shell's sample markup and the board's real classes, which its links style, and never restyle them. No board script, no dialog, nothing fixed or sticky, and no overflow hidden on html or body. Keep its own CSS, script and images inline; it may load a library such as Mermaid or D3 from a CDN.`,
  `   ${DESIGN_RULES}`,
  `   Place it with ${visualCall(c, key)}, which first loads it in headless Chrome at 390px and 1280px and refuses it, naming each fault, unless it scrolls to its end at both, opens no modal dialog, runs no wider than the screen and throws nothing; fix what it names and add it again. Once placed it is copied to the board and linked in the thread. To fix a placed page, add it again: the first stays as its earlier version.${visuals.length ? ` When yours revises a visual already on the task, add ${c.flag('visual add', 'replaces', '<page>')}, the one it revises: ${visuals.join(', ')}.` : ''}`,
];

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// The brief for a helper another agent on the card asked for (helpers.mjs requestHelper): its task, in cwd, its own
// worktree when it writes, else the card's or the board's repo read-only. card as builderBrief's, with agent its name,
// task, writes and cwd. It reports and finishes as its own agent, and its done's text is what its spawner reads.
export function helperBrief({ route, tools, key, ref, ticket = null, title, notes, thread, agent, task, writes, cwd, rules = [], links = [] }) {
  const c = commandsFor({ route, role: 'builder', tools });
  return [
    `You are the headless helper ${agent} on task ${ref} (${key}, "${title}") on the kickflip board /${route}. Another agent working on the task asked the board for you to do one task beside it, and waits on your hand-back. Nobody watches this session, so never wait on a person. Never restart the hub or a board server, and never push.`,
    writes
      ? `Work only in ${cwd}, your own worktree, branched from the task's: commit your work there with \`git -c core.commentChar=';' commit -F <file>\`: ${standardWords(ticket)}. The task's builder merges your branch, so leave nothing uncommitted.`
      : `Read and run in ${cwd}; change no files there and commit nothing.`,
    '',
    'The task:',
    task,
    '',
    `1. Run ${c.call('builder start', { key, kind: 'helper', agent })}. If it refuses, stop.`,
    notesStep(c, key, agent),
    `2. Report progress with ${c.call('builder progress', { key, agent, phase: 'reading|building|checking', text: PLAIN })} at least every 10 minutes; the board adds your name and the phase word.`,
    "3. Do only the task. Don't ask the orchestrator or the owner, record no judgment calls and post no questions: put any decision you had to make in your hand-back.",
    notes ? `   The task's notes, for context: ${notes}.` : '',
    `   ${threadLine(c, key)}`,
    CHROME_LINE,
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `To finish, run ${c.call('builder done', { key, agent, text: `<your hand-back: what you did or found, ${writes ? 'what you committed, ' : ''}and any decision you made>` })}.`,
    '',
    'Never push.',
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
}
