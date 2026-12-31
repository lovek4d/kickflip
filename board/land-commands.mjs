// The board commands that test and land a task's build, merge its PRs and run its build script.
import path from 'node:path';
import { BoardError } from './checks.mjs';
import { UsageError } from './command-flags.mjs';
import { KEY, oneOf, path as file, value, words } from './command-record.mjs';
import { card, runs, store, worktrees } from './command-store.mjs';
import { LINE_WORDS } from './line-length.mjs';

const readyLands = () => import('./ready-land.mjs');
const stop = () => import('./stop.mjs');

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const LAND_COMMANDS = {
  land: {
    says: "Makes the task's build ready to land and returns at once; the board lands it next: it squashes the worktree into one commit, rebases it, runs the node tests the change affects and fast-forwards the board's branch (or pushes its branch and draft PR on a GitHub board), then closes the task. The outcome comes as the task's thread line and event; a refused land resumes the task's builder. Refuses uncommitted changes, an off-standard subject, or a task already landing, saying why.",
    more: 'The board\'s branch is the one its builders branch from, else main. It prints one line per step, and refuses unless the repo has that branch checked out, naming it; a worktree that adds no commit, or commits that change nothing; a new ADR named with a number instead of a timestamp; a "# Conflicts:" note; and what closing the task would refuse. The commit has the first commit\'s subject (builder done\'s --title in its place) and detail over Refs: <ref> and each Co-Authored-By once. The rebase refuses on a conflict and is undone. The tests run as test runs them: a failure names each failing test, with the TAP output under ~/.claude/kickflip/logs. After the fast-forward it pushes as builder done\'s finish does and removes the worktree and its branch. It restarts nothing: the hub restarts what runs new code once idle. One land runs at a time on the host; a second refuses, naming the task landing. With Auto merge off the task waits for the owner\'s Merge. Without --site it lands at once, closes no task, takes no --text or --owner-step and never pushes.',
    args: [KEY],
    flags: {
      text: words('what was checked: the closing line', { required: true }),
      repo: file('the repo, when the builder record keeps no worktree', { value: '<dir>', more: 'The worktree is then ~/.claude/kickflip/worktrees/<id>.' }),
      dir: file('the worktree', { value: '<dir>', more: "Naming the task's own is the same as leaving it out. An item file's folder off the board also goes here: its builder record names the worktree." }),
      'owner-step': value(`a step only the owner can do once it lands, ${LINE_WORDS}; the task waits In Review on it`, { value: '<step>', more: "It waits until the owner's Done, or until its --check passes, as builder done takes both." }),
      check: value('with owner-step: the read-only check that closes the task once the step is done', { value: '"<name> <args>"' }),
    },
    refusesCopy: true,
    said: async (site, [key], f, result) => (!site ? null : result?.said ? `${await card(site, key)}: ${result.said}`
      : f['owner-step'] === undefined ? `${await card(site, key)}: landed and done`
      : `${await card(site, key)}: landed; waits on the owner step "${f['owner-step'].trim()}"`),
    run: async (site, [key], f) => {
      if (site && f.text === undefined) throw new UsageError(`land needs --text "<what was checked>", which closes ${key} as done once it lands`);
      if (!site && f.text !== undefined) throw new UsageError('--text closes the task, which needs --site');
      if (!site && f['owner-step'] !== undefined) throw new UsageError('--owner-step keeps a board task open, which needs --site');
      if (f.check !== undefined && f['owner-step'] === undefined) throw new UsageError('--check goes with --owner-step: it is the code check that closes the task once the step is done');
      // --dir naming the task's own worktree is the same as leaving it out.
      if (site) return (await readyLands()).typedLand(site, key, { text: f.text, ownerStep: f['owner-step'], check: f.check, repo: f.repo, dir: f.dir && await runs.keepsTree(site, key, f.dir) ? undefined : f.dir });
      return (await import('./land-marker.mjs')).landingAlone(key, async () => {
        await store.checkCallsVerified(site, key, f);
        const recorded = await store.recordedWorktree(site, key, f);
        const { repo, ...on } = worktrees.builderRepo(site, { repo: f.repo ?? recorded?.repo });
        const { id } = store.parseKey(key);
        const tree = { path: worktrees.worktreePath(site, id), branch: id, ...recorded, repo: path.resolve(repo), ...on };
        await (await import('./land.mjs')).landInTurn({ ...tree, site });
        const kept = await worktrees.removeClosedWorktree(tree, tree);
        return { lines: kept ? [`kept its worktree ${tree.path}: ${kept}`] : [`worktree removed: ${tree.path}`, `branch deleted: ${tree.branch}`] };
      });
    },
  },
  'land run': {
    says: "The board server's own: its land pass runs this for each build ready to land, one land a task at a time, as land's steps say, closing the task with the words the build was made ready with.",
    more: "Refuses a task with no build waiting to land. A refused land resumes the task's builder. Run land or builder verified instead.",
    args: [KEY],
    tool: false,
    needsSite: true,
    refusesCopy: true,
    said: async (site, [key], f, result) => `${await card(site, key)}: ${result.said}`,
    run: async (site, [key]) => (await readyLands()).landReady(site, key),
  },
  'land stop': {
    says: "Stops the task's land and its suite, and the board lands it no more until lander restarts it; refuses while the land fast-forwards main.",
    more: "The task reads its land failed. One a headless lander or fix run runs stops that agent as agent stop does. The land that the Merge tap of a task waiting on it started stops alone, leaving the land queue, and the task's Merge shows again, reading \"land stopped by orchestrator\". Refuses a land in a session the board didn't launch.",
    args: [KEY],
    needsSite: true,
    run: async (site, [key], f, { ps, grace }) => (await stop()).stopLand(site, key, { ps, grace }),
  },
  'land queue': {
    says: "Prints the host's land queue in order: the land running, then each waiting, \"(Force run)\" or \"(bumped)\" on one that goes ahead by it.",
    read: true,
    run: async () => (await stop()).queueLines(),
  },
  lander: {
    says: "Restarts a task's land, as after its lander faulted: the board lands it within a minute. Refused with no open record and no lander.",
    more: "Also for a land that failed or didn't reach origin. An open record closes as handed back, the server forgets its last land, and its next pass lands it with its relaunch to spend again. A land its builder was to fix lands as the build is, without that resume. A land due is enough to restart; refused while the task is landing (land stop ends that).",
    args: [KEY],
    needsSite: true,
    refusesCopy: true,
    run: async (site, [key]) => {
      await runs.restartLander(site, key);
      return { lines: [`${await card(site, key)} is handed back again; the board lands it within a minute`] };
    },
  },
  merge: {
    says: "Merges the task's PRs once each is approved, green and CLEAN, and records it merged; refuses naming each reason. On a task with no PR, rebases, reruns the tests and fast-forwards.",
    more: "It squashes each (gh pr merge --squash) in the task's order, by the test the Merge button uses; a merged or closed PR is left as it is. A reason reads as \"pending: 2 checks\", and a refusal also goes in the thread while the owner's Merge waits. A task with no PR must be waiting for the owner's Merge, whose tap runs this: it rebases onto the base as it is now, then pushes and closes the task, and a conflict or failing tests launch a headless lander that lands it.",
    args: [KEY],
    flags: {
      'after-approval': value('why commits after the newest approval are trivial', { value: '"<why trivial>"', more: 'Such commits are refused without it; the closing line says so.' }),
      confirmed: value("for a task with manual steps, the event id of the owner's message saying they are done, as item thread prints it", { value: '<event id>', more: 'Refused without it; its words go in a thread line.' }),
    },
    refusesCopy: true,
    said: async (site, [key], f, result) => `${await card(site, key)}: ${result?.said ?? 'merged'}`,
    run: async (site, [key], f) => (await import('./hand-merge.mjs')).handMerge(site, key, { afterApproval: f['after-approval'], confirmed: f.confirmed }),
  },
  test: {
    says: "Runs only the test files the change in the worktree adds or edits since its merge base with base, and fails naming each failing test. In a repo with its own test script it runs nothing and says so: that script runs only as the task lands and overnight, so test the change with the repo's own tools. With file, runs those test files instead, such as the ones a failed land names. It waits while the host is busy. New words for the task's builder stop it, with no result and no failure. A run still going after 45 seconds runs on and the call says so: call it again with the same inputs to wait on it.",
    more: "The change is its commits, uncommitted edits and untracked files; the land runs the tests it affects. It says how many it runs, or that there are none, and passes. The TAP output of a failure is saved under ~/.claude/kickflip/logs. With --site, for the task whose open build keeps that worktree, it writes its start and result in the task's status log and its progress every 2 minutes on the live status only, and a bumped task's run doesn't wait for a quiet host. The 45 seconds are a tool call's.",
    flags: {
      dir: file('the worktree', { required: true, value: '<dir>', more: 'The CLI takes the current folder without it.' }),
      base: value('the branch the change is measured from, main by default', { value: '<branch>' }),
      file: file("each test file to run in place of the change's own", { value: '<test file>', list: true, more: 'From --dir, or absolute.' }),
    },
    run: async (site, _, f) => (await import('./test-command.mjs')).testBuild(site, f),
  },
  'test answer': {
    says: "Answers tests past their repo's time limit, which their wait names. normal: they are only slow, so once the run ends the limit becomes its length plus 25%. leave: this run goes on and the limit stays. stop: the run ends now, and its land or hand-back refuses. Look for a bad pattern in what grew first, and file a task for one.",
    more: "The nightly suite's is answered by its run id. The run waits for an answer until the orchestrator has been idle 15 minutes, then stops.",
    args: [
      { ...value('the task, <file>/<id>, or the run id the wait names'), name: 'run', label: 'file/id|run-id', task: true },
      { ...oneOf(['normal', 'leave', 'stop'], 'your answer'), name: 'choice', label: 'normal|leave|stop' },
    ],
    flags: {
      text: words(`why, ${LINE_WORDS}: the thread's line`, { required: true }),
      fix: words('with stop: what the builder should fix, whole', { more: 'It goes in the refusal the builder gets, which its notes keep, and not on the line.' }),
    },
    needsSite: true,
    run: async (site, [target, choice], f) => {
      if (f.text === undefined) throw new UsageError(`test answer takes --text: why, ${LINE_WORDS}`);
      return (await import('./test-watch.mjs')).answerTests(site, target, choice, f.text, f.fix);
    },
  },
  'main fix': {
    says: "Names the open task that fixes the failing main, which answers that wait. The wait comes back when main fails another test, or still fails an hour after the task is done. A release is refused until main passes.",
    args: [KEY],
    needsSite: true,
    run: async (site, [key]) => (await import('./main-wait.mjs')).answerMain(site, key),
  },
  build: {
    says: "Asks the hub to run the task's build script; prints started and exits. Only on the owner's ask, which asked names.",
    more: "install is an alias. Only the owner's Build starts a task run otherwise. The owner's words go in a thread line on the task. The hub records data/try/<file>__<id>.log and writes failures to the thread. Web Visit opens https://<host>:<try port>/ at its root.",
    args: [KEY],
    flags: { asked: value("the event id of the owner's message on this board that asked for it, as item thread prints it", { required: true, value: '<event id>', more: 'Their ask, task message or answer note: the id after "love".' }) },
    needsSite: true,
    refusesCopy: true,
    run: async (site, [key], f) => {
      store.parseKey(key);
      const asked = await store.askedGate(site, key, f.asked);
      try {
        const r = await fetch(`http://127.0.0.1:${process.env.KICKFLIP_HUB_PORT || 4500}/_hub/build`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ route: path.basename(site), key }), signal: AbortSignal.timeout(10_000),
        });
        const out = await r.json();
        if (!r.ok) throw new BoardError(out.error || 'The hub refused the build.');
        await store.appendStatus(site, key, 'run-words', { words: asked });
        return { lines: ['started'] };
      } catch (e) {
        if (e instanceof BoardError) throw e;
        throw new BoardError(`Could not start the build: ${e.message}`);
      }
    },
  },
  'main set': {
    says: "Publishes main's app install.",
    more: 'It is kept in data/main.json.',
    flags: { install: value('the install URL', { required: true, value: '<url>' }), 'install-sha': value('the head it was built from', { value: '<sha>' }) },
    run: (site, _, f) => store.setMainInstall(site, { install: f.install, installSha: f['install-sha'] }),
  },
};
LAND_COMMANDS.install = LAND_COMMANDS.build;
