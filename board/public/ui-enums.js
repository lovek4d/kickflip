// A card's button names, which resolvedByOf maps an action's kind to, the kinds of its owner
// action, the builder kinds the page reads, and the state of a card's PR, which domain.mjs sets as pr.status and its PR
// badge shows (docs/adr/2026-11-03-1843-a-merged-card-reopens-and-its-pr-badge-shows-the-prs-state.md). Each value is its name,
// since cards carry it in the board's JSON. Also the table of what a device keeps, and for which tasks (KEPT). Needs nothing else: board/domain.mjs runs this file in a vm context (docs/adr/2026-10-30-1309-an-unstarted-card-waits-on-its-questions-in-todo.md).
(function () {
  const BUTTON = Object.freeze({ openQuestions: 'openQuestions', github: 'github', merge: 'merge', reply: 'reply', implement: 'implement', done: 'done', run: 'run', openMessage: 'openMessage', addReviewer: 'addReviewer' });
  const ACTION_KIND = Object.freeze({ pick: 'pick', questions: 'questions', ready: 'ready', steps: 'steps', merge: 'merge', stalled: 'stalled', implement: 'implement', close: 'close', script: 'script', respond: 'respond', reviewer: 'reviewer' });
  // The actions that are questions on the task.
  const ASKING = new Set([ACTION_KIND.pick, ACTION_KIND.questions]);
  // A card's open questions, a pick among them. A builder's deferred asks give a card no action, only its questions.
  const hasOpenQuestions = (it) => ASKING.has(it.action?.kind) || (it.questions?.state !== 'resolved' && it.questions?.open > 0);
  // The lanes of a task being built or waiting on a review, where its open questions block the work. In Todo it is
  // still being defined, and Done is closed.
  const BLOCKED_BY_QUESTIONS = new Set(['progress', 'review']);
  // Whether card it reads Action needed: any owner action but its questions, in every lane, and open questions In
  // Progress or In Review. What the board filter's Action needed box matches and the board's count counts
  // (board/needs.mjs actionNeeded)
  // ([Open questions on a task being built or reviewed are Action needed](../../docs/adr/2026-12-30-2130-open-questions-on-a-task-being-built-or-reviewed-are-action-needed.md)).
  const needsAction = (it) => (Boolean(it.action) && !ASKING.has(it.action.kind)) || (BLOCKED_BY_QUESTIONS.has(it.lane) && hasOpenQuestions(it));
  // The open card's button that resolves each action kind, which the board page colours orange: an action button, the
  // PR's Review on GitHub, Merge, a script offer's Run in its thread (public/ui-threads.js scriptCard), a recommended
  // reply's Open message in the open card's links, or Add reviewer (app-cards.js). The Questions button is blue instead.
  const RESOLVED_BY = Object.freeze({
    [ACTION_KIND.pick]: BUTTON.openQuestions, [ACTION_KIND.questions]: BUTTON.openQuestions, [ACTION_KIND.ready]: BUTTON.github,
    [ACTION_KIND.steps]: BUTTON.github, [ACTION_KIND.merge]: BUTTON.merge, [ACTION_KIND.stalled]: BUTTON.reply, [ACTION_KIND.implement]: BUTTON.implement, [ACTION_KIND.close]: BUTTON.done, [ACTION_KIND.script]: BUTTON.run, [ACTION_KIND.respond]: BUTTON.openMessage,
    [ACTION_KIND.reviewer]: BUTTON.addReviewer,
  });
  const resolvedByOf = (action) => RESOLVED_BY[action?.kind] ?? null;
  const BUILDER_KIND = Object.freeze({ install: 'install' });
  const PR_STATE = Object.freeze({ open: 'open', draft: 'draft', merged: 'merged', closed: 'closed' });
  // Each lane's phases, in order, which a card stores beside its lane (docs/adr/2026-11-11-1200-every-lane-has-phases.md).
  // In Progress's are the stages of a build its progress bar draws, a builder's own tests being part of working and
  // everything from the board's quick check to the merge verifying (run-steps.mjs stageOf);
  // a review's "reviewers" and "merge" draw no word on the card (ui-cards.js PHASE_LOOK).
  const PHASES = Object.freeze({
    todo: Object.freeze(['new', 'triaging', 'backlog', 'discussing', 'staging', 'ready']),
    progress: Object.freeze(['reading', 'working', 'verifying']),
    review: Object.freeze(['draft', 'reviewers', 'merge']),
    done: Object.freeze(['merged', 'closed']),
  });
  // [A builder's line starts at its briefing](../../docs/adr/2026-12-26-0930-a-builders-line-starts-at-its-briefing.md)
  // Whether the orchestrator is preparing the task for its builder: it is on the staged task (working), and owes no other
  // agent's brief there. The task's stage and its builder's line (board/builder-line.mjs) read briefing while it is.
  const briefsBuilder = (it) => it.phase === 'staging' && Boolean(it.working) && !it.planning;
  // A message is a line someone wrote to the owner or the owner wrote: the owner's text, Claude's or a builder's prose, a
  // GitHub comment. A status, agent, calls, ask-link, visual, report, move or hub line, a command line and a bare request
  // or tap line carry no words of their own, and what a builder and the orchestrator say to each other is not the owner's,
  // so none of them is a message. The thread's window and its "N previous messages" count by this.
  const SYSTEM_LINE_KINDS = new Set(['status', 'agent', 'calls', 'ask-link', 'visual', 'prototype', 'command', 'move', 'hub', 'builder-ask', 'builder-answer']);
  const isMessage = (m) => !SYSTEM_LINE_KINDS.has(m.kind) && !m.request && !m.command && !m.line;
  // [A message folds its detail in sections, and the rest has a cap](../../docs/adr/2027-01-01-0812-a-message-folds-its-detail-in-sections-and-the-rest-has-a-cap.md)
  // A message's words as its parts in order: {text} in the open, {title, text} a section, "+++ Title" down to a line of
  // +++ alone. A line in a code block is code. fault: untitled for a +++ alone with no section open, unclosed for a
  // section never closed or with another opened inside it; such a message has its whole text as its one part.
  /** @param {string} src @returns {{parts: {title?: string, text: string}[], fault: 'untitled' | 'unclosed' | null}} */
  function messageParts(src) {
    const whole = String(src ?? '').replace(/\r\n?/g, '\n');
    const faulty = (/** @type {'untitled' | 'unclosed'} */ fault) => ({ parts: [{ text: whole }], fault });
    /** @type {{title?: string, lines: string[]}[]} */
    const parts = [{ lines: [] }];
    let fenced = false;
    for (const line of whole.split('\n')) {
      const part = parts.at(-1);
      if (/^\s*```/.test(line)) fenced = !fenced;
      const mark = fenced ? null : /^\+\+\+(?:\s+(\S.*?))?\s*$/.exec(line);
      if (!mark) part.lines.push(line);
      else if (mark[1]) {
        if (part.title) return faulty('unclosed');
        parts.push({ title: mark[1], lines: [] });
      } else if (part.title) parts.push({ lines: [] });
      else return faulty('untitled');
    }
    if (parts.at(-1).title) return faulty('unclosed');
    return { parts: parts.map(({ lines, ...part }) => ({ ...part, text: lines.join('\n').trim() })).filter((p) => p.title || p.text), fault: null };
  }
  // [One rule says which lines are unread](../../docs/adr/2026-12-31-1113-a-read-mark-goes-by-the-shared-retries-and-one-rule-says-what-is-unread.md)
  // Whether the owner reads line m, so it is unread until it shows: a fault line of the board's (a builder's status
  // line, red or not, is progress), or a message of Claude's, an agent's answer or report, GitHub's or another board's.
  // The task's number (domain.mjs othersAt) and its thread (ui-threads.js) both count by this.
  const countsUnread = (m) => (m.kind === 'hub' ? Boolean(m.fault) : isMessage(m) && (m.who === 'claude' || m.who === 'external' || m.kind === 'agent-answer' || m.kind === 'report' || m.via === 'github' || m.via === 'board'));
  // [A builder's question and its answer are status lines](../../docs/adr/2026-12-23-1840-a-builders-question-and-its-answer-are-status-lines.md)
  // The words of a builder's ask (kind builder-ask) or of its answer or deferral (builder-answer), for the
  // thread: its writer's summary, or the whole message where it gave none.
  const builderTalkWords = (m) => `${m.kind === 'builder-ask' ? 'Builder asked' : m.deferred ? 'Left for you' : 'Answered the builder'}: ${m.summary ?? m.text}`;
  // docs/adr/2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md
  // Whether the owner has resolved a question: an answer is sent, whatever Claude has done with it since, a prototype
  // or the grill is asked of it (docs/adr/2026-12-05-1657-a-request-from-a-question-settles-it-on-the-tap.md), or Claude
  // resolved it. state is domain.mjs ownerQuestion's. The questions sheet draws a sent question as resolvedCard,
  // locked, and a questions-added line is orange until each question it holds is sent.
  const isSent = (q) => ['answered', 'replied', 'requested', 'resolved'].includes(q.state);
  // A thread's drawn lines with the Questions added lines that come one right after another as one, the newest's, holding
  // every batch's ids: orange while any is open, and opening the first open one. joined is the batches' own lines, the
  // first of which names it and each of which can make it unread. Lines under different names stay apart.
  const addsTo = (run, m) => m.line === 'questions-added' && m.questions && run?.[0].line === m.line && run[0].questions &&run[0].by === m.by && run[0].actedBy === m.actedBy;
  function joinQuestions(lines) {
    const runs = [];
    for (const m of lines) {
      if (addsTo(runs.at(-1), m)) runs.at(-1).push(m);
      else runs.push([m]);
    }
    return runs.map((run) => {
      if (run.length === 1) return run[0];
      const questions = run.flatMap((m) => m.questions);
      const asking = run.find((m) => m.open);
      return { ...run.at(-1), joined: run, questions, text: `${questions.length} questions added`, ...(asking && { open: true, tone: asking.tone, firstOpen: asking.firstOpen }) };
    });
  }

  // Each of the orchestrator's states (board/with-hub.mjs orchestratorState, and 'down' while the board's server doesn't
  // answer the page) as its dot's colour and word, and the menu row's word where it differs (AGENTS.md colour priority).
  // The sidebar's row takes its logged out, not listening, paused and asleep from here (hub/home.mjs boardStatus).
  const JOIN_STATES = Object.freeze({
    loggedout: { colour: 'red', word: 'Logged out' },
    paused: { colour: 'grey', word: 'Paused' },
    working: { colour: 'blue', word: 'Thinking' },
    awake: { colour: 'green', word: 'Running' },
    waking: { colour: 'grey', word: 'Waking up' },
    asleep: { colour: 'grey', word: 'Asleep' },
    starting: { colour: 'orange', word: 'Starting' },
    down: { colour: 'red', word: 'Server not answering', row: 'Not answering' },
    deaf: { colour: 'red', word: 'Not listening' },
  });

  // [One table says what a device keeps](../../docs/adr/2026-12-25-1050-one-table-says-what-a-device-keeps.md)
  // Each category's rule: whether it keeps a thing of this task now, undefined for one off the board, or of this question.
  const KEEPS = Object.freeze({
    activeLanes: (task) => Boolean(task) && task.lane !== 'done',
    onBoard: (task) => Boolean(task),
    unresolved: (question) => question.state !== 'resolved',
  });
  // What a device keeps beside the board, a row for each kind of thing, with its category (keep). A task's rows also say
  // how a patch sends one that changed (sent: 'text' or 'packs' whole, a text or an object, or 'lines' the lines added
  // since) and, where opening one the
  // device lacks saves its answer, the request it is saved under (opened, before the task's key). fields are what the
  // first board leaves out of each question. board/sync.mjs reads, stamps and sends by it (keptOf); the page saves and
  // cleans up by it (ui-snapshot.js). Threads stay On the board: a part of the sync has come once its tasks' threads are
  // here (ui-snapshot.js owedParts), and a reader's report comes in its thread line. A row of files (at) is no part of the
  // sync: at is where they are under the board, a task's are those its thread names, and the page fetches the ones it
  // lacks once the sync is in (ui-snapshot.js keepFiles), in the order of the rows.
  // [What an open task shows is synced](../../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
  // resolved are a task's resolved questions, which the board leaves out. runs are its agent runs, their notes and what
  // each was told, a patch bringing the runs that changed. An asked row is a part of the copy that rides no change number:
  // the page asks for what its logs gained, from where its copy of each ends (ui-live-logs.js): activity, the steps of
  // each run, and outputs, a build's and each script's.
  // [A device keeps the visuals and pictures of active tasks](../../docs/adr/2026-12-25-1800-a-device-keeps-the-visuals-and-pictures-of-active-tasks.md)
  const KEPT = Object.freeze({
    threads: { keep: 'onBoard', sent: 'lines' },
    notes: { keep: 'onBoard', sent: 'text', opened: 'api/notes?item=' },
    prototypes: { keep: 'activeLanes', sent: 'packs' },
    resolved: { keep: 'activeLanes', sent: 'packs' },
    runs: { keep: 'activeLanes', sent: 'runs' },
    activity: { keep: 'activeLanes', asked: true },
    outputs: { keep: 'activeLanes', asked: true },
    visuals: { keep: 'activeLanes', at: 'visuals/' },
    pictures: { keep: 'activeLanes', at: 'uploads/' },
    questions: { keep: 'unresolved', fields: ['context', 'options'] },
  });
  // The rows the board's sync carries, and with the asked ones every row of the saved copy that is a task's.
  const SYNCED = Object.keys(KEPT).filter((name) => KEPT[name].sent);
  const TASK_KEPT = Object.keys(KEPT).filter((name) => KEPT[name].sent || KEPT[name].asked);
  const FILES_KEPT = Object.keys(KEPT).filter((name) => KEPT[name].at);
  // Whether the row name keeps its thing of this task or question now.
  const keeps = (name, of) => KEEPS[KEPT[name].keep](of);

  // [The owner stops any running agent, and it stays stopped](../../docs/adr/2026-12-26-0500-the-owner-stops-any-running-agent-and-it-stays-stopped.md)
  // What the owner's stop of a run asks first, saying what is lost, by what it ends (resumed-rows.mjs stopsOf).
  const STOP_ASKS = {
    build: () => 'Stop this build? Its work so far stays, and the task waits in In Progress.',
    start: () => "Stop this build? Its builder hasn't started, so the task goes back to Todo.",
    run: () => 'Stop this run? Its work so far stays, and a push already sent stays.',
    land: () => 'Stop this merge? It ends, and a push already sent stays.',
    helper: (name) => `Stop ${name}? Its work so far stays, and the agent that asked for it goes on without it.`,
    skill: (name) => `Stop ${name}? It ends where it is, and posts nothing more.`,
    planner: (name) => `Stop this ${name}? It ends where it is, and posts nothing more.`,
  };
  const stopAsk = (what, name) => STOP_ASKS[what](name);

  // [A prototype's versions work as a visual's do](../../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
  // Where each of pages ({url, replaces, …}, oldest first) stands among the versions of its design, by its url: {v,
  // versions}, versions every redraw of it, oldest first, itself the v-th. A page's replaces is the url of a version
  // before it; one that names no page here starts a design of its own, and a page shown again keeps its place.
  function pageVersions(pages) {
    const byUrl = new Map();
    for (const page of pages) {
      if (byUrl.has(page.url)) continue;
      const versions = byUrl.get(page.replaces)?.versions ?? [];
      byUrl.set(page.url, { v: versions.push(page), versions });
    }
    return byUrl;
  }

  Object.assign(globalThis.BoardUI ||= {}, { KEEPS, KEPT, SYNCED, TASK_KEPT, FILES_KEPT, keeps, JOIN_STATES, BUTTON, ACTION_KIND, ASKING, hasOpenQuestions, needsAction, resolvedByOf, BUILDER_KIND, PR_STATE, PHASES, briefsBuilder, isMessage, messageParts, countsUnread, builderTalkWords, isSent, joinQuestions, stopAsk, pageVersions });
})();
