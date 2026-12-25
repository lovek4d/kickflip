// The board commands on the board itself: its settings, description, rules, schedules, reviewers and scripts, its
// questions to other boards, its reviews of incoming PRs, and what a fresh orchestrator session reads.
import fs from 'node:fs';
import path from 'node:path';
import { boardAt } from '../hub/boards.mjs';
import { readScript, savedScriptLines, writeScript } from './build-script.mjs';
import { UsageError, readInput } from './command-flags.mjs';
import { KEY, MINUTES, on, path as file, value, words } from './command-record.mjs';
import { card, store } from './command-store.mjs';
import { readEvents } from './files.mjs';
import { readBoardSettings } from './settings.mjs';

const schedules = () => import('./schedules.mjs');
const nameOf = (route) => (route.includes('/') ? route : `/${route}`);

/** @type {import('./command-record.mjs').Arg} */
const INCOMING = { ...value("the PR: owner/repo#<n>, its URL or a number in the board's repo"), name: 'pr' };
const REVIEWERS = value("each reviewer: their name on the hub's list, Slack member ID or GitHub login", { value: '<n>', list: true });
/** @type {import('./command-record.mjs').Arg} */
const RULE = { ...value("the rule's id"), name: 'id' };
/** @type {import('./command-record.mjs').Arg} */
const SCHEDULE = { ...value("the schedule's id"), name: 'id' };
const HUB_RULE = on('a hub rule');
const FIRES = words('the task each fire files');
const reviewers = (how) => (site, _, f) => {
  if (!f.name?.length && how !== 'set') throw new UsageError(`reviewers ${how} needs --name <reviewer>`);
  return store.pickReviewers(site, how, f.name || []);
};
const ruleOf = (f) => `${f.hub ? 'hub' : 'board'} rule`;

/** @type {Record<string, import('./command-record.mjs').Command>} */
export const BOARD_COMMANDS = {
  // docs/adr/2026-11-17-2330-an-idle-orchestrator-restarts-fresh-once-its-prompt-cache-lapses.md
  brief: {
    says: "What a fresh orchestrator session reads after its join: In Progress cards with builder state, cards waiting on the owner, idle Todo cards, the owner's messages, asks and answers of the last 24 h, and the memory index.",
    more: "The index is of the board session's folder. The open waits print on the watcher's first wake.",
    read: true,
    needsSite: true,
    run: async (site) => {
      const { briefLines, memoryFile } = await import('./brief.mjs');
      const repo = boardAt(site)?.owner?.repo;
      const memory = repo ? memoryFile(repo) : null;
      return { lines: briefLines({
        route: path.basename(site), cards: [...(await (await import('./snapshot.mjs')).builtCards(site)).values()], events: await readEvents(site),
        memory: memory ? { file: memory, exists: fs.existsSync(memory) } : { file: 'none, since the board session has no folder recorded', exists: true }, now: new Date(),
      }) };
    },
  },
  // docs/adr/2026-12-04-1409-a-waits-next-step-can-be-read-again.md
  waits: {
    says: 'Prints each wait open on the orchestrator in full, with its next step, or those of the named tasks alone: how a session that has compacted reads them again.',
    more: "Each is the watcher's waits line, which the watcher prints in full only once while it is unchanged.",
    args: [{ ...value('tasks, <file>/<id> or a ref'), name: 'keys', label: 'file/id', list: true, optional: true }],
    read: true,
    needsSite: true,
    noStore: true,
    run: async (site, tasks) => (await import('../bin/event-lines.mjs')).waitsAgain(site, tasks),
  },
  // docs/adr/2026-12-25-0242-the-standing-words-print-once-while-a-context-lasts.md
  standing: {
    says: "Prints the standing words whole: the hub's and the board's rules, the board's settings and the instruction to keep the terminal quiet.",
    more: "The watcher prints them on a session's first wake and the first after its context was compacted, and only what changed between those.",
    read: true,
    needsSite: true,
    noStore: true,
    run: async (site) => ({ lines: Object.values(await (await import('../bin/standing-words.mjs')).standingWords(site)) }),
  },
  // docs/adr/2026-11-15-0200-a-board-asks-another-board-and-its-orchestrator-answers.md
  ask: {
    says: "Asks another board's orchestrator a one-line question, when this repo doesn't explain why something is the way it is and that board owns it; only boards on this hub. Prints its id: carry on, and read the answer with asks.",
    more: "There it shows in the New strip and waits on its orchestrator, which answers with answer; while none listens it stays queued. Prints \"asked /<route>: <id>\". Hubs don't talk to each other.",
    args: [{ ...value('the board, from boards'), name: 'route' }, { ...value('the question, one line'), name: 'question', rest: true }],
    flags: { from: value('the task asking, <file>/<id>', { value: '<file>/<id>', more: 'It gets a quiet "Asked <route>: <question>" line, then the answer as that board\'s message.' }) },
    needsSite: true,
    said: (site, [route], f, { id }) => `asked ${nameOf(route)}: ${id}`,
    run: (site, [route, question], f) => store.askBoard(site, route, question, { from: f.from }),
  },
  asks: {
    says: 'Prints each question this board asked another, then its answer or why it waits. With wait, blocks until every one is answered.',
    more: 'It waits on "/<route>\'s orchestrator", or reads "queued" while none listens there.',
    flags: { wait: on('block until each is answered'), timeout: MINUTES },
    read: true,
    needsSite: true,
    run: (site, _, f) => store.listBoardAsks(site, f),
  },
  // docs/adr/2026-12-05-0202-hubs-stop-talking-over-the-tailnet.md
  boards: {
    says: "Lists this hub's boards as \"<route>: <title>\": the routes ask takes.",
    read: true,
    run: () => store.listAllBoards(),
  },
  answer: {
    says: 'Answers a question another board asked this one (its waits line names it), from what this board knows: ends the wait, posts the answer on the asking task and wakes that board.',
    more: 'Its New strip entry ends too.',
    args: [{ ...value("the question's id"), name: 'ask', label: 'askId' }],
    flags: { text: words('the answer, links welcome', { required: true }) },
    needsSite: true,
    said: (site, [id], f, { route }) => `answered ${nameOf(route)}'s question ${id}`,
    run: (site, [id], f) => store.answerBoardAsk(site, id, f.text),
  },
  'review overlap': {
    says: "What a review of a teammate's PR reads first: the open and landed tasks touching its files and their notes' lines on them, the reviews already on it, the read time review post takes, and whether a line-level review is due.",
    more: 'The active tasks are those whose worktree changes its files, the landed ones those on main since it branched. It gives every review and comment on it. A line-level review is not due when a bot reviewed or left inline comments, and waits while CI runs.',
    args: [INCOMING],
    read: true,
    needsSite: true,
    run: async (site, [pr]) => (await import('./review-overlap.mjs')).reviewOverlap(site, pr),
  },
  'review post': {
    says: "Posts the session's words as one Comment review on an incoming PR, signed and marked, and records it posted. Refuses a PR others posted on after read-at, and words carrying the header or marker; prints the review's link.",
    more: 'Never an approval or a request for changes. It posts at the PR\'s listed head, as the board\'s github-login (else gh\'s account), under "Claude review from the <board title> board", ending with the signature and the <!-- claude-bridge --> marker. The PR must be one the hub listed in data/incoming.json or reviewed before, or any PR --task names.',
    args: [INCOMING],
    flags: {
      file: file('the review, markdown', { required: true, value: '<review.md>' }),
      'read-at': value('the time review overlap printed', { required: true, value: '<time>', more: 'It is when you read the PR, so a review that landed since is caught.' }),
      task: value('the task that named the PR, <file>/<id>', { value: '<file>/<id>', more: "Such as a teammate's \"take a look at <link>\" from Slack: posted at the head GitHub reads now and recorded nowhere; reply to the task's message with the link it prints, which reaches Slack when that message names kickflip." }),
    },
    run: async (site, [pr], f) => {
      if (f.file === undefined) throw new UsageError('review post needs --file <review.md>');
      if (f['read-at'] === undefined) throw new UsageError('review post needs --read-at <time>, when you read the PR, so a review that landed since is caught');
      const review = readInput(f.file);
      await store.refuseCites(site, [review]);
      return store.postIncomingReview(site, pr, { words: review, readAt: f['read-at'], task: f.task });
    },
  },
  'review record': {
    says: "Records the session's review of an incoming PR not posted through review post: posted for one it says nothing on, needs while it waits on the owner (it then reads action needed).",
    more: 'Takes --text or --file. It is kept in data/reviews.json. Same PRs as review post without --task.',
    args: [INCOMING],
    flags: {
      state: value('posted or needs', { required: true, value: 'posted|needs' }),
      text: words('the review, markdown'),
      file: file('the review, markdown, in place of text'),
    },
    said: (site, [pr], f) => `review of PR #${pr} recorded: ${f.state === 'needs' ? 'needs you' : 'posted'}`,
    run: (site, [pr], f) => {
      if ((f.text === undefined) === (f.file === undefined)) throw new UsageError('review record takes --text or --file');
      return store.recordReview(site, pr, { state: f.state, text: f.text ?? readInput(f.file) });
    },
  },
  'reviewers list': {
    says: "Prints the hub's reviewer list, one \"<picked|-> <name> · Slack <member|none> · GitHub <login|none>\" line each: picked ones are this board's reviewers.",
    more: 'The list is Hub settings › Reviewers.',
    read: true,
    needsSite: true,
    run: (site) => store.listReviewers(site),
  },
  'reviewers set': {
    says: "Replaces the board's reviewers with people picked from the hub's reviewer list; none clears them.",
    flags: { name: REVIEWERS },
    needsSite: true,
    run: reviewers('set'),
  },
  'reviewers add': {
    says: "Picks more of the hub's reviewer list as this board's reviewers.",
    flags: { name: { ...REVIEWERS, required: true } },
    needsSite: true,
    run: reviewers('add'),
  },
  'reviewers remove': {
    says: "Drops people from this board's reviewers; they stay on the hub's list.",
    flags: { name: { ...REVIEWERS, required: true } },
    needsSite: true,
    run: reviewers('remove'),
  },
  'rules list': {
    says: 'Prints the hub\'s rules, then the board\'s, one "<hub|board> <id> <owner|claude> <text>" line each.',
    more: "The board's need --site.",
    read: true,
    run: (site) => store.listRules(site),
  },
  'rules add': {
    says: 'Adds a rule to the board, or with hub to every board; prints its id.',
    more: "It is kept in board.json, or the hub's settings.json.",
    flags: {
      text: words('the rule', { required: true }),
      hub: on('a hub rule, for every board'),
      by: value("claude when you codify one on the owner's word", { value: 'claude' }),
    },
    said: (site, _, f) => `${ruleOf(f)} added`,
    run: (site, _, f) => store.addRuleTo(site, f),
  },
  'rules edit': {
    says: 'Rewords a rule, keeping who added it.',
    args: [RULE],
    flags: { text: words('its new words', { required: true }), hub: HUB_RULE },
    said: (site, [id], f) => `${ruleOf(f)} ${id} reworded`,
    run: (site, [id], f) => store.editRuleIn(site, id, f),
  },
  'rules remove': {
    says: "Removes a rule; refuses an id the list doesn't have.",
    args: [RULE],
    flags: { hub: HUB_RULE },
    said: (site, [id], f) => `${ruleOf(f)} ${id} removed`,
    run: (site, [id], f) => store.removeRuleFrom(site, id, f),
  },
  'schedule list': {
    says: 'Prints the board\'s schedules, one "<id> · <cadence> · next <time> · last <task> · <text>" line each.',
    read: true,
    needsSite: true,
    run: async (site) => (await schedules()).listSchedules(site),
  },
  'schedule add': {
    says: "Adds a schedule: each fire files its text as a task to build, staged for you to judge, skipped while the last fire's task isn't Done.",
    more: "It is kept in board.json. You size the task, which is related to the last fire's.",
    args: [SCHEDULE],
    flags: {
      cadence: value('"every <n>m|h" (15m at least) or "at HH:MM [daily|weekdays|mon,wed,…]"', { required: true, value: '<c>', more: 'With every, the first fire comes at once.' }),
      text: { ...FIRES, required: true },
    },
    needsSite: true,
    said: (site, [id], f, { schedules: list }) => `schedule ${id} added: ${f.cadence}, first fire ${list.find((s) => s.id === id).due_at}`,
    run: async (site, [id], f) => (await schedules()).addSchedule(site, id, f),
  },
  'schedule set': {
    says: 'Rewords a schedule or changes its cadence, which counts from now.',
    args: [SCHEDULE],
    flags: { cadence: value('as schedule add takes it', { value: '<c>' }), text: FIRES },
    needsSite: true,
    said: (site, [id], f, { schedules: list }) => `schedule ${id} changed: ${list.find((s) => s.id === id).cadence}, next fire ${list.find((s) => s.id === id).due_at}`,
    run: async (site, [id], f) => (await schedules()).setSchedule(site, id, f),
  },
  'schedule rm': {
    says: "Removes a schedule; refuses an id the board doesn't have.",
    args: [SCHEDULE],
    needsSite: true,
    said: (site, [id]) => `schedule ${id} removed`,
    run: async (site, [id]) => (await schedules()).removeSchedule(site, id),
  },
  settings: {
    says: "Prints the board's settings as JSON, the auto settings with the hub's Board default filled in.",
    more: 'auto-merge, auto-review, auto-close, auto-start, pull-issues and linear-mirror are the board\'s override, else Hub settings\' Board default; skip-draft and release-status default off, prs on (off on a board on the owner\'s folder or with no GitHub repo), and optional settings appear when set: {"auto_merge": false, "auto_review": false, "auto_close": false, "auto_start": false, "pull_issues": "off", "linear_mirror": false, "skip_draft": false, "prs": true, "github_login": "owner"}.',
    read: true,
    noStore: true,
    run: async (site) => ({ lines: [JSON.stringify(await readBoardSettings(site))] }),
  },
  'settings set': {
    says: "Sets one board setting: pull-issues (off, assigned, all or default), linear-mirror (on, off or default), skip-draft, prs, github-login, build-target, pull-issues-since or tickets. Only on the owner's word, except release-status (on or off): whether the release script reports status. Autonomous switches are the owner's.",
    helpHas: 'what each does',
    more: [
      "auto-merge, auto-review, auto-close and auto-start are Autonomous switches, which only the owner changes in Board or Hub settings: this refuses them. With auto-start on, a split files into Todo as staging (item add --title … --parent --split --phase staging); off, it files in backlog (--phase discussing --text).",
      "pull-issues or linear-mirror default drops the board's override, so it takes Hub settings' Board default; any other value sets an override.",
      "pull-issues off|assigned|all is Pull in issues, off by default: assigned or all, the hub's GitHub poll files each open issue (assigned to the owner, or any) on the board's repo, or in its Linear project, that no task names as a backlog task (a Linear issue in Todo, as discussing), with an issue-pulled event. Only a board whose tickets are GitHub issues or Linear pulls. pull-issues-since now skips the issues opened before now; all takes every open issue.",
      "linear-mirror on|off is Mirror Linear issues, off by default, for a board whose tickets are in Linear: on, each active task's thread lines written from then on post to its Linear issue, one comment per task per poll, and the owner's comments on the issue count as their word, kickflip named or not; a reply to any comment posts with the other lines. While pull-issues is assigned, that holds only for the issues assigned to the owner, and any other is as with it off. off, every person's comment still wakes the orchestrator, the owner's counting as their word only when it names kickflip, and a reply posts back only to a comment that names it.",
      "skip-draft on: the hub's poll marks a task's draft PR ready for review once its CI passes, unless the task is blocked. off (the default): the draft waits in In Review on the owner's review and Ready.",
      "prs on: a board on GitHub opens a PR for each task. off: no PR; the task lands on main and main is pushed. It starts on where the board builds in its own clone, off on a board on the owner's folder; with no GitHub repo on is refused. Without Auto merge, a task with no PR waits in In Review for the owner's Merge.",
      'github-login is the GitHub account Claude posts as on this board. Its comments carrying <!-- claude-bridge --> are Claude\'s own and dropped; its other comments are the owner\'s. Unset, the hub asks gh api user. Pass "" to clear it.',
      "build-target <target>|default is the script the hub runs for each task and main: build-<target>, or build with default (unset). Board Settings' Build target picks it.",
      "release-status on: the board's release script, the repo's or kickflip's, has a status step, which the hub runs on each check to read a landed release's state, in place of GitHub's tag runs and npm. off (the default): it is never run with status. Turn it on only once the script that has status is on main or saved with script set, and off when it loses it: a script without the step may take status for ship.",
      "tickets <json> is the board's ticket source, as Board Settings' Tickets row saves it: {\"source\":\"none\"}, {\"source\":\"github\",\"account\":\"<gh login>\"} or {\"source\":\"linear\",\"workspace\",\"team\",\"project\"}. A GitHub account runs the board's issue calls as that gh login; without one they run as gh's active account. Linear is refused without Hub's Linear key, and removing the key moves every Linear board to none.",
    ].join(' '),
    args: [{ ...value('the setting'), name: 'name' }, { ...value('its value'), name: 'value' }],
    run: (site, [name, set]) => store.setBoardSetting(site, name, set),
  },
  description: {
    says: "Prints the board's description as JSON, which the hub's router routes requests by, with when a triage last checked it and its open proposal.",
    more: 'It is from the hub\'s manifest: {"description", "source": "new-board"|"triage"|"settings"|"", "at", "checked", "proposal"}, proposal the open proposal\'s task, else null. item add of "chore(board): update /<route>\'s description" records that task as the proposal and is refused while one is open; it ends when its task closes. An overnight triage judges the description when it is empty or neither set nor checked in 7 days.',
    read: true,
    needsSite: true,
    run: async (site) => ({ lines: [JSON.stringify(await store.describeBoard(site))] }),
  },
  'description checked': {
    says: 'Records that a triage judged the description still right.',
    needsSite: true,
    run: async (site) => ({ lines: [JSON.stringify(await store.checkedDescription(site))] }),
  },
  'description set': {
    says: "Writes the description an overnight triage proposed, 240 characters at most. Only on the owner's Use this on the proposal's question, or their note's words.",
    more: 'It is recorded as from triage.',
    args: [{ ...value('the description'), name: 'text' }],
    needsSite: true,
    run: async (site, [text]) => ({ lines: [JSON.stringify(await store.saveBoardDescription(site, text, 'triage'))] }),
  },
  // docs/adr/2026-11-17-1451-a-boards-scripts-live-in-its-repo-or-in-kickflip.md,
  // docs/adr/2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md: a save overrides the repo's,
  // docs/adr/2026-12-16-1432-board-settings-turns-kickflips-copy-of-a-script-off.md: unless Board Settings turned it off,
  // docs/adr/2026-12-25-0830-boards-on-one-repo-share-the-scripts-kickflip-holds.md: on every board on the repo.
  'script show': {
    says: "Prints a script kickflip holds for the board's repo, which every board on it runs: build, build-<target>, release or test.",
    args: [{ ...value("the script's name"), name: 'name' }],
    read: true,
    needsSite: true,
    noStore: true,
    run: (site, [name]) => ({ lines: [readScript(site, name).replace(/\n$/, '')] }),
  },
  'script set': {
    says: "Replaces a script kickflip holds for the board's repo with a file, which every board on the repo then runs over the repo's .kickflip/<name>, but one whose Board Settings turned it off. Saving the build script a board uses rebuilds its main.",
    more: [
      "It is saved with mode 0700, one copy for every board on the repo, their tasks and main, and runs in the run's worktree; the answer names the other boards. An earlier save's text is on its line in audit --settings, on the board that saved it.",
      'A release script is what lands a release task, whose commit subject is chore(release): <version>; a board with none, here or in the repo, refuses that land. Land runs it with no shell: <release> check <version> <commit> before landing, where a non-zero exit refuses the land, and <release> ship <version> <commit> once main reached origin, while Run release script is on in Board Settings, where a non-zero exit says it did not ship and the land stands.',
      'Its check confirms the version is ready (the manifest at <commit> says it, and the tag or release is free); its ship releases, for example by tagging <commit> and pushing the tag.',
      'With no GitHub workflow on the tag push, give it <release> status <version> <commit> too, which only reads, within 60 seconds, and prints one JSON line {"state": "publishing"|"published"|"failed", "url"?, "failure"?}, and turn it on with settings set release-status on once the script is in; else the release task reads publishing for good.',
    ].join(' '),
    args: [{ ...value('build, build-<target>, release or test'), name: 'name' }],
    flags: { file: file('the script', { required: true, value: '<script>|-' }) },
    needsSite: true,
    run: async (site, [name], f) => {
      if (f.file === undefined) throw new UsageError('script set needs --file <script>, or --file - for stdin');
      const text = readInput(f.file);
      const saved = await (await import('./script-homes.mjs')).keepReleaseSwitch(site, () => writeScript(site, name, text));
      return { lines: savedScriptLines(site, name, saved) };
    },
  },
  push: {
    says: "Pushes the owner a reminder they asked for in words; a belled task's changes push by themselves and anything else goes on the board, so any other kind is refused.",
    more: 'Words such as "push me when it\'s all done". It runs kickflip push with these flags, and exits with its code. While notifications are off every push is dropped. KICKFLIP_PUSH_CMD=\'["<cmd>","<arg>"]\' replaces `node <kickflip>/bin/kickflip.mjs push`; the flags follow it.',
    flags: {
      kind: value('reminder', { required: true, value: 'reminder' }),
      title: words("the push's title", { required: true, to: 'owner' }),
      body: words('its body', { to: 'owner' }),
      url: value('the /route/path it opens', { value: '</route/path>' }),
      tag: value('a tag a later push replaces it by', { value: '<tag>' }),
    },
    run: (_site, _, f) => {
      if (f.kind !== 'reminder') throw new UsageError(`a session pushes only --kind reminder${f.kind === undefined || f.kind === true ? '' : `, not "${f.kind}"`}: the board server pushes a belled task's changes, and anything else goes on the board`);
      if (f.title === undefined) throw new UsageError('push needs --title');
      return store.sendPush(f);
    },
  },
};
