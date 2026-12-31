// Work cards on the board view: a card in a lane, its expanded detail, its action row with each button's confirmation or
// Block's sheet, and opening it. Needs
// app-core.js, app-threads.js and app-chip-undo.js.
BoardView.part((B) => {
  const { $, store, state, markSeen, seen, toast, links } = B;
  const { esc, ago, unreadCount, workLines, BUILD_PHASES, phaseStrip, phaseMotion, heldUntilWords, holdPicker, linkText, refWords, mergeButton, buildButton, outputLines, timedLines, prName, BUTTON, LINK_ARROW, takesReviewers, reviewerRow, reviewerHits, linkRow, blocksRow, blocksHits, SENDING, doneTone, tapBusy, laneIcon } = BoardUI;

  const mainSheet = $('#mainLogSheet');
  const mainRetry = $('#mainLogRetry');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let postingMain = false;
  let followMainAfter = null;
  let mainState = null;
  // The log lines the sheet shows and their times, as JSON, so a board that brings the same lines leaves the sheet's scroll alone.
  let shownLog = null;
  function mainReason(text = '') {
    $('#mainLogReason').textContent = text;
    $('#mainLogReason').hidden = !text;
  }
  function closeMainLog() {
    BoardUI.closeSheet(mainSheet, B.later);
  }
  // A failing main's log lines ride the board (main.log; docs/adr/2026-11-15-1200-notes-ride-the-boards-sync.md), so the
  // sheet draws them from each board that carries them; while main rebuilds it keeps the last ones.
  function paintMainLog(lines, times) {
    if (JSON.stringify([lines, times]) === shownLog) return;
    shownLog = JSON.stringify([lines, times]);
    const pre = $('#mainLogLines');
    pre.innerHTML = lines.length ? timedLines(outputLines(lines, times), { mode: 'wallTime' }) : 'No log was written.';
    pre.scrollTop = pre.scrollHeight;
  }
  function renderMainLog(main, load = null) {
    if (!mainSheet.open || mainSheet.classList.contains('closing') || !main) return;
    $('#mainLogTitle').textContent = 'Main’s build failed';
    $('#mainLogSource').innerHTML = `<code>${esc(main.script)}</code> stopped at main@<code>${esc(main.sha)}</code> · last lines of <code>data/try/main.log</code>`;
    if (main.log) paintMainLog(main.log, main.logTimes);
    // Only a load begun after the POST resolved can settle this retry.
    const fresh = !postingMain && load !== null && (followMainAfter === null || load >= followMainAfter);
    if (fresh) {
      const followed = followMainAfter !== null || mainState === 'running';
      if (main.state === 'ready' && followed) {
        followMainAfter = null;
        closeMainLog();
        toast(`Main is up again at ${main.sha}.`);
      } else if (main.state === 'failed' && followed) {
        followMainAfter = null;
        mainReason();
      }
      mainState = main.state;
    }
    // Retry waits (ui.js BUSY's look) from the tap until main is up again or its build fails.
    const busy = postingMain || followMainAfter !== null || main.state === 'running';
    mainRetry.disabled = busy;
    if (busy) mainRetry.setAttribute('aria-busy', 'true'); else mainRetry.removeAttribute('aria-busy');
  }
  B.renderMainLog = renderMainLog;
  B.on(B.root, 'click', (ev) => {
    if (!ev.target.closest('[data-main-log]') || !state.board?.main || mainSheet.open) return;
    ev.preventDefault();
    openMainLog();
  });
  function openMainLog() {
    mainReason();
    if (!postingMain) followMainAfter = null;
    mainState = state.board.main.state;
    mainSheet.classList.remove('closing');
    BoardUI.openSheet(mainSheet);
    shownLog = null;
    renderMainLog(state.board.main);
  }
  // Main up again since the board was left has no failure to show.
  B.keepSheet('main-log', mainSheet, () => true, () => { if (['failed', 'running'].includes(state.board.main?.state)) openMainLog(); });
  B.on($('#mainLogClose'), 'click', closeMainLog);
  B.on(mainSheet, 'click', (ev) => { if (BoardUI.onBackdrop(ev, mainSheet)) closeMainLog(); });
  B.atUnmount(BoardUI.swipeToDismiss(mainSheet));
  B.on(mainSheet, 'cancel', (ev) => { ev.preventDefault(); closeMainLog(); });
  B.on(mainRetry, 'click', async () => {
    if (mainRetry.disabled) return;
    postingMain = true;
    mainReason();
    renderMainLog(state.board.main);
    try {
      const response = await globalThis.BoardUI.throughRestart(() => fetch(B.site.url('api/try'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'main' }) }));
      const out = await response.json();
      if (!response.ok) throw new Error(out.error || 'The hub refused the build.');
      if (!B.alive()) return;
      followMainAfter = B.boardLoad + 1;
    } catch (error) {
      if (B.alive()) mainReason(error.message || 'Could not start. Is the host awake?');
    } finally { postingMain = false; }
    if (B.alive()) {
      renderMainLog(state.board.main);
      B.reload();
    }
  });

  // Main's refresh icon pulls now on every tap or click, spinning until the server answers. A pull that fails opens its
  // reason as a popup (popup.js) under the icon, and a tap anywhere else or Escape closes it. A hover pointer also sees
  // the reason on hover, in place.
  function paintMain() {
    BoardUI.setHTML($('#tryMain'), BoardUI.mainBar(state.board?.main, state.mainPull));
    const why = $('#tryMain .main-pull-why.open');
    if (why) Popup.open(why, $('#tryMain button[data-main-pull]'), { onClose: closeWhy });
  }
  function closeWhy() {
    state.mainPull.open = false;
    paintMain();
  }
  B.on(B.root, 'click', async (ev) => {
    const button = ev.target.closest('button[data-main-pull]');
    if (!button) return;
    ev.preventDefault();
    const pull = state.board?.main?.pull;
    if (!pull || pull.running) return;
    state.mainPull = { open: false };
    // Spins until a board shows the pull running or changed (docs/adr/2026-11-05-0200-a-tap-spins-until-the-board-shows-its-change.md).
    // A pull that brought no commits changes nothing a board shows, so its answer ends the spinner; one that did waits
    // for Main to rebuild.
    const mainFace = (main) => JSON.stringify([main?.pull, main?.sha, main?.state, main?.at]);
    const before = mainFace(state.board.main);
    let nothingPulled = false;
    const send = async () => {
      const response = await globalThis.BoardUI.throughRestart(() => fetch(B.site.url('api/try/main/pull'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));
      const out = await response.json();
      if (!response.ok) throw new Error(out.error || 'The hub refused the pull.');
      if (out.error) state.mainPull.open = true;
      nothingPulled = !out.commits;
    };
    const pulling = B.spinUntil(button, { send, shows: () => nothingPulled || mainFace(state.board.main) !== before });
    paintMain();
    try { await pulling; } catch (error) {
      if (B.alive()) toast(error.message || 'Could not pull. Is the host awake?');
    }
    if (B.alive()) { paintMain(); B.reload(); }
  });

  // Block's sheet: the shared duration picker in place of a confirm, since a chip is already a deliberate tap
  // (docs/adr/2026-11-02-1727-a-card-can-be-held-until-a-time.md, docs/adr/2026-11-15-2230-the-owners-hold-is-a-block.md).
  // A timed chip or Custom sends card-hold {key, hold: true, for}, the event the owner's block keeps from when it was a
  // hold. Forever opens the "Blocked until…" field, whose words Block sends as the card's condition, card-block {key,
  // until, on} ([a block says what ends it](../../docs/adr/2026-12-24-1115-a-block-says-what-ends-it.md)).
  const holdSheet = $('#holdSheet');
  const holdUntil = $('#holdUntil');
  const holdWords = $('#holdWords');
  let holdPicking = null;
  // What the sheet blocks: the card's key, whether it came from the thread box, whose text the Block sends, the condition
  // the card has already (was), the field's words once it is open, and whether they came from that box (spent).
  let holding = null;
  // The open card's words not yet sent, which open the field filled (form-drafts.js).
  let holdDraft = null;
  const localInput = (d) => {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  function closeHold() {
    if (!holdSheet.open || holdSheet.classList.contains('closing')) return;
    holdPicking = null;
    BoardUI.closeSheet(holdSheet, B.later);
  }
  const oneLine = (words) => words.trim().replace(/\s+/g, ' ');
  // Block takes words that would change the card's condition.
  function setHoldWords(words) {
    holding.words = words;
    const until = oneLine(words);
    $('#holdSend').disabled = !until || until === holding.was;
  }
  function openHoldWords(words) {
    $('#holdPicker [aria-expanded]')?.setAttribute('aria-expanded', 'true');
    holdUntil.hidden = false;
    holdWords.value = words;
    setHoldWords(words);
  }
  // Forever: the thread box's text fills the field, else the condition the card has.
  function askHoldWords() {
    if (holdUntil.hidden) {
      const { key, fromBox, was } = holding;
      const typed = oneLine(fromBox ? $(`form[data-reply="${CSS.escape(key)}"] textarea`)?.value ?? '' : '');
      holding.spent = Boolean(typed);
      openHoldWords(typed || was);
    }
    B.atUnmount(BoardDialogs.focusField(holdWords));
  }
  function openHold(it, fromBox, { words, spent = false } = /** @type {{words?: string, spent?: boolean}} */ ({})) {
    // A timed block of the orchestrator's (blockedUntilAt) is no words to edit.
    holding = { key: it.key, fromBox, was: it.blockedUntilAt ? '' : it.condition || '', spent };
    holdDraft?.close();
    const { formDrafts } = globalThis.BoardUI;
    holdDraft = formDrafts.open(B.site.root, formDrafts.taskForm('blocked-until', it.key), () => openHoldWords(holdDraft.fields().until ?? ''));
    const kept = holdDraft.fields().until ?? words;
    holdUntil.hidden = true;
    $('#holdTitle').textContent = `Block ${it.ref}`;
    $('#holdLede').textContent = `${it.lane === 'todo' ? 'It won’t start' : 'Claude stops work on it'} until then. Forever asks what it waits on.`;
    const now = Date.now();
    $('#holdPicker').innerHTML = holdPicker(it.key, state.board.holdChoices, new Date(now));
    const input = $('#holdPicker [data-hold-at]');
    input.min = localInput(new Date(now + 60_000));
    input.max = localInput(new Date(now + 30 * 86_400_000));
    input.value = input.defaultValue = localInput(new Date(now + 3_600_000));
    if (kept !== undefined) openHoldWords(kept);
    holdSheet.classList.remove('closing');
    BoardUI.openSheet(holdSheet);
    $('#holdTitle').focus({ preventScroll: true });
  }
  // A card blocked, closed or gone since the board was left has nothing to block.
  B.keepSheet('hold', holdSheet, () => holding, ({ key, fromBox, words, spent }) => {
    const it = cardOf(key);
    if (it?.holdable && !it.ownerBlock) openHold(it, fromBox, { words, spent });
  });
  B.on(holdSheet, 'close', () => { if (!holdSheet.open) { holdDraft?.close(); holdDraft = null; } });
  B.atUnmount(() => holdDraft?.close());
  // A Block, from the reply box or the action row, shows its line in the thread at once
  // (docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md,
  // docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md).
  function sendHold(tap, options) {
    const { key, fromBox } = holding;
    closeHold();
    if (fromBox) B.tapFromBox(key, tap, options); else B.enqueue(key, tap);
  }
  // until: when it ends, as this device's clock has it.
  const hold = (choice, until) => sendHold({ kind: 'card-hold', fields: { hold: true, for: choice }, until: until.toISOString() });
  B.on(holdWords, 'input', () => {
    setHoldWords(holdWords.value);
    const until = oneLine(holdWords.value);
    holdDraft.set('until', until && until !== holding.was ? holdWords.value : null);
  });
  // The thread box's text that became the field's words empties from it, so the thread says it once, in the block's line.
  // Any other text there stays.
  B.on($('#holdForm'), 'submit', (ev) => {
    ev.preventDefault();
    if (!holding.spent) holding.fromBox = false;
    sendHold({ kind: 'card-block', fields: { until: oneLine(holdWords.value), on: true }, draft: holdDraft.ref() }, { spent: true });
  });
  B.on($('#holdClose'), 'click', closeHold);
  B.on(holdSheet, 'click', (ev) => {
    if (BoardUI.onBackdrop(ev, holdSheet)) { closeHold(); return; }
    const chip = ev.target.closest('[data-hold-for]');
    if (chip) {
      const { ms } = state.board.holdChoices.find((c) => c.value === chip.value);
      if (ms === null) askHoldWords(); else hold(chip.value, new Date(Date.now() + ms));
      return;
    }
    const input = ev.target.closest('[data-hold-at]');
    if (!input) return;
    holdPicking = input;
    try { input.showPicker(); } catch { /* iOS opens its wheel on the tap itself. */ }
  });
  B.atUnmount(BoardUI.swipeToDismiss(holdSheet));
  B.on(holdSheet, 'cancel', (ev) => { ev.preventDefault(); closeHold(); });
  // A chip's pointerdown comes before Custom's focusout; without this reset Custom sends first and the chip's is lost.
  B.on(holdSheet, 'pointerdown', (ev) => {
    if (!ev.target.closest('[data-hold-for]')) return;
    const input = $('#holdPicker [data-hold-at]');
    holdPicking = null;
    if (input) input.value = input.defaultValue;
  });
  // Closing an opened picker accepts its suggested time; an unchanged field reached by Tab sends nothing.
  function holdCustom(input) {
    if (!input.value || (input !== holdPicking && input.value === input.defaultValue) || !input.checkValidity()) return;
    const at = new Date(input.value);
    if (Number.isNaN(at.getTime())) return;
    holdPicking = null;
    input.defaultValue = input.value;
    hold(at.toISOString(), at);
  }
  B.on(holdSheet, 'change', (ev) => { if (ev.target.matches?.('[data-hold-at]') && document.activeElement !== ev.target) holdCustom(ev.target); });
  B.on(holdSheet, 'focusout', (ev) => { if (ev.target.matches?.('[data-hold-at]')) holdCustom(ev.target); });

  function detail(card) {
    // held: the chips removed from its rows that a tap still brings back.
    const it = { ...card, held: (row, value) => B.heldChip(row, card.key, value) };
    const pr = it.pr;
    const ctx = links(it.key);
    // docs/adr/2026-11-15-0840-the-open-card-rows-start-at-its-links-and-drop-status-review-and-ci.md: the face above carries the
    // card's state, CI and reviewers, so the rows start at the card links; a row with nothing to say is left out.
    const rows = [
      // docs/adr/2026-11-03-0526-a-follow-up-is-a-work-card-with-a-parent.md: Parent and Children, oldest first, are chips
      // that only open their cards.
      ...(it.parent ? [['Parent', linkRow([it.parent])]] : []),
      ...(it.children?.length ? [['Children', linkRow(it.children)]] : []),
      // docs/adr/2026-11-22-0200-a-card-carries-board-only-tags.md: the Tags row, always shown for its + Add tag, sits
      // above Related to, and the Reviewers row under it on an unfinished card of a board that opens PRs.
      ['Tags', BoardUI.tagRow(it, searchOn('tags', it))],
      ...(takesReviewers(it) ? [['Reviewers', reviewerRow(it, searchOn('reviewers', it))]] : []),
      // docs/adr/2026-11-25-0405-the-owner-links-and-unlinks-a-cards-related-to-by-hand.md: Related to, always shown for
      // its + Add link.
      ['Related to', BoardUI.relatedRow(it, searchOn('related', it))],
      // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md: Blocked by, always shown for its
      // + Add blocker, draws every blocker as a chip, a Done one with its done ring, and the condition, while the
      // footer's "blocked by" names only what still blocks. Blocks, always shown too, is the same link from the other side.
      ['Blocked by', BoardUI.blockedRow(it, searchOn('blocked', it), ctx)],
      ['Blocks', blocksRow(it, searchOn('blocks', it))],
    ];
    // The builder's risk (builder done --risk), its word coloured as its PR's Slack bar.
    if (it.risk) rows.push(['Risk', `<span class="risk tone-${BoardUI.RISK_TONES[it.risk]}">${esc(it.risk)}</span>`]);
    if (pr?.state === 'OPEN' && pr.mergeStateStatus) rows.push(['Merge', esc(pr.mergeStateStatus.toLowerCase())]);
    if (it.branch) rows.push(['Branch', `<code>${esc(it.branch)}</code>`]);
    if (it.commit) rows.push(['Commit', it.commit.url ? `<a href="${esc(it.commit.url)}" target="_blank" rel="noopener"><code>${esc(it.commit.sha)}</code></a>` : `<code>${esc(it.commit.sha)}</code>`]);
    if (it.manualSteps.length) rows.push(['Manual steps', linkText(it.manualSteps.join('; '), ctx)]);
    if (it.next) rows.push(['Next', linkText(it.next, ctx)]);
    const external = [
      // A vscode: link opens a folder on the machine whose browser follows it, so only the host's browser gets a live one; elsewhere it is muted, with a tooltip and a tap toast.
      it.worktree && !state.board.onHost ? `<a aria-disabled="true" title="not on kickflip host" data-tip="not on kickflip host">Open in VS Code</a>` : '',
      it.worktree && state.board.onHost ? `<a href="vscode://file${esc(encodeURI(it.worktree))}" title="Open the worktree in VS Code">Open in VS Code ${LINK_ARROW}</a>` : '',
      pr?.state === 'OPEN' ? `<a${classes(it, BUTTON.github)} href="${esc(pr.url)}" target="_blank" rel="noopener">${pr.isDraft ? 'Review draft on GitHub' : 'Review on GitHub'} ${LINK_ARROW}</a>` : '',
      it.pushed ? pushedLink(it) : '',
      // docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md: the message a recommended reply answers, while it is the card's action.
      it.action?.kind === BoardUI.ACTION_KIND.respond ?`<a${classes(it, BUTTON.openMessage)} href="${esc(it.action.url)}" target="_blank" rel="noopener">Open message ${LINK_ARROW}</a>` : '',
    ].filter(Boolean);
    const externalRow = external.length ? `<dt class="external-links-label">Links</dt><dd class="external-links">${external.map((html, i) => `<span class="external-link">${i ? '<span class="external-separator" aria-hidden="true"> · </span>' : ''}${html}</span>`).join('')}</dd>` : '';

    return `<div class="detail">
      <dl class="grid">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}${externalRow}</dl>
      ${actions(it)}
      ${B.thread(it.key)}
    </div>`;
  }

  // A card whose branch is pushed to a plain git remote has no PR to link, so its line copies the branch name
  // (docs/adr/2026-11-02-1850-a-board-can-work-on-any-git-remote.md).
  const pushedLink = (it) => `<a href="#" data-copy-branch="${esc(it.pushed.branch)}" title="Copy the branch name">${esc(pushedWords(it))}</a>`;
  const pushedWords = (it) => [`Pushed ${it.ref}${it.pushed.host ? ` to ${it.pushed.host}` : ''}`, it.pushed.at && ago(it.pushed.at)].filter(Boolean).join(' · ');
  B.on(B.root, 'click', (ev) => {
    const link = ev.target.closest('[data-copy-branch]');
    if (!link) return;
    ev.preventDefault();
    navigator.clipboard?.writeText(link.dataset.copyBranch).catch(() => {});
    link.textContent = 'Copied the branch name';
    B.later(1600, () => {
      const it = state.board?.items.find((i) => i.pushed?.branch === link.dataset.copyBranch);
      if (link.isConnected && it) link.textContent = pushedWords(it);
    });
  });

  const openPRs = (it) => (it.prs || []).filter((p) => p.state === 'OPEN');
  const CONFIRM = {
    resume: (it, ref) => {
      const until = it.ownerBlock ? it.ownerBlock.until && heldUntilWords(it.ownerBlock.until) : it.condition;
      return `Unblock ${ref}?${until ? ` It's blocked until ${until}.` : ''} It can start again once nothing else blocks it.`;
    },
    // docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md
    // docs/adr/2026-12-10-1210-a-refused-merge-tap-offers-merge-anyway-for-the-owners-judgment.md
    merge: (it, ref) => (it.mergeAnyway ? `Merge ${ref} anyway, past ${it.mergeAnyway}? Claude squash-merges ${openPRs(it).map(prName).join(', ')} if nothing else stops it.`
      : it.mergeReady ? `Merge ${ref}? The board rebases ${it.mergeReady.branch} onto ${it.mergeReady.base} as it is now, reruns the tests if  moved, and merges it.`
      : openPRs(it).length > 1
      ? `Merge ${ref}? Claude squash-merges ${openPRs(it).map(prName).join(', ')} in turn if they are still approved, green and clean.`
      : `Merge ${ref}? Claude squash-merges ${openPRs(it).map(prName).join('')} if it is still approved, green and clean.`),
    finish: (it, ref) => (it.action?.step ? `Done with "${it.action.step}"? ${ref} moves to Done and its ticket closes.`
      : it.release ? `Done ${ref}? Release ${it.release.version} reads ${it.release.state}; ${ref} moves to Done and its ticket closes.`
      : `Done ${ref}? It moves to Done and Claude stops work on it.${openPRs(it).length ? ` Its PR${openPRs(it).length > 1 ? 's stay' : ' stays'} open on GitHub.` : it.pushed ? ` Its branch stays on ${it.pushed.host || 'the remote'}.` : ''}`),
    implement: (it, ref) => `Start ${ref}? Claude takes it from here and stages it for the orchestrator's review.`,
    // docs/adr/2026-11-18-2359-a-done-card-stays-done-when-commented-and-only-reopen-moves-it-back.md
    reopen: (it, ref) => `Reopen ${ref}? It moves back to In Review.`,
  };

  const classes = (it, button, base = '') => {
    const names = [base, BoardUI.resolvedByOf(it.action) === button && 'resolves'].filter(Boolean).join(' ');
    return names ? ` class="${names}"` : '';
  };
  const actionRow = (kind, html) => (html.trim() ? `<div class="action-row ${kind}">${html}</div>` : '');

  // The reader sheet opens it (app-reader.js); docs/adr/2026-11-05-0830-notes-is-a-button-on-the-hold-row.md.
  const notesButton = (it) => (it.hasNotes ? `<a class="button" href="notes.html?item=${encodeURIComponent(it.key)}">Notes</a>` : '');

  function actions(it) {
    const key = esc(it.key);
    // A button is disabled (ui.js SENDING) while its tap, or one that moves the task, is on its way.
    const ask = (act, label, cls = '') => `<button${cls ? ` class="${cls}"` : ''} data-confirm="${act}" data-key="${key}"${tapBusy(it, act) ? SENDING : ''}>${label}</button>`;
    // Block stays beside a condition's Unblock, since the sheet changes the condition too.
    const hold = it.kind !== 'work' || !it.holdable ? ''
      : it.ownerBlock ? ask('resume', 'Unblock', 'unblock') : ask('hold', 'Block') + (it.condition ? ask('resume', 'Unblock') : '');
    // The ticket actions row: a work card's Done, right of Block, in every lane but Done. An In Review card's Done is
    // also among its thread actions (app-threads.js; docs/adr/2026-11-16-2359-done-is-a-ticket-action-in-every-lane.md).
    const close = it.kind === 'work' && it.finishable ? ask('finish', 'Done', doneTone(it) ? 'resolves' : '') : '';
    // A Todo card's Start is in its thread box (app-threads.js; docs/adr/2026-11-05-0300-implement-in-the-thread-queues-the-card-for-the-orchestrator.md).
    return `<div class="actions" data-actions="${key}">${actionRow('workflow', `${hold}${close}${notesButton(it)}${buildButton(it)}${questionsButton(it)}${mergeButton(it, links(it.key))}`)}</div>`;
  }

  // A card with questions, or a Todo work card, has this button (docs/adr/2026-10-30-1309-an-unstarted-card-waits-on-its-questions-in-todo.md),
  // blue while any of them is open, whatever the card's action (docs/adr/2026-12-25-1241-a-tasks-questions-button-says-questions-and-is-blue.md).
  // Every prototype round is a question on its card, so this button reaches the prototypes too, Done cards included
  // (docs/adr/2026-11-09-1100-needs-you-button-reaches-the-prototypes.md).
  // The board download leaves resolved questions out, so a card with only those names its topic.
  const onlyResolved = (it) => !it.questions.open && !it.questions.answered && !it.questions.replied;
  const questionsButton = (it) => {
    if (!it.questions) return it.lane === 'todo' && it.kind === 'work' ? '<button type="button" class="button" disabled title="No questions yet">Questions</button>' : '';
    return `<button type="button" class="button${it.questions.open > 0 ? ' asks' : ''}" data-questions="${esc(onlyResolved(it) ? it.questions.topic : it.questions.first)}">Questions</button>`;
  };

  // Its open questions asked since this browser last opened it are one more unread message: the thread's "N new
  // questions" line (app-threads.js; docs/adr/2026-11-04-2130-a-button-tap-is-a-status-line-or-a-message-footer.md).
  // The card a chain is linked to carries linked-root (docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md).
  function card(it) {
    const unseen = (times) => unreadCount(times, seen[it.key]);
    const unread = unseen(it.othersAt) + Math.min(1, unseen(it.questions?.askedAt));
    return `<details class="item${B.linkedTo()?.key === it.key ? ' linked-root' : ''}" data-key="${esc(it.key)}" ${state.openItems.has(it.key) ? 'open' : ''}>
          <summary class="work">
            ${laneIcon(it)}
            <div class="title-wrap">${workLines(it, { unread, words: B.searchWords(), links: links(it.key) })}</div>
          </summary>
          ${state.openItems.has(it.key) ? detail(it) : ''}
        </details>`;
  }

  // The phase bars move as a card's reached count changes across redraws
  // (docs/adr/2026-11-03-1850-the-phase-bars-animate-as-a-build-starts-advances-and-ends.md,
  // docs/adr/2026-11-03-2024-every-in-progress-card-shows-its-phase-bars.md). phases is each card's last drawn count by
  // key, null for no strip; the first draw only records it, so a loaded board stays still.
  const phases = new Map();
  let drawn = false;
  const PHASE_STEP = 40;
  const play = (el, frames, opts, hold = 'backwards') => el.animate(frames, { fill: hold, easing: 'ease-out', ...opts });
  const GROW = [{ opacity: 0, transform: 'scaleX(0)', transformOrigin: 'left' }, { opacity: 1, transform: 'none', transformOrigin: 'left' }];
  const PHASE_SWEEP = 120;
  // --bar-fill is the strip's fill, the muted one on a dimmed strip (cards.css).
  const SWEEP = 'linear-gradient(var(--bar-fill), var(--bar-fill))';
  const sweepFrame = (size) => ({ backgroundColor: 'var(--line)', backgroundImage: SWEEP, backgroundRepeat: 'no-repeat', backgroundPosition: 'left', backgroundSize: size });
  const stripOf = (card) => {
    const bars = card?.querySelector('.card-time .phase-bars');
    return bars && { sep: bars.previousElementSibling?.matches('.sep') ? bars.previousElementSibling : null, bars };
  };
  const cardEl = (key) => $(`details.item[data-key="${CSS.escape(key)}"]`);
  // Before lanes redraw: each drawn strip, kept so a build that ends can still leave.
  function captureStrips() {
    const strips = new Map();
    for (const [key, reached] of phases) {
      const strip = typeof reached === 'number' && stripOf(cardEl(key));
      if (strip) strips.set(key, { sep: strip.sep?.cloneNode(true), bars: strip.bars.cloneNode(true) });
    }
    return strips;
  }
  // Sweeps bars from to before to full, one after another, starting after delay.
  const sweep = (bars, from, to, delay) => [...bars.querySelectorAll('i')].slice(from, to)
    .forEach((bar, k) => play(bar, [sweepFrame('0% 100%'), sweepFrame('100% 100%')], { duration: 220, delay: delay + k * PHASE_SWEEP, easing: 'ease-in-out' }));
  // After lanes redraw: compares each card's reached count to its last, then enters, fills or leaves its strip. An
  // entering strip grows in one bar at a time, then sweeps each reached bar.
  function moveStrips(items, before) {
    const next = new Map(items.map((it) => [it.key, phaseStrip(it)?.done ?? null]));
    const still = reduceMotion.matches || !drawn;
    for (const [key, reached] of next) {
      const kind = still ? null : phaseMotion(phases.get(key), reached);
      if (!kind) continue;
      const strip = stripOf(cardEl(key));
      if (kind === 'leave') {
        const gone = before.get(key);
        const row = cardEl(key)?.querySelector('.card-time');
        if (!gone || !row) continue;
        const bars = [...gone.bars.querySelectorAll('i')].reverse();
        row.append(...[gone.sep, gone.bars].filter(Boolean));
        Promise.all(bars.map((bar, k) => play(bar, [...GROW].reverse(), { duration: 120, delay: k * PHASE_STEP, easing: 'ease-in' }, 'forwards').finished))
          .then(() => play(gone.sep ?? gone.bars, [{ opacity: 1 }, { opacity: 0 }], { duration: 100 }, 'forwards').finished)
          .finally(() => { gone.sep?.remove(); gone.bars.remove(); });
      } else if (strip && kind === 'enter') {
        if (strip.sep) play(strip.sep, [{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
        [...strip.bars.querySelectorAll('i')].forEach((bar, k) => play(bar, GROW, { duration: 140, delay: 60 + k * PHASE_STEP }));
        sweep(strip.bars, 0, reached, 60 + BUILD_PHASES.length * PHASE_STEP + 140);
      } else if (strip && kind === 'fill') {
        sweep(strip.bars, phases.get(key), reached, 0);
      }
    }
    phases.clear();
    for (const [key, reached] of next) phases.set(key, reached);
    drawn = true;
  }

  // A card the owner opens is the URL's selected card.
  B.on(B.root, 'click', (ev) => {
    const card = ev.target.closest?.('details.item > summary')?.parentNode;
    if (!card || ev.target.closest('button[data-card-menu], button[data-card-bell], button[data-card-bump], button[data-card-force], button[data-confirm], button[data-build-unread], [data-try], [data-unsend]')) return;
    if (card.open) { B.leaveCardNotes(card.dataset.key); return; }
    B.saveFragment({ selectedCard: card.dataset.key });
    B.followCardNotes(card.dataset.key);
  });

  // docs/adr/2026-12-30-2155-a-fold-opens-and-closes-in-one-step.md
  // A card is open while its key is in state.openItems, which a redraw draws it from.
  function openCard(el, key) {
    state.openItems.add(key);
    const it = menuCard(key);
    markSeen(it);
    if (it && !el.querySelector('.detail')) el.insertAdjacentHTML('beforeend', detail(it));
    drawThread(key);
  }
  // docs/adr/2026-11-14-1340-threads-ride-the-boards-sync.md: the board's sync keeps every card's thread, so a card
  // opens from it with no request; one it lacks loads.
  function drawThread(key) {
    if (state.threadCache.has(key)) B.renderThread(key, state.threadCache.get(key));
    else B.loadThread(key);
  }
  // What follows card key closing, by a tap or as a redraw closes one that changed lane (app.js render).
  function cardClosed(key) {
    B.forgetThread(key);
    B.sendChips(key);
  }
  B.atUnmount(globalThis.BoardUI.foldKind({
    has: (d) => d.matches('details.item') && B.root.contains(d),
    isOpen: (d) => state.openItems.has(d.dataset.key),
    save(d, open) {
      const { key } = d.dataset;
      if (open) { openCard(d, key); return; }
      state.openItems.delete(key);
      cardClosed(key);
      // Collapsing the card the URL selects drops its selectedCard, so a later load of the address doesn't reopen it.
      if (AppRouter.fragmentOf(location.hash).selectedCard === key) B.saveFragment({ selectedCard: null });
    },
  }));

  B.on(B.root, 'click', (ev) => {
    const off = ev.target.closest('[data-tip]');
    if (off) { ev.preventDefault(); toast(off.dataset.tip); }
  });

  // docs/adr/2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md
  // A card's "…" opens its menu (ui-card-actions.js cardMenu), a popup (popup.js) under the "…" or above it when there is no
  // room below; the "…" again, a press anywhere else or Esc closes it, and so does picking an item.
  // The open menu's card (menuKey) is kept in memory: a repaint redraws the menu from the card as the outbox has it, and
  // closes it once the card's "…" is gone.
  let menuKey = null;
  const moreOf = (key) => $(`details.item[data-key="${CSS.escape(key)}"] button[data-card-menu]`);
  const menuCard = (key) => cardOf(key) || state.archived.cards.find((i) => i.key === key) || state.archived.linked.find((i) => i.key === key) || state.found.cards.find((i) => i.key === key);
  function drawCardMenu(button) {
    const menu = $('#cardMenu');
    menu.dataset.key = menuKey;
    BoardUI.setHTML(menu, BoardUI.cardMenu(menuCard(menuKey), B.linkedTo()));
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    Popup.open(menu, button, { align: 'end', onClose: closeCardMenu });
  }
  function closeCardMenu() {
    if (!menuKey) return;
    moreOf(menuKey)?.setAttribute('aria-expanded', 'false');
    const menu = $('#cardMenu');
    Popup.close(menu);
    menu.hidden = true;
    menuKey = null;
  }
  function keepCardMenu() {
    if (!menuKey) return;
    const button = moreOf(menuKey);
    if (button) drawCardMenu(button);
    else closeCardMenu();
  }
  B.on(B.root, 'click', (ev) => {
    const more = ev.target.closest('button[data-card-menu]');
    if (more) {
      ev.preventDefault();
      const again = menuKey === more.dataset.cardMenu;
      closeCardMenu();
      if (again) return;
      menuKey = more.dataset.cardMenu;
      drawCardMenu(more);
      return;
    }
    // Read before Linked repaints the menu, which draws the tapped row anew.
    const item = ev.target.closest('#cardMenu button[role^="menuitem"]');
    const linked = ev.target.closest('#cardMenu button[data-linked]');
    if (linked?.hasAttribute('data-on')) B.endLinked();
    else if (linked) B.showLinked(linked.dataset.linked);
    if (item) closeCardMenu();
  });

  // docs/adr/2026-12-02-1240-tags-and-related-to-share-one-search-add-chip.md
  // An open card's + Add tag or + Add link turns into a search field in its row (ui-card-links.js searchAddChip), the hits under
  // it narrowed as the field changes; a hit's tap, or Enter for the first, picks it and closes the field, which Esc, its ×
  // or a tap anywhere else closes too. A chip's × turns it red, and it goes by itself unless a tap brings it back
  // (app-chip-undo.js). ADD_ROWS is what each row's hits and picks are, whether a value is on a card (has), and what its
  // removal sends, on card to: a tag is a card-tag {key, tag, on}, a reviewer a card-reviewer {key, reviewer: id, name, on}, a link a card-relate {key, other, on}, a blocker or a
  // condition a card-block {key, dep or until, on}, each through the card's outbox, drawn at once (ui-snapshot.js
  // tapped). An archived tag's hit opens its banner, where Restore is.
  const drawnItems = () => BoardUI.tapped(state.board.items, store.get('outbox', []));
  // What a card-block carries of an outside blocker for the page to draw while it sends: its name and link.
  const outsideName = (b) => (b?.url === undefined ? {} : { ref: b.ref, url: b.url });
  const linkedTo = (list, key) => Boolean(list?.some((l) => l.key === key));
  const untilOf = (value) => value.slice(BoardUI.UNTIL.length);
  const ADD_ROWS = {
    tags: {
      hits: (it, typed) => BoardUI.tagHits(it, BoardUI.boardTags(drawnItems(), state.board.archivedTags), typed),
      pick(key, tag) {
        if (B.tagArchived(tag)) B.showTag(tag, key);
        else B.flip(key, { kind: 'card-tag', fields: { tag, on: true } });
      },
      has: (it, tag) => Boolean(it.tags?.includes(tag)),
      removal: (key, tag) => ({ to: key, kind: 'card-tag', fields: { tag, on: false } }),
    },
    reviewers: {
      hits: (it, typed) => reviewerHits(it, state.board.reviewers, typed),
      pick: (key, id) => B.flip(key, { kind: 'card-reviewer', fields: { reviewer: id, name: state.board.reviewers.find((r) => r.id === id).name, on: true } }),
      has: (it, id) => Boolean(it.extraReviewers?.some((r) => r.id === id)),
      removal: (key, id) => ({ to: key, kind: 'card-reviewer', fields: { reviewer: id, name: menuCard(key).extraReviewers.find((r) => r.id === id).name, on: false } }),
    },
    related: {
      hits: (it, typed) => BoardUI.linkHits(it, drawnItems(), typed, links(it.key)),
      pick: (key, other) => B.enqueue(key, { kind: 'card-relate', fields: { other, on: true } }),
      has: (it, other) => linkedTo(it.related, other),
      removal: (key, other) => ({ to: key, kind: 'card-relate', fields: { other, on: false } }),
    },
    // docs/adr/2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md
    blocked: {
      hits: (it, typed) => BoardUI.blockHits(it, drawnItems(), typed, checkedBlocker, links(it.key)),
      pick: (key, value, checked) => B.enqueue(key, { kind: 'card-block', fields: value.startsWith(BoardUI.UNTIL) ? { until: untilOf(value), on: true } : { dep: value, ...outsideName(checked), on: true } }),
      has: (it, value) => (value.startsWith(BoardUI.UNTIL) ? it.condition === untilOf(value) : linkedTo(it.blockers, value)),
      // A clear names its condition, so it leaves one another device set meanwhile.
      removal: (key, value) => ({ to: key, kind: 'card-block', fields: value.startsWith(BoardUI.UNTIL) ? { until: untilOf(value), on: false } : { dep: value, ...outsideName(menuCard(key).blockers.find((b) => b.key === value)), on: false } }),
    },
    // "key blocks other" is other's blocker key, so a pick or × here is other's card-block.
    blocks: {
      hits: (it, typed) => blocksHits(it, drawnItems(), typed, links(it.key)),
      pick: (key, other) => B.enqueue(other, { kind: 'card-block', fields: { dep: key, on: true } }),
      has: (it, other) => linkedTo(it.blocks, other),
      removal: (key, other) => ({ to: other, kind: 'card-block', fields: { dep: key, on: false } }),
    },
  };
  // A card this page doesn't hold is taken to have the chip still, and the board says otherwise.
  B.chipOn = (row, key, value) => {
    const it = menuCard(key);
    return !it || ADD_ROWS[row].has(it, value);
  };
  // The board's answers to the PRs and other boards' tasks typed in the open Blocked by search (GET api/blocker, outside-deps.mjs
  // checkBlocker), by ref as typed: {name, ref, url, kind, route?, ended} or {error}, null while asked. A ref is asked once typing
  // has rested CHECK_WAIT ms, and once per open search, so a board that didn't answer is asked again by reopening it;
  // its answer redraws the hits.
  const CHECK_WAIT = 300;
  let blockerChecks = new Map();
  let checkLater = () => {};
  function checkedBlocker(ref) {
    if (blockerChecks.has(ref)) return blockerChecks.get(ref);
    checkLater();
    checkLater = B.later(CHECK_WAIT, () => askBlocker(addSearch.key, ref));
    return null;
  }
  async function askBlocker(key, ref) {
    blockerChecks.set(ref, null);
    const checks = blockerChecks;
    let answer;
    try {
      const r = await fetch(B.site.url(`api/blocker?key=${encodeURIComponent(key)}&dep=${encodeURIComponent(ref)}`), { cache: 'no-store' });
      answer = await r.json();
    } catch { answer = { error: 'The board didn’t answer. Close the search and type it again.' }; }
    if (checks !== blockerChecks) return;
    checks.set(ref, answer);
    drawHits();
  }
  // The one open search: {row, key, typed}, or null.
  let addSearch = null;
  const hitsOn = (it) => ADD_ROWS[addSearch.row].hits(B.withoutHeld(it), addSearch.typed);
  const searchOn = (row, it) => (addSearch?.row === row && addSearch.key === it.key ? { typed: addSearch.typed, hits: hitsOn(it) } : null);
  function openSearch(row, key) {
    addSearch = { row, key, typed: '' };
    blockerChecks = new Map();
    B.render();
    $(`[data-add-field="${row}"][data-key="${CSS.escape(key)}"]`).focus();
  }
  function closeSearch() {
    addSearch = null;
    checkLater();
    blockerChecks = new Map();
    B.render();
  }
  function pickHit(value) {
    const { row, key } = addSearch;
    // The board's answer for a picked outside blocker, which closing the search drops.
    const checked = [...blockerChecks.values()].find((a) => a?.name === value);
    closeSearch();
    if (!B.repicked(row, key, value)) ADD_ROWS[row].pick(key, value, checked);
  }
  B.on(B.root, 'click', (ev) => {
    const add = ev.target.closest('button[data-add-open]');
    const red = ev.target.closest('.add-chip.leaving');
    const remove = ev.target.closest('button[data-chip-remove]');
    if (red) B.undoChip(red);
    else if (remove) {
      const { addRow, key, chipRemove } = remove.dataset;
      const { to, ...tap } = ADD_ROWS[addRow].removal(key, chipRemove);
      // One still being added comes off at once, with no undo.
      if (remove.parentElement.matches('.trying')) B.flip(to, tap);
      else B.removeChip(addRow, key, chipRemove, { to, ...tap });
    }
    if (add) { openSearch(add.dataset.addOpen, add.dataset.key); return; }
    // The "…" menu's Add reviewer opens the card on its Reviewers row's search.
    const reviewers = ev.target.closest('button[data-card-reviewers]')?.dataset.cardReviewers;
    if (reviewers) {
      B.focusCard(reviewers, { inPlace: true });
      B.saveFragment({ selectedCard: reviewers });
      openSearch('reviewers', reviewers);
      return;
    }
    if (!addSearch) return;
    const pick = ev.target.closest('[data-add-pick]:not([disabled])');
    if (pick) pickHit(pick.dataset.addPick);
    else if (!ev.target.closest('.add-field, .add-hits') || ev.target.closest('[data-add-cancel]')) closeSearch();
  });
  B.on(B.root, 'input', (ev) => {
    if (!addSearch || !ev.target.matches('[data-add-field]')) return;
    addSearch.typed = ev.target.value;
    drawHits();
  });
  // The open search's hits, drawn again for what is typed now; a card closed since has none to draw.
  function drawHits() {
    const field = $(`[data-add-field="${addSearch.row}"][data-key="${CSS.escape(addSearch.key)}"]`);
    if (field) BoardUI.setHTML(field.closest('dd').querySelector('.add-hits'), BoardUI.addHits(hitsOn(menuCard(addSearch.key))));
  }
  B.on(B.root, 'keydown', (ev) => {
    if (!addSearch || !ev.target.matches('[data-add-field]')) return;
    if (ev.key === 'Escape') { ev.preventDefault(); closeSearch(); }
    if (ev.key === 'Enter' && !ev.isComposing) {
      ev.preventDefault();
      const hot = ev.target.closest('dd').querySelector('.add-hit.hot');
      if (hot) pickHit(hot.dataset.addPick);
    }
  });

  // A card's Bump bumps it, and its Unbump or its chevron unbumps it, with no confirm
  // (docs/adr/2026-11-03-0301-build-on-a-blocked-card-queues-it.md). It goes through the card's outbox, so its line shows
  // in the card's thread, and the card moves at the tap
  // (docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md,
  // [A tap moves its task at once and pulses until it's saved](../../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)).
  B.on(B.root, 'click', (ev) => {
    const b = ev.target.closest('button[data-card-bump]');
    if (!b) return;
    ev.preventDefault();
    B.flip(b.dataset.cardBump, { kind: b.hasAttribute('data-bumped') ? 'card-unbump' : 'card-bump' });
  });

  // [A bell pushes every change on its task](docs/adr/2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md)
  // A card's Notify me sets its bell, and its lit bell or Stop notifying me takes bell and reminder off (data-on), with no
  // confirm, through the card's outbox as Bump does.
  B.on(B.root, 'click', (ev) => {
    const b = ev.target.closest('button[data-card-bell]');
    if (!b) return;
    ev.preventDefault();
    B.flip(b.dataset.cardBell, { kind: 'card-bell', fields: { on: !b.hasAttribute('data-on') } });
  });

  // A card's Force run puts it on, and its bolt or Turn off Force run takes it off (data-on), the same way.
  B.on(B.root, 'click', (ev) => {
    const b = ev.target.closest('button[data-card-force]');
    if (!b) return;
    ev.preventDefault();
    B.flip(b.dataset.cardForce, { kind: 'card-force', fields: { on: !b.hasAttribute('data-on') } });
  });

  B.on(B.root, 'click', (ev) => {
    const b = ev.target.closest('button[data-confirm]');
    if (!b) return;
    ev.preventDefault();
    confirmTap(b);
  });
  // A data-confirm button's tap, the action row's or the thread box's (on ⌥↵ too): Block's sheet, or its confirm, then
  // its event through the card's outbox, its line in the thread and its card as the tap leaves it at once
  // (docs/adr/2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md,
  // docs/adr/2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md).
  async function confirmTap(b) {
    const { key, confirm: act } = b.dataset;
    const it = cardOf(key);
    // docs/adr/2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md: a button in the thread box sends the
    // box's text with its tap, once the confirm or the Block sheet's pick is through; a No leaves the text in the box.
    const fromBox = Boolean(b.closest('form[data-reply]'));
    if (it && act === 'hold') { openHold(it, fromBox); return; }
    if (!it || (!['cancel', 'ready'].includes(act) && !(await B.confirm(refWords(CONFIRM[act](it, it.ref), links(key)))))) return;
    // Merge: docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md.
    // An Unblock takes off the owner's block, else clears the condition, as its chip's × does.
    const unblock = it.ownerBlock ? { kind: 'card-hold', fields: { hold: false } } : { kind: 'card-block', fields: { until: '', on: false } };
    const tap = { resume: unblock, finish: { kind: 'card-done' }, implement: { intent: 'build' }, reopen: { kind: 'card-reopen' }, cancel: { kind: 'card-cancel' }, ready: { kind: 'card-ready' }, merge: { kind: 'card-merge', ...(it.mergeAnyway && { fields: { anyway: true } }) } }[act];
    if (fromBox) B.tapFromBox(key, tap); else B.enqueue(key, tap);
  }

  function cardOf(key) { return drawnItems().find((i) => i.key === key); }

  Object.assign(B, { captureStrips, moveStrips, detail, card, drawThread, cardClosed, confirmTap, keepCardMenu, paintMain });
});
