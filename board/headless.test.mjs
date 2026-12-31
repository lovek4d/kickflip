import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { eventLog, freePorts } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { builderBrief, landerBrief, plannerBrief, readerBrief, rebaseBrief, VISUAL_SHELL } from './agent-briefs.mjs';
import { helperBrief } from './helper-brief.mjs';
import { stopAgents, agentMayRun, carryOn, handoffLines, landByBuilder, resumeChoice } from './headless.mjs';
import { logsDir, sessionState } from '../shared/run-log.mjs';
import * as runs from './runs.mjs';
import { pickBuilder, reviveBuilders } from './runs.mjs';
import { buildBoard } from './domain.mjs';
import { firstIn } from './forced.mjs';
import { pullBuild } from './pull-build.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { branchName } from './worktree.mjs';
import { briefFacts, archiveCards, builderNotes, builderProgress, builderResume, handBackCalls, readArchive, recordCall, threadFile, verifyCalls, writeBrief } from './store.mjs';
import { standardWords } from './commit-message.mjs';
import { SUMMARY_HINT } from './agent-briefs.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { CONTEXT_CAP, setResumeUpTo, setThinking } from '../shared/hub-settings.mjs';

// The server tests run the board server in this process (shared/test-helpers.mjs startBoard), so the board reads its
// manifest, logs and worktrees under the file's scratch HOME (shared/scratch-home.mjs), and calls no hub.
process.env.KICKFLIP_HUB_PORT = '1';

// The records of the calls that named a card (cards.mjs appendRecord) on every thread in the board's data folder,
// each with its card's key.
const records = (data) => fs.readdirSync(path.join(data, 'threads')).flatMap((f) => fs.readFileSync(path.join(data, 'threads', f), 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l)).filter((m) => m.kind === 'audit').map((m) => ({ ...m, key: f.replace('__', '/').replace(/\.jsonl$/, '') })));

// The scratch HOME, emptied of what an earlier test left, whose server has closed.
function emptyHome() {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  return home;
}

// Tells the server of the test's writes to files as a store write does (with none, a change it can't name), and
// resolves once the passes they started have finished.
async function wrote(board, ...files) {
  if (!files.length) board.changed();
  for (const file of files) board.changed(file);
  await board.settled();
}

// docs/adr/2026-11-14-0009-the-board-server-takes-the-launcher-its-tests-pass.md
// The agents a board launches through startServer's launch, in order in runs: each run is launchAgent's arguments
// {kind, model, effort, cwd, prompt, resume} with the pid and sessionId it answered. Each agent's process is a node that idles
// until gone(pid) ends it or the test ends, so the board's own liveness reads (pidAlive, ps) see it run; its log opens
// with the init event that names its session, as Claude's does. failWith(error) makes each launch from then reject.
function launcher(t) {
  const runs = [];
  const children = new Map();
  let failure = null;
  async function launch({ kind, model, effort, cwd, prompt, resume, log }) {
    if (failure) throw failure;
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
    children.set(child.pid, child);
    await once(child, 'spawn');
    const sessionId = `sess-${runs.length + 1}`;
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.appendFileSync(log, JSON.stringify({ type: 'system', subtype: 'init', session_id: sessionId }) + '\n');
    runs.push({ kind, model, effort, cwd, prompt, resume, pid: child.pid, sessionId });
    return { pid: child.pid, sessionId, log };
  }
  async function gone(pid) {
    const child = children.get(pid);
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  // A land's own process (land-pass.mjs startLand), as a run of kind land on its card.
  const startLand = (_site, key) => launch({ kind: 'land', model: undefined, effort: undefined, cwd: undefined, prompt: key, resume: undefined, log: path.join(home, '.claude', 'kickflip', 'logs', `lander-${key.replace('/', '__')}.log`) });
  t.after(() => Promise.all([...children.keys()].map(gone)));
  return { runs, launch, startLand, gone, failWith: (error) => { failure = error; } };
}

// brief is the orchestrator's, which a grill, prototype or reader starts from; a builder's brief ignores it. The
// briefs are read here as an agent with no tools gets them; brief-commands.test.mjs holds the two forms to each other.
const card = { route: 'shop', tools: false, key: 'w/A1', ref: 'ENG-1', title: 'Make it go', notes: '/s/waves/w/a1.md', worktree: '/wt/A1', base: 'main', rules: ['Use Node 22+'], thread: '/s/data/threads/w__A1.jsonl',
  brief: { heading: 'Brief for grill round 1', text: 'Settled: the footer folds.\nOpen: the phone layout.' } };

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
test("a grill's, a prototype's and a reader's brief open with the orchestrator's brief, before the thread and notes, and none is written without one", () => {
  const briefs = [plannerBrief({ ...card, kind: 'grill', repo: '/r/shop' }), plannerBrief({ ...card, kind: 'prototype', repo: '/r/shop' }), readerBrief({ ...card, repo: '/r/shop', agent: 'reader-1' })];
  for (const [brief, what] of briefs.map((b, i) => [b, ['questions', 'design', 'report'][i]])) {
    assert.ok(brief.includes(`Start from the orchestrator's brief, its notes section "Brief for grill round 1": what the discussion settled, what is still open, and what your ${what} should cover, with the files that matter. Read it before the thread and the notes:\n\nSettled: the footer folds.\nOpen: the phone layout.\n`), what);
    assert.ok(brief.indexOf('Settled: the footer folds.') < brief.indexOf('1. Run') && brief.indexOf('1. Run') < brief.indexOf('item thread w/A1'), what);
  }
  for (const write of [() => plannerBrief({ ...card, kind: 'grill', repo: '/r/shop', brief: undefined }), () => readerBrief({ ...card, repo: '/r/shop', agent: 'r', brief: null })]) {
    assert.throws(write, /no orchestrator's brief/);
  }
  assert.ok(!builderBrief(card).includes('Settled: the footer folds.'), "a builder's brief has none");
});

// docs/adr/2026-11-04-0306-builders-launch-headless-check-their-notes-and-land-on-their-own.md
test("a headless builder's brief names its card, notes, worktree and rules, and has it report, ask, record calls and finish with builder done", () => {
  const brief = builderBrief(card);
  const b = 'kickflip board --site shop';
  for (const want of [
    'ENG-1', 'Make it go', '/s/waves/w/a1.md', 'Work only in /wt/A1', 'Use Node 22+',
    `${b} builder start w/A1 --kind build`, `${b} builder progress w/A1 --phase`, `${b} builder call w/A1`, `${b} builder ask w/A1`,
    `${b} builder asks w/A1`, `${b} builder done w/A1 --risk low|medium|high --calls <n> --summary "${SUMMARY_HINT}" --text`, 'posts as the Builder\'s message in the thread, above your judgment calls', 'New on w/A1 while you build: …": take it in before you hand back.', 'If your change touches the page (board/public, shared/colors.css), it hands the task off for the orchestrator\'s check', "git -c core.commentChar=';' rebase main",
  ]) assert.ok(brief.includes(want), `the brief has ${want}`);
  assert.ok(!brief.includes('node --test'), 'the brief runs the affected tests, not the full suite');
  for (const phase of ['reading', 'building', 'checking', 'landing']) assert.ok(brief.includes(`- ${phase}:`), `the brief says what ${phase} means`);
  assert.ok(!brief.includes('testing'), 'the brief has no testing step');
});

// [Builders commit first, and new words stop their tests](../docs/adr/2026-12-24-0800-builders-commit-first-and-new-words-stop-their-tests.md)
test("a builder's brief has it commit before its tests, take new words before the checks, and check the landed message", () => {
  const brief = builderBrief(card);
  assert.match(brief, /- building: .*their commit, then the runs of the tests/);
  assert.match(brief, /^Commit as soon as the change and its tests are written, before you run the tests or any other long check: .* Each fix is a further commit\.$/m);
  assert.match(brief, /^When new words reach you, .* commit it, then run the checks once, on the final commit\.$/m);
  const landed = /^- A land squashes the branch into one commit.* describe the finished change/m;
  assert.match(brief, landed);
  assert.doesNotMatch(builderBrief({ ...card, fix: { pr: 9, failing: [] } }), landed, 'a fix run pushes to its PR');
});

// docs/adr/2026-11-24-0300-a-builder-writes-its-prs-body-by-the-repos-pr-guide.md
// docs/adr/2026-12-10-1400-a-builder-gets-no-kickflip-pr-format.md
test("a builder's brief has it write the PR's body to a file by the repo's PR guide: the doc AGENTS.md names, else the PR template, else the repo's own guidance or CLAUDE.md", () => {
  const b = 'kickflip board --site shop';
  const wt = tempDir('pr-guide-');
  const bodyLine = (brief) => brief.split('\n').find((l) => l.startsWith('- --body-file'));
  const fallback = bodyLine(builderBrief({ ...card, worktree: wt }));
  assert.ok(builderBrief(card).includes(`${b} builder done w/A1 --risk low|medium|high --calls <n> --summary "${SUMMARY_HINT}" --text "<what you checked>" --body-file <path>`));
  assert.equal(fallback, "- --body-file <path> is the draft PR's body on a board with pull requests, and the landed commit's detail on one without, markdown with no length cap; --text stays the short line of what you checked, the thread's closing line. Write the body by the repo's own guidance, and the session's CLAUDE.md where the repo has none.");
  for (const section of ['Summary', 'Verification', 'Known limits', 'Merge risk', '##']) assert.ok(!fallback.includes(section), `the body line names no PR section: ${section}`);
  for (const words of ['Merge risk', 'Summary section', "kickflip's default PR guide"]) assert.ok(!builderBrief({ ...card, worktree: wt }).includes(words), `the brief names no PR format: ${words}`);
  fs.mkdirSync(path.join(wt, '.github'));
  fs.writeFileSync(path.join(wt, '.github', 'PULL_REQUEST_TEMPLATE.md'), '## What\n');
  assert.match(bodyLine(builderBrief({ ...card, worktree: wt })), /Write the body by the repo's PR guide, \.github\/PULL_REQUEST_TEMPLATE\.md, in the worktree: read it first\.$/);
  fs.mkdirSync(path.join(wt, 'docs'));
  fs.writeFileSync(path.join(wt, 'docs', 'pull-requests.md'), '# PRs\n');
  fs.writeFileSync(path.join(wt, 'AGENTS.md'), '# Agents\n\nSee [the style guide](docs/style.md).\nPR descriptions follow [our guide](docs/pull-requests.md).\n');
  assert.match(bodyLine(builderBrief({ ...card, worktree: wt })), /Write the body by the repo's PR guide, docs\/pull-requests\.md, in the worktree: read it first\./);
  // A doc AGENTS.md names that isn't there falls through to the template.
  fs.rmSync(path.join(wt, 'docs', 'pull-requests.md'));
  assert.match(bodyLine(builderBrief({ ...card, worktree: wt })), /PR guide, \.github\/PULL_REQUEST_TEMPLATE\.md,/);
  // A builder launched with no worktree yet gets no format either.
  assert.equal(bodyLine(builderBrief({ ...card, worktree: null })), fallback);
  // A red-CI fix run keeps the open PR's body unless it has to change.
  assert.match(bodyLine(builderBrief({ ...card, fix: { pr: 9, failing: [] } })), /^- --body-file <path> replaces the open PR's body; leave it out to keep the body as it is\./);
});

// docs/adr/2026-12-10-0930-a-builders-pr-guide-is-read-per-agents-md-item.md
test("a builder's PR guide reads AGENTS.md per item: a wrapped item keeps its link, and the item about describing a PR wins", () => {
  const wt = tempDir('pr-guide-items-');
  const guide = () => builderBrief({ ...card, worktree: wt }).split('\n').find((l) => l.startsWith('- --body-file')).match(/PR guide, ([^,]+), in the worktree/)?.[1];
  fs.mkdirSync(path.join(wt, 'docs'));
  fs.writeFileSync(path.join(wt, 'docs', 'change-descriptions.md'), '# Describing a change\n');
  fs.writeFileSync(path.join(wt, 'docs', 'agent-code-review.md'), '# Reviews\n');
  const items = [
    '- **Writing or updating a PR description:** follow',
    '  [describing a change](docs/change-descriptions.md).',
    '- **Requesting or re-running a Codex or Claude review, or answering a',
    '  finding:** see [how agents review pull requests](docs/agent-code-review.md).',
  ];
  fs.writeFileSync(path.join(wt, 'AGENTS.md'), `# Agents\n\n${items.join('\n')}\n`);
  assert.equal(guide(), 'docs/change-descriptions.md');
  // The review item alone names its doc, while no template is there.
  fs.writeFileSync(path.join(wt, 'AGENTS.md'), `# Agents\n\n${items.slice(2).join('\n')}\n`);
  assert.equal(guide(), 'docs/agent-code-review.md');
  // An item that only mentions PRs doesn't beat the PR template.
  fs.mkdirSync(path.join(wt, '.github'));
  fs.writeFileSync(path.join(wt, '.github', 'PULL_REQUEST_TEMPLATE.md'), '## What\n');
  assert.equal(guide(), '.github/PULL_REQUEST_TEMPLATE.md');
  // The description item still beats the template, its link on the item's second line.
  fs.writeFileSync(path.join(wt, 'AGENTS.md'), `# Agents\n\n${items.join('\n')}\n`);
  assert.equal(guide(), 'docs/change-descriptions.md');
  // A paragraph is one item too: its link on the line after the one about PR bodies.
  fs.writeFileSync(path.join(wt, 'AGENTS.md'), '# Agents\n\nA PR body follows\n[describing a change](docs/change-descriptions.md).\n\nSee [the style guide](docs/agent-code-review.md).\n');
  assert.equal(guide(), 'docs/change-descriptions.md');
});

// docs/adr/2026-11-16-1915-the-hub-status-opens-the-load-sheet-at-any-load-collapsed.md
test("a builder's brief has it stop any process it starts in the background before the command returns, never leaving one detached", () => {
  assert.match(builderBrief(card), /A process you start in the background \(CPU load such as `yes` to reproduce a flake, a server, a watcher\) you stop before the command that started it returns, with a `trap` or an explicit `kill`: never leave one running detached\.$/m);
});

// docs/adr/2026-12-31-1521-a-builder-writes-scratch-files-from-the-shell.md
// docs/adr/2026-12-24-1757-a-builders-brief-leaves-out-what-is-enforced.md
test("a build, lander and rebase brief say how to redo a denied edit, and leave out what a guard or a command's refusal says", () => {
  const briefs = [builderBrief(card), builderBrief({ ...card, fix: { pr: 3, failing: [] } }), landerBrief({ ...card, why: undefined }), rebaseBrief({ ...card, pr: 3 })];
  for (const brief of briefs) {
    assert.match(brief, /^If auto mode denies an edit, redo it with Edit or Write\.$/m);
    assert.doesNotMatch(brief, /Change files with|shell script/, 'the worktree guard says how the worktree\'s files change');
    assert.doesNotMatch(brief, /never push/i, 'the worktree guard refuses a push');
    assert.doesNotMatch(brief, /Land refuses|done refuses (without|a count|a task key|while)|done waits until/);
  }
});

// docs/adr/2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md
test("a builder's brief runs only the tests it writes or changes, as it builds, and leaves the affected set and the rebase to the land", () => {
  const b = 'kickflip board --site shop';
  for (const brief of [builderBrief(card), landerBrief(card)]) {
    assert.ok(!/rerun the tests|run the tests your change affects/.test(brief), 'it never runs the affected set itself');
    assert.ok(brief.includes('it rebases onto main once, runs the tests the change affects once'), 'the finish step runs them, once');
  }
  const brief = builderBrief(card);
  assert.ok(brief.includes(`run only the test files you write or change, with \`${b} test --dir /wt/A1 --base main\`, as part of building`), brief);
  // [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)
  for (const want of ['the board runs the full suite itself when the task lands, so a run of yours would only do it twice', "builder done runs no test: it hands the build off and returns at once, and the board then runs your change's own tests and the repo-wide checks",'the board brings you back with the failing tests']) {
    assert.ok(brief.includes(want), `the brief says ${want}`);
  }
  assert.ok(brief.includes("don't rebase before you finish"), 'the land rebases');
  assert.ok(brief.includes("don't start the text with it"), 'the brief says not to lead with the phase word');
  assert.ok(!brief.includes(`${b} land`), 'done finishes the task, so the brief never runs land');
  assert.ok(brief.indexOf('builder call') < brief.indexOf(`${b} builder done`), 'calls come before the finishing step');
  assert.match(brief, /--risk is your judgment of .*: it colours the PR's Slack message for its reviewers\./, 'the brief says why it asks for risk');
  assert.match(builderBrief({ ...card, notes: null }), /no notes file/);
  assert.ok(brief.includes('tick each against evidence') && brief.includes('call "Missing: <deliverable>, <why>"'), "the brief has the builder tick the card's deliverables, a missing one a Missing: call");
  assert.ok(brief.indexOf('Missing: <deliverable>') < brief.indexOf(`${b} builder done`), 'the deliverables are ticked before the finishing step');
});

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
test("a rebase run's brief takes up the card, rebases its PR's branch onto origin's base keeping both sides and finishes with builder done, which runs the affected tests once, handing a failure back as a call", () => {
  const brief = rebaseBrief({ ...card, pr: 31 });
  const b = 'kickflip board --site shop';
  for (const want of [
    `${b} builder start w/A1 --kind build --label Rebase --phase building --progress "Rebase run started · fetching main"`,
    'PR #31', 'Work only in /wt/A1', 'git fetch origin', "git -c core.commentChar=';' rebase origin/main", "keeping both sides' intent",
    '"Rebasing onto main · resolving', `${b} builder call w/A1 "Rebase failed in`, `${b} builder done w/A1 --text`, '--force-with-lease',
    'runs the tests the change affects once before it pushes',
  ]) assert.ok(brief.includes(want), `the rebase brief has ${want}`);
  assert.ok(!brief.includes(`${b} test`), 'its builder done runs the tests, so the run itself runs none');
  assert.ok(brief.indexOf('builder call') < brief.indexOf(`${b} builder done`), 'a failure is a call, before the finishing step');
});

// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
test("a fix run's brief is the builder's with the PR's failing checks as its next, a Fix CI label, and no new PR", () => {
  const b = 'kickflip board --site shop';
  const brief = builderBrief({ ...card, fix: { pr: 31, failing: ['lint', 'unit'] } });
  for (const want of [
    'This run fixes red CI', 'PR #31 is open and failing the checks lint, unit', 'gh run view <run id> --log-failed', '--kind not-caused --check',
    `${b} builder start w/A1 --kind build --label "Fix CI"`, `${b} builder done w/A1 --risk`, 'opens no new PR',
  ]) assert.ok(brief.includes(want), `the fix brief has ${want}`);
  assert.ok(builderBrief({ ...card, fix: { pr: 31, failing: [] } }).includes('failing a check'), 'a PR with no named check');
  const plain = builderBrief(card);
  assert.ok(!plain.includes('red CI') && plain.includes(`${b} builder start w/A1 --kind build\``), 'a plain build is as before');
});

// [A fix run works in the red PR's repo](../docs/adr/2026-12-30-2203-a-fix-run-works-in-the-red-prs-repo.md)
test("a fix run's brief for a PR in another repo names it there and replaces no PR body", () => {
  const brief = builderBrief({ ...card, fix: { pr: 31, repo: 'o/site', failing: ['lint'] } });
  for (const want of ['PR o/site#31 is open and failing the check lint', 'gh pr checks 31 --repo o/site', 'gh run view <run id> --repo o/site --log-failed', "the PR's title and body stay"]) {
    assert.ok(brief.includes(want), `the fix brief has ${want}`);
  }
  assert.ok(!brief.includes('--body-file'), 'a body given here would go on no PR');
});

test("a resumed builder's land brief speaks to the builder, says why the land needs it, and keeps the lander's steps and label", () => {
  const brief = landerBrief({ ...card, resumed: true, why: 'rebasing A1 onto main conflicts in a.txt' });
  const b = 'kickflip board --site shop';
  assert.match(brief, /^The board resumes you, the builder of task ENG-1 .* to land your build: rebasing A1 onto main conflicts in a\.txt/);
  assert.ok(!brief.includes('You are the headless lander'));
  for (const want of [`${b} builder start w/A1 --kind build --label Lander --phase landing`, `${b} builder done w/A1 --text`]) assert.ok(brief.includes(want), `it has ${want}`);
  assert.match(rebaseBrief({ ...card, pr: 31, resumed: true }), /^The board resumes you, the builder of task ENG-1/);
});

test("a lander's brief takes up the card's verified build, acts on the owner's answers, and finishes it with builder done", () => {
  const brief = landerBrief({ ...card, answers: [{ ask: 'ask1', question: 'Keep the badge?', answer: 'Drop it: too loud' }] });
  const b = 'kickflip board --site shop';
  for (const want of [`${b} builder start w/A1 --kind build`, 'ask1 "Keep the badge?": Drop it: too loud', "git -c core.commentChar=';' rebase main", `${b} builder done w/A1 --text`]) {
    assert.ok(brief.includes(want), `the lander's brief has ${want}`);
  }
  assert.ok(brief.includes("don't start the text with it"), 'the lander brief says not to lead with the phase word');
  // Its start posts the landing line, so the card reads landing from the lander's first second.
  assert.ok(brief.includes(`${b} builder start w/A1 --kind build --label Lander --phase landing --progress "taking up the verified build"`), 'the lander starts on landing');
});

// docs/adr/2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md
// docs/adr/2026-12-26-0800-a-lone-prototype-is-drawn-by-its-planner.md
test("a prototype planner draws a single prototype the brief names or the owner asks for itself, and two or more with one sub-agent each on its own model, all at once, topics given out first", () => {
  const b = 'kickflip board --site shop';
  const asks = [{ question: 'a1-foot', note: 'Neither: bolder' }, { question: 'a1-head', note: 'On a phone', choice: 'B' }, { text: 'Try a dark mode too', files: [{ name: 'shot.png', path: '/up/shot.png' }] }];
  const proto = plannerBrief({ ...card, kind: 'prototype', repo: '/r/shop', asks });
  for (const want of [
    'An option is one of the designs to choose from, a version a redraw of a design, and a round one set of options: use each word only so',
    'Draw every prototype at once: each one the orchestrator\'s brief names, which the owner picked from its suggestions, and one for each of the owner\'s requests below.',
    `Before any is drawn, give each its own topic, in a-z, 0-9 and "-", that no prototype \`${b} prototype list\` shows uses.`,
    // One: the planner's own work, by the same step. Several: a sub-agent each.
    'With one prototype to draw, draw it yourself, with no sub-agent.',
    'With two or more, launch one sub-agent per prototype with the Agent tool, all in one message so they draw in parallel, each on your own model (give it no model)',
    'brief each with its topic, what its prototype shows, the request it answers and the rest of this step, which it does for its topic alone, and wait for them all.',
    `A sub-agent never runs builder progress: you alone report progress, and the board shows each sub-agent from the run's log. Each prototype, whoever draws it, is one design`,
    'The owner\'s requests, one prototype each:',
    '- question a1-foot, noting "Neither: bolder": draw which of its options the orchestrator\'s brief says. A question you ask with it names round_of a1-foot.',
    '- question a1-head, noting "On a phone", with option B picked: draw which of its options the orchestrator\'s brief says. A question you ask with it names round_of a1-head.',
    "Whatever you hand back ends the owner's request: a question, a prototype, a page or a report.",
    '- writing "Try a dark mode too", attaching /up/shot.png.',
  ]) assert.ok(proto.includes(want), want);
  assert.doesNotMatch(proto, /a lone one too|in its sub-agent/);
  // With no request, the brief's named prototypes are what it draws, or the planner draws the design the notes describe
  // ([A prototype shows the product, and picking is a layer on top](../docs/adr/2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md)).
  const none = plannerBrief({ ...card, kind: 'prototype', repo: '/r/shop' });
  assert.ok(!none.includes("The owner's requests") && none.includes('When the brief names none and no request names a question, draw the design the notes describe.'));
  // A grill draws nothing.
  assert.ok(!plannerBrief({ ...card, kind: 'grill', repo: '/r/shop' }).includes('Agent tool'));
});

// docs/adr/2026-11-04-2130-the-hub-launches-every-agent-from-the-card.md
test("a headless planner's brief names its card and its notes so far, spells its steps out with the skill only an optional extra, and has it start, post questions and finish", () => {
  const b = 'kickflip board --site shop';
  const grill = plannerBrief({ ...card, kind: 'grill', repo: '/r/shop' });
  for (const want of ['ENG-1', 'Make it go', '/s/waves/w/a1.md', 'grilling skill', `${b} builder start w/A1 --kind grill`, `${b} question add`, `${b} builder done w/A1`, 'docs/adr', 'Never push']) {
    assert.ok(grill.includes(want), `the grill's brief has ${want}`);
  }
  const proto = plannerBrief({ ...card, notes: null, kind: 'prototype', repo: '/r/shop', asks: [{ question: 'a1-look', note: 'Bigger', choice: 'B' }] });
  for (const want of ['prototype skill', `${b} builder start w/A1 --kind prototype`, `${b} prototype add`, 'a1-look', 'Bigger', 'B']) {
    assert.ok(proto.includes(want), `the prototype's brief has ${want}`);
  }
  assert.ok(!proto.includes('/s/waves/w/a1.md'));
  // docs/adr/2026-11-09-1100-the-board-owns-a-cards-notes-file.md: a planner hands its notes to the board as a draft.
  assert.ok(grill.includes(`${b} item notes w/A1 --heading "Grill (<MM/DD>)" --file <draft.md>`) && proto.includes(`${b} item notes w/A1 --heading "Prototype (<MM/DD>)" --file <draft.md>`));
  assert.ok(!(grill + proto).includes('--notes-file'));
  // docs/adr/2026-11-06-1700-a-boards-lessons-live-in-the-product.md: what a planner leaves open is a question, not a notes line.
  for (const brief of [grill, proto]) assert.ok(brief.includes('Anything you leave open becomes a question with question add, never only a line in the notes'));
  for (const brief of [grill, proto]) assert.ok(brief.includes("A question's text is one line of at most 100 characters") && brief.includes('which take markdown'));
  assert.ok(grill.includes(`${b} builder done w/A1`) && !grill.includes(`builder done w/A1 --text`));
  // [A prototype is a static page that acts out its logic](../docs/adr/2026-12-22-1133-a-prototype-is-a-static-page-that-acts-out-its-logic.md)
  for (const want of ['Invoke the prototype skill with the Skill tool and build it as option files', `${b} prototype add <topic> --card w/A1 --option <K>:<label>`, "repo's existing components", 'An option is a static page that acts out the logic it proposes', 'small plain-JS simulation inside it']) {
    assert.ok(proto.includes(want), `the prototype's brief has ${want}`);
  }
  assert.doesNotMatch(proto, /in situ|prototype base|--served|--state/);
  // docs/adr/2026-12-05-0100-a-prototype-pick-is-the-design-and-the-final-visual-goes.md: an option is drawn to build from.
  for (const want of ['natural size', 'light and the dark theme', 'desktop and phone (390px) width', 'scrolling to its end']) assert.ok(proto.includes(want), `the prototype's brief has ${want}`);
  assert.ok(!proto.includes('Only a repo whose app can'));
  assert.match(proto, /write no output code in .*?\/r\/shop itself/);
  assert.ok(grill.includes('write no output code there'));
  // docs/adr/2026-12-01-1700-a-grills-last-answer-waits-on-the-orchestrators-review.md: a grill ends with no Start
  // ask, and no question offers Start.
  assert.ok(grill.includes('End the round with no Start ask: never offer one.'));
  assert.ok(grill.includes("the task waits on the orchestrator's review of the answers, which offers Start or asks more, and only the owner's Start tap stages it"));
  assert.ok(!grill.includes('--implement --text'));
  assert.ok(grill.includes('No question offers Start'));
  for (const brief of [grill, proto]) assert.ok(!brief.includes('next_gate') && !brief.includes('What next, given these answers?') && !brief.includes('Keep discussing'));
  assert.ok(!grill.includes('prototype_gate') && !grill.includes('Prototype round first?'));
  // docs/adr/2026-11-11-1700-a-cards-gates-are-facts-it-keeps.md: a kept yes owes the prototype's brief with no
  // Start ask; a kept no or ran ends with no ask as any grill does.
  const yes = plannerBrief({ ...card, kind: 'grill', repo: '/r/shop', prototype: 'yes' });
  assert.ok(yes.includes("The task keeps the owner's answer to its prototype question, yes, so end with no Start ask: once every question you ask is answered, or as you finish when you ask none, the board has the orchestrator brief the prototype."));
  assert.ok(!yes.includes('--implement'));
  for (const prototype of ['no', 'ran']) {
    const kept = plannerBrief({ ...card, kind: 'grill', repo: '/r/shop', prototype });
    assert.ok(kept.includes('End the round with no Start ask: never offer one'), prototype);
  }
  // docs/adr/2026-11-10-1600-tickets-are-made-at-ready.md: the grill never asks about a ticket, and says so.
  assert.ok(!grill.includes('ticket_gate') && !grill.includes('Create a ticket') && !proto.includes('ticket_gate'));
  assert.ok(grill.includes('Never ask whether to make a ticket: the board makes a task\'s ticket when it goes ready.'));
  // docs/adr/2026-11-07-1216-a-grill-can-propose-splitting-its-card-into-a-wave.md: a grill proposes a split as one question.
  assert.ok(grill.includes('separable parts') && grill.includes('"Split as proposed"') && grill.includes('"Keep as one task"'));
  // docs/adr/2026-11-09-2200-splits-and-waves-follow-vertical-slices-with-stated-conflicts.md: the slicing comes from /to-tickets, the conflicts are named per card.
  assert.ok(grill.includes('~/.claude/skills/to-tickets/SKILL.md') && grill.includes('step 3, "Draft vertical slices"'));
  assert.ok(grill.includes('the earlier proposed tasks it waits on, or none'));
  assert.ok(grill.includes('only when it builds on that task or shares its seam'));
  assert.ok(!grill.includes('which tasks build side by side'));
  // [A split only splits, and each switch does its own half](../docs/adr/2026-12-25-0240-a-split-only-splits-and-each-switch-does-its-own-half.md): the parts are in the task's notes, the question plain.
  assert.ok(grill.includes('Your notes section lists the parts whole') && !grill.includes("The question's context lists each proposed task"));
  assert.ok(!proto.includes('Split as proposed'));
  // A grill sets no phase itself: the owner's Start tap moves the card, and prototypes the owner asked for are the
  // orchestrator's to brief.
  assert.ok(grill.includes('Where the owner asked for prototypes, or a rule here wants a UI prototype first, say so in that notes section, for the orchestrator to brief the prototype.'));
  assert.ok(!(grill + proto).includes('--phase prototyping'));
  assert.ok(grill.includes("The owner's Start tap is what moves the task on"));
  assert.ok(grill.includes('never set it ready yourself'));
  assert.ok(grill.includes('never leave a Next that asks the owner to mark it ready'));
  assert.ok(!proto.includes('--phase ready'));
  // docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md: Codex has no skills, so they're named only as extras.
  assert.ok(grill.includes('Invoke the grilling skill with the Skill tool') && proto.includes('Invoke the prototype skill with the Skill tool'));
  assert.ok(!/Follow the (grilling|prototype) skill/.test(grill + proto));
  // docs/adr/2026-11-05-0930-planners-run-the-skills-from-one-engineered-prompt.md: one round, board questions not chat, rules labelled.
  assert.ok(grill.includes('as one round') && grill.includes('never into the chat') && grill.includes('after the round, finish'));
  assert.ok(proto.includes('never asking in the chat'));
  const ruled = plannerBrief({ ...card, kind: 'grill', repo: '/r/shop', rules: ['Push main after every land'] });
  assert.match(ruled, /Rules from the hub and this board, written for the orchestrator:/);
  assert.ok(ruled.includes('- Push main after every land'));
  assert.ok(builderBrief({ ...card, rules: ['x'] }).includes('Rules from the hub and this board:\n- x'), "a builder's rules aren't relabelled");
});

// docs/adr/2026-11-18-2330-agents-read-the-cards-thread-and-notes-stop-copying-it.md
test("every brief tells its agent to read the card's thread with item thread, and a builder lets a later owner message beat the notes and reads it again in checking", () => {
  const t = 'item thread w/A1';
  const briefs = {
    builder: builderBrief(card), lander: landerBrief(card), rebase: rebaseBrief({ ...card, pr: 3 }), helper: helperBrief({ ...card, agent: 'h', task: 'x', cwd: '/wt/A1' }),
    grill: plannerBrief({ ...card, kind: 'grill', repo: '/r/shop' }), reader: readerBrief({ ...card, repo: '/r/shop', agent: 'r' }),
  };
  for (const [name, brief] of Object.entries(briefs)) assert.ok(brief.includes(t), `the ${name} brief names the thread command`);
  const builder = briefs.builder;
  assert.ok(builder.includes('who: love') && builder.includes("the owner's message wins") && !builder.includes('the notes win'), 'a later owner message beats the notes');
  assert.ok(builder.includes('Ask it only when you are blocked') && builder.includes('builder asks w/A1 --wait') && builder.includes('Found: <what>'), 'the brief asks only when blocked, waits with --wait, and files findings as calls');
  assert.ok(builder.includes('reach you only that way'));
  // docs/adr/2026-12-04-2330-what-only-the-skill-carried-moves-into-its-moments-words.md
  assert.ok(builder.includes('A bug you fix that comes from a broader design problem (how the code reached the broken state, and what else can reach it the same way) is fixed anyway, and is a call "Design: <the problem>, <your recommendation>" for the orchestrator to put to the owner on the task.'), 'a design problem behind a bug is a call');
  assert.ok(briefs.grill.includes('never quotes of the owner'), 'a planner writes findings, never quotes of the thread');
});

// docs/adr/2026-11-05-0130-the-orchestrator-links-a-new-card-when-it-files-it.md
test("a builder's and a planner's brief list the card's related cards with their notes, for context only; a lander's doesn't", () => {
  const links = [
    { relation: 'related', ref: 'ENG-2', title: 'Sort the lane', lane: 'Todo', notes: '/s/waves/w/a2.md', thread: '/s/data/threads/w__A2.jsonl' },
    { relation: 'parent', ref: 'ENG-3', title: 'The lane', lane: 'Done', notes: null, thread: '/s/data/threads/w__A3.jsonl' },
  ];
  for (const brief of [builderBrief({ ...card, links }), plannerBrief({ ...card, kind: 'grill', repo: '/r/shop', links })]) {
    for (const want of ['Related tasks', "don't build their scope", 'ENG-2 "Sort the lane" (related, Todo): notes /s/waves/w/a2.md, thread /s/data/threads/w__A2.jsonl', 'ENG-3 "The lane" (parent, Done): no notes, thread /s/data/threads/w__A3.jsonl']) {
      assert.ok(brief.includes(want), `the brief has ${want}`);
    }
  }
  assert.ok(!builderBrief(card).includes('Related tasks'), 'a task with no links has no Related tasks line');
  assert.ok(!landerBrief({ ...card, links }).includes('Related tasks'));
});

test("briefFacts gives a card's links: Related to set on either card, its Parent and its deps, each with its ref, title, lane and notes path", async () => {
  const home = tempDir('brief-facts-');
  try {
    const site = path.join(home, 'site');
    fs.mkdirSync(path.join(site, 'data'), { recursive: true });
    fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'T', items: 'data/items.json', slug: 't' }));
    fs.writeFileSync(path.join(site, 'data', 'items.json'), JSON.stringify({ title: 'T', items: [
      { id: 'A1', title: 'One', parent: 'P1', deps: ['D1'], related: ['R1'] },
      { id: 'R1', title: 'Rel', plan: 'r1.md' },
      { id: 'R2', title: 'Rel back', lane: 'review', related: ['t/A1'] },
      { id: 'P1', title: 'Par', lane: 'done', closed_at: '2026-11-01T10:00:00Z' },
      { id: 'D1', title: 'Dep', lane: 'progress' },
      { id: 'X1', title: 'Other' },
    ] }));
    const { links } = await briefFacts(site, 't/A1');
    assert.deepEqual(links, [
      { relation: 'parent', ref: 'P1', title: 'Par', lane: 'Done', notes: null, thread: threadFile(site, 't/P1') },
      { relation: 'depends on', ref: 'D1', title: 'Dep', lane: 'In Progress', notes: null, thread: threadFile(site, 't/D1') },
      { relation: 'related', ref: 'R1', title: 'Rel', lane: 'Todo', notes: path.join(site, 'data', 'r1.md'), thread: threadFile(site, 't/R1') },
      { relation: 'related', ref: 'R2', title: 'Rel back', lane: 'In Review', notes: null, thread: threadFile(site, 't/R2') },
    ]);
    assert.equal((await briefFacts(site, 't/A1')).thread, threadFile(site, 't/A1'));
    assert.deepEqual((await briefFacts(site, 't/X1')).links, []);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("the server launches the builder for a pull instead of waking the session, and starts a land once a handed-back card's calls are verified and no question is open", async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'threads'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const origin = path.join(home, 'origin');
  fs.mkdirSync(origin);
  git(origin, 'init', '--quiet', '-b', 'main');
  git(origin, 'config', 'user.name', 'Test');
  git(origin, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(origin, 'a.txt'), 'a\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '--quiet', '-m', 'base');
  const clone = path.join(home, 'clone');
  git(home, 'clone', '--quiet', origin, clone);
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  const boardJSON = (extra = {}) => fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't', ...extra }));
  boardJSON();
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [{ id: 'h4q', topic: 'item:t/H4', question: 'Which?', options: [{ id: 'A', label: 'This' }] }] }));
  fs.writeFileSync(path.join(data, 'h1.md'), '# H1\n');
  const lander = path.join(home, 'lander-wt');
  fs.mkdirSync(lander);
  const verified = { started: '2026-11-04T01:00:00.000Z', done: '2026-11-04T02:00:00.000Z', kind: 'claude', model: 'opus', calls: [{ at: '2026-11-04T01:30:00.000Z', text: 'Kept it small' }], handed_back: '2026-11-04T02:00:00.000Z', verified: { at: '2026-11-04T03:00:00.000Z' }, worktree: { path: lander, branch: 'H3', repo: clone } };
  fs.mkdirSync(path.join(data, 'agents'));
  fs.writeFileSync(path.join(data, 'agents', 'H3.json'), JSON.stringify(verified));
  fs.writeFileSync(path.join(data, 'agents', 'H4.json'), JSON.stringify({ ...verified, worktree: { ...verified.worktree, path: lander, branch: 'H4' } }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [
    { id: 'H1', title: 'feat: pulled first', phase: 'staging', size: 'large', plan: 'h1.md' },
    { id: 'H2', title: 'feat: pulled', phase: 'staging', size: 'large' },
    { id: 'H3', title: 'Verified', lane: 'progress', next: "Verify the builder's judgment calls" },
    { id: 'H4', title: 'Asked', lane: 'progress', next: "Answer the builder's questions" },
  ] }));
  const { runs, launch, startLand } = launcher(t);
  const log = () => eventLog(site);
  const thread = (id) => fs.readFileSync(path.join(data, 'threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse);
  const board = await startBoard(t, { site, launch, startLand });
  const { base } = board;
  await board.settled();
  // The verified card with no open question gets one land; the one whose deferred ask waits on the owner gets none yet.
  assert.deepEqual(runs.map((r) => [r.kind, r.prompt]), [['land', 't/H3']], 'the land starts');

  // A card readied after the start is pulled with no switch to turn on.
  await pullBuild(board, site, 'H1');
  const worktree = path.join(home, '.claude', 'kickflip', 'worktrees', 'shop', 'H1');
  assert.equal(runs.length, 2, 'the pulled builder launches');
  const built = runs[1];
  assert.equal(fs.realpathSync(built.cwd), fs.realpathSync(worktree));
  assert.deepEqual([built.kind, built.resume], ['claude', undefined]);
  assert.ok(built.prompt.includes(path.join(data, 'h1.md')) && built.prompt.includes('builder_start {"key":"t/H1","kind":"build"}'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'agents', 'H1.json'), 'utf8')).dispatched, 'hub');
  const launchLog = JSON.parse(fs.readFileSync(path.join(data, 'agents', 'H1.json'), 'utf8')).session.log;
  assert.match(launchLog, /^builder-H1-.*\.log$/);
  assert.ok(!thread('H1').some((m) => /launched on/.test(m.text)), 'no launch message');
  const logs = path.join(home, '.claude', 'kickflip', 'logs');
  fs.writeFileSync(path.join(logs, launchLog), 'x'.repeat(300_000) + '\nlast line\n');
  const tail = await fetch(`${base}/api/log?file=${launchLog}`).then((r) => r.json());
  assert.equal(tail.truncated, true);
  assert.ok(tail.text.endsWith('last line\n') && tail.text.length < 262_144);
  for (const bad of ['../../site/board.json', '..%2F..%2Fsite%2Fboard.json', 'a/b.log', '.hidden.log', 'notes.txt', '']) assert.equal((await fetch(`${base}/api/log?file=${bad}`)).status, 400, bad);
  assert.equal((await fetch(`${base}/api/log?file=missing.log`)).status, 404);
  // docs/adr/2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md: its run's reader reads the same log by card and start.
  const { started } = JSON.parse(fs.readFileSync(path.join(data, 'agents', 'H1.json'), 'utf8'));
  fs.appendFileSync(path.join(logs, launchLog), `${JSON.stringify({ type: 'assistant', timestamp: started, parent_tool_use_id: null, message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } })}\n`);
  const { told, ...ran } = await fetch(`${base}/api/run?key=t/H1&run=${encodeURIComponent(started)}`).then((r) => r.json());
  assert.deepEqual(told.map((e) => [e.from, e.text]), [['brief', built.prompt]]);
  assert.deepEqual({ ...ran, activity: ran.activity.map(({ id, ...step }) => step) }, { notes: null, activity: [{ at: started, tool: 'Bash', arg: 'npm test' }], more: false, activityGone: false, subagents: [] });
  assert.deepEqual(await fetch(`${base}/api/run?key=t/H1&run=${encodeURIComponent(started)}&before=0:0:0`).then((r) => r.json()), { activity: [], more: false });
  for (const [query, status] of [['key=t/H1', 400],[`key=t/H1&run=2020-01-01T00:00:00.000Z`, 404], [`key=nope/H1&run=${encodeURIComponent(started)}`, 404]]) assert.equal((await fetch(`${base}/api/run?${query}`)).status, status, query);
  assert.match(await fetch(`${base}/log.html`).then((r) => r.text()), /api\/log\?file=/);

  await pullBuild(board, site, 'H2');
  assert.equal(runs.length, 3);
  assert.match(runs[2].prompt, /builder_start \{"key":"t\/H2","kind":"build"/, 'the next pulled builder launches');
  // The pull's line comes after the card's move, in one start: the card is In Progress before its builder checks in.
  const pulledCard = JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items.find((i) => i.id === 'H2');
  assert.equal(pulledCard.lane, 'progress');
  const pullLines = thread('H2').filter((m) => m.line === 'pulled');
  assert.equal(pullLines.length, 1);
  assert.equal(thread('H2').filter((m) => /Moved to In Progress/.test(m.text)).length, 1, 'no second move line');
  assert.ok(pullLines[0].ts >= pulledCard.lane_at, "the pull's line is not before the move");
  assert.deepEqual(log().filter((e) => e.kind === 'card-pull'), []);

  // The owner's answer to H4's question lets its land go, once.
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [{ id: 'h4q', topic: 'item:t/H4', question: 'Which?', options: [{ id: 'A', label: 'This' }], resolved: true, resolved_at: '2026-11-04T04:00:00.000Z' }] }));
  await wrote(board, path.join(data, 'owner.json'));
  assert.equal(runs.length, 4);
  assert.deepEqual([runs[3].kind, runs[3].prompt], ['land', 't/H4'], "H4's land starts");
  boardJSON({ title: 'Shop again' });
  await wrote(board, path.join(site, 'board.json'));
  assert.equal(runs.length, 4, 'each verification gets one land');
});

// docs/adr/2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md
test("the server starts a rebase run on each card whose open PR conflicts, in its worktree or one made from the PR's branch, once per conflict", async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'threads'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const origin = path.join(home, 'origin');
  fs.mkdirSync(origin);
  git(origin, 'init', '--quiet', '-b', 'main');
  git(origin, 'config', 'user.name', 'Test');
  git(origin, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(origin, 'a.txt'), 'a\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '--quiet', '-m', 'base');
  git(origin, 'checkout', '--quiet', '-b', 'by-hand');
  fs.writeFileSync(path.join(origin, 'b.txt'), 'by hand\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '--quiet', '-m', 'R2 by hand');
  git(origin, 'checkout', '--quiet', 'main');
  const clone = path.join(home, 'clone');
  git(home, 'clone', '--quiet', origin, clone);
  const built = path.join(home, 'wt-R1');
  git(clone, 'worktree', 'add', '--quiet', '-b', 'R1', built, 'origin/main');
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  const boardJSON = (extra = {}) => fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't', ...extra }));
  boardJSON();
  fs.mkdirSync(path.join(data, 'agents'));
  fs.writeFileSync(path.join(data, 'agents', 'R1.json'), JSON.stringify({ label: 'Builder', kind: 'claude', model: 'opus', started: '2026-11-05T01:00:00.000Z', done: '2026-11-05T02:00:00.000Z', worktree: { path: built, branch: 'R1', repo: clone } }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [
    { id: 'R1', title: 'feat: built here', prs: [{ number: 5 }] },
    { id: 'R2', title: 'feat: linked by hand', prs: [{ number: 6 }] },
    { id: 'R3', title: 'Clean', prs: [{ number: 7 }] },
  ] }));
  // The hub's check of each PR, which the board reads (server.mjs prViewOf).
  const view = (n, over) => ({ state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', checks: { total: 0, fail: 0, pending: 0, state: 'none' }, reviews: {}, headRefName: n === 6 ? 'by-hand' : `R${n - 4}`, ...over });
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'github-state.json'), JSON.stringify({ prs: {
    'owner/project#5': view(5, { isDraft: true, mergeable: 'CONFLICTING', headRefOid: 'a'.repeat(40) }),
    'owner/project#6': view(6, { mergeable: 'CONFLICTING', headRefOid: 'b'.repeat(40) }),
    'owner/project#7': view(7, { headRefOid: 'c'.repeat(40) }),
  } }));
  const { runs, launch, gone } = launcher(t);
  const read = (file) => JSON.parse(fs.readFileSync(path.join(data, file), 'utf8'));
  // docs/adr/2026-12-02-1510-a-launch-takes-its-cause-under-the-claim-it-won.md: R2's last run still lives.
  const claim = path.join(data, 'launches', encodeURIComponent('t/R2~main'));
  fs.mkdirSync(path.dirname(claim));
  fs.writeFileSync(claim, JSON.stringify({ owner: process.pid, pid: process.pid }));
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.deepEqual([runs.length, fs.existsSync(path.join(data, 'agents', 'R2.json')), read('rebases.json')['t/R2']], [1, false, undefined], 'a refused start leaves its conflict due');
  fs.rmSync(claim);
  board.minute();
  await board.settled();
  assert.equal(runs.length, 2, 'both rebase runs launch');
  const byCard = Object.fromEntries(runs.map((r) => [/builder_start \{"key":"t\/(R\d)/.exec(r.prompt)[1], r]));
  assert.deepEqual(Object.keys(byCard).sort(), ['R1', 'R2'], 'the clean PR gets none');
  assert.equal(byCard.R1.cwd, built);
  assert.ok(byCard.R1.prompt.includes('builder_start {"key":"t/R1","kind":"build","label":"Rebase"') && byCard.R1.prompt.includes('PR #5'));
  const made = path.join(home, '.claude', 'kickflip', 'worktrees', 'shop', 'R2');
  assert.equal(fs.realpathSync(byCard.R2.cwd), fs.realpathSync(made));
  assert.equal(git(made, 'rev-parse', 'HEAD'), git(origin, 'rev-parse', 'by-hand'), "the hand-linked PR's worktree is made from its branch");
  assert.deepEqual([read('agents/R1.json').label, read('agents/R1.json').dispatched, read('agents/R1.json').done], ['Rebase', 'hub', undefined]);
  const said = fs.readFileSync(path.join(data, 'threads', 't__R1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.kind !== 'audit').map((l) => l.text);
  assert.deepEqual(said, ['Moved to In Progress: a build started', 'Moved to In Review: Review draft PR #5'], 'its move alone marks where the run began');
  const items = read('items.json').items;
  assert.deepEqual(items.map((i) => i.rebase_run?.conflict ?? null), [`${'a'.repeat(40)}@main`, `${'b'.repeat(40)}@main`, null]);
  assert.deepEqual(Object.fromEntries(Object.entries(read('rebases.json')).map(([k, v]) => [k, v.conflict])), { 't/R1': `${'a'.repeat(40)}@main`, 't/R2': `${'b'.repeat(40)}@main` });
  const { items: cards } = await fetch(`${board.base}/api/board`).then((r) => r.json());
  assert.deepEqual(['t/R1', 't/R2'].map((k) => cards.find((c) => c.key === k).lane), ['review', 'review'], 'the run leaves the task in In Review');

  boardJSON({ title: 'Shop again' });
  await wrote(board, path.join(site, 'board.json'));
  assert.equal(runs.length, 2, 'each conflict gets one run');

  // docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md: a run that exits with its record open is
  // relaunched once, then is a fault.
  await gone(byCard.R1.pid);
  await wrote(board);
  assert.equal(runs.length, 3, 'the dead run is relaunched');
  assert.ok(runs[2].prompt.includes('builder_start {"key":"t/R1","kind":"build","label":"Rebase"'), 'as the rebase run');
  assert.equal(read('rebases.json')['t/R1'].relaunched, 1);
  await gone(runs[2].pid);
  await wrote(board);
  await wrote(board);
  assert.equal(runs.length, 3, 'not relaunched twice');
  assert.equal(read('rebases.json')['t/R1'].handedBack, true);
  const lines = fs.readFileSync(threadFile(site, 't/R1'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.line === 'exited-twice');
  assert.deepEqual(lines.map((m) => m.text), ['Its rebase run exited twice unfinished; it waits on the orchestrator'], 'one fault line');
  const { items: after } = await fetch(`${board.base}/api/board`).then((r) => r.json());
  assert.equal(after.find((c) => c.key === 't/R1').waits[0]?.kind, 'stale', 'its card waits on the orchestrator');
});

// A board at <home>/site on GitHub's owner/project holding items, with F1's closed build's worktree, wt-F1. view(n, over)
// is GitHub's state of a PR #n, ready and green but for over, and writePRs(views) keeps them as the hub reads them,
// {<n>: view}.
function builtBoard(items) {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'threads'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const origin = path.join(home, 'origin');
  fs.mkdirSync(origin);
  git(origin, 'init', '--quiet', '-b', 'main');
  git(origin, 'config', 'user.name', 'Test');
  git(origin, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(origin, 'a.txt'), 'a\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '--quiet', '-m', 'base');
  const clone = path.join(home, 'clone');
  git(home, 'clone', '--quiet', origin, clone);
  const built = path.join(home, 'wt-F1');
  git(clone, 'worktree', 'add', '--quiet', '-b', 'F1', built, 'origin/main');
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  fs.mkdirSync(path.join(data, 'agents'));
  fs.writeFileSync(path.join(data, 'agents', 'F1.json'), JSON.stringify({ label: 'Builder', kind: 'claude', model: 'opus', started: '2026-11-05T01:00:00.000Z', done: '2026-11-05T02:00:00.000Z', worktree: { path: built, branch: 'F1', repo: clone } }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items }));
  const view = (n, over) => ({ state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', checks: { total: 1, fail: 0, pending: 0, state: 'pass' }, failing: [], reviews: {}, headRefName: `F${n - 4}`, headRefOid: String(n).repeat(40), ...over });
  const writePRs = (views) => fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'github-state.json'), JSON.stringify({ prs: Object.fromEntries(Object.entries(views).map(([n, v]) => [`owner/project#${n}`, v])) }));
  const read = (file) => JSON.parse(fs.readFileSync(path.join(data, file), 'utf8'));
  return { site, data, built, view, writePRs, read };
}

const RED = { checks: { total: 1, fail: 1, pending: 0, state: 'fail' }, failing: ['unit', 'lint'] };

// docs/adr/2026-11-19-1500-red-ci-on-a-cards-pr-launches-its-builder.md
test("the server launches a card's builder on the PR's branch when its ready PR's CI goes red, naming the failing check, once per red head", async (t) => {
  const { site, data, built, view, writePRs, read } = builtBoard([
    { id: 'F1', title: 'feat: red', prs: [{ number: 5 }] },
    { id: 'F2', title: 'feat: green', prs: [{ number: 6 }] },
    { id: 'F3', title: 'feat: red draft, blocked', prs: [{ number: 7 }], held: true },
  ]);
  const write = (over) => writePRs({ 5: view(5, { ...RED, baseTip: 'base1', ...over }), 6: view(6), 7: view(7, { ...RED, isDraft: true, failing: ['unit'] }) });
  write();
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.equal(runs.length, 1, "only the red PR's card gets a fix run: not the green one, nor a blocked one");
  assert.equal(runs[0].cwd, built);
  for (const want of ['builder_start {"key":"t/F1","kind":"build","label":"Fix CI"}', 'PR #5 is open and failing the checks lint, unit']) assert.ok(runs[0].prompt.includes(want), `the fix brief has ${want}`);
  const record = read('agents/F1.json');
  assert.deepEqual([record.label, record.dispatched, record.done], ['Fix CI', 'hub', undefined]);
  assert.deepEqual(read('fixes.json'), { 't/F1': { ['5'.repeat(40)]: `${'5'.repeat(40)}:lint,unit` } });
  assert.deepEqual(read('items.json').items[0].fix_run.failing, ['lint', 'unit']);
  const thread = fs.readFileSync(threadFile(site, 't/F1'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(thread.some((m) => m.line === 'fix-run-started'), 'its thread says the fix run started');
  const { items: cards } = await fetch(`${board.base}/api/board`).then((r) => r.json());
  assert.equal(cards.find((c) => c.key === 't/F1').lane, 'progress', 'the fix builder takes it to In Progress');

  await wrote(board);
  assert.equal(runs.length, 1, 'each red head gets one run');

  // docs/adr/2026-12-22-0025-a-fix-run-that-pushed-nothing-holds-the-next-until-the-base-moves.md
  assert.deepEqual(read('items.json').items[0].ci_ran, { ['5'.repeat(40)]: 'base1' });
  process.kill(runs[0].pid, 'SIGKILL');
  fs.writeFileSync(path.join(data, 'agents', 'F1.json'), JSON.stringify({ ...read('agents/F1.json'), done: new Date().toISOString() }));
  write({ failing: ['unit', 'lint', 'e2e'] });
  await wrote(board);
  assert.equal(runs.length, 1, 'a run that pushed nothing holds the next, though another check fails');
  write({ failing: ['unit', 'lint', 'e2e'], baseTip: 'base2' });
  await wrote(board);
  assert.equal(runs.length, 2, "the PR's base moved");
  assert.deepEqual(read('items.json').items[0].ci_ran, { ['5'.repeat(40)]: 'base2' });
});

// [A run on any other PR of a task works in a worktree of its own](../docs/adr/2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md)
test("a task's second red PR gets its fix run once the first one's run pushed nothing, and the two never run at once", async (t) => {
  const { site, data, built, view, writePRs, read } = builtBoard([{ id: 'F1', title: 'feat: two red', prs: [{ number: 5 }, { number: 6 }] }]);
  const git = (...args) => execFileSync('git', ['-C', built, ...args], { encoding: 'utf8' }).trim();
  git('push', '--quiet', 'origin', 'HEAD:refs/heads/F2');
  const red = { ...RED, baseRefName: 'main', baseTip: 'base1' };
  writePRs({ 5: view(5, red), 6: view(6, { ...red, failing: ['e2e'] }) });
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.deepEqual([runs.length, runs[0].cwd], [1, built], "the first one's");
  await wrote(board);
  assert.equal(runs.length, 1, 'the second waits while it runs');

  process.kill(runs[0].pid, 'SIGKILL');
  fs.writeFileSync(path.join(data, 'agents', 'F1.json'), JSON.stringify({ ...read('agents/F1.json'), done: new Date().toISOString() }));
  await wrote(board);
  assert.equal(runs.length, 2);
  assert.notEqual(runs[1].cwd, built);
  assert.equal(execFileSync('git', ['-C', runs[1].cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim(), 'F2');
  assert.match(runs[1].prompt, /PR owner\/project#6 is open and failing the check e2e/);
  const [item] = read('items.json').items;
  assert.deepEqual([item.worktree.path, Object.keys(item.ci_ran)], [built, ['5'.repeat(40), '6'.repeat(40)]]);
});

// [A fix run works in the red PR's repo](../docs/adr/2026-12-30-2203-a-fix-run-works-in-the-red-prs-repo.md)
test("a task due a rebase run and a fix run at once gets the rebase run alone, and the fix run waits", async (t) => {
  const { site, view, writePRs, read } = builtBoard([{ id: 'F1', title: 'feat: red and conflicting', prs: [{ number: 5 }] }]);
  writePRs({ 5: view(5, { ...RED, mergeable: 'CONFLICTING' }) });
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.deepEqual([runs.length, read('agents/F1.json').label, read('items.json').items[0].fix_run], [1, 'Rebase', undefined]);
});

// docs/adr/2026-11-04-2230-a-lander-the-pause-stopped-starts-again.md
test('a lander whose process is gone while its builder record is open (the usage pause ended it) is launched again, and board.mjs lander does the same by hand', async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const clone = path.join(home, 'clone');
  fs.mkdirSync(clone);
  git(clone, 'init', '--quiet', '-b', 'main');
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(worktree);
  const recordFile = path.join(data, 'agents', 'H3.json');
  const handedBack = { started: '2026-11-04T01:00:00.000Z', done: '2026-11-04T02:00:00.000Z', kind: 'claude', model: 'opus', calls: [{ at: '2026-11-04T01:30:00.000Z', text: 'Kept it small' }], handed_back: '2026-11-04T02:00:00.000Z', verified: { at: '2026-11-04T03:00:00.000Z' }, worktree: { path: worktree, branch: 'H3', repo: clone } };
  fs.writeFileSync(recordFile, JSON.stringify(handedBack));
  const waveFile = path.join(data, 'items.json');
  // A land the build's own builder could not be resumed for: an agent takes it.
  fs.writeFileSync(waveFile, JSON.stringify({ items: [{ id: 'H3', title: 'Verified', lane: 'progress', next: "Verify the builder's judgment calls", land: { state: 'verified', since: '2026-11-04T03:00:00.000Z', refused: 'tests failed in a.test.mjs' } }] }));
  const { runs, launch, gone } = launcher(t);
  const record = () => JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  // Handed back: the record closed marked handed_back, with no build open since.
  const handedBackAgain = () => typeof record().done === 'string' && typeof record().handed_back === 'string' && record().started !== handedBack.started;
  let board = await startBoard(t, { site, launch });
  await board.settled();
  assert.equal(runs.length, 1, 'the lander launches');
  // The lander started (its builder start reopens the record) and then its process went with the pause.
  const landers = () => JSON.parse(fs.readFileSync(path.join(data, 'landers.json'), 'utf8'));
  assert.equal(landers()['t/H3'].pid, runs[0].pid, 'the lander is tracked');
  await gone(runs[0].pid);
  const building = () => {
    const { done: _, handed_back: __, ...open } = handedBack;
    fs.writeFileSync(recordFile, JSON.stringify({ ...open, label: 'Lander', started: new Date().toISOString() }));
    const w = JSON.parse(fs.readFileSync(waveFile, 'utf8')); w.items[0].next = 'Landing'; fs.writeFileSync(waveFile, JSON.stringify(w));
  };
  building();
  await wrote(board, recordFile, waveFile);
  assert.equal(runs.length, 2, 'the stopped lander launches again');
  assert.ok(handedBackAgain(), JSON.stringify(record()));
  // The one command does the same by hand, with the server stopped so its own pass cannot relaunch first.
  await board.close();
  building();
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');
  fs.mkdirSync(path.join(home, '.claude', 'kickflip', 'sites'), { recursive: true });
  fs.symlinkSync(site, path.join(home, '.claude', 'kickflip', 'sites', 'shop'));
  const { stdout: out } = await promisify(execFile)(process.execPath, [cli, '--site', 'shop', 'lander', 't/H3'], { env: { ...process.env, HOME: home } });
  assert.match(out, /is handed back again/);
  assert.ok(handedBackAgain(), JSON.stringify(record()));
  assert.equal(landers()['t/H3'], undefined);
  board = await startBoard(t, { site, launch });
  await board.settled();
  assert.equal(runs.length, 3, 'the restarted server launches the lander again');
});

// docs/adr/2026-11-25-0030-a-live-lander-session-is-never-handed-back.md
// A verified card on a site: one handed-back record, its worktree, and the server's launcher. refused is its last land's
// refusal, which an agent takes up.
function verifiedCard(t, { refused } = {}) {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const clone = path.join(home, 'clone');
  fs.mkdirSync(clone);
  git(clone, 'init', '--quiet', '-b', 'main');
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(worktree);
  const recordFile = path.join(data, 'agents', 'H3.json');
  const handedBack = { started: '2026-11-04T01:00:00.000Z', done: '2026-11-04T02:00:00.000Z', kind: 'claude', model: 'opus', handed_back: '2026-11-04T02:00:00.000Z', verified: { at: '2026-11-04T03:00:00.000Z' }, worktree: { path: worktree, branch: 'H3', repo: clone } };
  fs.writeFileSync(recordFile, JSON.stringify(handedBack));
  const waveFile = path.join(data, 'items.json');
  fs.writeFileSync(waveFile, JSON.stringify({ items: [{ id: 'H3', title: 'Verified', lane: 'progress', next: "Verify the builder's judgment calls", land: { state: 'verified', since: '2026-11-04T03:00:00.000Z', refused } }] }));
  return { home, site, data, recordFile, waveFile, handedBack, ...launcher(t) };
}

test("a lander whose launched process is gone while its record's session lives is not handed back", async (t) => {
  const { site, data, recordFile, waveFile, handedBack, runs, launch, gone } = verifiedCard(t, { refused: 'tests failed in a.test.mjs' });
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.equal(runs.length, 1, 'the lander launches');
  await gone(runs[0].pid);
  // The lander's record is open, its session a live process (a lander resumed beside the launched one).
  const { done: _, handed_back: __, ...open } = handedBack;
  fs.writeFileSync(recordFile, JSON.stringify({ ...open, label: 'Lander', started: new Date().toISOString(), session: { pid: process.pid, at: new Date().toISOString() } }));
  const w = JSON.parse(fs.readFileSync(waveFile, 'utf8')); w.items[0].next = 'Landing'; fs.writeFileSync(waveFile, JSON.stringify(w));
  await wrote(board, recordFile, waveFile);
  const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  assert.deepEqual([record.done, record.handed_back], [undefined, undefined], 'its record stays open');
  assert.equal(runs.length, 1, 'no second lander launches');
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'landers.json'), 'utf8'))['t/H3'].pid, runs[0].pid, 'its entry is kept');
});

test('a verified card whose land is running starts no second land', async (t) => {
  const { home, site, runs, launch, startLand } = verifiedCard(t);
  const { cardName } = await import('./cards.mjs');
  const landing = path.join(home, '.claude', 'kickflip', 'landing');
  fs.mkdirSync(landing, { recursive: true });
  fs.writeFileSync(path.join(landing, encodeURIComponent(await cardName(site, 't/H3'))), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  const board = await startBoard(t, { site, launch, startLand });
  await board.settled();
  assert.equal(runs.length, 0, 'the land of its verification runs once');
});

// docs/adr/2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md
test('a lander that exited without landing on a checked card is relaunched once the host eases, and exiting again is a fault', async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  const clone = path.join(home, 'clone');
  fs.mkdirSync(clone);
  execFileSync('git', ['-C', clone, 'init', '--quiet', '-b', 'main']);
  const kickflip = path.join(home, '.claude', 'kickflip');
  fs.mkdirSync(kickflip, { recursive: true });
  fs.writeFileSync(path.join(kickflip, 'manifest.json'), JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(worktree);
  const verified = '2026-11-14T03:54:50.052Z';
  // Verified and handed back; its lander was launched and has gone (builder start refused it on a busy host).
  fs.writeFileSync(path.join(data, 'agents', 'H4.json'), JSON.stringify({ started: '2026-11-13T20:00:00.000Z', done: '2026-11-13T21:00:00.000Z', kind: 'claude', model: 'opus', calls: [{ at: '2026-11-13T20:30:00.000Z', text: 'Kept it small' }], handed_back: '2026-11-13T21:00:00.000Z', verified: { at: verified }, worktree: { path: worktree, branch: 'H4', repo: clone } }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'H4', title: 'fix: verified', lane: 'progress', land: { state: 'verified', since: verified, refused: 'tests failed in a.test.mjs' } }] }));
  const landersFile = path.join(data, 'landers.json');
  fs.writeFileSync(landersFile, JSON.stringify({ 't/H4': { verified, session: true, pid: 2 ** 22 + 12345 } }));
  const busy = path.join(kickflip, 'machine-state.json');
  fs.writeFileSync(busy, JSON.stringify({ state: 'busy', reason: 'load high' }));
  const landers = () => JSON.parse(fs.readFileSync(landersFile, 'utf8'));
  const card = async () => (await fetch(`${board.base}/api/board`).then((r) => r.json())).items.find((c) => c.key === 't/H4');
  const { runs, launch, gone } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.equal(runs.length, 0, 'none launches while the host is busy');
  assert.deepEqual(landers()['t/H4'], { verified, session: true, pid: 2 ** 22 + 12345 },'and the card stays due');
  assert.equal((await card()).landLine.words, 'Merge paused: host busy');
  const holdLines = () => fs.readFileSync(threadFile(site, 't/H4'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => ['held', 'held-ended'].includes(m.line)).map((m) => [m.line, m.text]);
  board.minute();
  await board.settled();
  assert.deepEqual(holdLines(), [['held', 'Merge paused: host busy']], 'a hold writes one line when it starts, not one per pass');
  fs.writeFileSync(busy, JSON.stringify({ state: 'normal', reason: null }));
  await wrote(board);
  assert.equal(runs.length, 1, 'the host eased: a lander launches');
  assert.deepEqual(holdLines(), [['held', 'Merge paused: host busy'], ['held-ended', 'Resumed']], 'and one line when it ends');
  assert.match(runs[0].prompt, /You are the headless lander/, 'a fresh lander, not the builder resumed again');
  assert.deepEqual([landers()['t/H4'].pid, landers()['t/H4'].relaunched], [runs[0].pid, 1]);
  assert.equal((await card()).land.hold.step, 'running');
  await gone(runs[0].pid);
  await wrote(board);
  await wrote(board);
  assert.equal(runs.length, 1, 'the relaunched lander exited too: no third launch');
  const faults = fs.readFileSync(threadFile(site, 't/H4'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.line === 'exited-twice');
  assert.deepEqual(faults.map((m) => m.text), ['Its merge run exited twice unfinished; it waits on the orchestrator']);
  const faulted = await card();
  assert.deepEqual([faulted.land.state, faulted.landLine.words, faulted.waits[0].kind], ['failed', 'Not merged: its merge stopped twice before it finished', 'stale']);
});

// [A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
test("a bumped card's lander waits for a busy host like the one beside it, and launches first once it eases", async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  const clone = path.join(home, 'clone');
  fs.mkdirSync(clone);
  execFileSync('git', ['-C', clone, 'init', '--quiet', '-b', 'main']);
  const kickflip = path.join(home, '.claude', 'kickflip');
  fs.mkdirSync(kickflip, { recursive: true });
  fs.writeFileSync(path.join(kickflip, 'manifest.json'), JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  const verified = '2026-11-14T03:54:50.052Z';
  for (const id of ['H5', 'H6']) {
    const worktree = path.join(home, `wt-${id}`);
    fs.mkdirSync(worktree);
    fs.writeFileSync(path.join(data, 'agents', `${id}.json`), JSON.stringify({ started: '2026-11-13T20:00:00.000Z', done: '2026-11-13T21:00:00.000Z', kind: 'claude', model: 'opus', calls: [{ at: '2026-11-13T20:30:00.000Z', text: 'Kept it small' }], handed_back: '2026-11-13T21:00:00.000Z', verified: { at: verified }, worktree: { path: worktree, branch: id, repo: clone } }));
  }
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: ['H5', 'H6'].map((id) => ({ id, title: 'fix: bumped or not', lane: 'progress', land: { state: 'verified', since: verified, refused: 'tests failed in a.test.mjs' } })) }));
  fs.writeFileSync(path.join(data, 'events.jsonl'), `${JSON.stringify({ id: 'cb1', ts: '2026-11-14T04:00:00.000Z', kind: 'card-bump', data: { key: 't/H6' } })}\n`);
  fs.writeFileSync(path.join(kickflip, 'machine-state.json'), JSON.stringify({ state: 'busy', reason: 'load high' }));
  const card = async (key) => (await fetch(`${board.base}/api/board`).then((r) => r.json())).items.find((c) => c.key === key);
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.equal(runs.length, 0);
  for (const key of ['t/H5', 't/H6']) assert.equal((await card(key)).landLine.words, 'Merge paused: host busy');
  fs.writeFileSync(path.join(kickflip, 'machine-state.json'), JSON.stringify({ state: 'normal', reason: null }));
  await wrote(board);
  assert.deepEqual(runs.map((r) => r.cwd), ['H6', 'H5'].map((id) => path.join(home, `wt-${id}`)));
  assert.equal((await card('t/H6')).land.hold.step, 'running');
});

// A handed-back build with no calls has nothing to land until builder verified marks it; a gone worktree reads so on
// the card and starts nothing, and once it is back the next pass starts the land.
test('builder verified on a no-call handed-back build lets the next pass start its land, which a gone worktree skips', async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  const clone = path.join(home, 'clone');
  fs.mkdirSync(clone);
  execFileSync('git', ['-C', clone, 'init', '--quiet', '-b', 'main']);
  const kickflip = path.join(home, '.claude', 'kickflip');
  fs.mkdirSync(kickflip, { recursive: true });
  fs.writeFileSync(path.join(kickflip, 'manifest.json'), JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  const worktree = path.join(home, 'wt');
  const recordFile = path.join(data, 'agents', 'H5.json');
  fs.writeFileSync(recordFile, JSON.stringify({ started: '2026-11-13T20:00:00.000Z', done: '2026-11-13T21:00:00.000Z', kind: 'claude', model: 'opus', handed_back: '2026-11-13T21:00:00.000Z', worktree: { path: worktree, branch: 'H5', repo: clone } }));
  const waveFile = path.join(data, 'items.json');
  fs.writeFileSync(waveFile, JSON.stringify({ items: [{ id: 'H5', title: 'fix: verified', lane: 'progress' }] }));
  const card = async () => (await fetch(`${board.base}/api/board`).then((r) => r.json())).items.find((c) => c.key === 't/H5');
  const { runs, launch, startLand } = launcher(t);
  const board = await startBoard(t, { site, launch, startLand });
  await board.settled();
  assert.deepEqual([runs.length, (await card()).land], [0, null], 'unverified: nothing to land');
  await verifyCalls(site, 't/H5', {});
  await wrote(board, recordFile);
  assert.equal(runs.length, 0, 'its worktree is gone: no land');
  const gone = await card();
  assert.deepEqual([gone.land.hold.step, gone.landLine.words, gone.waits[0].kind], ['worktree-gone', "Can't merge: its worktree is gone", 'stale']);
  fs.mkdirSync(worktree);
  await wrote(board, recordFile);
  assert.deepEqual(runs.map((r) => r.kind), ['land'], 'the next pass starts its land');
  assert.equal((await card()).land.hold.step, 'running');
});

// docs/adr/2026-11-04-1010-a-dead-headless-builder-is-relaunched-once.md
test('a headless builder whose process exited with its record open is relaunched once, then handed back; one held by the pause launches when asked; a closed record drops', async () => {
  const launched = [];
  const handed = [];
  const launch = async ({ key, model }) => { launched.push(key); return { pid: 900 + launched.length }; };
  const handBack = async (card) => { handed.push(card); };
  const look = async (_key, { pid }) => ({ alive: pid === 1, limited: null });
  const open = new Set(['w/A', 'w/B', 'w/C', 'w/D']);
  const tracked = {
    'w/A': { model: 'opus', pid: 1, relaunched: false },
    'w/B': { model: 'sonnet', pid: 2, relaunched: false },
    'w/C': { model: 'opus', pid: 3, relaunched: true },
    'w/D': { model: 'opus', pid: null, relaunched: false },
    'w/E': { model: 'opus', pid: 4, relaunched: false },
  };
  const next = await reviveBuilders(tracked, open, { launch, handBack, look });
  assert.deepEqual(launched, ['w/B', 'w/D']);
  assert.deepEqual(handed, [{ key: 'w/C', model: 'opus' }]);
  assert.deepEqual(next, {
    'w/A': tracked['w/A'],
    'w/B': { model: 'sonnet', pid: 901, relaunched: true },
    'w/C': { ...tracked['w/C'], handedBack: true },
    'w/D': { model: 'opus', pid: 902, relaunched: false },
  });
  // A handed-back build stays tracked, so its card reads stopped, and is handed back only once.
  const again = await reviveBuilders({ 'w/C': next['w/C'] }, open, { launch, handBack, look });
  assert.deepEqual([again, handed.length, launched.length], [{ 'w/C': next['w/C'] }, 1, 2]);
});

// docs/adr/2026-11-05-0128-one-adapter-launches-claude-or-codex.md
test("a tracked builder whose kind its usage holds waits, launched or not, while the other kind's builders revive", async () => {
  const launched = [];
  const launch = async ({ key }) => { launched.push(key); return { pid: 900 + launched.length }; };
  const tracked = {
    'w/A': { kind: 'codex', pid: null, relaunched: false },
    'w/B': { kind: 'codex', pid: 2, relaunched: false },
    'w/C': { kind: 'claude', model: 'opus', pid: null, relaunched: false },
  };
  const next = await reviveBuilders(tracked, new Set(Object.keys(tracked)), { launch, handBack: async () => assert.fail('nothing is handed back'), look: async () => ({ alive: false, limited: null }), held: (kind) => kind === 'codex' });
  assert.deepEqual(launched, ['w/C']);
  assert.deepEqual(next, { 'w/A': tracked['w/A'], 'w/B': tracked['w/B'], 'w/C': { kind: 'claude', model: 'opus', pid: 901, relaunched: false } });
});

// docs/adr/2026-11-19-0242-a-bump-goes-first-in-every-queue.md
test('a hold keeps every tracked builder, and once it lifts they launch bumped first, in the tracked order', async () => {
  const launched = [];
  const launch = async ({ key }) => { launched.push(key); return { pid: 900 + launched.length }; };
  const tracked = Object.fromEntries(['w/A', 'w/B', 'w/C', 'w/D'].map((k) => [k, { kind: 'claude', model: 'opus', pid: null, relaunched: false }]));
  const opts = { launch, handBack: async () => assert.fail('nothing is handed back'), look: async () => ({ alive: false, limited: null }), first: firstIn([{ key: 'w/C', bumpedAt: 'x' }, { key: 'w/D', bumpedAt: 'x' }]) };
  assert.deepEqual(await reviveBuilders(tracked, new Set(Object.keys(tracked)), { ...opts, held: () => true }), tracked);
  assert.deepEqual(launched, []);
  await reviveBuilders(tracked, new Set(Object.keys(tracked)), opts);
  assert.deepEqual(launched, ['w/C', 'w/D', 'w/A', 'w/B']);
});

// docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md,
// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
test('a builder that exited on the usage limit keeps its one relaunch: it pauses, and a paused build is never relaunched', async () => {
  const reset = '2026-11-06T12:10:00.000Z';
  const launched = [];
  const limits = [];
  const launch = async ({ key }) => { launched.push(key); return { pid: 900 + launched.length, log: `/logs/${key}-2` }; };
  const tracked = {
    'w/A': { kind: 'claude', model: 'opus', pid: 1, relaunched: false, log: '/logs/A' },
    'w/B': { kind: 'claude', model: 'opus', pid: 2, relaunched: true, log: '/logs/B' },
    'w/C': { kind: 'claude', model: 'opus', pid: 3, relaunched: false, log: '/logs/C' },
  };
  const look = async (_key, entry) => ({ alive: false, limited: entry.log === '/logs/C' ? null : reset });
  const opts = { launch, handBack: async () => assert.fail('nothing is handed back'), look, atLimit: async (card, at) => limits.push([card.key, at]) };
  const held = await reviveBuilders(tracked, new Set(Object.keys(tracked)), { ...opts, held: () => true });
  assert.deepEqual(launched, []);
  assert.deepEqual(limits, [['w/A', reset], ['w/B', reset]]);
  assert.deepEqual(held, { 'w/A': { ...tracked['w/A'], pid: null }, 'w/B': { ...tracked['w/B'], pid: null }, 'w/C': tracked['w/C'] });
  const later = await reviveBuilders(held, new Set(Object.keys(held)), { ...opts, paused: new Set(['w/A', 'w/B']) });
  assert.deepEqual(launched, ['w/C'], 'the paused ones wait for the board to resume them');
  assert.deepEqual([later['w/A'], later['w/B']], [held['w/A'], held['w/B']]);
});

// docs/adr/2026-11-04-1010-a-dead-headless-builder-is-relaunched-once.md
test("the server's minute check relaunches a tracked headless builder whose process died with its record open", async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(data, 'threads'));
  const wt = path.join(home, 'wt');
  fs.mkdirSync(wt);
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: wt } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'R1', title: 'Revive me', lane: 'progress' }] }));
  fs.writeFileSync(path.join(data, 'agents', 'R1.json'), JSON.stringify({ started: '2026-11-04T01:00:00.000Z', kind: 'claude', model: 'opus', worktree: { path: wt, branch: 'R1', repo: wt } }));
  const dead = spawn(process.execPath, ['-e', '']);
  await once(dead, 'exit');
  fs.writeFileSync(path.join(data, 'headless-builders.json'), JSON.stringify({ 't/R1': { model: 'opus', pid: dead.pid, relaunched: false } }));
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  board.minute();
  await board.settled();
  assert.equal(runs.length, 1, 'the dead builder is relaunched');
  assert.match(runs[0].prompt, /builder_start \{"key":"t\/R1","kind":"build"/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'headless-builders.json'), 'utf8'))['t/R1'].relaunched, true, 'the relaunch is tracked');
  // The launch names its session, which goes on the card's builder record.
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'agents', 'R1.json'), 'utf8')).session.id, runs[0].sessionId);
  assert.match(JSON.parse(fs.readFileSync(path.join(data, 'agents', 'R1.json'), 'utf8')).session.log, /^builder-R1-.*\.log$/);
  // docs/adr/2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md
  const logged = records(data).find((e) => e.call === 'relaunch');
  assert.deepEqual({ ...logged, ts: undefined }, { ts: undefined, kind: 'audit', call: 'relaunch', key: 't/R1', result: 'relaunched', reason: 'Its builder exited with its record open, for the first time.', inputs: { model: 'opus', pid: dead.pid, relaunched: false }, actor: { role: 'board' } });
});

// docs/adr/2026-11-05-2130-a-restarted-server-launches-the-build-its-pull-left-without-a-builder.md
test("a restarted server launches the builder of an In Progress card whose record is still dispatched and untracked, and leaves a planner and a tracked one alone", async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(data, 'threads'));
  const wt = path.join(home, 'wt');
  fs.mkdirSync(wt);
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: wt } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: ['C1', 'C2', 'C3', 'C4', 'C5'].map((id) => ({ id, title: id, lane: 'progress' })) }));
  const record = (extra) => JSON.stringify({ started: '2026-11-05T04:42:41.000Z', kind: 'claude', model: 'sonnet', worktree: { path: wt, branch: 'x', repo: wt }, ...extra });
  fs.writeFileSync(path.join(data, 'agents', 'C1.json'), record({ dispatched: 'hub' }));
  fs.writeFileSync(path.join(data, 'agents', 'C2.json'), record({ dispatched: 'hub', kind: 'grill' }));
  fs.writeFileSync(path.join(data, 'agents', 'C3.json'), record({ dispatched: 'hub' }));
  fs.writeFileSync(path.join(data, 'agents', 'C4.json'), record({}));
  // A session's dispatch opens the record for an agent the session launches itself, with no kind, model or worktree.
  fs.writeFileSync(path.join(data, 'agents', 'C5.json'), JSON.stringify({ started: '2026-11-05T04:42:41.000Z', label: 'Builder', dispatched: 'session' }));
  fs.writeFileSync(path.join(data, 'headless-builders.json'), JSON.stringify({ 't/C3': { model: 'opus', pid: process.pid, relaunched: false } }));
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.equal(runs.length, 1, 'the cut-off builder launches, and only it');
  assert.match(runs[0].prompt, /builder_start \{"key":"t\/C1","kind":"build"/);
  // It runs as its record's pick, in its record's worktree, which its brief names.
  assert.deepEqual([runs[0].kind, runs[0].model, runs[0].cwd], ['claude', 'sonnet', wt]);
  assert.ok(runs[0].prompt.includes(`Work only in ${wt}`));
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'headless-builders.json'), 'utf8'))['t/C1']?.relaunched, false, 'the launch is tracked');
});

// docs/adr/2026-11-18-2000-builder-start-takes-up-a-launch.md
test("a restarted server restarts in place a card In Progress with nothing building it, with no record or a finished one, and leaves one with an open record, a Next, a hand-back, a hold or in Todo alone", async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(data, 'threads'));
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const origin = path.join(home, 'origin');
  fs.mkdirSync(origin);
  git(origin, 'init', '--quiet', '-b', 'main');
  git(origin, 'config', 'user.name', 'Test');
  git(origin, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(origin, 'a.txt'), 'a\n');
  git(origin, 'add', '-A');
  git(origin, 'commit', '--quiet', '-m', 'base');
  const wt = path.join(home, 'clone');
  git(home, 'clone', '--quiet', origin, wt);
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: wt } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  const at = '2026-11-15T22:25:56.000Z';
  const card = (id, extra) => ({ id, title: `fix(board): ${id}`, lane: 'progress', lane_at: at, ...extra });
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [card('L1'), card('L2'), card('L3', { held: 'owner' }), card('L4', { lane: 'todo' }),
    card('L5'), card('L6', { next: 'Waits on the owner' }), card('L7')] }));
  const tree = { path: wt, branch: 'x', repo: wt };
  const done = '2026-11-15T23:00:00.000Z';
  fs.writeFileSync(path.join(data, 'agents', 'L2.json'), JSON.stringify({ started: at, kind: 'claude', model: 'opus', worktree: tree }));
  // A build whose run ended with nothing after it, as the record a builder start left with nothing launched closes.
  fs.writeFileSync(path.join(data, 'agents', 'L5.json'), JSON.stringify({ started: at, done, kind: 'claude', model: 'opus', worktree: tree }));
  fs.writeFileSync(path.join(data, 'agents', 'L6.json'), JSON.stringify({ started: at, done, kind: 'claude', model: 'opus', worktree: tree }));
  fs.writeFileSync(path.join(data, 'agents', 'L7.json'), JSON.stringify({ started: at, done, handed_back: done, calls: [{ at: done, text: 'Kept the header' }], kind: 'claude', model: 'opus', worktree: tree }));
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.deepEqual(runs.map((r) => r.prompt.match(/builder_start \{"key":"(t\/L\d)","kind":"build"/)?.[1]).sort(), ['t/L1', 't/L5'], 'the stuck cards restart, and only they');
  // The restart is fresh and in place: the card stays In Progress, and one whose last build kept a worktree works there.
  assert.equal(runs.find((r) => r.prompt.includes('builder_start {"key":"t/L5"')).cwd, wt);
  const items = JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items;
  assert.deepEqual(['L1', 'L5'].map((id) => items.find((i) => i.id === id).lane), ['progress', 'progress']);
  for (const id of ['L1', 'L5']) {
    const record = JSON.parse(fs.readFileSync(path.join(data, 'agents', `${id}.json`), 'utf8'));
    assert.deepEqual([Boolean(record.started), 'done' in record, record.dispatched], [true, false, 'hub'], `${id}'s record is open for its builder to take up`);
    assert.ok(JSON.parse(fs.readFileSync(path.join(data, 'headless-builders.json'), 'utf8'))[`t/${id}`], `${id}'s launch is tracked`);
    const thread = fs.readFileSync(path.join(data, 'threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(thread.some((m) => m.line === 'builder-restarted'), `${id}'s thread says it restarted`);
  }
  const audit = records(data);
  assert.deepEqual(audit.filter((e) => e.call === 'restart').map((e) => [e.key, e.result]).sort(), [['t/L1', 'restarted'], ['t/L5', 'restarted']]);
});

// A board server holds its port before any startup side effect: of two started on one site at once, only the one that
// binds launches the cut-off build, and the other rejects on EADDRINUSE having written nothing.
test('of two board servers started on one site at once, one launches each cut-off build and the other fails on its port having done nothing', async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(data, 'threads'));
  const wt = path.join(home, 'wt');
  fs.mkdirSync(wt);
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main', owner: { repo: wt } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'C1', title: 'C1', lane: 'progress' }] }));
  fs.writeFileSync(path.join(data, 'agents', 'C1.json'), JSON.stringify({ started: '2026-11-05T04:42:41.000Z', kind: 'claude', model: 'opus', dispatched: 'hub', worktree: { path: wt, branch: 'x', repo: wt } }));
  const { runs, launch } = launcher(t);
  const [port] = await freePorts(1);
  const { startServer } = await import('./server.mjs');
  const starts = await Promise.allSettled([startServer({ site, port, launch }), startServer({ site, port, launch })]);
  const won = starts.filter((s) => s.status === 'fulfilled').map((s) => s.value);
  t.after(() => Promise.all(won.map((b) => b.close())));
  const lost = starts.filter((s) => s.status === 'rejected').map((s) => s.reason.code);
  assert.deepEqual([won.length, lost], [1, ['EADDRINUSE']]);
  await won[0].settled();
  assert.equal(runs.length, 1, 'one builder launches');
  const audit = records(data);
  assert.equal(audit.filter((e) => e.call === 'launch-cut-off').length, 1, 'one launch-cut-off line');
});

// docs/adr/2026-11-04-2130-the-hub-launches-every-agent-from-the-card.md
// A local board over a git repo and its wave's items, its server in this process launching agents through launcher's
// launch; start() starts it, and its send(kind, body) posts a page event and resolves, with the answer, once the server
// has heard the event's writes and the passes they started have finished.
function oneLaunchBoard(t, items) {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'threads'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const clone = path.join(home, 'clone');
  fs.mkdirSync(clone);
  git(clone, 'init', '--quiet', '-b', 'main');
  git(clone, 'config', 'user.name', 'Test');
  git(clone, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(clone, 'a.txt'), 'a\n');
  git(clone, 'add', '-A');
  git(clone, 'commit', '--quiet', '-m', 'base');
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], branch: 'main', local: true, owner: { repo: clone } } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items }));
  const agents = launcher(t);
  const events = () => eventLog(site).map((e) => e.kind);
  const thread = (id) => (fs.existsSync(path.join(data, 'threads', `t__${id}.jsonl`)) ? fs.readFileSync(path.join(data, 'threads', `t__${id}.jsonl`), 'utf8').trim().split('\n').map(JSON.parse) : []);
  const record = (id) => JSON.parse(fs.readFileSync(path.join(data, 'agents', `${id}.json`), 'utf8'));
  const item = (id) => JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items.find((i) => i.id === id);
  async function start() {
    const board = await startBoard(t, { site, launch: made.launch });
    await board.settled();
    const send = async (kind, body) => {
      const answer = await fetch(`${board.base}/_claude/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, ...body }) }).then((r) => r.json());
      await wrote(board);
      return answer;
    };
    // The orchestrator's `item brief` on card id: its words, for an agent of kind, a reader's report in format.
    const brief = async (id, kind, words, format = undefined) => {
      const draft = path.join(home, `brief-${id}-${kind}.md`);
      fs.writeFileSync(draft, words);
      await writeBrief(site, `t/${id}`, { kind, file: draft, format });
      await wrote(board, path.join(data, 'items.json'));
    };
    return { board, send, brief };
  }
  const made = { home, site, data, clone, ...agents, events, thread, record, item, start };
  return made;
}

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
test("item brief refuses a staged or ready card, naming its phase, and writes nothing to it", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'S1', title: 'Staged', phase: 'staging' }, { id: 'R1', title: 'Ready', phase: 'ready' }]);
  const { brief } = await b.start();
  await assert.rejects(brief('S1', 'reader', 'Draw it.', 'page'), /is staging, so it gets no reader brief/);
  await assert.rejects(brief('R1', 'grill', 'Ask.'), /is ready, so it gets no grill brief/);
  assert.deepEqual([b.runs.length, b.item('S1').briefs, b.item('R1').briefs], [0, undefined, undefined]);
});

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
test("the owner's Grill and Prototype taps and a card arriving in Todo launch no planner but owe the orchestrator's brief, which launches it from the card, in the board's repo", async (t) => {
  const b = oneLaunchBoard(t, [
    { id: 'G1', title: 'Grill me', phase: 'discussing' },
    { id: 'P1', title: 'Draw me', phase: 'discussing' },
    { id: 'Q1', title: 'Plan me' },
  ]);
  const { board, send, brief } = await b.start();
  await send('grill-more', { key: 't/G1', text: 'Ask about the phone' });
  assert.equal(b.runs.length, 0, 'the tap launches nothing');
  assert.deepEqual([b.item('G1').phase, b.item('G1').briefs.map((x) => [x.kind, x.ask, x.brief])], ['discussing', [['grill', { text: 'Ask about the phone' }, undefined]]]);
  const waits = JSON.parse(fs.readFileSync(path.join(b.data, 'orchestrator-waits.json'), 'utf8')).waits;
  assert.ok(waits.some((w) => w.key === 't/G1' && w.kind === 'brief'), 'the brief waits on the orchestrator');

  await brief('G1', 'grill', 'Settled: the footer folds.\nOpen: the phone layout.');
  assert.equal(b.runs.length, 1, 'the brief launches the grill');
  const [grill] = b.runs;
  assert.equal(grill.cwd, b.clone);
  assert.match(grill.prompt, /builder_start \{"key":"t\/G1","kind":"grill"/);
  assert.match(grill.prompt, /grilling skill/);
  assert.match(grill.prompt, /Start from the orchestrator's brief, its notes section "Brief for grill round 1"[^]*Settled: the footer folds\.\nOpen: the phone layout\.[^]*1\. Run/);
  assert.match(grill.prompt, /The owner asked for this grill, writing: "Ask about the phone"/);
  assert.deepEqual([grill.kind, grill.model], ['claude', 'sonnet']);
  assert.deepEqual([b.record('G1').kind, b.record('G1').dispatched, b.record('G1').brief.brief.heading], ['grill', 'hub', 'Brief for grill round 1']);
  assert.match(b.record('G1').session.log, /^planner-G1-.*\.log$/, 'the launch records its session');
  assert.deepEqual([b.item('G1').lane, b.item('G1').briefs], ['todo', undefined], 'a planner never starts the task, and its brief left the task');

  await send('prototype-request', { key: 't/P1' });
  await brief('P1', 'prototype', 'Two options: a drawer and a sheet.');
  assert.equal(b.runs.length, 2, 'the prototype launches');
  const proto = b.runs[1];
  assert.match(proto.prompt, /builder_start \{"key":"t\/P1","kind":"prototype"/);
  assert.match(proto.prompt, /Two options: a drawer and a sheet\./);
  assert.equal(proto.model, 'sonnet');

  // A card in Todo owes no grill brief of its own accord: only a tap or the orchestrator's brief asks for one.
  for (const id of ['G1', 'P1']) fs.writeFileSync(path.join(b.data, 'agents', `${id}.json`), JSON.stringify({ ...b.record(id), done: new Date().toISOString() }));
  fs.writeFileSync(path.join(b.site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  await wrote(board, path.join(b.data, 'agents', 'G1.json'), path.join(b.data, 'agents', 'P1.json'), path.join(b.site, 'board.json'));
  assert.equal(b.item('Q1').briefs, undefined, 'a card with no phase owes no brief');
  assert.equal(b.runs.length, 2, 'nothing launches by itself');
  assert.deepEqual(b.thread('Q1').map((m) => m.line), [], "the start-up move to discussing writes no line");
  await brief('Q1', 'grill', 'Plan it.');
  assert.equal(b.runs.length, 3, 'its brief launches the grill');
  assert.match(b.runs[2].prompt, /builder_start \{"key":"t\/Q1","kind":"grill"/);
  assert.ok(b.record('Q1').session?.log, 'the launch records the run');
  assert.ok(!b.events().includes('card-plan'), 'the grill wakes no session');
  // A brief while the card's planner is open launches nothing more, until it finishes.
  await brief('Q1', 'grill', 'And the desktop.');
  assert.equal(b.runs.length, 3);
});

// [A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
const hostBusy = (home) => fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'machine-state.json'), JSON.stringify({ state: 'busy', reason: 'load high' }));
const bumpedBefore = (data, ...ids) => fs.writeFileSync(path.join(data, 'events.jsonl'), ids.map((id) => `${JSON.stringify({ id: `cb-${id}`, ts: new Date().toISOString(), kind: 'card-bump', data: { key: `t/${id}` } })}\n`).join(''));

test('on a busy host neither the pull nor a Bump tap starts a bumped ready task, whose line says why; once it eases the bumped ones start first', async (t) => {
  const b = oneLaunchBoard(t, ['R1', 'R2', 'R3'].map((id) => ({ id, title: `feat: ${id}`, phase: 'ready', size: 'large' })));
  bumpedBefore(b.data, 'R3');
  hostBusy(b.home);
  const { board, send } = await b.start();
  await send('card-bump', { key: 't/R2' });
  assert.equal(b.runs.length, 0);
  for (const id of ['R1', 'R2', 'R3']) assert.deepEqual([b.item(id).lane, b.item(id).phase], ['todo', 'ready']);
  const { items } = await fetch(`${board.base}/api/board`).then((r) => r.json());
  assert.match(items.find((i) => i.id === 'R2').busyHold.words, /^Paused: this Mac is busy/);
  fs.rmSync(path.join(b.home, '.claude', 'kickflip', 'machine-state.json'));
  board.minute();
  await board.settled();
  assert.deepEqual(b.runs.map((r) => /"key":"t\/(R\d)"/.exec(r.prompt)[1]), ['R2', 'R3', 'R1']);
});

// docs/adr/2026-12-08-0430-a-board-copied-under-another-home-runs-inert.md
test("a board copied under another HOME runs inert: its start pulls no ready task, and its Merge, Build and Run refuse, saying it is a copy", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'R1', title: 'feat: ready', phase: 'ready', size: 'large' }]);
  const cfg = path.join(b.site, 'board.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), home: '/Users/someone-else' }));
  const { board, send } = await b.start();
  assert.equal(b.runs.length, 0, 'no builder launches');
  assert.deepEqual([b.item('R1').lane, b.item('R1').phase], ['todo', 'ready']);
  const line = `this board is a copy made under another HOME (its board.json home is /Users/someone-else, and it runs under ${b.home}): a copy builds, lands and runs nothing, and calls no hub`;
  for (const kind of ['card-merge', 'script-run']) assert.deepEqual(await send(kind, { key: 't/R1', id: 'x' }), { error: line }, kind);
  for (const p of ['/api/try', '/api/try/main/pull']) {
    const r = await fetch(`${board.base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p === '/api/try' ? { key: 't/R1' } : {}) });
    assert.deepEqual([r.status, await r.json()], [409, { error: line }], p);
  }
  assert.equal(b.runs.length, 0);
  assert.deepEqual(b.thread('R1'), []);
  assert.ok(!fs.existsSync(path.join(b.data, 'agents', 'R1.json')));
});

// docs/adr/2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md: a hold refuses nothing.
// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
// docs/adr/2026-12-05-1517-one-launches-due-list-feeds-the-launch-passes-and-the-hold-line.md
test('a launch a busy host holds never launches and reads the hold on its card from the served board, and clears when it launches', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'R1', title: 'feat: ready', phase: 'ready', size: 'large' }, { id: 'P1', title: 'feat: running', lane: 'progress' },
    { id: 'S1', title: 'feat: stuck', lane: 'progress', lane_at: '2026-12-01T00:00:00.000Z' }]);
  const since = '2026-12-04T05:00:00.000Z';
  fs.writeFileSync(path.join(b.home, '.claude', 'kickflip', 'machine-state.json'), JSON.stringify({ state: 'busy', cause: 'swapping', reason: 'swapping', since }));
  fs.mkdirSync(path.join(b.data, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(b.data, 'agents', 'P1.json'), JSON.stringify({ kind: 'claude', started: since }));
  fs.writeFileSync(path.join(b.data, 'headless-builders.json'), JSON.stringify({ 't/P1': { kind: 'claude', pid: null, relaunched: false } }));
  const { board } = await b.start();
  const holds = async () => (await fetch(`${board.base}/api/board`).then((r) => r.json())).items.map((i) => [i.id, i.busyHold?.words ?? null]).sort();
  const words = "Paused: this Mac is busy (memory). Starts when it's normal.";
  assert.deepEqual(await holds(), [['P1', words], ['R1', words], ['S1', words]], 'the pull, the held launch and the stuck build');
  board.minute();
  await board.settled();
  assert.equal(b.runs.length, 0, 'nothing launches while the host is busy');
  fs.rmSync(path.join(b.home, '.claude', 'kickflip', 'machine-state.json'));
  board.minute();
  await board.settled();
  assert.deepEqual(b.runs.map((r) => /builder_start \{"key":"t\/(\w+)/.exec(r.prompt)?.[1] ?? 'resumed').sort(), ['P1', 'R1', 'S1'].sort(), 'each launches once the host eases');
  assert.deepEqual(await holds(), [['P1', null], ['R1', null], ['S1', null]]);
});

const readyAndUnrefused = (b, id) => assert.deepEqual([b.item(id).lane, b.item(id).phase, b.thread(id).filter((m) => m.line === 'build-refused')], ['todo', 'ready', []], id);

const pauseHub = (home, paused_until) => {
  const file = path.join(home, '.claude', 'kickflip', 'settings.json');
  const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, JSON.stringify({ ...settings, paused_until }));
};

// [Only the hub pauses by hand](../docs/adr/2026-12-24-0307-only-the-hub-pauses-by-hand.md)
test('a board that was paused by itself starts what the pause held as its server starts, and keeps its other settings', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'R1', title: 'feat: held', phase: 'ready', size: 'large' }]);
  const boardFile = path.join(b.site, 'board.json');
  const cfg = JSON.parse(fs.readFileSync(boardFile, 'utf8'));
  fs.writeFileSync(boardFile, JSON.stringify({ ...cfg, paused_until: 'forever' }));
  await b.start();
  assert.deepEqual([b.runs.length, b.item('R1').lane], [1, 'progress']);
  assert.deepEqual(JSON.parse(fs.readFileSync(boardFile, 'utf8')), cfg);
});

test('a pause leaves a bumped task ready, busy host or not', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'U1', title: 'feat: bumped', phase: 'ready', size: 'large' }]);
  pauseHub(b.home, 'forever');
  bumpedBefore(b.data, 'U1');
  hostBusy(b.home);
  await b.start();
  assert.equal(b.runs.length, 0);
  readyAndUnrefused(b, 'U1');
});

test('the pull refuses a ready task for its title once, whatever its refusal line reads', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'T2', title: 'Untitled work', phase: 'ready', size: 'large' }]);
  const { board } = await b.start();
  board.minute();
  await board.settled();
  const refusals = () => b.thread('T2').filter((m) => m.line === 'build-refused');
  assert.equal(refusals().length, 1);
  fs.writeFileSync(path.join(b.data, 'threads', 't__T2.jsonl'), `${JSON.stringify({ ...refusals()[0], text: 'Reworded' })}\n`);
  board.minute();
  await board.settled();
  assert.deepEqual(refusals().map((m) => m.text), ['Reworded']);
  assert.equal(b.runs.length, 0);
});

test('a bad title still refuses a ready task on a busy host', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'T1', title: 'Untitled work', phase: 'ready', size: 'large' }]);
  hostBusy(b.home);
  await b.start();
  assert.equal(b.item('T1').phase, 'ready');
  const last = b.thread('T1').filter((m) => m.kind !== 'audit').at(-1);
  assert.equal(last.line, 'build-refused');
  assert.match(last.text, /title/);
});

// The hold begins between the pass's read of the gate and the second task's start: during the first one's launch.
for (const [what, begin, lift] of [
  ['a busy host', (b) => hostBusy(b.home), (b) => fs.rmSync(path.join(b.home, '.claude', 'kickflip', 'machine-state.json'))],
  ['a pause', (b) => pauseHub(b.home, 'forever'), (b) => pauseHub(b.home)],
]) {
  test(`a task the pull picks as ${what} begins stays ready with no refusal, and the pull takes it once the hold lifts`, async (t) => {
    const b = oneLaunchBoard(t, [{ id: 'P1', title: 'feat: first', phase: 'ready', size: 'large' }, { id: 'P2', title: 'feat: second', phase: 'ready', size: 'large' }]);
    const launch = b.launch;
    let held = false;
    b.launch = (...args) => { if (!held) { held = true; begin(b); } return launch(...args); };
    const { board } = await b.start();
    assert.equal(b.runs.length, 1);
    readyAndUnrefused(b, 'P2');
    const holdLines = () => b.thread('P2').filter((m) => ['held', 'held-ended', 'host-busy'].includes(m.line)).map((m) => m.line);
    board.minute();
    await board.settled();
    assert.deepEqual(holdLines(), ['held']);
    lift(b);
    board.minute();
    await board.settled();
    assert.equal(b.runs.length, 2);
    assert.equal(b.item('P2').lane, 'progress');
    assert.deepEqual(holdLines(), ['held', 'held-ended']);
  });
}

// docs/adr/2026-12-10-1652-a-pull-reads-only-the-lanes.md
test('a pull the board refused, cleared by builder pick before the next pass, is pulled on that pass', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'R1', title: 'feat: refused once', phase: 'ready', size: 'large' }]);
  const git = (...args) => execFileSync('git', ['-C', b.clone, ...args], { encoding: 'utf8' });
  const branch = await branchName(b.site, 'R1');
  const newest = () => b.thread('R1').filter((m) => m.kind !== 'audit').at(-1).line;
  // A leftover branch holding a commit refuses the pull's start.
  git('branch', branch);
  git('worktree', 'add', '--quiet', path.join(b.home, 'leftover'), branch);
  git('-C', path.join(b.home, 'leftover'), 'commit', '--quiet', '--allow-empty', '-m', 'leftover');
  git('worktree', 'remove', '--force', path.join(b.home, 'leftover'));
  const first = await b.start();
  assert.deepEqual([b.runs.length, b.item('R1').lane, newest()], [0, 'todo', 'build-refused']);
  // The server is killed before another pass reads the refusal, leaving the refused card in the pulled marker earlier
  // versions kept (data/pulled.json), and builder pick clears the refusal while no server runs.
  await first.board.close();
  fs.writeFileSync(path.join(b.data, 'pulled.json'), JSON.stringify({ keys: ['t/R1'], at: '2026-12-10T11:52:30.000Z' }));
  git('branch', '-D', branch);
  await pickBuilder(b.site, 't/R1');
  assert.equal(newest(), 'refusal-cleared');
  await b.start();
  assert.deepEqual([b.runs.length, b.item('R1').lane], [1, 'progress']);
});

// The hub stops a board server with SIGTERM for new code (server.mjs close()): a stopping server starts nothing, and a
// start it cut off is a hold, not a refusal, so the next server's pull takes the task with no builder pick.
test('a server stopping during a pass starts no further task: it stays ready and unrefused, and the next server pulls it', async (t) => {
  const tasks = [{ id: 'P1', title: 'feat: first', size: 'large' }, { id: 'P2', title: 'feat: second', size: 'large' }];
  const b = oneLaunchBoard(t, tasks.map((task) => ({ ...task, phase: 'staging' })));
  // The stop lands during the first task's launch, as the hub's SIGTERM came 3 s into a pass.
  const launch = b.launch;
  let first;
  b.launch = (...args) => { if (b.runs.length === 0) first.close(); return launch(...args); };
  first = (await b.start()).board;
  fs.writeFileSync(path.join(b.data, 'items.json'), JSON.stringify({ items: tasks.map((task) => ({ ...task, phase: 'ready', go_ahead: { by: 'tap', at: new Date().toISOString() } })) }));
  await wrote(first, path.join(b.data, 'items.json'));
  assert.equal(b.runs.length, 1);
  readyAndUnrefused(b, 'P2');
  assert.equal(b.thread('P2').filter((m) => m.kind !== 'audit').at(-1).text, 'Start paused: the board server was restarting');
  first.minute();
  await first.settled();
  assert.equal(b.runs.length, 1, 'its minute starts nothing either');
  await b.start();
  assert.equal(b.runs.length, 2);
  assert.equal(b.item('P2').lane, 'progress');
});

test("a start whose worktree's git dies while the server is stopping leaves the task ready and unrefused", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'K1', title: 'feat: cut off', lane: 'todo', phase: 'ready', size: 'large' }]);
  const bin = path.join(b.home, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" worktree add "*) kill -TERM $$;; esac\nexec ${real} "$@"\n`, { mode: 0o755 });
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  t.after(() => { process.env.PATH = saved; });
  // The stop lands while the start runs: after its first look, before its git's death is read.
  let looks = 0;
  const pass = await runs.start(b.site, 't/K1', 'build', { launch: b.launch, stopping: () => looks++ > 0 });
  process.env.PATH = saved;
  assert.deepEqual([pass.held, b.runs.length], [true, 0]);
  readyAndUnrefused(b, 'K1');
  assert.equal(b.thread('K1').filter((m) => m.kind !== 'audit').at(-1).text, 'Start paused: the board server was restarting');
  await b.start();
  assert.equal(b.runs.length, 1);
  assert.equal(b.item('K1').lane, 'progress');
});

test('a bumped ready task waits for a slot when In Progress is at the cap, and starts once one frees', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'C1', title: 'feat: holds the slot', lane: 'progress' }, { id: 'C2', title: 'feat: bumped', phase: 'ready', size: 'large' }]);
  fs.writeFileSync(path.join(b.home, '.claude', 'kickflip', 'settings.json'), JSON.stringify({ tasksInProgress: 1 }));
  bumpedBefore(b.data, 'C2');
  const { board } = await b.start();
  assert.equal(b.runs.length, 0);
  assert.deepEqual([b.item('C2').phase, b.thread('C2')], ['ready', []]);
  fs.writeFileSync(path.join(b.data, 'items.json'), JSON.stringify({ items: [{ ...b.item('C1'), lane: 'done' }, b.item('C2')] }));
  board.minute();
  await board.settled();
  assert.equal(b.runs.length, 1);
  assert.deepEqual([b.item('C2').lane, b.record('C2').dispatched], ['progress', 'hub']);
});

// docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md
const usageAt = (home, used) => {
  const file = path.join(home, '.claude', 'kickflip', 'usage.json');
  const resets = new Date(Date.now() + 3600_000).toISOString();
  fs.writeFileSync(file, JSON.stringify({ claude: { at: new Date(Date.now() - 600_000).toISOString(), five_hour: { used_percentage: used, resets_at: resets }, seven_day: { used_percentage: 20, resets_at: resets } } }));
};

// [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
const FORCED = { force_run: '2026-12-29T14:00:00.000Z' };
for (const [what, hold] of Object.entries({
  'under Pause hub': (b) => pauseHub(b.home, 'forever'),
  'on a busy host': (b) => hostBusy(b.home),
  'under the usage pause': (b) => usageAt(b.home, 95),
  'with every slot taken': (b) => {
    const file = path.join(b.home, '.claude', 'kickflip', 'settings.json');
    fs.writeFileSync(file, JSON.stringify({ tasksInProgress: 1 }));
    fs.mkdirSync(path.join(b.data, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(b.data, 'agents', 'P1.json'), JSON.stringify({ kind: 'claude', started: new Date().toISOString(), session: { id: 's', pid: process.pid, log: 'x.log', at: new Date().toISOString() } }));
  },
})) {
  test(`a Force run tap starts its ready task at once ${what}, and no other`, async (t) => {
    const b = oneLaunchBoard(t, [{ id: 'P1', title: 'feat: running', lane: 'progress' }, ...['R1', 'R2'].map((id) => ({ id, title: `feat: ${id}`, phase: 'ready', size: 'large' }))]);
    hold(b);
    const { board, send } = await b.start();
    const pulled = () => b.runs.filter((r) => !r.resume).map((r) => /"key":"t\/(R\d)"/.exec(r.prompt)?.[1]).filter(Boolean);
    assert.deepEqual(pulled(), []);
    await send('card-force', { key: 't/R2', on: true });
    assert.deepEqual([pulled(), b.item('R2').lane, b.item('R1').lane], [['R2'], 'progress', 'todo']);
    board.minute();
    await board.settled();
    assert.deepEqual(pulled(), ['R2'], 'once');
  });
}

test("a forced task waits for Claude's usage at 100% and for its blocker, and starts once the limit resets though the hub is paused", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'R1', title: 'feat: forced', phase: 'ready', size: 'large', ...FORCED }, { id: 'R2', title: 'feat: blocked', phase: 'ready', size: 'large', blocked_until: 'the release is out', ...FORCED }]);
  pauseHub(b.home, 'forever');
  usageAt(b.home, 100);
  const { board } = await b.start();
  const line = async (id) => (await fetch(`${board.base}/api/board`).then((r) => r.json())).items.find((i) => i.id === id).forceLine;
  assert.equal(b.runs.length, 0);
  const limit = await line('R1');
  assert.deepEqual([limit.state, limit.words, limit.agent], ['limit', 'Force run waits', 'Claude']);
  assert.ok(Date.parse(limit.until) > Date.now(), 'when the window resets');
  fs.rmSync(path.join(b.home, '.claude', 'kickflip', 'usage.json'));
  board.minute();
  await board.settled();
  assert.deepEqual([b.runs.length, b.item('R1').lane, b.item('R2').lane], [1, 'progress', 'todo']);
  await wrote(board);
  assert.deepEqual(await line('R1'), { state: 'runs', words: 'Running past your pause' });
  assert.equal((await line('R2')).state, 'blocked');
});

test('a grill briefed on a forced task launches under a pause', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'G1', title: 'Grill me', phase: 'discussing', ...FORCED }]);
  usageAt(b.home, 95);
  const { send, brief } = await b.start();
  await send('grill-more', { key: 't/G1', text: 'One more thing' });
  await brief('G1', 'grill', 'Ask about the footer.');
  assert.equal(b.runs.length, 1);
});

test("Force run off under a pause pauses the task's running build, and on again lets it go on", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'R1', title: 'feat: forced', phase: 'ready', size: 'large', ...FORCED }]);
  pauseHub(b.home, 'forever');
  const { send } = await b.start();
  assert.equal(b.runs.length, 1);
  assert.equal(b.record('R1').pause, undefined, 'the pause leaves it running');
  await send('card-force', { key: 't/R1', on: false });
  const { pause } = b.record('R1');
  assert.deepEqual([pause.cause, pause.words, pause.paused], ['usage', 'hub paused', undefined], 'asked to stop at its next stopping point');
  assert.deepEqual(b.thread('R1').filter((m) => ['forced', 'unforced'].includes(m.command)).map((m) => [m.who, m.text]), [['love', 'Force run off']]);
  await send('card-force', { key: 't/R1', on: true });
  assert.equal(b.record('R1').pause, undefined);
});

test('a build started on Force run on a busy host runs on once it is off', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'R1', title: 'feat: forced', phase: 'ready', size: 'large', ...FORCED }]);
  hostBusy(b.home);
  const { send } = await b.start();
  await send('card-force', { key: 't/R1', on: false });
  assert.deepEqual([b.runs.length, b.record('R1').pause, b.record('R1').done], [1, undefined, undefined]);
});

test('a grill briefed during a pause waits on the card and launches when the pause lifts', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'G1', title: 'Grill me', phase: 'discussing' }]);
  usageAt(b.home, 95);
  const { board, send, brief } = await b.start();
  await send('grill-more', { key: 't/G1', text: 'One more thing' });
  await brief('G1', 'grill', 'Ask about the footer.');
  board.minute();
  await board.settled();
  assert.equal(b.runs.length, 0, 'nothing launches while paused');
  assert.deepEqual(b.thread('G1').filter((m) => ['held', 'planner-held'].includes(m.line)), [], "its run's own line says what it waits for");
  const { until } = (await outsideData(b.site)).plannersHeld;
  const shown = async () => buildBoard(await readSnapshot(b.site, await outsideData(b.site))).threadViews['t/G1'].filter((m) => m.brief);
  assert.ok(Date.parse(until) > Date.now(), 'when the usage window ends');
  assert.deepEqual((await shown()).map((m) => [m.brief, m.held]), [['briefed', { until }]]);
  assert.equal(b.item('G1').briefs[0].brief.heading, 'Brief for grill round 1', 'the brief waits on the task');
  fs.rmSync(path.join(b.home, '.claude', 'kickflip', 'usage.json'));
  board.minute();
  await board.settled();
  assert.equal(b.runs.length, 1, 'the grill launches once the pause lifts');
  assert.deepEqual(await shown(), []);
  assert.match(b.runs[0].prompt, /builder_start \{"key":"t\/G1","kind":"grill"/);
  assert.match(b.runs[0].prompt, /One more thing/);
  assert.match(b.runs[0].prompt, /Ask about the footer\./);
  board.minute();
  await board.settled();
  assert.equal(b.runs.length, 1, 'it launches once');
});

// [A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
test('a grill and a reader briefed while the host is busy launch at once, with no held line', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'G1', title: 'Grill me', phase: 'discussing' }, { id: 'R1', title: 'Review me' }]);
  fs.writeFileSync(path.join(b.home, '.claude', 'kickflip', 'machine-state.json'), JSON.stringify({ state: 'busy', reason: 'load high' }));
  const { brief } = await b.start();
  await brief('G1', 'grill', 'Ask about the footer.');
  assert.equal(b.runs.length, 1, 'the grill launches on a busy host');
  assert.match(b.runs[0].prompt, /builder_start \{"key":"t\/G1","kind":"grill"/);
  await brief('R1', 'reader', 'Attack the plan.');
  assert.equal(b.runs.length, 2, 'so does the reader');
  assert.match(b.runs[1].prompt, /"kind":"reader"/);
  assert.deepEqual(['G1', 'R1'].flatMap((id) => b.thread(id).map((m) => m.line)).filter((l) => l === 'host-busy' || l === 'held'), []);
});

test("within twice the buffer of the line the board launches every grill at once: only the pull's cap halves", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'A1', title: 'First', phase: 'discussing' }, { id: 'A2', title: 'Second', phase: 'discussing' }]);
  fs.writeFileSync(path.join(b.site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  usageAt(b.home, 85);
  const { brief } = await b.start();
  for (const id of ['A1', 'A2']) await brief(id, 'grill', `Grill ${id}.`);
  assert.equal(b.runs.length, 2, 'near the line a launch waits on no usage reading');
});

test('a build whose builder fails to launch goes back to Todo with the reason, and wakes no session', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'F1', title: 'feat: fail me', phase: 'ready', size: 'large' }]);
  b.failWith(Object.assign(new Error('spawn /no-such-claude-here ENOENT'), { code: 'ENOENT' }));
  await b.start();
  const last = b.thread('F1').filter((m) => m.kind !== 'audit').at(-1);
  assert.equal(last.line, 'build-refused');
  assert.match(last.text, /^Couldn't start: the launch failed: .*ENOENT/);
  assert.equal(b.item('F1').lane, 'todo', 'back in Todo');
  assert.ok(b.record('F1').done, 'its builder record is closed');
  assert.deepEqual(b.events(), []);
});

// docs/adr/2026-11-05-0900-done-and-hold-stop-the-cards-headless-builder.md
test('stopAgents stops only the agents whose process started when their session was recorded, each with what it started', async (t) => {
  const at = '2026-11-05T10:00:00.000Z';
  const starts = (pids) => new Map(pids.map((p) => [p, p === 3 ? Date.parse('2026-11-01T00:00:00Z') : Date.parse(at) - 5000]));
  const asked = [];
  const site = tempDir('unstopped-');
  await stopAgents(site, [{ pid: 1, at }, { pid: 2, at }, { pid: 3, at }, { pid: null, at: null }], { starts, stop: async (leaders) => { asked.push(leaders); return []; } });
  assert.deepEqual(asked, [[1, 2]], 'pid 3 started long before the session, so it is a reused pid; the record with no pid only closes');
  await stopAgents(site, [{ pid: 9, at }], { starts: () => null, stop: () => assert.fail('ps gave no answer') });

  // An agent's shell command, in a session of its own as Claude Code gives it.
  const agent = spawn(process.execPath, ['-e', "const c = require('node:child_process').spawn('sleep', ['600'], { detached: true, stdio: 'ignore' }); console.log(c.pid); setInterval(() => {}, 1000)"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => { try { process.kill(-agent.pid, 'SIGKILL'); } catch {} });
  const command = await new Promise((resolve) => agent.stdout.once('data', (d) => resolve(Number(d))));
  await stopAgents(site, [{ pid: agent.pid, at }], { starts });
  assert.throws(() => process.kill(command, 0), 'its command is gone with it');
});

// docs/adr/2026-11-12-2100-a-ps-with-no-answer-closes-no-planner.md
test('an agent may run when ps gave no answer, and not when ps answered without its pid', async () => {
  const agent = { pid: 7, at: new Date().toISOString() };
  assert.equal(await agentMayRun(agent, { starts: () => null }), true);
  assert.equal(await agentMayRun(agent, { starts: () => new Map() }), false);
  assert.equal(await agentMayRun(agent, { starts: () => new Map([[7, Date.parse(agent.at) - 5000]]) }), true);
});

// docs/adr/2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md
test("the owner's Block pauses the card's running builder at its next progress report, and Unblock carries on its own session", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'H1', title: 'feat: hold me', phase: 'ready', size: 'large' }]);
  const { send } = await b.start();
  const { pid, id: session } = b.record('H1').session;
  assert.equal(pid, b.runs[0].pid, 'the pull of the ready task records the agent pid');
  await send('card-hold', { key: 't/H1', hold: true, for: '1h' });
  assert.doesNotThrow(() => process.kill(pid, 0), 'the builder runs on to its stopping point');
  assert.deepEqual({ done: b.record('H1').done, pause: b.record('H1').pause?.cause, lane: b.item('H1').lane }, { done: undefined, pause: 'held', lane: 'progress' }, `read the record ${JSON.stringify(b.record('H1'))}`);
  assert.match(b.thread('H1').at(-1).text, /^Blocked until /, 'nothing stopped, so no stop line');
  assert.match((await builderProgress(b.site, 't/H1', 'Writing the test', { phase: 'building' })).lines[0], /^Paused: blocked\. Commit what you have now/);
  assert.equal(b.thread('H1').at(-1).text, 'Paused: blocked');
  await builderNotes(b.site, 't/H1', '# Notes\n', {});
  await b.gone(pid);
  await send('card-hold', { key: 't/H1', hold: false });
  assert.equal(b.runs.length, 2, 'the resume launches its session again');
  const log = path.join(b.site, 'data', 'run-notes', b.record('H1').notes);
  assert.ok(b.runs[1].prompt.endsWith(`Your $TMPDIR is a new folder: what your last one held is gone. Copy your notes log back from ${log} before you add to it.`), b.runs[1].prompt);
  assert.equal(b.record('H1').session.pid, b.runs[1].pid);
  const [, again] = b.runs;
  assert.equal(again.resume, session);
  assert.match(again.prompt, /^The board paused your build of task H1, and the pause has cleared: unblocked\. Carry on where you stopped/);
  assert.equal(again.cwd, b.record('H1').worktree.path);
  assert.deepEqual([b.record('H1').pause, b.record('H1').done], [undefined, undefined]);
  assert.ok(b.thread('H1').some((m) => m.text === 'Resumed: unblocked'));
});

// docs/adr/2026-11-16-0007-builder-resume-updates-a-running-builder-or-resumes-a-handed-back-one.md
test("the owner's message is no news to the running builder, the orchestrator's relay reaches it at its next command, and builder resume on its hand-back resumes its own session with every word since", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'H1', title: 'feat: sheet', phase: 'ready', size: 'large' }]);
  const { board, send } = await b.start();
  const { pid, id: session } = b.record('H1').session;
  await send('item-message', { key: 't/H1', text: 'Use the blue' });
  const unread = () => JSON.parse(fs.readFileSync(path.join(b.data, 'run-notes', b.record('H1').told), 'utf8')).entries.filter((e) => !e.read);
  assert.deepEqual(unread(), [], 'the message waits on the orchestrator, not on the builder record');
  await builderResume(b.site, 't/H1', 'Owner, verbatim: "Use the blue"');
  assert.ok((await builderProgress(b.site, 't/H1', 'Writing the sheet', { phase: 'building' })).lines.includes('New on t/H1 while you build: the orchestrator wrote: Owner, verbatim: "Use the blue"'));

  await recordCall(b.site, 't/H1', 'Kept the sheet', {});
  await handBackCalls(b.site, 't/H1', {});
  await b.gone(pid);
  await builderResume(b.site, 't/H1', 'Make it a button');
  await wrote(board, path.join(b.data, 'agents', 'H1.json'));
  assert.equal(b.runs.length, 2, 'the resume launches its session again');
  const [, again] = b.runs;
  assert.equal(again.resume, session);
  assert.equal(again.cwd, b.record('H1').worktree.path);
  assert.match(again.prompt, /^The orchestrator resumes your handed-back build of task H1 to change it\./);
  for (const said of ['the orchestrator wrote: Make it a button']) assert.ok(again.prompt.includes(`New on t/H1 while you build: ${said}`), said);
  assert.ok(!again.prompt.includes('Use the blue'), 'its session read that one already');
  const rec = b.record('H1');
  assert.deepEqual([rec.done, rec.handed_back, rec.rerun, unread(), rec.session.pid], [undefined, undefined, undefined, [], again.pid]);
  assert.deepEqual(rec.calls.map((c) => c.text), ['Kept the sheet'], 'its calls come back with its next hand-back');
  assert.equal(b.item('H1').next, undefined, 'it reads building again');
  assert.ok(b.thread('H1').some((m) => m.text === 'Resumed: sent back by the orchestrator'));
});

// docs/adr/2026-11-15-0040-a-cold-resume-past-150k-starts-a-fresh-agent-with-a-handoff.md
test('a session resumes while under the cap or warm, and past the cap and an hour old goes fresh: a land on Sonnet, a build on its own model', () => {
  const now = Date.parse('2026-11-14T12:00:00.000Z');
  const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const cases = [
    // [context, minutes since its last turn, land, model] → choice
    [[149_999, 600, true, 'opus'], { resume: true }],
    [[150_000, 59, true, 'opus'], { resume: true }],
    [[150_000, 60, true, 'opus'], { resume: false, model: 'sonnet' }],
    [[400_000, 600, true, 'sonnet'], { resume: false, model: 'sonnet' }],
    [[150_000, 60, false, 'opus'], { resume: false, model: 'opus' }],
    [[212_000, 600, false, 'sonnet'], { resume: false, model: 'sonnet' }],
    [[20_000, 600, false, 'opus'], { resume: true }],
  ];
  for (const [[context, minutes, land, model], choice] of cases) {
    assert.deepEqual(resumeChoice({ context, at: ago(minutes) }, { now, land, model, cap: CONTEXT_CAP }), choice, `${context} tokens, ${minutes} minutes, land ${land}`);
  }
  assert.deepEqual(resumeChoice(null, { now, land: true, model: 'opus', cap: CONTEXT_CAP }), { resume: true }, 'a session with no readable turn resumes, as before');
});

// [How long a session can be and still resume is a hub setting](../docs/adr/2026-12-30-1905-how-long-a-session-can-be-and-still-resume-is-a-hub-setting.md)
test('the cap is Resume agents up to as it stands at each resume, and a handoff keeps the one it was judged by', async () => {
  emptyHome();
  fs.mkdirSync(logsDir(), { recursive: true });
  fs.writeFileSync(path.join(logsDir(), 'big.log'), turn(new Date(Date.now() - 2 * 3600_000).toISOString(), [2, 179_998, 0], { text: 'Handed back.' }) + '\n');
  const session = { id: 's1', log: 'big.log' };
  const fresh = (cap) => ({ resume: false, model: 'opus', handoff: { why: undefined, last: 'Handed back.', cap } });
  assert.deepEqual(carryOn(session, { model: 'opus' }), fresh(150_000));
  await setResumeUpTo(200);
  assert.deepEqual(carryOn(session, { model: 'opus' }), { resume: true });
  await setResumeUpTo(175);
  assert.deepEqual(carryOn(session, { model: 'opus' }), fresh(175_000));
});

// A Claude run's stream-json log as the board keeps it: assistant turns with their usage and time, a sub-agent's among
// them, and the result.
const turn = (at, [input, read, write], { text, parent = null } = {}) => JSON.stringify({ type: 'assistant', timestamp: at, parent_tool_use_id: parent, message: { content: text ? [{ type: 'text', text }] : [{ type: 'tool_use', name: 'Bash' }], usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 9 } } });

test("a session's state is its last top-level turn's context and time, and its last message the run's result", () => {
  const dir = tempDir('session-state-');
  const file = path.join(dir, 'builder.log');
  fs.writeFileSync(file, [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
    turn('2026-11-14T10:00:00.000Z', [2, 90_000, 1000], { text: 'Reading the code' }),
    turn('2026-11-14T10:05:00.000Z', [3, 151_000, 2000], { text: 'Committed and handed back.' }),
    turn('2026-11-14T10:06:00.000Z', [1, 5_000, 0], { parent: 'toolu_1' }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'The build is committed and handed back.' }),
  ].join('\n') + '\n');
  assert.deepEqual(sessionState(file), { context: 153_003, at: '2026-11-14T10:05:00.000Z', last: 'The build is committed and handed back.' }, "a sub-agent's turn isn't the session's context");
  fs.writeFileSync(file, [turn('2026-11-14T10:00:00.000Z', [2, 90_000, 1000], { text: 'Rebasing onto main' }), turn('2026-11-14T10:01:00.000Z', [2, 91_000, 0])].join('\n') + '\n');
  assert.deepEqual(sessionState(file), { context: 91_002, at: '2026-11-14T10:01:00.000Z', last: 'Rebasing onto main' }, 'a run with no result: its last top-level text');
  fs.writeFileSync(file, JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }) + '\n');
  assert.equal(sessionState(file), null, 'no turn yet');
  assert.equal(sessionState(path.join(dir, 'gone.log')), null, 'no log');
});

test("a fresh agent's handoff holds why it carries on, the branch's commits and diff stat, and the old session's last message", () => {
  const words = handoffLines({ why: 'The land hit this: tests failed in a.test.mjs.', commits: 'abc1234 feat(board): a thing', stat: ' a.mjs | 4 ++--\n 1 file changed', last: 'Handed back with one call.', cap: 175_000 }).join('\n');
  assert.match(words, /builder session ran past 175k tokens of context, so you carry on in its place/);
  assert.match(words, /The land hit this: tests failed in a\.test\.mjs\./);
  assert.match(words, /Commits on the branch:\nabc1234 feat\(board\): a thing/);
  assert.match(words, /Diff stat against the base:\n a\.mjs \| 4 \+\+--\n 1 file changed/);
  assert.match(words, /The old session's last message:\nHanded back with one call\./);
  assert.doesNotMatch(handoffLines({ commits: '', stat: '', last: null, cap: CONTEXT_CAP }).join('\n'), /undefined|null|NaN/, 'a handoff with nothing to hand says none');
});

// The board's launch writes the builder's log; a test makes the session cold and over the cap by adding a turn to it.
const coldTurn = (b, id, context) => {
  const log = path.join(b.home, '.claude', 'kickflip', 'logs', b.record(id).session.log);
  fs.appendFileSync(log, turn(new Date(Date.now() - 2 * 3600_000).toISOString(), [2, context - 2, 0], { text: 'Paused here; committed the parser.' }) + '\n');
};

test('Unblock of a blocked build whose session is cold and past the cap starts a fresh builder on its model, with the handoff, and says so', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'H2', title: 'feat: hold me', phase: 'ready', size: 'large' }]);
  const { send } = await b.start();
  const { pid } = b.record('H2').session;
  await send('card-hold', { key: 't/H2', hold: true, for: '1h' });
  await builderProgress(b.site, 't/H2', 'Writing the test', { phase: 'building' });
  await b.gone(pid);
  coldTurn(b, 'H2', 212_000);
  await setResumeUpTo(200);
  await send('card-hold', { key: 't/H2', hold: false });
  assert.equal(b.runs.length, 2, 'the resume launches an agent');
  const [first, fresh] = b.runs;
  assert.equal(fresh.resume, undefined, 'a fresh agent, not the session resumed');
  assert.equal(fresh.model, first.model, "a build's carry-on keeps its model");
  assert.match(fresh.prompt, /^You are the headless builder for task H2/);
  assert.match(fresh.prompt, /Why it carries on: The board paused this build, and the pause has cleared: unblocked\./);
  assert.match(fresh.prompt, /The old session's last message:\nPaused here; committed the parser\./);
  assert.match(fresh.prompt, /builder session ran past 200k tokens of context/, 'a setting changed since the board started counts at this resume');
  assert.ok(b.thread('H2').some((m) => m.text === 'Fresh builder: its session was over 200k'), 'the thread says so, with no session id');
});

test("a land past the cap on a cold session goes to a fresh lander on Sonnet with what the land hit and the branch's commits; a warm one resumes", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'L1', title: 'feat: land me', phase: 'ready', size: 'large' }]);
  await setThinking('builders', 'opus', 'high');
  await setThinking('builders', 'sonnet', 'low');
  await b.start();
  assert.deepEqual([b.runs[0].model, b.runs[0].effort, b.record('L1').effort], ['opus', 'high', 'high'], "a build takes its model's own level, which its record keeps");
  await setThinking('builders', 'opus', 'max');
  const { worktree } = b.record('L1');
  fs.writeFileSync(path.join(worktree.path, 'b.txt'), 'b\n');
  execFileSync('git', ['-C', worktree.path, 'add', '-A']);
  execFileSync('git', ['-C', worktree.path, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'feat(board): add b']);
  await b.gone(b.runs[0].pid);
  const key = 't/L1';
  const log = path.join(b.home, '.claude', 'kickflip', 'logs', b.record('L1').session.log);
  fs.appendFileSync(log, turn(new Date(Date.now() - 5 * 60_000).toISOString(), [2, 300_000, 0], { text: 'Handed back.' }) + '\n');
  const warm = await landByBuilder(b.site, { key, model: 'opus' }, { why: 'tests failed in a.test.mjs', launch: b.launch });
  assert.equal(warm.resumed, true, 'minutes after its last turn the cache is warm, so it resumes whatever its size');
  assert.equal(b.runs[1].resume, b.runs[0].sessionId);
  assert.equal(b.runs[1].effort, 'high', 'a session keeps the level it started at');
  await b.gone(b.runs[1].pid);
  coldTurn(b, 'L1', 300_000);
  const cold = await landByBuilder(b.site, { key, model: 'opus' }, { why: 'tests failed in a.test.mjs', launch: b.launch });
  assert.equal(cold.resumed, false);
  const lander = b.runs[2];
  assert.deepEqual([lander.resume, lander.model, lander.effort], [undefined, 'sonnet', 'low'], "on another model, that model's level");
  assert.deepEqual([b.record('L1@lander').model, b.record('L1@lander').effort], ['sonnet', 'low']);
  assert.match(lander.prompt, /^You are the headless lander for task L1/);
  assert.match(lander.prompt, /Why it carries on: The land hit this: tests failed in a\.test\.mjs\./);
  assert.match(lander.prompt, /Commits on the branch:\n[0-9a-f]+ feat\(board\): add b/);
  assert.match(lander.prompt, /Diff stat against the base:\nb\.txt \| 1 \+/);
  assert.equal(b.thread('L1').filter((m) => m.line === 'fresh-builder').length, 1);
});

// docs/adr/2026-11-06-1100-only-typed-thread-messages-wake-the-orchestrator.md
// [Every agent resumes where it stopped](../docs/adr/2026-12-26-0019-every-agent-resumes-where-it-stopped.md)
test("Resume carries on the session of the grill a Hold stopped, and neither tap wakes a session", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'G2', title: 'Grill me', phase: 'discussing' }]);
  const { send, brief } = await b.start();
  await send('grill-more', { key: 't/G2', text: 'Ask about the footer' });
  await brief('G2', 'grill', 'Cover the footer on a phone.');
  assert.equal(b.runs.length, 1, 'the grill launches');
  assert.match(b.runs[0].prompt, /Ask about the footer/, 'the typed text goes to the planner');
  await send('card-hold', { key: 't/G2', hold: true, for: '1h' });
  assert.ok(b.record('G2').done, 'the hold closed the grill');
  await send('card-hold', { key: 't/G2', hold: false });
  assert.equal(b.runs.length, 2, 'the resume puts the grill back to work');
  assert.equal(b.runs[1].resume, b.runs[0].sessionId, 'in the session it had');
  assert.match(b.runs[1].prompt, /unblocked it\. Carry on where you stopped/);
  assert.doesNotMatch(b.runs[1].prompt, /Cover the footer on a phone\./, 'which has read its brief already');
  assert.deepEqual([b.record('G2').done, b.record('G2').pause], [undefined, undefined]);
});

test('a stale lander entry for an archived Done card is dropped, and the card stays archived', async (t) => {
  const home = emptyHome();
  const site = path.join(home, 'site');
  const data = path.join(site, 'data');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude', 'kickflip'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'kickflip', 'manifest.json'), JSON.stringify({ sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], github: 'owner/project', branch: 'main' } } }));
  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'D1', title: 'Landed', lane: 'done', closed_at: '2026-11-01T00:00:00.000Z' }, { id: 'T1', title: 'Other', lane: 'todo' }] }));
  await archiveCards(site, [{ key: 't/D1', closed_at: '2026-11-01T00:00:00.000Z' }]);
  fs.writeFileSync(path.join(data, 'landers.json'), JSON.stringify({ 't/D1': { verified: 'v1', pid: 2 ** 22 + 12345 } }));
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  assert.ok(!('t/D1' in JSON.parse(fs.readFileSync(path.join(data, 'landers.json'), 'utf8'))), 'the stale entry is dropped');
  assert.deepEqual((await readArchive(site)).map((a) => a.key), ['t/D1']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'items.json'), 'utf8')).items.map((i) => i.id), ['T1']);
  assert.equal(runs.length, 0);
});

// [Any agent delivers a page, and Visual asks the orchestrator to show it](../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)
// docs/adr/2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md
test("a page reader's brief has it start as its own agent, read the card and thread, fill the shell by the design rules, place it with visual add, which checks it scrolls, and finish, touching nothing else", () => {
  const b = 'kickflip board --site shop';
  const drawing = { ...card, repo: '/r/shop', agent: 'reader-e1', brief: { ...card.brief, report: 'page' } };
  const brief = readerBrief({ ...drawing, text: 'Draw the land queue' });
  for (const want of [
    'ENG-1', 'Make it go', '/s/waves/w/a1.md', `${b} builder start w/A1 --kind reader --agent reader-e1`, 'Draw the land queue',
    `Copy the visual shell, ${VISUAL_SHELL}`, 'captioned frame', 'natural size', "the shell's sample markup and the board's real classes", 'never restyle them', 'No board script', 'no dialog', 'nothing fixed or sticky',
    'Design rules', 'one accent colour', '390px and 1280px', 'scrolls to its end',
    `${b} visual add w/A1 --file`, '--title', `${b} builder done w/A1 --agent reader-e1`, 'CDN', 'Never push',
  ]) assert.ok(brief.includes(want), `the brief has ${want}`);
  assert.ok(!brief.includes('report post'), 'its page is its report');
  assert.ok(fs.existsSync(VISUAL_SHELL), 'the shell it names is in the repo');
  assert.ok(!brief.includes('question add') && !brief.includes('item set'), 'it posts no question and moves no task');
  assert.ok(!brief.includes('--implement') && !brief.includes('final visual') && !brief.includes('final artifact'), 'a visual marks no Start (docs/adr/2026-12-05-0100-a-prototype-pick-is-the-design-and-the-final-visual-goes.md)');
  assert.ok(brief.indexOf('visual add') < brief.indexOf(`${b} builder done`));
  assert.doesNotMatch(readerBrief(drawing), /The owner wrote/, 'with no text from the owner, the orchestrator\'s brief says what to draw');
});

// docs/adr/2026-11-07-0115-the-orchestrator-sorts-new-tasks-itself.md
test('a new task launches no agent: it arrives as a New card that waits on the orchestrator, which sorts it', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'A1', title: 'Filed', phase: 'discussing', lane: 'progress' }]);
  const { send } = await b.start();
  const { id } = await send('ask', { text: 'Make the header blue' });
  const filed = JSON.parse(fs.readFileSync(path.join(b.data, 'items.json'), 'utf8')).items.find((i) => i.from_ask === id);
  assert.deepEqual([filed.title, filed.lane, filed.phase], ['Make the header blue', 'todo', undefined]);
  const waits = JSON.parse(fs.readFileSync(path.join(b.data, 'orchestrator-waits.json'), 'utf8')).waits;
  assert.ok(waits.some((w) => w.key === `t/${filed.id}` && w.kind === 'intake'), 'the intake wait');
  assert.equal(b.runs.length, 0);
  assert.equal(fs.existsSync(path.join(b.data, 'intake-runs.json')), false);
});

test("the owner's visual request launches nothing; a page reader the orchestrator briefs for it launches on Sonnet beside the card's build, with the owner's words, and a second waits for the first to finish", async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'V1', title: 'Show me', lane: 'progress' }]);
  fs.mkdirSync(path.join(b.data, 'agents'), { recursive: true });
  const build = { kind: 'claude', model: 'opus', started: new Date().toISOString(), worktree: { path: b.clone } };
  fs.writeFileSync(path.join(b.data, 'agents', 'V1.json'), JSON.stringify(build));
  const { board, send, brief } = await b.start();
  await send('visual-request', { key: 't/V1', text: 'Draw the queue' });
  assert.equal(b.runs.length, 0, 'the tap launches nothing');
  assert.deepEqual([b.item('V1').lane, b.item('V1').briefs, b.item('V1').visual_requests.map((r) => r.text)], ['progress', undefined, ['Draw the queue']]);
  await brief('V1', 'reader', 'The land queue as a flow, oldest first.', 'page');
  assert.equal(b.runs.length, 1, 'the reader launches beside the build');
  const [run] = b.runs;
  const agent = /"agent":"(reader-\d+)"/.exec(run.prompt)[1];
  assert.equal(run.cwd, b.clone);
  assert.ok(run.prompt.includes(`builder_start {"key":"t/V1","kind":"reader","agent":"${agent}"}`));
  assert.match(run.prompt, /The land queue as a flow, oldest first\.[^]*Draw the queue/);
  assert.equal(run.model, 'sonnet');
  const reader = b.record(`V1@${agent}`);
  assert.deepEqual([reader.kind, reader.model, reader.dispatched, reader.brief.brief.heading, reader.brief.brief.report], ['reader', 'sonnet', 'hub', 'Brief for reader round 1', 'page']);
  assert.deepEqual(b.record('V1'), build, "the build's record is untouched");
  assert.ok(reader.session?.log, 'the launch records the run');

  fs.appendFileSync(path.join(b.data, 'threads', 't__V1.jsonl'), JSON.stringify({ ts: new Date().toISOString(), who: 'claude', kind: 'visual', text: 'The land queue', link: 'visuals/V1/the-land-queue.html' }) + '\n');
  await brief('V1', 'reader', 'Now the review lane.', 'page');
  assert.equal(b.runs.length, 1, 'the second waits while the first runs');
  fs.writeFileSync(path.join(b.data, 'agents', `V1@${agent}.json`), JSON.stringify({ ...b.record(`V1@${agent}`), done: new Date().toISOString() }));
  await wrote(board, path.join(b.data, 'agents', `V1@${agent}.json`));
  assert.equal(b.runs.length, 2, 'the second launches once the first is done');
  assert.doesNotMatch(b.runs[1].prompt, new RegExp(`"agent":"${agent}"`));
  assert.match(b.runs[1].prompt, /Now the review lane\./);
  assert.match(b.runs[1].prompt, /the one it revises: visuals\/V1\/the-land-queue\.html\./, "the task's visuals, for one it revises");
});

// docs/adr/2026-12-20-2253-a-planner-past-todo-runs-beside-the-build.md
test("a typed grill or prototype on an In Progress task launches from its brief beside the live build, whose record, lane and phase stay, and a Done task refuses it in words", async (t) => {
  const kinds = [['grill-more', 'grill'], ['prototype-request', 'prototype']];
  const b = oneLaunchBoard(t, [...kinds.map(([, kind], i) => ({ id: `B${i}`, title: `Build with a ${kind}`, lane: 'progress', phase: 'building' })), { id: 'D1', title: 'Shipped', lane: 'done' }]);
  fs.mkdirSync(path.join(b.data, 'agents'), { recursive: true });
  const build = { kind: 'claude', model: 'opus', started: new Date().toISOString(), worktree: { path: b.clone } };
  kinds.forEach((_, i) => fs.writeFileSync(path.join(b.data, 'agents', `B${i}.json`), JSON.stringify(build)));
  const { send, brief } = await b.start();
  // The board's start sets each build's phase from its own lines, reading with none.
  assert.deepEqual(kinds.map((_, i) => b.item(`B${i}`).phase), kinds.map(() => 'reading'));
  for (const [i, [request, kind]] of kinds.entries()) {
    await send(request, { key: `t/B${i}`, text: 'Look at the races' });
    assert.deepEqual([b.item(`B${i}`).lane, b.item(`B${i}`).phase, b.item(`B${i}`).briefs.map((x) => x.kind)], ['progress', 'reading', [kind]], kind);
    await brief(`B${i}`, kind, 'Cover the land queue.');
    assert.equal(b.runs.length, i + 1, `the ${kind} launches beside the build`);
    const { prompt } = b.runs[i];
    const agent = new RegExp(`"agent":"(${kind}-\\d+)"`).exec(prompt)[1];
    assert.match(prompt, /Cover the land queue\.[^]*Look at the races/);
    const run = b.record(`B${i}@${agent}`);
    assert.deepEqual([run.kind, run.beside, run.dispatched, Boolean(run.session?.log)], [kind, true, 'hub', true]);
    assert.deepEqual(b.record(`B${i}`), build, "the build's record is untouched");
    assert.deepEqual([b.item(`B${i}`).lane, b.item(`B${i}`).phase, b.item(`B${i}`).briefs], ['progress', 'reading', undefined]);
    assert.match((await send(request, { key: 't/D1' })).error, /is Done, so nothing can run on it/);
  }
  assert.deepEqual([b.item('D1').briefs, b.runs.length], [undefined, kinds.length]);
});

// docs/adr/2026-11-06-0425-the-implementer-limit-counts-agents-and-a-card-spawns-helpers.md
test("a helper's brief gives it the task as its own agent, in its worktree when it writes, read-only otherwise, and has it hand back with done --text", () => {
  const b = 'kickflip board --site shop';
  const writing = helperBrief({ ...card, agent: 'tests', task: 'Write the scroll tests in board/ui.test.mjs', writes: true, cwd: '/wt/A1-tests' });
  for (const want of [
    'ENG-1', 'Make it go', 'Write the scroll tests in board/ui.test.mjs', '/wt/A1-tests', `${b} builder start w/A1 --kind helper --agent tests`,
    `${b} builder progress w/A1 --agent tests --phase`, 'commit your work there', `${b} builder done w/A1 --agent tests --text`, 'Never push',
  ]) assert.ok(writing.includes(want), `the helper brief has ${want}`);
  assert.ok(!writing.includes('builder call') && !writing.includes('question add'), 'a helper records no calls and asks no questions');
  const reading = helperBrief({ ...card, agent: 'survey', task: 'Find every caller', writes: false, cwd: '/r/shop' });
  assert.match(reading, /change no files there and commit nothing/);
  assert.ok(!reading.includes('commit your work'));
  const build = builderBrief(card);
  for (const want of [`${b} agent launch w/A1 --name`, '--writes', `${b} agent wait w/A1 --name`, `${b} agent merge w/A1 --name`]) assert.ok(build.includes(want), `the builder brief has ${want}`);
  assert.match(build, /The Agent tool's subagents share your folder, so use them only to read, search and measure; a helper with --writes, in its own worktree, is the one for writing code in parallel\./);
});

// docs/adr/2026-11-11-1700-commits-are-conventional-and-name-their-card-in-a-refs-trailer.md
test("a builder's, a lander's and a writing helper's brief give the commit standard, the card's ticket in a Refs trailer and never in the subject, and the builder titles a PR with --title", () => {
  const ticketed = { ...card, ticket: 'ENG-1' };
  const build = builderBrief(ticketed);
  const helper = helperBrief({ ...ticketed, agent: 'tests', task: 'x', writes: true, cwd: '/wt/A1-tests' });
  for (const brief of [build, helper, landerBrief(ticketed)]) {
    assert.ok(brief.includes(standardWords('ENG-1')), brief);
    assert.ok(brief.includes('"Refs: ENG-1"'));
    assert.ok(!brief.includes('"ENG-1: <'), 'no subject starts with the ref');
  }
  assert.ok(build.includes(`--title "<type>(<scope>): <what the PR does>"`), build);
});

// docs/adr/2026-11-24-2100-outside-text-cites-only-external-refs-and-a-subject-ends-with-its-ticket.md
test("a card with no ticket gets a brief with no Refs line, and a builder's brief keeps task keys out of the PR's title and body", () => {
  for (const brief of [builderBrief(card), landerBrief(card), helperBrief({ ...card, agent: 'tests', task: 'x', writes: true, cwd: '/wt/A1-tests' })]) {
    assert.ok(brief.includes(standardWords(null)), brief);
    assert.ok(!brief.includes('"Refs: '), brief);
  }
  assert.match(builderBrief(card), /The PR's title and body, like a commit message, leave the board: name no work in them that never left it\./);
});

// docs/adr/2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md
test('a writing helper launches at once, its card In Progress already holding the slot, in its own worktree off the card branch', async (t) => {
  const b = oneLaunchBoard(t, [{ id: 'V1', title: 'Split me', lane: 'progress' }]);
  fs.writeFileSync(path.join(b.site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 't' }));
  fs.writeFileSync(path.join(b.home, '.claude', 'kickflip', 'settings.json'), JSON.stringify({ tasksInProgress: 1 }));
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const cardTree = path.join(b.home, '.claude', 'kickflip', 'worktrees', 'shop', 'V1');
  git(b.clone, 'worktree', 'add', '--quiet', '-b', 'V1', cardTree, 'main');
  fs.mkdirSync(path.join(b.data, 'agents'), { recursive: true });
  const main = { kind: 'claude', model: 'opus', started: new Date().toISOString(), worktree: { path: cardTree, branch: 'V1', repo: b.clone } };
  const write = (name, value) => fs.writeFileSync(path.join(b.data, 'agents', `${name}.json`), JSON.stringify(value));
  write('V1', main);
  const { board } = await b.start();
  write('V1@tests', { label: 'tests', kind: 'helper', task: 'Write the split tests', writes: true, model: 'sonnet', requested: new Date().toISOString() });
  await wrote(board, path.join(b.data, 'agents', 'V1@tests.json'));
  assert.equal(b.runs.length, 1, 'the helper launches with the one slot full');
  const [run] = b.runs;
  const tree = path.join(b.home, '.claude', 'kickflip', 'worktrees', 'shop', 'V1-tests');
  assert.equal(fs.realpathSync(run.cwd), fs.realpathSync(tree));
  assert.match(run.prompt, /builder_start \{"key":"t\/V1","kind":"helper","agent":"tests"\}/);
  assert.match(run.prompt, /Write the split tests/);
  assert.equal(run.model, 'sonnet');
  const helper = b.record('V1@tests');
  assert.deepEqual([helper.kind, helper.dispatched, helper.task, helper.writes, helper.worktree.branch], ['helper', 'hub', 'Write the split tests', true, 'V1-tests']);
  assert.equal(git(tree, 'rev-parse', 'HEAD'), git(cardTree, 'rev-parse', 'HEAD'), "it branches from the task's branch");
  assert.ok(helper.session?.log, 'the launch records the run');
});

// docs/adr/2026-11-14-1530-a-land-reruns-an-untouched-failing-test-on-main.md
test("a builder's brief says a timing taken while the host is busy is provisional, and its call says so", () => {
  const brief = builderBrief(card);
  assert.ok(brief.includes('while the host is busy') && brief.includes('is provisional'), 'the brief marks a busy-host timing provisional');
  assert.ok(brief.includes('"Provisional: <timing>, taken while the host was busy"'), 'and gives the call its words');
});

// [One heavy job runs at a time on the host](../docs/adr/2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)
// [Only lands, benchmarks and Builds take turns](../docs/adr/2026-12-31-1130-only-lands-benchmarks-and-builds-take-turns.md)
test("a builder's, a planner's and a reader's brief run a heavy command with turn, and a benchmark alone", () => {
  const planner = /** @type {any} */ ({ ...card, kind: 'grill', repo: '/r/shop' });
  for (const brief of [builderBrief(card), plannerBrief(planner), readerBrief({ ...planner, agent: 'reader' })]) assert.match(brief, /turn -- <command>`: it starts at once.*Run a benchmark with --quiet: it runs alone/);
});

// [A Chrome ends with the process that started it](../docs/adr/2026-12-30-1752-a-chrome-ends-with-the-process-that-started-it.md)
test('the briefs of agents that may take a screenshot point at startChrome, by the path any repo can import it from', () => {
  const planner = /** @type {any} */ ({ ...card, kind: 'grill', repo: '/r/shop' });
  const starts = `\`startChrome(<a new folder>)\` from ${fileURLToPath(new URL('../shared/chrome.mjs', import.meta.url))}`;
  const helper = helperBrief({ ...card, agent: 'tests', task: 'x', writes: true, cwd: '/wt/A1-tests' });
  for (const brief of [builderBrief(card), plannerBrief(planner), readerBrief({ ...planner, agent: 'reader' }), helper]) assert.ok(brief.includes(starts), brief);
  for (const brief of [landerBrief(/** @type {any} */ (card)), rebaseBrief({ ...card, pr: 3 })]) assert.ok(!brief.includes('startChrome'), 'a run that takes none is told nothing');
});

test('a grill and a prototype planner brief tell the planner a question and its options stand alone, its visual or prototype carried as url', () => {
  const rule = /A question stands alone: its context and each option.s label and detail are answerable as they stand, with no code or label defined elsewhere/;
  for (const kind of ['grill', 'prototype']) {
    const brief = plannerBrief({ ...card, kind, repo: '/r/shop', brief: { text: 'Settled: x.' } });
    assert.match(brief, rule, kind);
    assert.match(brief, /carries that page as its url/, kind);
  }
});
