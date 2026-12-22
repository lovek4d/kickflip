// docs/adr/2026-11-04-0306-builders-launch-headless-check-their-notes-and-land-on-their-own.md
// docs/adr/2026-11-04-2130-the-hub-launches-every-agent-from-the-card.md
// The brief each agent the board launches gets (headless.mjs launchBuilder), one builder per role in plain steps either
// agent follows, built from the card: its notes file, the hub's and board's rules, and the board's CLI.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIEF_LINE_LIMIT } from './hub-lines.mjs';
import { standardWords } from './commit-message.mjs';
import { REVIEWER } from './agent-kinds.mjs';
import { boardCli } from '../shared/board-cli.mjs';
import { glossaryOf } from './main-tree.mjs';

// docs/adr/2026-11-16-0830-a-builder-hands-back-with-a-summary-message.md
// What the summary a build's done owes says (runs.mjs recordSummary).
export const SUMMARY_HINT = 'what you built, in a few plain sentences: what changed for the owner, and what you left out';
const cli = boardCli;
// docs/adr/2026-12-13-1340-a-builder-edits-with-edit-and-write-and-the-guard-refuses-shell-writes.md: said in each brief
// whose run has the worktree's allow rules and guard.
const EDITS = 'Change files only with the Edit and Write tools (apply_patch in Codex), which your worktree allows: never with python, node, sd, cat, tee, cp or mv in the shell, and stage no script in /tmp; to move code between files, Read it, then Write or Edit each. The shell guard refuses such a write. On that refusal, or an auto mode denial, redo the step with Edit or Write. Record a call only when no allowed route exists, and say which step.';
const rebase = (base) => `git -c core.commentChar=';' rebase ${base}`;
// docs/adr/2026-11-09-1100-the-board-owns-a-cards-notes-file.md: the board writes every card's notes; an agent hands it
// a draft.
const DRAFT = 'a draft .md of your own outside the board\'s data folder (such as in /tmp)';
const notesCommand = (b, key, heading) => `\`${b} item notes ${key} --heading "${heading}" --file <draft.md>\``;
const ORCHESTRATORS_RULES = "Rules from the hub and this board, written for the orchestrator: where one tells you to push, land, restart the hub or a board server, or do the orchestrator's work, it isn't yours; you never push or restart:";
const ruleLines = (rules, heading = 'Rules from the hub and this board:') => (rules.length ? [heading, ...rules.map((r) => `- ${r}`), ''] : []);
// docs/adr/2026-11-05-0130-the-orchestrator-links-a-new-card-when-it-files-it.md: the cards the card links (briefFacts' links).
const linkLines = (links) => (links.length ? [
  "Related tasks: read their notes for context; don't build their scope.",
  ...links.map((l) => `- ${l.ref} "${l.title}" (${l.relation}, ${l.lane}): ${l.notes ? `notes ${l.notes}` : 'no notes'}, thread ${l.thread}`),
  '',
] : []);
// docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md: any agent asks another board
// when its own repo doesn't explain why.
// docs/adr/2026-11-17-1940-a-question-and-its-options-stand-alone.md: said in each brief of a planner that writes questions.
const STANDALONE = "A question stands alone: its context and each option's label and detail are answerable as they stand, with no code or label defined elsewhere (L1, take B, finding 3) unless the option says what each one is. A question about something a visual or prototype shows carries that page as its url, which the sheet links; the page gives detail, never the meaning. question add refuses a code-only option label and a context that names the card's visual or prototype with no url. A question about changing behaviour that exists today includes one option with existing: true, the current logic unchanged, worded as what happens now (it can also be recommended); a question about something with no current behaviour, such as a new feature's choice, has none, and question add refuses a second.";
// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md: said in each brief whose agent
// writes words on the board.
const REFS = "Your words on the board (questions, notes, thread lines) name a PR, issue or Linear ticket only as {ref1}, {ref2} …, each with a --ref '{\"type\":\"pr\"|\"issue\"|\"linear\",\"project\":\"owner/repo\"|\"ENG\",\"id\":12}' in that order; a bare #12, repo#12 or owner/repo#12 is refused. Task keys stay T-12.";
const askBoardLine =(b, key) => `When this repo doesn't explain why something is the way it is and another board in the hub owns that part, ask that board's orchestrator with \`${b} ask <route> "<question>" --from ${key}\` and carry on; \`${b} boards\` lists the boards. \`${b} asks\` prints its answer, and \`${b} asks --wait\` waits for it.`;
// docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md: the thread is the owner's record,
// read with item thread; the notes hold the orchestrator's and planners' decisions and never quote it.
const threadCommand = (b, key) => `\`${b} item thread ${key}\``;
// The glossary a brief tells its agent to read: the one at base's root, CONTEXT.md in a repo with none.
const glossaryName = (repo, base) => glossaryOf(repo, base) ?? 'CONTEXT.md';
const threadLine = (b, key) => `The task's thread is the owner's record: ${threadCommand(b, key)} prints it in order, the owner's messages (who: love), their Start and Reply words, their answers, and the board's and agents' lines. Read it first, and live; the notes never quote it.`;

// docs/adr/2026-11-04-1611-finishing-a-build-is-one-step.md: builder done finishes the card.
const finishSteps = ({ route, key, worktree, base }) => [
  `- With no unverified calls, done finishes the task itself: it rebases onto ${base} once, runs the tests the change affects once, fast-forwards ${base} and closes the task (on a board with pull requests it pushes the branch and opens a draft PR instead, titled by \`--title "<type>(<scope>): <what the PR does>"\`, a Conventional subject of at most 100 characters written from the whole diff, else the task's title; with Auto-merge off it stops before the fast-forward, and the task waits for the owner's Merge).`,
  `- On a conflict it undoes its rebase and names the files: run \`${rebase(base)}\` in ${worktree}, resolve each conflict keeping both sides' intent, continue with \`git -c core.commentChar=';' rebase --continue\`, and run done again, which runs the tests.`,
  '- On failing tests, fix them, commit, and run done again.',
  '- While another task is landing, done waits its turn and then lands; leave it running.',
  `- Finishing never goes to the orchestrator. If done refuses for a reason you can't fix, record it with \`${cli(route)} builder call ${key} "<why>"\` and run done again: with the call it hands the task back.`,
];
const finishCommand = ({ route, key }) => `\`${cli(route)} builder done ${key} --text "<what you checked>"\``;

// docs/adr/2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md
// The step under an agent's builder start that keeps its run's notes log (runs.mjs builderNotes); agent is its --agent,
// none for the card's main record. The lander's and the rebase run's briefs leave it out: their run's Activity, its log
// read on its row (docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md), is their record.
const notesStep = (b, key, agent) => `   Keep a notes log of this run as you go, markdown in a file of your own outside the repo: what you read, plan, decide and find. Send it whole with \`${b} builder notes ${key}${agent ? ` --agent ${agent}` : ''} --file <notes.md>\` after this start and each time it grows; the owner reads it live from your run's row in the thread.`;

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// How a builder hands part of its card to helpers running beside it, which the board launches and counts.
const helperSteps = (b, key) => [
  `5. To run a separate part of the work in parallel, ask the board for a helper: \`${b} agent launch ${key} --name <short-name> --task "<the whole task, with the files and what to hand back>"\`, adding --writes when it changes code or runs tests (it gets its own worktree off your branch, and waits for a free task slot). Then \`${b} agent wait ${key} --name <short-name>\`, which prints its hand-back; it returns within 10 minutes, so run it again while it says still running, and do the task yourself if it says the helper exited. Merge a writing helper's work with \`${b} agent merge ${key} --name <short-name>\` before you finish. The Agent tool's subagents share your folder, so use them only to read, search and measure; a helper with --writes, in its own worktree, is the one for writing code in parallel.`,
];

// docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md
// docs/adr/2026-12-10-0930-a-builders-pr-guide-is-read-per-agents-md-item.md
// docs/adr/2026-12-10-1400-a-builder-gets-no-kickflip-pr-format.md
// The guide a builder writes its PR's body by, from its worktree: a doc (a link or a backticked path to a .md file there)
// that an AGENTS.md item about describing a PR names, else .github's PR template, else a doc an item about PRs names,
// else none. An item is a list item or a paragraph, its wrapped lines included.
function prGuide(worktree) {
  if (!worktree) return null;
  let agents = '';
  try { agents = fs.readFileSync(path.join(worktree, 'AGENTS.md'), 'utf8'); } catch {}
  // A blank line, a heading or a list marker starts an item; any other line continues the one before.
  const items = agents.split('\n').reduce((all, l) => {
    if (!l.trim() || /^\s*(#|[-*+]\s|\d+[.)]\s)/.test(l) || !all.length) all.push(l);
    else all[all.length - 1] += `\n${l}`;
    return all;
  }, []).filter((item) => /\b(PRs?|pull requests?)\b/i.test(item));
  const docs = (item) => [...item.matchAll(/\]\(([^)\s#]+\.md)\)|`([^`\s]+\.md)`/g)].map((m) => path.normalize(m[1] ?? m[2]));
  const describing = (item) => /\b(descri(be|bes|bing|ption|ptions)|body|bodies)\b/i.test(item);
  const guide = [...items.filter(describing).flatMap(docs), '.github/PULL_REQUEST_TEMPLATE.md', '.github/pull_request_template.md',
    ...items.filter((item) => !describing(item)).flatMap(docs)].find((rel) => fs.existsSync(path.join(worktree, rel)));
  return guide ? `the repo's PR guide, ${guide}, in the worktree: read it first` : null;
}
// With no guide to name, kickflip gives no format of its own: the repo's guidance rules, else the session's CLAUDE.md.
const guideWords = (worktree) => prGuide(worktree) ?? "the repo's own guidance, and the session's CLAUDE.md where the repo has none";
const bodyLine = (worktree, fix) => (fix
  ? `- --body-file <path> replaces the open PR's body; leave it out to keep the body as it is. A new body follows ${guideWords(worktree)}.`
  : `- --body-file <path> is the draft PR's body on a board with pull requests, markdown with no length cap; --text stays the short line of what you checked, the thread's closing line. Write the body by ${guideWords(worktree)}.`);

// The standard brief for a card's headless builder. card: {route, key, ref, title, notes, worktree, base, rules, links}.
// With fix, {pr, failing: [check name]}, it is the fix run of a PR whose CI is red (docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md).
export function builderBrief({ route, key, ref, ticket = null, title, notes, thread, worktree, base, rules = [], links = [], fix = null, rework = null }) {
  const b = cli(route);
  return [
    `You are the headless builder for task ${ref} (${key}, "${title}") on the kickflip board /${route}. The board launched you; nobody watches this session, so never wait on a person. Work only in ${worktree}. Never restart the hub or a board server, and never push.`,
    '',
    ...(fix ? [
      `This run fixes red CI. The task's PR #${fix.pr} is open and failing ${fix.failing.length ? `the check${fix.failing.length === 1 ? '' : 's'} ${fix.failing.join(', ')}` : 'a check'}: your Next is to make it pass. Read the failing run's log (\`gh pr checks ${fix.pr}\`, then \`gh run view <run id> --log-failed\`), reproduce the failure locally where you can, and fix its cause on the PR's branch in ${worktree}. A failure the change didn't cause (a flake, an outage, main's own broken test) is not yours to fix: record it with \`${b} builder call ${key} --kind not-caused --check "<check's exact name>" "<why>"\`, --check once per check, and finish. builder done pushes your commits to the PR's branch and opens no new PR.`,
      '',
    ] : []),
    `1. Run \`${b} builder start ${key} --kind build${fix ? ' --label "Fix CI"' : ''}\`. If it refuses, stop.`,
    notesStep(b, key),
    `2. Report progress with \`${b} builder progress ${key} --phase reading|building|checking|landing "<plain, 80 characters or fewer>"\`, at least every 10 minutes. The board adds the phase word; don't start the text with it. The phases:`,
    '   - reading: the notes and the code, until the first test is written.',
    '   - building: the tests and the code, the runs of the tests you write or change, the ADR and docs, and the commit.',
    "   - checking: your own review of the diff before you hand back; the Orchestrator's review of your calls continues on the same bar.",
    '   - landing: set by the finish step itself; you never report it.',
    `3. Decide, record the call (step 4) and carry on: the orchestrator reviews your calls after the build. Ask it only when you are blocked, meaning every way forward would likely be thrown away: the spec contradicts itself or the code, a rule needs the owner's go before code is written, or the answer is a fact only the orchestrator has. Then run \`${b} builder ask ${key} "<question>"\`, do any work the answer can't change, and wait with \`${b} builder asks ${key} --wait\`, which returns within 10 minutes, so run it again while it says still waiting. If no answer comes in 30 minutes, record the question with \`${b} builder call ${key} --kind question "<question>"\` and hand back.`,
    `4. Record each judgment call the notes leave open with \`${b} builder call ${key} "<call>"\` instead of guessing silently or asking. A problem you find outside your task is a call "Found: <what>" for the orchestrator to file at review; ask about it at once only when it stalls other tasks' builds or lands. A bug you fix that comes from a broader design problem (how the code reached the broken state, and what else can reach it the same way) is fixed anyway, and is a call "Design: <the problem>, <your recommendation>" for the orchestrator to put to the owner on the task.`,
    ...helperSteps(b, key),
    '',
    notes ? `Spec: the task's notes, ${notes}, all sections, where later sections override earlier ones.` : `The task has no notes file: build from its title, and record what you had to decide as calls.`,
    ...(rework ? [`This task was Done and is reopened for more work, on a new branch from ${base}: its earlier build is in ${base} already, so change only what these words ask, reading them with the notes: ${rework}`] : []),
    `${threadLine(b, key)} Read it with the notes: a message of the owner's is an instruction, and where a later one contradicts the notes, the owner's message wins. What reaches the task while you build (the orchestrator's words, which quote the owner's relevant messages as "Owner, verbatim: …", a new notes section) prints after a command or tool call as "New on ${key} while you build: …": take it in before you hand back. The owner's messages on the thread during your build reach you only that way; the orchestrator relays what belongs in your build, and builder done waits until it has handled each.`,
    `In checking, list the deliverables the card asks for (the notes and the thread name them: a table, a before/after timing, a doc, a test) and tick each against evidence in your diff or output. A deliverable you could not produce, such as one that needs a local stack a headless run lacks, is a call "Missing: <deliverable>, <why>" (\`${b} builder call ${key} "<call>"\`), never a quiet gap.`,
    `A timing you measure while the host is busy (other builds, tests or lands running) is provisional: say so wherever you report it, and record the call as "Provisional: <timing>, taken while the host was busy".`,
    askBoardLine(b, key),
    '',
    ...linkLines(links),
    ...ruleLines(rules),
    `Write tests first, and run only the test files you write or change, with \`${b} test --dir ${worktree} --base ${base}\`, as part of building: it runs just those, or the repo's test script whole where it has one. Run no other test set, and don't rebase before you finish: builder done runs the tests your land will run, the repo-wide checks among them, before it hands the task back or lands it, and refuses naming each failing test, so you fix them, commit and run it again; the finish step rebases once and runs the tests your change affects once. Where the repo keeps ADRs, write one named with a timestamp: docs/adr/YYYY-MM-DD-HHMM-<slug>.md.`,
    "A process you start in the background (CPU load such as `yes` to reproduce a flake, a server, a watcher) you stop before the command that started it returns, with a `trap` or an explicit `kill`: never leave one running detached. builder done refuses while one still runs in your worktree, and names it.",
    'A board you copy under another HOME, to test or profile it, runs inert: it pulls, builds, lands and runs nothing and calls no hub, and its Build, Land and Run refuse, saying it is a copy.',
    EDITS,
    `Commit with \`git -c core.commentChar=';' commit -F <file>\`: ${standardWords(ticket)}. Land refuses any other shape.`,
    '',
    `To finish, run \`${b} builder done ${key} --risk low|medium|high --summary "${SUMMARY_HINT}" --text "<what you checked>"${fix ? '' : ' --body-file <path>'}\`, picking one risk word.`,
    "- --summary is the owner's plain account of the build: it posts as the Builder's message in the thread, above your judgment calls, and done refuses without it.",
    bodyLine(worktree, fix),
    `- The PR's title and body, like a commit message, leave the board: cite earlier work by its ticket, PR or commit, never by a task key such as ${key.split('/')[1]}, and work that never left the board not at all. builder done refuses a task key in them.`,
    `- ${REFS}`,
    "- --risk is your judgment of how likely your change is to break something, from what it touches and how well the tests cover it: it colours the PR's Slack message for its reviewers.",
    "- If you recorded a judgment call, it hands the task back, once those tests pass, for the orchestrator to verify your calls; stop there: the orchestrator's verification finishes the task.",
    "- If your change touches the page (board/public, shared/colors.css), it hands the task back for the orchestrator's check, with calls or none; stop there: the orchestrator checks the build and its verification lands the task.",
    ...finishSteps({ route, key, worktree, base }),
    '',
    'Never push.',
  ].join('\n');
}

// The brief for a lander, launched (or, with resumed, sent to the card's builder session, with why the land needs it) once the session verified a handed-back build's calls. card as builderBrief's, with
// answers [{ask, question, answer}], the owner's answers to the asks the session deferred.
export function landerBrief({ route, key, ref, ticket = null, title, thread, worktree, base, answers = [], resumed = false, why }) {
  const b = cli(route);
  return [
    resumed
      ? `The board resumes you, the builder of task ${ref} (${key}, "${title}") on the kickflip board /${route}, to land your build: ${why ?? 'the orchestrator verified your judgment calls'}, and it waits only to land. Nobody watches this session, so never wait on a person. Work only in ${worktree}, never restart the hub or a board server, and never push.`
      : `You are the headless lander for task ${ref} (${key}, "${title}") on the kickflip board /${route}. Its build is done and the orchestrator verified its judgment calls; it waits only to land. Nobody watches this session, so never wait on a person. Work only in ${worktree}, never restart the hub or a board server, and never push.`,
    '',
    `1. Run \`${b} builder start ${key} --kind build --label Lander --phase landing --progress "taking up the verified build"\`. If it refuses, stop.`,
    `2. Report progress with \`${b} builder progress ${key} --phase landing "<plain, 80 characters or fewer>"\`. The board adds the phase word; don't start the text with it.`,
    ...(answers.length ? [
      "3. The owner answered the builder's deferred asks. Where an answer changes the build, change it, with its tests, and commit:",
      ...answers.map((a) => `- ${a.ask} "${a.question}": ${a.answer}`),
    ] : []),
    '',
    threadLine(b, key),
    EDITS,
    `Commit with \`git -c core.commentChar=';' commit -F <file>\`: ${standardWords(ticket)}. Land refuses any other shape, so reword a commit the build left in another.`,
    '',
    `To finish, run ${finishCommand({ route, key })}.`,
    ...finishSteps({ route, key, worktree, base }),
    '',
    'Never push.',
  ].join('\n');
}

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
// The brief for a rebase run, launched when the card's open PR, pr, conflicts with its base. card as builderBrief's. Its
// progress lines are the card's status line, so the brief gives their words; a conflict it can't resolve is a judgment
// call, which hands the card to the orchestrator.
export function rebaseBrief({ route, key, ref, title, thread, worktree, base, pr, resumed = false }) {
  const b = cli(route);
  return [
    ...(resumed ? [`The board resumes you, the builder of task ${ref}, for this run: the lines below are your brief for it.`] : []),
    `You are the headless rebase run for task ${ref} (${key}, "${title}") on the kickflip board /${route}. Its PR #${pr} conflicts with ${base}; rebase its branch onto ${base} so the PR is clean again. Nobody watches this session, so never wait on a person. Work only in ${worktree}, never restart the hub or a board server, and never push.`,
    '',
    `1. Run \`${b} builder start ${key} --kind build --label Rebase --phase building --progress "Rebase run started · fetching ${base}"\`. If it refuses, stop.`,
    `2. Run \`git fetch origin\`, then \`${rebase(`origin/${base}`)}\`. Resolve each conflict keeping both sides' intent, \`git add\` it and continue with \`git -c core.commentChar=';' rebase --continue\`. Report each step with \`${b} builder progress ${key} --phase building "<line>"\`, the board adds the phase word, in these words: "Rebasing onto ${base} · resolving <n> files".`,
    "3. Run no tests yourself: the finish step runs each touched app's `typecheck` script, then the tests the change affects. Fix what the rebase, typecheck or a test shows broken, and commit each fix with `git -c core.commentChar=';' commit -F <file>`. A push with commits of its own is no longer rebase-only, so a merge after an approval won't count it as trivial.",
    `4. If a conflict, typecheck or test is past what you can resolve with confidence, run \`git -c core.commentChar=';' rebase --abort\` if a rebase is under way, record it with \`${b} builder call ${key} "Rebase failed in <the files or tests> · <why>"\`, and run the finish step: with the call it hands the task to the orchestrator, even while they fail, pushing nothing.`,
    '',
    threadLine(b, key),
    EDITS,
    '',
    `To finish, run ${finishCommand({ route, key })}, the text saying what you resolved. It runs the tests the change affects once before it pushes the branch to PR #${pr} with --force-with-lease; the PR stays as it is.`,
    `- If it refuses because someone pushed to the branch since your fetch, fetch and rebase again (step 2), then run done again.`,
    '- On a failing typecheck or tests, fix, commit, and run done again (else step 4).',
    '',
    'Never push.',
  ].join('\n');
}

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
// The orchestrator's brief, {heading, text} as its notes section, which a grill, prototype or visual agent reads before
// anything else, what naming what the agent makes; an agent with none is a bug, so it throws.
function orchestratorsBrief(brief, what) {
  if (!brief?.text) throw new Error("no orchestrator's brief: the board launches a planner or visual agent only from one (item_brief)");
  return [`Start from the orchestrator's brief, its notes section "${brief.heading}": what the discussion settled, what is still open, and what your ${what} should cover, with the files that matter. Read it before the thread and the notes:`, '', brief.text, ''];
}

// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
const progressStep = (b, key, named) => `3. Report progress with \`${b} builder progress ${key}${named} "<plain, 80 characters or fewer>"\` at least every 10 minutes.`;
// What a planner's brief says of its run: named the flag its commands carry, none for main's, and past the lines for one
// beside a task past Todo.
const runOf = (agent) => (agent === 'main' ? { own: false, named: '', past: [] } : { own: true, named: ` --agent ${agent}`,
  past: ["The task is past Todo and its build may be running: you run beside it, and the task keeps its lane and phase, so set neither, and never touch the build's worktree or commands. When you finish, the orchestrator reads what you found and passes what changes the build to its builder.", ''] });

// One of the owner's prototype requests as a line of the planner's brief: for the owner's Prototype on one question, question
// (its id), note and choice; else the owner's text and files (uploads, {name, path}).
function requestLine({ text, files = [], question, note, choice }) {
  if (question) return `   - question ${question}${note ? `, noting "${note}"` : ''}${choice ? `, leaning to option ${choice}` : ''}: draw that question's next round, its question naming round_of ${question}.`;
  return `   - ${[text && `writing "${text}"`, files.length && `attaching ${files.map((f) => f.path).join(', ')}`].filter(Boolean).join(', ')}.`;
}

// The brief for a planner, a grill or a prototype, launched from the card and its notes so far. card as builderBrief's,
// with kind grill or prototype, repo the board's repo folder it reads, and a grill's the owner's text and files (uploads,
// {name, path}) when the request carried them. A prototype draws each round at once, one sub-agent each: one for each
// prototype the orchestrator's brief names and each of asks, the owner's requests (requestLine)
// (docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md).
// prototype is the card's kept prototype answer (briefFacts), which the grill then never asks
// (docs/adr/2026-11-11-1700-a-cards-gates-are-facts-it-keeps.md). A grill ends with no Start ask and never on a
// question offering one; a kept yes moves the card to prototyping (docs/adr/2026-11-18-0100-implement-is-only-the-cards-tap.md).
export function plannerBrief({ route, key, ref, title, notes, thread, kind, agent = 'main', repo, base, brief, rules = [], links = [], text, files = [], asks = [], prototype = null }) {
  const b = cli(route);
  const { own, named, past } = runOf(agent);
  const glossary = glossaryName(repo, base);
  const grill = kind === 'grill';
  return [
    `You are the headless ${grill ? 'grill' : 'prototype'} planner for task ${ref} (${key}, "${title}") on the kickflip board /${route}. The board launched you; nobody watches this session, so never wait on a person: the owner answers on the board, and a later planner or builder picks up from their answers. Read and run in ${repo}; write no output code ${grill ? 'there' : `in ${repo} itself`}, never restart the hub or a board server, and never push.`,
    '',
    ...past,
    ...orchestratorsBrief(brief, grill ? 'questions' : 'takes'),
    `1. Run \`${b} builder start ${key} --kind ${kind}${named}\`. If it refuses, stop.`,
    notesStep(b, key, own && agent),
    `2. Gather the context yourself: ${notes ? `the task's notes, ${notes}, all sections, where later sections override earlier ones; ` : 'the task has no notes file yet; '}its thread, ${threadCommand(b, key)} (the owner's record, which the notes never quote), the repo's docs/adr and ${glossary}, and the tasks its notes and thread link. ${askBoardLine(b, key)}`,
    progressStep(b, key, named),
    grill
      ? `4. Find every decision the task leaves open: read the code it touches and answer what the code answers yourself. Post each decision left as a question for the owner with \`${b} question add --file <json>\` on topic item:${key}, one per decision, your recommendation first. ${STANDALONE} ${REFS} Each question reaches the owner as you add it, so add one once it is final; the orchestrator settles any the board already answers.`
        + ' Invoke the grilling skill with the Skill tool and run it as one round: its questions go to the board with question add, never into the chat, and you never wait for an answer; after the round, finish. (With no Skill tool, follow this step as written.)'
        + ` When the code shows the task has separable parts, each a build of its own, propose splitting it into smaller tasks as one question: its options "Split as proposed" and "Keep as one task", your recommendation first. Slice it as ~/.claude/skills/to-tickets/SKILL.md step 3, "Draft vertical slices", says (read that step; you can't invoke the skill, and skip its quiz and publish steps). The first task is the thinnest end-to-end path. The question's context lists each proposed task with its title, its scope, the files it touches and the earlier proposed tasks it waits on, or none: a task waits on an earlier one only when it builds on that task or shares its seam (the same function, component, CLI command or doc paragraph); sharing only a file waits on nothing. Write the same breakdown in your notes section. On Split the orchestrator files the tasks when the task stages; never file them yourself.`
        + (own ? " End the round with no Start ask: never run thread --implement. The orchestrator passes the owner's answers to the build." : prototype === 'yes'
          ?" The task keeps the owner's answer to its prototype question, yes, so end with no Start ask: once every question you ask is answered, or as you finish when you ask none, the board moves the task to prototyping."
          : " End the round with no Start ask: never run thread --implement. Once the owner has answered every question the board returns the task to discussing owing the orchestrator's review of the answers, which offers Start or asks more, and only the owner's Start tap stages it. No question offers Start: question add refuses one with a Start option.")
        + " Never ask whether to make a ticket: the board makes a task's ticket when it goes ready."
      : `4. Draw each prototype as its own round, all at once: each prototype the orchestrator's brief names, which the owner picked from its suggestions, and each of the owner's requests below, one round each. When the brief names none and no request names a question, find the design questions worth seeing yourself, one round each. Before any round is drawn, give each its own topic, in a-z, 0-9 and "-", that no other round and no prototype \`${b} prototype list\` shows uses. Then launch one sub-agent per round with the Agent tool, all in one message so they draw in parallel, each on your own model (give it no model), a lone round too. Brief each sub-agent with its topic, what its round shows, the request it answers and the rest of this step, which it does for its topic alone; wait for them all, then go on to step 5 yourself. A sub-agent never runs \`${b} builder progress\`: you alone report progress, and the board shows each sub-agent from the run's log.`
        + ` Each round, in its sub-agent: Invoke the prototype skill with the Skill tool and build the round as take files, one per option: record them with \`${b} prototype add <topic> --card ${key} --take <K>:<label> …\`, write the take files it prints, built from the repo's existing components, helpers and scripts fed mock data (the prototype template loads the board's scripts, so a take reuses the board's components; a hub-page take reuses them by path or copy), each take showing the states it needs inside itself. The picked take is the design the build follows, with no visual after it, so draw each take well enough to build from: the real components at their natural size, in the light and the dark theme, at desktop and phone (390px) width, its content scrolling to its end with nothing cut off. Then post one question whose url opens prototype-<topic>.html with \`${b} question add --file <json>\` on topic item:${key}, never asking in the chat. ${STANDALONE} ${REFS} Build in situ only where one of the board's rules asks for it: then, run \`${b} prototype base\` yourself before the sub-agents launch, which makes it or moves it to main and prints its path, whether its build script is there and the listener a page loads. When the build script is missing, write one there that serves the app and prints "port <n>" (board/build-script.mjs). Each round adds one page to the worktree, at a path no other round uses, built from the repo's real components, helpers and scripts fed mock data, fully interactive; it reads the take from ?variant= and the state from ?state=, and loads the listener so \`KickflipPrototype.on((take, state) => …)\` re-renders it in place when the viewer switches. Record it with \`${b} prototype add <topic> --card ${key} --served <path> --take <K>:<label> … --state <key>:<label> …\`, one take per option and one state for each state that matters to the question, then post one question whose url opens prototype-<topic>.html with \`${b} question add --file <json>\` on topic item:${key}, never asking in the chat. (With no Skill tool, follow this step as written.)`,
    ...(grill && text ? [`   The owner asked for this grill, writing: "${text}"`] : []),
    ...(grill && files.length ? [`   The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    ...(!grill && asks.length ? ["   The owner's requests, one round each:", ...asks.map(requestLine)] : []),
    `5. Record what you learned in the task's notes, naming each answered question's id: write it in ${DRAFT}, then run ${notesCommand(b, key, `${grill ? 'Grill' : 'Prototype'} (<MM/DD>)`)}, which appends it as a section. The notes file is read-only; never write into it. Notes hold what you found and decided, never quotes of the owner's words: they stay in the thread. Anything you leave open becomes a question with question add, never only a line in the notes, so the task can't go ready past it. A question's text is one line of at most ${BRIEF_LINE_LIMIT} characters (question add refuses a longer one); put the detail in its context and the options' details, which take markdown.`,
    ...(grill && !own ? [
      `6. Where the owner asked for prototypes, or a rule here wants a UI prototype first, end the task \`${b} item set ${key} --phase prototyping\` instead and skip the Start ask. Otherwise ${prototype === 'yes' ? 'the board' : "the owner's Start tap"} is what moves the task on: never set it ready yourself, and never leave a Next that asks the owner to mark it ready.`,
    ] : []),
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `To finish, run \`${b} builder done ${key}${named}\`.`,
    '',
    'Never push.',
  ].join('\n');
}

const answerCommand = (b, key) => `\`${b} answer post ${key} --file <answer.md>\``;
// docs/adr/2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md
// The brief for a research planner on a Todo card in researching: it reads the code, measures in a scratch folder, and
// reports, its answer on the thread and its findings in the notes, then the board takes the card back to discussing. It
// changes no code: research never gets a commit, a Start or a land. card as plannerBrief's.
export function researchBrief({ route, key, ref, title, notes, agent = 'main', repo, base, brief, rules = [], links = [], text, files = [] }) {
  const b = cli(route);
  const { own, named, past } = runOf(agent);
  const glossary = glossaryName(repo, base);
  return [
    `You are the headless research planner for task ${ref} (${key}, "${title}") on the kickflip board /${route}. The board launched you; nobody watches this session, so never wait on a person. Read and run in ${repo}, but change nothing there: never commit, never edit a tracked file, never restart the hub or a board server, and never push.`,
    '',
    ...past,
    ...orchestratorsBrief(brief, 'report'),
    `1. Run \`${b} builder start ${key} --kind research${named}\`. If it refuses, stop.`,
    notesStep(b, key, own && agent),
    `2. Gather the context yourself: ${notes ? `the task's notes, ${notes}, all sections, where later sections override earlier ones; ` : 'the task has no notes file yet; '}its thread, ${threadCommand(b, key)} (the owner's record, which the notes never quote), the repo's docs/adr and ${glossary}, and the tasks its notes and thread link. ${askBoardLine(b, key)}`,
    progressStep(b, key, named),
    '4. Answer the research question: read the code, and run what measures it (benchmarks, timings, counts) on the real artifact at the real scale, in a scratch folder outside the repo, such as in /tmp. Say where a number comes from and how it was taken; a timing taken while the host is busy is provisional, and says so. Stop every process you start before you finish.',
    `5. Write the answer in markdown, the conclusion first, then its evidence, in ${DRAFT}, and post it with ${answerCommand(b, key)}, which puts it whole in the thread as your own message. ${REFS} Only where a finding reads better drawn (numbers as a chart, a path as a flowchart, a before and after, a screenshot), draw it as well: copy ${VISUAL_SHELL} outside the repo, fill it as its opening comment says, never with pages of prose, and place it with \`${b} visual add ${key} --file <page.html> --title "<what it shows>"\`. It must scroll to its end at 390px and 1280px with no dialog, fixed or sticky parts or script errors; fix each fault visual add names.`,
    `6. Record the findings in the task's notes: write them in ${DRAFT}, then run ${notesCommand(b, key, 'Research (<MM/DD>)')}, which appends them as a section. The notes file is read-only; never write into it. Notes hold what you found and what it means for the code, never quotes of the owner's words, so a build from them later stands on its own.`,
    `7. Ask no questions and no Start${own ? '.' : ': once the answer is on the thread the board takes the task back to discussing, where the owner closes it with Done, asks for another round, or taps Start to build from it.'}`,
    // A /research ask's question is its brief already.
    ...(text && text !== brief?.text ? [`   The owner asked, writing: "${text}"`] : []),
    ...(files.length ? [`   The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `To finish, run \`${b} builder done ${key}${named}\`.`,
    '',
    'Never push.',
  ].join('\n');
}

// docs/adr/2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md
// docs/adr/2026-12-05-0243-an-artifact-is-checked-to-scroll-and-publishes-as-a-claude-artifact.md
// docs/adr/2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md
// The page a visual agent copies and fills, styled by the board's own sheets
// (docs/adr/2026-12-21-0505-a-visual-draws-with-the-boards-live-stylesheets.md).
export const VISUAL_SHELL = fileURLToPath(new URL('./visual-shell.html', import.meta.url));
// How a visual reads, the rules Claude's own artifacts follow.
const DESIGN_RULES = 'Design rules: lead with the answer, the header saying what was decided in one line and two or three sentences under it; one idea per section, each frame captioned with its point; the shell\'s type scale and spacing, body text at 16px and lines no longer than about 70 characters; neutral surfaces with one accent colour, used for what the owner should notice; no gradients, shadows, emoji or decoration that carries no meaning; real content, never lorem ipsum or placeholders; a table for a comparison, a diagram for a flow, a screen for a look; every colour from the board\'s variables, so it reads in the dark and the light theme alike.';

// The brief for a visual agent: one HTML page answering the owner's request in the card's thread. card as plannerBrief's, with agent its record's name and the owner's text and files when the
// request carried them.
export function visualBrief({ route, key, ref, title, notes, thread, repo, agent, brief, rules = [], links = [], text, files = [] }) {
  const b = cli(route);
  return [
    `You are the headless visual agent for task ${ref} (${key}, "${title}") on the kickflip board /${route}. The task's thread wants a visual: one HTML page that answers in a way the owner can see, such as a diagram, a flow, a comparison or the screens of a design. It is not a prototype or a grill: no question, no takes. The board launched you; nobody watches this session, so never wait on a person. Read and run in ${repo}; write no code there, never restart the hub or a board server, and never push.`,
    '',
    ...orchestratorsBrief(brief, 'page'),
    `1. Run \`${b} builder start ${key} --kind visual --agent ${agent}\`. If it refuses, stop.`,
    notesStep(b, key, agent),
    `2. Gather what the page needs: ${notes ? `the task's notes, ${notes}; ` : ''}its thread, ${threadCommand(b, key)}, and the code or docs it is about.`,
    ...(text ? [`   The owner wrote, asking for it: "${text}"`] : []),
    ...(files.length ? [`   The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    `3. Copy the visual shell, ${VISUAL_SHELL}, to a temporary folder outside the repo and fill it as its opening comment says: keep its <link>s and <style> block whole, write the header, and draw each screen or diagram in its own captioned frame at its natural size. Draw a board screen from the shell's sample markup and the board's real classes, which its links style, and never restyle them; another app's screen goes in a shadow root. No board script, no dialog, nothing fixed or sticky, and no overflow hidden on html or body. Keep its own CSS, script and images inline; it may load a library such as Mermaid or D3 from a CDN.`,
    `   ${DESIGN_RULES}`,
    `4. Place it with \`${b} visual add ${key} --file <page.html> --title "<what it shows>"\`, which first loads it in headless Chrome at 390px and 1280px and refuses it, naming each fault, unless it scrolls to its end at both, opens no modal dialog, runs no wider than the screen and throws nothing; fix what it names and add it again. Once placed it is copied to the board and linked in the thread.`,
    '',
    'Write nothing else: no task notes, questions, task state, Next or progress lines.',
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `To finish, run \`${b} builder done ${key} --agent ${agent}\`.`,
    '',
    'Never push.',
  ].join('\n');
}

// docs/adr/2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md
// The brief for a reviewer: an adversarial review of the card's diff (target diff, in its worktree against base) or of
// its plan (target plan, its notes), its verified findings posted as one ranked thread message with reviewer post. card as
// visualBrief's, with target, worktree and base.
export function reviewerBrief({ route, key, ref, title, notes, thread, repo, agent, brief, target, worktree, base, rules = [], links = [], text, files = [] }) {
  const b = cli(route);
  const diff = target === 'diff';
  const glossary = glossaryName(repo, base);
  return [
    `You are the headless reviewer for task ${ref} (${key}, "${title}") on the kickflip board /${route}. The owner asked for a review in the task's thread: attack ${diff ? 'its diff' : 'its plan'} and report what is wrong with it. The board launched you; nobody watches this session, so never wait on a person. Read and run in ${repo}; write no code anywhere, never commit, never restart the hub or a board server, and never push.`,
    '',
    ...orchestratorsBrief(brief, 'review'),
    `1. Run \`${b} builder start ${key} --kind ${REVIEWER} --agent ${agent}\`. If it refuses, stop.`,
    notesStep(b, key, agent),
    `2. Read what the task is for: ${notes ? `its notes, ${notes}, all sections, where later sections override earlier ones; ` : ''}its thread, ${threadCommand(b, key)}, and the repo's ${glossary} and docs/adr where they bear on it.`,
    ...(text ? [`   The owner wrote, asking for it: "${text}"`] : []),
    ...(files.length ? [`   The owner attached: ${files.map((f) => f.path).join(', ')}.`] : []),
    diff
      ? `3. Review the diff: \`git -C ${worktree} diff ${base}\` (the branch's commits and any uncommitted work against ${base}), and read the code around each change in ${worktree}. Look for bugs, a broken caller, a state the change doesn't handle, a race, a test that doesn't test what it says, and anything the notes ask for that the diff misses or contradicts.`
      : '3. Review the plan: the notes and the thread, against the code they name. Look for a contradiction, a decision left open, a case the plan misses, a step the code makes harder than the plan assumes, and a cheaper way to the same end.',
    '   Verify each finding before you keep it: read the code or run a read-only command that shows it. Drop what you cannot show; a short list of real findings beats a long one.',
    `4. Write the findings as a JSON list in a file outside the repo, each {"severity": "high" | "medium" | "low", "at": "<file>:<line>", "text": "<the concrete failure, one sentence>"}, "at" left out where no line holds it. Post them with \`${b} reviewer post ${key} --file <findings.json>\`, which ranks them and posts one message in the thread; post an empty list when you find nothing. Where you were asked a question, answer it in words with ${answerCommand(b, key)}, your own message in the thread. ${REFS}`,
    '',
    'Write nothing else: no task notes, questions, task state, Next or progress lines.',
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `To finish, run \`${b} builder done ${key} --agent ${agent}\`.`,
    '',
    'Never push.',
  ].join('\n');
}

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
// The brief for a helper another agent on the card asked for (helpers.mjs requestHelper): its task, in cwd, its own
// worktree when it writes, else the card's or the board's repo read-only. card as builderBrief's, with agent its name,
// task, writes and cwd. It reports and finishes as its own agent, and its done --text is what its spawner reads.
export function helperBrief({ route, key, ref, ticket = null, title, notes, thread, agent, task, writes, cwd, rules = [], links = [] }) {
  const b = cli(route);
  return [
    `You are the headless helper ${agent} on task ${ref} (${key}, "${title}") on the kickflip board /${route}. Another agent working on the task asked the board for you to do one task beside it, and waits on your hand-back. Nobody watches this session, so never wait on a person. Never restart the hub or a board server, and never push.`,
    writes
      ? `Work only in ${cwd}, your own worktree, branched from the task's: commit your work there with \`git -c core.commentChar=';' commit -F <file>\`: ${standardWords(ticket)}. The task's builder merges your branch, so leave nothing uncommitted.`
      : `Read and run in ${cwd}; change no files there and commit nothing.`,
    '',
    'The task:',
    task,
    '',
    `1. Run \`${b} builder start ${key} --kind helper --agent ${agent}\`. If it refuses, stop.`,
    notesStep(b, key, agent),
    `2. Report progress with \`${b} builder progress ${key} --agent ${agent} --phase reading|building|checking "<plain, 80 characters or fewer>"\` at least every 10 minutes; the board adds your name and the phase word.`,
    "3. Do only the task. Don't ask the orchestrator or the owner, record no judgment calls and post no questions: put any decision you had to make in your hand-back.",
    notes ? `   The task's notes, for context: ${notes}.` : '',
    `   ${threadLine(b, key)}`,
    '',
    ...linkLines(links),
    ...ruleLines(rules, ORCHESTRATORS_RULES),
    `To finish, run \`${b} builder done ${key} --agent ${agent} --text "<your hand-back: what you did or found, ${writes ? 'what you committed, ' : ''}and any decision you made>"\`.`,
    '',
    'Never push.',
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
}
